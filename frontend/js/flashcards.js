/*
 * Flashcards + spaced repetition (spec §36, §38). Scheduling lives in srs.js (FSRS by
 * default, SM-2 selectable). Every card is linked to a knowledge-graph concept and every
 * review feeds the learner model's recall score.
 */
import { studyStreak, summaryCard, confetti, buzz } from './delight.js';
import { db } from './store.js';
import { state, saveSettings } from './state.js';
import { $, escapeHtml, uid, toast, confirmDialog } from './ui.js';
import { getScheduler, GRADES, retrievability, migrateCard, memoryForecast } from './srs.js';
import { resolveConcept, recordEvidence, syncReviewDates } from './knowledge-store.js';
import { graph } from './knowledge-store.js';
import { classifyCard, groupCards, CATEGORIES } from './card-taxonomy.js';
import { packItems, encodeShare, shareUrl } from './share.js';
import { interleave } from './notebook-pure.js'; // round-robin across decks
import { openPairs } from './pairs.js';

const scheduler = () => getScheduler(state.settings.scheduler);
let session = null;
let deckFilter = null;
let searchQuery = '';
let pageLimit = 50;
let expandedCardId = null;
let ankiOpen = false;
let ankiParsed = null;
let reviewKeyHandler = null;

function detachReviewKeys() {
  if (reviewKeyHandler) {
    document.removeEventListener('keydown', reviewKeyHandler);
    reviewKeyHandler = null;
  }
}

/** Highlights Cloze placeholders like [...] or [hint] inside escaped card text. */
function formatCardFace(text) {
  return escapeHtml(text || '')
    .replace(/\[([^\]]{1,60})\]/g, '<span class="anki-cloze-blank">[$1]</span>')
    .replace(/\n/g, '<br>');
}

/** Opens SmartMedicineLM Chat to teach this exact flashcard from first principles. */
async function explainCardInChat(card) {
  if (!card) return;
  detachReviewKeys();
  session = null;
  const { composeAndSend } = await import('./chat.js');
  const prompt = `Explain this flashcard from absolute zero so I truly understand the mechanism and high-yield exam tie-in:\n\nQuestion: ${card.q}\nAnswer: ${card.a}${card.deck ? `\nDeck: ${card.deck}` : ''}`;
  composeAndSend(prompt, { newChat: true });
}

/**
 * Adds cards, skipping duplicates. `concept` (name) links them to the knowledge graph;
 * `source` records where they came from ('lesson' | 'question' | 'page').
 */
export async function addCards(cards, { chatId = null, topic = '', concept = '', system = '', source = 'lesson' } = {}) {
  const now = Date.now();
  const existing = new Set((await db.all('flashcards')).map((c) => String(c.q || '').trim().toLowerCase()));
  const node = resolveConcept(concept || topic, system);
  const fresh = cards
    .filter((c) => c.q && c.a && !existing.has(c.q.trim().toLowerCase()))
    .map((c) => ({
      id: uid('card'),
      q: c.q.trim(),
      a: c.a.trim(),
      type: c.type || '',
      topic: node?.name || topic,
      conceptId: node?.id || null,
      source,
      chatId,
      ...classifyCard({ ...c, topic: node?.name || topic, exam: c.exam }, node),
      createdAt: now,
      due: now,
      state: 'new',
      reps: 0,
      lapses: 0,
      successes: 0,
      failures: 0,
    }));
  if (fresh.length) await db.putMany('flashcards', fresh);
  await updateDueBadge();
  return fresh.length;
}

export async function updateDueBadge() {
  const due = (await db.all('flashcards')).filter((c) => c.due <= Date.now()).length;
  const b = $('#dueBadge');
  b.textContent = due > 9 ? '9+' : due; // a big number feels like pressure; the Study page has the detail
  b.classList.toggle('d-none', !due);
}

/** Starts a review of due cards (optionally one deck), interleaving decks so topics alternate. */
export async function startReview(deck = null) {
  location.hash = '#/flashcards';
  await new Promise((r) => setTimeout(r, 0));
  deckFilter = deck;
  await renderFlashcards();
  document.getElementById('startReview')?.click();
}

