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

export async function renderFlashcards() {
  const page = $('#flashcardsPage');
  if (session) return renderReview();
  const cards = (await db.all('flashcards')).sort((a, b) => a.due - b.due);
  await classifyMissing(cards);
  const due = cards.filter((c) => c.due <= Date.now());
  const groups = groupCards(cards);
  const activeDeck = deckFilter && cards.some((c) => c.deck === deckFilter) ? deckFilter : null;
  const shown = activeDeck ? cards.filter((c) => c.deck === activeDeck) : cards;
  const shownDue = shown.filter((c) => c.due <= Date.now());
  const learned = cards.filter((c) => (c.interval || 0) >= 21).length;
  syncReviewDates(cards).catch(() => {});
  page.innerHTML = `
    <div class="page-head"><div>
      <h2 class="page-title">Flashcards</h2>
      <p class="page-sub">Mechanism cards from your lessons and missed questions, scheduled with ${scheduler().name} so each comes back just before you'd forget it.</p>
    </div>
    <div class="d-flex gap-2 flex-wrap">${shownDue.length ? `<button class="btn btn-primary" id="startReview" type="button"><i class="bi bi-play-fill me-1"></i>Review ${shownDue.length} due${activeDeck ? ' in this deck' : ''}</button>` : ''}
      <button class="btn btn-outline-primary" id="pairsBtn" type="button" title="Cards for the pairs that questions use as distractors for each other"><i class="bi bi-intersect me-1"></i>Look-alike pairs</button></div></div>
    ${forecastCard(cards)}
    <div class="stat-row">
      <div class="stat"><b>${cards.length}</b><span>cards</span></div>
      <div class="stat"><b>${due.length}</b><span>due now</span></div>
      <div class="stat"><b>${learned}</b><span>mature (21+ days)</span></div>
    </div>

    ${
      cards.length
        ? `<div class="deck-wrap">${['basic', 'clinical']
            .filter((cat) => groups[cat].length)
            .map(
              (cat) => `<section class="deck-group"><h3 class="section-title"><i class="bi ${CATEGORIES[cat].icon} me-2"></i>${CATEGORIES[cat].label}</h3>
              <div class="deck-row">${groups[cat]
                .map(
                  (g) => `<button type="button" class="deck ${activeDeck === g.deck ? 'active' : ''}" data-deck="${escapeHtml(g.deck)}">
                    <b>${escapeHtml(g.deck)}</b><span>${g.cards.length} card${g.cards.length === 1 ? '' : 's'}${g.due ? ` · <span class="deck-due">${g.due} due</span>` : ''}</span></button>`
                )
                .join('')}</div></section>`
            )
            .join('')}
            <div class="d-flex gap-2 flex-wrap">${activeDeck ? `<button type="button" class="btn btn-sm btn-light mb-2" data-deck="">Show all decks</button>` : ''}
            <button type="button" class="btn btn-sm btn-outline-primary mb-2" id="shareDeck"><i class="bi bi-share me-1"></i>Share ${activeDeck ? 'this deck' : 'all cards'}</button></div></div>`
        : ''
    }
    ${
      cards.length
        ? `<div class="table-responsive"><table class="table card-table align-middle"><thead><tr><th>Question</th><th class="d-none d-md-table-cell">Deck</th><th class="d-none d-lg-table-cell">Concept</th><th class="d-none d-sm-table-cell" title="Estimated chance you'd recall it right now">Recall now</th><th>Next review</th><th></th></tr></thead><tbody>
        ${shown
          .map(
            (c) => `<tr><td>${escapeHtml(c.q)}</td><td class="d-none d-md-table-cell text-body-secondary">${escapeHtml(c.deck || '')}</td>
          <td class="d-none d-lg-table-cell text-body-secondary">${escapeHtml(c.topic || '')}</td>
          <td class="d-none d-sm-table-cell">${recallCell(c)}</td>
          <td class="text-nowrap">${c.due <= Date.now() ? '<span class="status status-processing">Due</span>' : new Date(c.due).toLocaleDateString()}</td>
          <td><button class="btn btn-icon" data-del-card="${c.id}" aria-label="Delete card"><i class="bi bi-trash"></i></button></td></tr>`
          )
          .join('')}</tbody></table></div>`
        : `<div class="empty-block"><i class="bi bi-stack"></i><p class="mb-1 fw-semibold">No cards yet</p><p class="mb-0">Ask for a lesson from zero; it ends with flashcards you can add here with one tap.</p></div>`
    }`;
  $('#shareDeck')?.addEventListener('click', () => shareItems('cards', activeDeck || 'SmartMedicineLM flashcards', shown));
  page.querySelectorAll('[data-deck]').forEach((b) =>
    b.addEventListener('click', () => {
      deckFilter = b.dataset.deck || null;
      renderFlashcards();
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
    <div class="page-head"><div><h2 class="page-title">Review</h2><p class="page-sub">${session.queue.length} left in this session. Try to answer out loud before revealing.</p></div>
    <div class="d-flex gap-2"><button class="btn btn-light ${state.settings.readAloud ? 'active' : ''}" id="readAloud" type="button" aria-pressed="${Boolean(state.settings.readAloud)}" title="Read cards aloud"><i class="bi bi-volume-up"></i></button><button class="btn btn-light" id="endReview" type="button">End session</button></div></div>
    <div class="review-card">
      <div class="review-face">${card.topic ? `<div class="small text-body-secondary mb-2">${escapeHtml(card.topic)}</div>` : ''}${escapeHtml(card.q)}
        ${session.shown ? `<div class="answer">${escapeHtml(card.a)}</div>` : ''}</div>
      ${
        session.shown
          ? `<div class="grade-row">${GRADES
              .map((g) => `<button class="btn ${g.key === 'again' ? 'btn-outline-danger' : g.key === 'good' ? 'btn-primary' : 'btn-outline-primary'}" data-grade="${g.grade}">${g.label}<small>${scheduler().preview(card, g.grade)}</small></button>`)
              .join('')}</div>`
          : `<button class="btn btn-primary w-100 mt-3" id="showAnswer" type="button">Show answer</button>`
      }
    </div>`;
  $('#endReview').addEventListener('click', () => {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    session = null;
    renderFlashcards();
  });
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