/** "Review these today, or you'll probably forget about N of them by Friday." */
function forecastCard(cards) {
  const f = memoryForecast(cards, { days: 3 });
  if (!f.due) return '';
  const day = f.by.toLocaleDateString([], { weekday: 'long' });
  const n = Math.min(20, f.fading.length);
  const mins = Math.max(2, Math.round(n * 0.25)); // about 15 seconds a card
  const rusty = f.decks[0] ? `<b>${escapeHtml(f.decks[0])}</b> is getting rusty. ` : '';
  return `<div class="mem-forecast"><i class="bi bi-cloud-haze2"></i><div>
    <b>Memory forecast</b>
    <p>${rusty}${f.due} card${f.due === 1 ? ' is' : 's are'} fading. ${f.slip ? `Leave them until ${day} and you'll probably forget about ${f.slip}.` : `Review them today to keep them solid.`}</p>
    <button class="btn btn-sm btn-primary mt-2" id="reviewFading" type="button"><i class="bi bi-lightning-charge me-1"></i>Review the ${n} weakest (${mins} min)</button></div></div>`;
}

function ankiImportPanelHtml() {
  if (!ankiOpen) return '';
  const parsed = ankiParsed;
  return `
    <section class="anki-panel" aria-label="Import Anki deck">
      <div class="anki-panel-head">
        <div>
          <h3 class="anki-panel-title"><i class="bi bi-box-arrow-in-down me-1"></i>Import Anki Deck (.apkg / .colpkg / .txt)</h3>
          <p class="anki-panel-sub">100% local in your browser — zero server upload delay, works on large AnKing/Zanki decks, supports Cloze deletions &amp; subdecks.</p>
        </div>
        <button type="button" class="btn btn-icon" id="ankiCloseBtn" aria-label="Close Anki import"><i class="bi bi-x-lg"></i></button>
      </div>
      <div class="anki-drop" id="ankiDropZone">
        <input type="file" id="ankiFileInput" accept=".apkg,.colpkg,.txt,.tsv,.csv" hidden>
        <i class="bi bi-cloud-arrow-up anki-drop-ico"></i>
        <div><strong>Drop your .apkg file here</strong> or <button type="button" class="btn btn-sm btn-primary ms-1" id="ankiPickBtn">Choose file</button></div>
        <small class="text-body-secondary">Supports Anki 2.0, 2.1, and 2.1.50+ (.anki21b) packages plus .txt/.tsv exports.</small>
      </div>
      <div class="anki-status" id="ankiStatus" hidden></div>
      ${
        parsed
          ? `<div class="anki-preview">
              <div class="anki-preview-head">
                <div><strong>${escapeHtml(parsed.fileName)}</strong> · ${parsed.cards.length.toLocaleString()} card${parsed.cards.length === 1 ? '' : 's'} across ${parsed.decks.length} deck${parsed.decks.length === 1 ? '' : 's'} <span class="text-body-secondary">(${parsed.elapsedMs} ms)</span></div>
                <div class="d-flex gap-2">
                  <button type="button" class="btn btn-sm btn-light" id="ankiSelAll">Select all</button>
                  <button type="button" class="btn btn-sm btn-light" id="ankiSelNone">Clear</button>
                </div>
              </div>
              <div class="anki-subdeck-list" id="ankiSubdecks">
                ${parsed.decks
                  .map(
                    (d, i) => `<label class="anki-subdeck-item">
                      <input type="checkbox" class="form-check-input" data-anki-deck="${escapeHtml(d.name)}" ${i < 25 ? 'checked' : ''}>
                      <span class="anki-subdeck-name">${escapeHtml(d.name)}</span>
                      <span class="anki-subdeck-count">${d.count.toLocaleString()}</span>
                    </label>`,
                  )
                  .join('')}
              </div>
              <div class="anki-preview-foot">
                <label class="form-check small mb-0">
                  <input type="checkbox" class="form-check-input" id="ankiKeepProg">
                  <span>Preserve existing Anki review intervals</span>
                </label>
                <button type="button" class="btn btn-primary btn-sm" id="ankiConfirmBtn"><i class="bi bi-check2-circle me-1"></i>Import selected cards</button>
              </div>
            </div>`
          : ''
      }
    </section>`;
}

export async function renderFlashcards() {
  const page = $('#flashcardsPage');
  if (session) return renderReview();
  detachReviewKeys();
  const cards = (await db.all('flashcards')).sort((a, b) => a.due - b.due);
  await classifyMissing(cards);
  const due = cards.filter((c) => c.due <= Date.now());
  const groups = groupCards(cards);
  const activeDeck = deckFilter && cards.some((c) => c.deck === deckFilter) ? deckFilter : null;
  let shown = activeDeck ? cards.filter((c) => c.deck === activeDeck) : cards;
  const qNorm = searchQuery.trim().toLowerCase();
  if (qNorm) {
    shown = shown.filter(
      (c) =>
        String(c.q || '').toLowerCase().includes(qNorm) ||
        String(c.a || '').toLowerCase().includes(qNorm) ||
        String(c.deck || '').toLowerCase().includes(qNorm) ||
        (Array.isArray(c.tags) && c.tags.some((t) => String(t).toLowerCase().includes(qNorm))),
    );
  }
  const shownDue = shown.filter((c) => c.due <= Date.now());
  const visibleCards = shown.slice(0, pageLimit);
  const learned = cards.filter((c) => (c.interval || 0) >= 21).length;
  syncReviewDates(cards).catch(() => {});
  page.innerHTML = `
    <div class="page-head"><div>
      <h2 class="page-title">Flashcards</h2>
      <p class="page-sub">Mechanism cards from your lessons, missed questions, and imported Anki decks — scheduled with ${scheduler().name}.</p>
    </div>
    <div class="d-flex gap-2 flex-wrap">${shownDue.length ? `<button class="btn btn-primary" id="startReview" type="button"><i class="bi bi-play-fill me-1"></i>Review ${shownDue.length} due${activeDeck ? ' in this deck' : ''}</button>` : ''}
      <button class="btn btn-outline-primary" id="importAnkiBtn" type="button"><i class="bi bi-box-arrow-in-down me-1"></i>Import Anki (.apkg)</button>
      <button class="btn btn-outline-primary" id="pairsBtn" type="button" title="Cards for the pairs that questions use as distractors for each other"><i class="bi bi-intersect me-1"></i>Look-alike pairs</button></div></div>
    ${ankiImportPanelHtml()}
    ${forecastCard(cards)}
    <div class="stat-row">
      <div class="stat"><b>${cards.length.toLocaleString()}</b><span>cards</span></div>
      <div class="stat"><b>${due.length.toLocaleString()}</b><span>due now</span></div>
      <div class="stat"><b>${learned.toLocaleString()}</b><span>mature (21+ days)</span></div>
    </div>

    ${
      cards.length
        ? `<div class="deck-wrap">${['anki', 'basic', 'clinical']
            .filter((cat) => groups[cat]?.length)
            .map(
              (cat) => `<section class="deck-group"><h3 class="section-title"><i class="bi ${CATEGORIES[cat].icon} me-2"></i>${CATEGORIES[cat].label}</h3>
              <div class="deck-row">${groups[cat]
                .map(
                  (g) => `<button type="button" class="deck ${activeDeck === g.deck ? 'active' : ''}" data-deck="${escapeHtml(g.deck)}">
                    <b>${escapeHtml(g.deck)}</b><span>${g.cards.length.toLocaleString()} card${g.cards.length === 1 ? '' : 's'}${g.due ? ` · <span class="deck-due">${g.due.toLocaleString()} due</span>` : ''}</span></button>`
                )
                .join('')}</div></section>`
            )
            .join('')}
            <div class="d-flex gap-2 flex-wrap align-items-center mb-2">
              ${activeDeck ? `<button type="button" class="btn btn-sm btn-light" data-deck="">Show all decks</button>` : ''}
              ${activeDeck && shown.length ? `<button type="button" class="btn btn-sm btn-outline-primary" id="studyAllDeck"><i class="bi bi-lightning-charge me-1"></i>Solve deck (${Math.min(50, shown.length)})</button>` : ''}
              <button type="button" class="btn btn-sm btn-outline-primary" id="shareDeck"><i class="bi bi-share me-1"></i>Share ${activeDeck ? 'this deck' : 'all cards'}</button>
              ${activeDeck ? `<button type="button" class="btn btn-sm btn-outline-danger" id="deleteDeckBtn"><i class="bi bi-trash me-1"></i>Delete deck</button>` : ''}
              <input type="search" class="form-control form-control-sm anki-search" id="cardSearchInput" placeholder="Search cards, clozes, or tags…" value="${escapeHtml(searchQuery)}" aria-label="Search flashcards">
            </div></div>`
        : ''
    }
    ${
      cards.length
        ? `<div class="table-responsive"><table class="table card-table align-middle"><thead><tr><th>Card <small class="fw-normal text-body-secondary">(tap to read answer)</small></th><th class="d-none d-md-table-cell">Deck</th><th class="d-none d-lg-table-cell">Concept</th><th class="d-none d-sm-table-cell" title="Estimated chance you'd recall it right now">Recall now</th><th>Next review</th><th></th></tr></thead><tbody>
        ${visibleCards
          .map((c) => {
            const isOpen = expandedCardId === c.id;
            return `<tr class="card-row ${isOpen ? 'is-open' : ''}" data-toggle-card="${c.id}">
              <td>
                <div class="card-q-text">${c.source === 'anki' ? '<span class="anki-badge">Anki</span> ' : ''}${formatCardFace(c.q)}</div>
                ${
                  isOpen
                    ? `<div class="card-read-drawer">
                        <div class="card-read-ans">${formatCardFace(c.a)}</div>
                        ${Array.isArray(c.tags) && c.tags.length ? `<div class="card-tags">${c.tags.slice(0, 6).map((t) => `<span class="card-tag">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
                        <div class="mt-2"><button type="button" class="btn btn-sm btn-outline-primary" data-explain-card="${c.id}"><i class="bi bi-stars me-1"></i>Explain this card with AI</button></div>
                      </div>`
                    : ''
                }
              </td>
              <td class="d-none d-md-table-cell text-body-secondary">${escapeHtml(c.deck || '')}</td>
              <td class="d-none d-lg-table-cell text-body-secondary">${escapeHtml(c.topic || '')}</td>
              <td class="d-none d-sm-table-cell">${recallCell(c)}</td>
              <td class="text-nowrap">${c.due <= Date.now() ? '<span class="status status-processing">Due</span>' : new Date(c.due).toLocaleDateString()}</td>
              <td><button class="btn btn-icon" data-del-card="${c.id}" aria-label="Delete card"><i class="bi bi-trash"></i></button></td>
            </tr>`;
          })
          .join('')}</tbody></table></div>
          ${shown.length > visibleCards.length ? `<div class="text-center my-2"><button type="button" class="btn btn-sm btn-outline-primary" id="showMoreCards">Show 50 more (${(shown.length - visibleCards.length).toLocaleString()} remaining)</button></div>` : ''}`
        : `<div class="empty-block"><i class="bi bi-stack"></i><p class="mb-1 fw-semibold">No cards yet</p><p class="mb-2">Ask for a lesson from zero, or import your existing Anki <code>.apkg</code> decks directly.</p><button type="button" class="btn btn-primary btn-sm" id="emptyImportAnki"><i class="bi bi-box-arrow-in-down me-1"></i>Import Anki (.apkg)</button></div>`
    }`;

  // Wire Anki import panel
  const openAnki = () => { ankiOpen = !ankiOpen; if (!ankiOpen) ankiParsed = null; renderFlashcards(); };
  $('#importAnkiBtn')?.addEventListener('click', openAnki);
  $('#emptyImportAnki')?.addEventListener('click', () => { ankiOpen = true; renderFlashcards(); });
  $('#ankiCloseBtn')?.addEventListener('click', () => { ankiOpen = false; ankiParsed = null; renderFlashcards(); });

  const handleAnkiFile = async (file) => {
    if (!file) return;
    const statusEl = $('#ankiStatus');
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = 'anki-status';
      statusEl.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span><span>Starting fast local parse…</span>`;
    }
    try {
      const { parseAnkiFile } = await import('./anki-import.js');
      const parsed = await parseAnkiFile(file, (msg) => {
        if (statusEl) statusEl.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span><span>${escapeHtml(msg)}</span>`;
      });
      if (!parsed.cards.length) throw new Error('No readable flashcards were found in this file.');
      ankiParsed = parsed;
      renderFlashcards();
    } catch (err) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = 'anki-status is-error';
        statusEl.innerHTML = `<i class="bi bi-exclamation-triangle me-1"></i>${escapeHtml(err?.message || 'Could not read this Anki file.')}`;
      }
    }
  };

  const fileInput = $('#ankiFileInput');
  const dropZone = $('#ankiDropZone');
  $('#ankiPickBtn')?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', () => handleAnkiFile(fileInput.files?.[0]));
  dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('is-over'); });
  dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('is-over'));
  dropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('is-over');
    handleAnkiFile(e.dataTransfer?.files?.[0]);
  });

  const updateConfirmCount = () => {
    const btn = $('#ankiConfirmBtn');
    if (!btn || !ankiParsed) return;
    const checked = new Set([...page.querySelectorAll('[data-anki-deck]:checked')].map((x) => x.dataset.ankiDeck));
    const total = ankiParsed.decks.filter((d) => checked.has(d.name)).reduce((s, d) => s + d.count, 0);
    btn.disabled = total === 0;
    btn.innerHTML = `<i class="bi bi-check2-circle me-1"></i>Import ${total.toLocaleString()} card${total === 1 ? '' : 's'}`;
  };
  page.querySelectorAll('[data-anki-deck]').forEach((cb) => cb.addEventListener('change', updateConfirmCount));
  $('#ankiSelAll')?.addEventListener('click', () => { page.querySelectorAll('[data-anki-deck]').forEach((cb) => (cb.checked = true)); updateConfirmCount(); });
  $('#ankiSelNone')?.addEventListener('click', () => { page.querySelectorAll('[data-anki-deck]').forEach((cb) => (cb.checked = false)); updateConfirmCount(); });
  if (ankiParsed) updateConfirmCount();

  $('#ankiConfirmBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!ankiParsed || btn.disabled) return;
    const selectedDecks = [...page.querySelectorAll('[data-anki-deck]:checked')].map((x) => x.dataset.ankiDeck);
    const preserveProgress = Boolean($('#ankiKeepProg')?.checked);
    btn.disabled = true;
    const statusEl = $('#ankiStatus');
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = 'anki-status';
      statusEl.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span><span>Saving cards to your library…</span>`;
    }
    try {
      const { importAnkiCards } = await import('./anki-import.js');
      const res = await importAnkiCards(ankiParsed.cards, {
        selectedDecks,
        preserveProgress,
        onProgress: (done, total) => {
          if (statusEl) statusEl.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span><span>Saving ${done.toLocaleString()} / ${total.toLocaleString()} cards…</span>`;
        },
      });
      await updateDueBadge();
      ankiOpen = false;
      ankiParsed = null;
      if (res.firstDeck) deckFilter = res.firstDeck;
      pageLimit = 50;
      toast(`Imported ${res.added.toLocaleString()} Anki card${res.added === 1 ? '' : 's'}${res.skipped ? ` (${res.skipped.toLocaleString()} duplicates skipped)` : ''}!`, 'success', 3200);
      renderFlashcards();
    } catch (err) {
      btn.disabled = false;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = 'anki-status is-error';
        statusEl.innerHTML = `<i class="bi bi-exclamation-triangle me-1"></i>${escapeHtml(err?.message || 'Import failed.')}`;
      }
    }
  });

  $('#shareDeck')?.addEventListener('click', () => shareItems('cards', activeDeck || 'SmartMedicineLM flashcards', shown.slice(0, 200)));
  $('#deleteDeckBtn')?.addEventListener('click', async () => {
    if (!activeDeck) return;
    const deckCards = cards.filter((c) => c.deck === activeDeck);
    if (!(await confirmDialog(`Delete "${activeDeck}"?`, `This removes all ${deckCards.length.toLocaleString()} cards in this deck.`))) return;
    await db.delMany('flashcards', deckCards.map((c) => c.id));
    deckFilter = null;
    await updateDueBadge();
    toast(`Deleted "${activeDeck}".`);
    renderFlashcards();
  });
  $('#studyAllDeck')?.addEventListener('click', () => {
    session = { queue: shown.slice(0, 50), shown: false, done: 0, deck: activeDeck };
    renderReview();
  });
  $('#cardSearchInput')?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    pageLimit = 50;
    renderFlashcards();
    const inp = $('#cardSearchInput');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  });
  $('#showMoreCards')?.addEventListener('click', () => {
    pageLimit += 50;
    renderFlashcards();
  });
  page.querySelectorAll('[data-deck]').forEach((b) =>
    b.addEventListener('click', () => {
      deckFilter = b.dataset.deck || null;
      pageLimit = 50;
      expandedCardId = null;
      renderFlashcards();
    })
  );
  page.querySelectorAll('[data-toggle-card]').forEach((row) =>
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const id = row.dataset.toggleCard;
      expandedCardId = expandedCardId === id ? null : id;
      renderFlashcards();
    })
  );
  page.querySelectorAll('[data-explain-card]').forEach((b) =>
    b.addEventListener('click', () => {
      const card = cards.find((c) => c.id === b.dataset.explainCard);
      explainCardInChat(card);
    })
  );
  $('#pairsBtn')?.addEventListener('click', () => openPairs({ onAdded: () => renderFlashcards() }));
  $('#reviewFading')?.addEventListener('click', () => {
    session = { queue: memoryForecast(cards, { days: 3 }).fading.slice(0, 20), shown: false, done: 0, deck: null, fading: true };
    renderReview();
  });
  $('#startReview')?.addEventListener('click', () => {
    session = { queue: (activeDeck ? shownDue : interleave(shownDue)).slice(0, 50), shown: false, done: 0, deck: activeDeck };
    renderReview();
  });
  page.querySelectorAll('[data-del-card]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!(await confirmDialog('Delete card?', 'This card and its review history will be removed.'))) return;
      await db.del('flashcards', b.dataset.delCard);
      await updateDueBadge();
      renderFlashcards();
    })
  );
}

async function renderReview() {
  const page = $('#flashcardsPage');
  detachReviewKeys();
  const card = session.queue[0];
  if (!card) {
    const n = session.done;
    const fading = session.fading;
    session = null;
    await renderFlashcards();
    // end-of-session summary above the decks, with the streak
    const streak = await studyStreak();
    page.insertAdjacentHTML(
      'afterbegin',
      summaryCard(
        fading
          ? { title: `Saved ${n} card${n === 1 ? '' : 's'} from fading.`, lines: ['They were the ones slipping fastest. Each is now scheduled for just before you would forget it.'], streak }
          : { title: `Review complete: ${n} card${n === 1 ? '' : 's'}.`, lines: ['Each card is now scheduled for the moment you are about to forget it.'], streak },
      ),
    );
    if (n >= 20) confetti();
    return;
  }
  page.innerHTML = `
    <div class="page-head"><div><h2 class="page-title">Review${session.deck ? ` · ${escapeHtml(session.deck)}` : ''}</h2><p class="page-sub">${session.queue.length} left in this session. Try to answer out loud before revealing (Space to flip, 1–4 to grade).</p></div>
    <div class="d-flex gap-2"><button class="btn btn-light ${state.settings.readAloud ? 'active' : ''}" id="readAloud" type="button" aria-pressed="${Boolean(state.settings.readAloud)}" title="Read cards aloud"><i class="bi bi-volume-up"></i></button><button class="btn btn-light" id="endReview" type="button">End session</button></div></div>
    <div class="review-card">
      <div class="review-face">${card.topic ? `<div class="small text-body-secondary mb-2">${card.source === 'anki' ? '<span class="anki-badge">Anki</span> ' : ''}${escapeHtml(card.topic)}</div>` : ''}${formatCardFace(card.q)}
        ${session.shown ? `<div class="answer">${formatCardFace(card.a)}</div>` : ''}</div>
      ${
        session.shown
          ? `<div class="grade-row">${GRADES
              .map((g) => `<button class="btn ${g.key === 'again' ? 'btn-outline-danger' : g.key === 'good' ? 'btn-primary' : 'btn-outline-primary'}" data-grade="${g.grade}">${g.label}<small>${scheduler().preview(card, g.grade)}</small></button>`)
              .join('')}</div>
              <div class="text-center mt-2"><button type="button" class="btn btn-sm btn-link text-decoration-none" id="explainReviewCard"><i class="bi bi-stars me-1"></i>Don't get it? Teach me this card from zero in Chat</button></div>`
          : `<button class="btn btn-primary w-100 mt-3" id="showAnswer" type="button">Show answer</button>`
      }
    </div>`;
  $('#endReview').addEventListener('click', () => {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    detachReviewKeys();
    session = null;
    renderFlashcards();
  });
  $('#explainReviewCard')?.addEventListener('click', () => explainCardInChat(card));
  $('#readAloud')?.addEventListener('click', () => {
    saveSettings({ readAloud: !state.settings.readAloud });
    if (!state.settings.readAloud) speechSynthesis?.cancel();
    renderReview();
  });
  if (state.settings.readAloud && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(session.shown ? card.a : card.q));
  }
  $('#showAnswer')?.addEventListener('click', () => {
    session.shown = true;
    renderReview();
  });
  const gradeBtns = [...page.querySelectorAll('[data-grade]')];
  gradeBtns.forEach((b) =>
    b.addEventListener('click', async () => {
      if (b.disabled) return;
      gradeBtns.forEach((btn) => (btn.disabled = true));
      const grade = Number(b.dataset.grade);
      const now = Date.now();
      const next = scheduler().next(migrateCard(card), grade, now);
      buzz(grade >= 3 ? 'ok' : 'no', state.settings.haptics !== false);
      await db.put('flashcards', next);
      await db.put('reviews', { id: uid('rev'), cardId: card.id, conceptId: card.conceptId || null, grade, at: now, interval: next.interval, stability: next.stability ?? null });
      if (card.conceptId || card.topic) recordEvidence(card.conceptId ? { id: card.conceptId, name: card.topic, system: '' } : card.topic, { kind: 'card', grade }).catch(() => {});
      session.queue.shift();
      if (grade === 1) session.queue.push(next); // see it again this session
      else session.done++;
      session.shown = false;
      await updateDueBadge();
      renderReview();
    })
  );
  reviewKeyHandler = (e) => {
    if (!session || e.target?.matches?.('input, textarea, select')) return;
    if (!session.shown && (e.code === 'Space' || e.key === 'Enter')) {
      e.preventDefault();
      $('#showAnswer')?.click();
    } else if (session.shown && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault();
      page.querySelector(`[data-grade="${e.key}"]`)?.click();
    }
  };
  document.addEventListener('keydown', reviewKeyHandler);
}

function recallCell(c) {
  const r = retrievability(migrateCard(c));
  if (r == null) return '<span class="text-body-secondary">new</span>';
  const pct = Math.round(r * 100);
  const cls = pct >= 85 ? 'text-success' : pct >= 70 ? 'text-warning' : 'text-danger';
  return `<span class="${cls}">${pct}%</span>`;
}

/** Gives older cards (and any created before a concept existed) their deck, once. */
async function classifyMissing(cards) {
  const missing = cards.filter((c) => !c.deck);
  if (!missing.length) return;
  for (const c of missing) Object.assign(c, classifyCard(c, c.conceptId ? graph.get(c.conceptId) : graph.find(c.topic || '')));
  await db.putMany('flashcards', missing);
}

/** Shares cards or questions as a link that carries them (no upload). Used by study groups. */
export async function shareItems(kind, title, items) {
  try {
    const url = shareUrl(await encodeShare(packItems(kind, title, items)));
    const n = Math.min(items.length, 120);
    if (navigator.share) await navigator.share({ title: `SmartMedicineLM: ${title}`, text: `${n} ${kind === 'cards' ? 'flashcards' : 'questions'} for you`, url });
    else {
      await navigator.clipboard.writeText(url);
      toast(`Link copied: ${n} ${kind === 'cards' ? 'cards' : 'questions'}. Paste it to your study group.`, 'success', 4000);
    }
  } catch (err) {
    if (err?.name !== 'AbortError') toast('Could not create the share link.', 'danger');
  }
}
