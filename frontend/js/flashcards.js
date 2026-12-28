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
import { classifyCard, groupCards, CATEGORIES, buildDeckTree, cardBucket } from './card-taxonomy.js';
import { packItems, encodeShare, shareUrl } from './share.js';
import { interleave } from './notebook-pure.js'; // round-robin across decks
import { openPairs } from './pairs.js';

const scheduler = () => getScheduler(state.settings.scheduler);
let session = null;
let viewMode = 'decks'; // 'decks' | 'browse'
let browseNodeKey = null;
let browseTitle = 'All Cards';
let searchQuery = '';
let pageLimit = 50;
let expandedCardId = null;
let ankiOpen = false;
let ankiParsed = null;
let bookOpen = false;
let bookInfo = null;
let bookFile = null;
let bookDocId = null;
let bookJobState = null;
let bookJobUnsub = null;
let reviewKeyHandler = null;
const expandedDecks = new Set();
const RESUME_KEY = 'sm_anki_resume_v1';
const liveMediaUrls = [];

function revokeMediaUrls() {
  while (liveMediaUrls.length) {
    try {
      URL.revokeObjectURL(liveMediaUrls.pop());
    } catch {
      // ignore
    }
  }
}

/** Full-screen tap-to-zoom lightbox for high-resolution tables, diagrams, and textbook pages. */
function openMediaLightbox(url, caption = '') {
  document.querySelector('.anki-lightbox')?.remove();
  const overlay = document.createElement('div');
  overlay.className = 'anki-lightbox';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', caption || 'High-resolution card visual');
  overlay.innerHTML = `
    <div class="anki-lightbox-bar">
      <span class="text-truncate">${escapeHtml(caption || 'Tap image to zoom · swipe to pan wide tables')}</span>
      <button type="button" class="btn btn-sm btn-light" data-lb-close>Close</button>
    </div>
    <div class="anki-lightbox-stage">
      <img src="${url}" alt="${escapeHtml(caption || 'High-resolution visual')}">
    </div>`;
  const img = overlay.querySelector('img');
  const close = () => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  overlay.querySelector('[data-lb-close]')?.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target === overlay.querySelector('.anki-lightbox-stage')) close();
  });
  img?.addEventListener('click', (e) => {
    e.stopPropagation();
    img.classList.toggle('is-zoomed');
  });
  document.body.appendChild(overlay);
}

/** Loads high-res visual Blob(s) from local IndexedDB `files` store onto a card with tap-to-zoom. */
async function mountCardMedia(containerEl, card) {
  if (!containerEl || !card) return;
  const ids = Array.isArray(card.mediaIds) && card.mediaIds.length ? card.mediaIds : card.mediaId ? [card.mediaId] : [];
  if (!ids.length) return;
  containerEl.innerHTML = '';
  for (const id of ids.slice(0, 4)) {
    const rec = await db.get('files', id).catch(() => null);
    if (!rec?.blob) continue;
    const url = URL.createObjectURL(rec.blob);
    liveMediaUrls.push(url);
    const caption = rec.page ? `${rec.bookTitle || card.bookTitle || 'Textbook'} — p. ${rec.page}` : (rec.name || 'Card visual');
    const frame = document.createElement('div');
    frame.className = 'anki-media-frame';
    frame.innerHTML = `
      <img class="anki-media-img" src="${url}" alt="${escapeHtml(caption)}" loading="lazy">
      <div class="anki-media-cap">
        <span><i class="bi bi-image me-1"></i>${escapeHtml(caption)}</span>
        <span><i class="bi bi-zoom-in me-1"></i>Tap to enlarge</span>
      </div>`;
    frame.addEventListener('click', (e) => {
      e.stopPropagation();
      openMediaLightbox(url, caption);
    });
    containerEl.appendChild(frame);
  }
}

function readResumeMap() {
  try {
    return JSON.parse(localStorage.getItem(RESUME_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function saveResumeCard(deckKey, cardId) {
  if (!deckKey) return;
  try {
    const map = readResumeMap();
    if (cardId) map[deckKey] = cardId;
    else delete map[deckKey];
    localStorage.setItem(RESUME_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota / private mode
  }
}

/** Rotates `pool` so the learner resumes on the exact card they were last solving in `deckKey`. */
function buildResumedQueue(pool, deckKey, limit = Infinity) {
  if (!pool.length) return [];
  const lastId = deckKey ? readResumeMap()[deckKey] : null;
  if (lastId) {
    const idx = pool.findIndex((c) => c.id === lastId);
    if (idx > 0) {
      const rotated = pool.slice(idx).concat(pool.slice(0, idx));
      return Number.isFinite(limit) ? rotated.slice(0, limit) : rotated;
    }
  }
  return Number.isFinite(limit) ? pool.slice(0, limit) : pool.slice();
}

function detachReviewKeys() {
  if (reviewKeyHandler) {
    document.removeEventListener('keydown', reviewKeyHandler);
    reviewKeyHandler = null;
  }
}

const RAW_CLOZE_RE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;
const PURE_ID_RE = /^\s*(?:\d{6,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s*$/i;

function renderRawClozeText(rawText) {
  const revealed = [];
  let firstNum = null;
  RAW_CLOZE_RE.lastIndex = 0;
  const front = rawText.replace(RAW_CLOZE_RE, (_, numStr, ans, hint) => {
    const n = Number(numStr);
    if (firstNum === null) firstNum = n;
    if (n === firstNum) {
      if (ans?.trim()) revealed.push(ans.trim());
      return hint?.trim() ? `[${hint.trim()}]` : '[...]';
    }
    return ans || '';
  });
  return { front, revealed };
}

/**
 * Cleans up any legacy already-imported Anki cards that still contain raw `{{c1::...}}`
 * markup or a numeric Note ID (e.g. `1403978462132`) in either Q or A at render time.
 */
function displayQA(card) {
  let q = String(card?.q || '').trim();
  let a = String(card?.a || '').replace(/^\s*\d{6,}\s*\n+/, '').trim();

  // Case 1: legacy ord=0 JAnki card where q is the numeric Note ID and a starts with the Cloze sentence + optional Extra
  RAW_CLOZE_RE.lastIndex = 0;
  if (PURE_ID_RE.test(q) && RAW_CLOZE_RE.test(a)) {
    const parts = a.split(/\n{2,}/);
    const clozePart = parts.shift() || a;
    const extraPart = parts.join('\n\n').trim();
    const { front, revealed } = renderRawClozeText(clozePart);
    q = front;
    const ansHead = revealed.join(' · ');
    a = [ansHead, extraPart].filter(Boolean).join('\n\n') || clozePart.replace(RAW_CLOZE_RE, (_, _n, ans) => ans || '');
    return { q, a };
  }

  // Case 2: legacy ord=1 card where q holds raw {{c1::...}} Cloze markup
  RAW_CLOZE_RE.lastIndex = 0;
  if (RAW_CLOZE_RE.test(q)) {
    const { front, revealed } = renderRawClozeText(q);
    q = front;
    if (revealed.length) {
      const ansHead = revealed.join(' · ');
      a = a && !a.toLowerCase().includes(ansHead.toLowerCase()) ? `${ansHead}\n\n${a}` : (a || ansHead);
    }
  }

  // Case 3: strip any stray {{cN::...}} wrappers left inside the answer text
  RAW_CLOZE_RE.lastIndex = 0;
  if (RAW_CLOZE_RE.test(a)) {
    RAW_CLOZE_RE.lastIndex = 0;
    a = a.replace(RAW_CLOZE_RE, (_, _n, ans) => ans || '');
  }
  return { q, a };
}

/** Highlights Cloze placeholders like [...] or [hint] inside escaped card text. */
function formatCardFace(text) {
  return escapeHtml(text || '')
    .replace(/\[([^\]]{1,60})\]/g, '<span class="anki-cloze-blank">[$1]</span>')
    .replace(/\n/g, '<br>');
}

/** Finds a deck tree node by its unique `key` or `fullPath`. */
function findTreeNode(nodes, target) {
  if (!target) return null;
  for (const n of nodes) {
    if (n.key === target || n.fullPath === target || n.name === target) return n;
    const hit = findTreeNode(n.children, target);
    if (hit) return hit;
  }
  return null;
}

/** Opens SmartMedicineLM Chat to teach this exact flashcard from first principles, linking the chat back to the card. */
async function explainCardInChat(card) {
  if (!card) return;
  const returnToCard = {
    deckKey: session?.deckKey || null,
    deck: session?.deck || card.deck || 'Flashcards',
    cardId: card.id,
  };
  if (session?.deckKey) saveResumeCard(session.deckKey, card.id);
  detachReviewKeys();
  session = null;
  const { q, a } = displayQA(card);
  const { composeAndSend } = await import('./chat.js');
  const prompt = `Explain this flashcard from absolute zero so I truly understand the mechanism and high-yield exam tie-in:\n\nQuestion: ${q}\nAnswer: ${a}${card.deck ? `\nDeck: ${card.deck}` : ''}`;
  composeAndSend(prompt, {
    newChat: true,
    returnToCard,
    onChatCreated: async (chatId) => {
      if (!chatId) return;
      card.chatId = chatId;
      await db.put('flashcards', card).catch(() => {});
    },
  });
}

/** Reopens the saved Chat lesson linked to this flashcard (0 tokens) with the Back to card bar. */
async function openCardChat(card) {
  if (!card?.chatId) return;
  const returnToCard = {
    deckKey: session?.deckKey || null,
    deck: session?.deck || card.deck || 'Flashcards',
    cardId: card.id,
  };
  if (session?.deckKey) saveResumeCard(session.deckKey, card.id);
  detachReviewKeys();
  session = null;
  location.hash = `#/chat/${card.chatId}`;
  await new Promise((r) => setTimeout(r, 0));
  const { openChat } = await import('./chat.js');
  await openChat(card.chatId, { returnToCard });
}

/** Returns directly from Chat to the exact flashcard the learner was studying. */
export async function resumeFromChat({ deckKey = null, deck = null, cardId = null } = {}) {
  location.hash = '#/flashcards';
  await new Promise((r) => setTimeout(r, 0));
  const cards = (await db.all('flashcards')).sort((a, b) => a.due - b.due);
  await classifyMissing(cards);
  const now = Date.now();
  const tree = buildDeckTree(cards, now);
  const node = deckKey && !deckKey.startsWith('__') ? findTreeNode(tree, deckKey) : null;
  let pool = node ? node.cards : cards;
  const duePool = pool.filter((c) => c.due <= now);
  // Ensure the exact card we came from is always at the front even if already scheduled
  let basePool = duePool.length ? duePool : pool;
  if (cardId) {
    saveResumeCard(deckKey || '__all__', cardId);
    if (!basePool.some((c) => c.id === cardId)) {
      const exact = cards.find((c) => c.id === cardId);
      if (exact) basePool = [exact, ...basePool];
    }
  }
  const queue = buildResumedQueue(basePool, deckKey || '__all__');
  if (queue.length) {
    const doneBefore = duePool.length ? pool.length - duePool.length : 0;
    session = {
      queue,
      history: [],
      shown: true,
      done: 0,
      deckTotal: pool.length,
      doneBefore,
      deck: node ? node.name : (deck || 'Flashcards'),
      deckKey: node ? node.key : (deckKey || '__all__'),
    };
    return renderReview();
  }
  await renderFlashcards();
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
  const cards = (await db.all('flashcards')).sort((a, b) => a.due - b.due);
  await classifyMissing(cards);
  const pool = deck ? cards.filter((c) => c.deck === deck || String(c.deck || '').startsWith(`${deck}::`)) : cards;
  const duePool = pool.filter((c) => c.due <= Date.now());
  const queue = (duePool.length ? (deck ? duePool : interleave(duePool)) : pool).slice(0, 50);
  if (queue.length) {
    session = { queue, shown: false, done: 0, deck: deck || null, deckKey: null };
    return renderReview();
  }
  await renderFlashcards();
}

/** Compact single-row Memory Forecast strip so decks stay immediately visible above the fold. */
function forecastCard(cards) {
  const f = memoryForecast(cards, { days: 3 });
  if (!f.due) return '';
  const n = Math.min(20, f.fading.length);
  const mins = Math.max(2, Math.round(n * 0.25));
  return `<div class="anki-forecast-bar">
    <div class="anki-forecast-txt"><i class="bi bi-cloud-haze2 me-1"></i><strong>${f.due} fading</strong>${f.decks[0] ? ` · ${escapeHtml(f.decks[0])}` : ''}</div>
    <button class="btn btn-sm btn-primary" id="reviewFading" type="button"><i class="bi bi-lightning-charge me-1"></i>Review ${n} (${mins}m)</button>
  </div>`;
}

function ankiImportPanelHtml() {
  if (!ankiOpen) return '';
  const parsed = ankiParsed;
  return `
    <section class="anki-panel" aria-label="Import Anki deck">
      <div class="anki-panel-head">
        <div>
          <h3 class="anki-panel-title"><i class="bi bi-box-arrow-in-down me-1"></i>Import Anki Deck (.apkg / .colpkg / .txt)</h3>
          <p class="anki-panel-sub">100% local in your browser — zero server upload delay, supports AnKing/Zanki/UWorld decks, Cloze deletions &amp; nested subdecks.</p>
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
                    (d) => `<label class="anki-subdeck-item">
                      <input type="checkbox" class="form-check-input" data-anki-deck="${escapeHtml(d.name)}" checked>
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

function formatLogTime(ts) {
  try {
    return new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function renderBookJobLogEntries(logs = []) {
  if (!logs.length) return '<div class="book-log-line is-info">Waiting for first page…</div>';
  return logs
    .slice(-80)
    .map((entry) => {
      const lvl = entry.level || 'info';
      const icon = lvl === 'ok' ? '✓' : lvl === 'warn' ? '⏸' : lvl === 'error' ? '!' : '•';
      return `<div class="book-log-line is-${escapeHtml(lvl)}"><span class="book-log-ts">${escapeHtml(formatLogTime(entry.ts))}</span><span class="book-log-ico">${icon}</span><span>${escapeHtml(entry.text || '')}</span></div>`;
    })
    .join('');
}

function bookJobCardHtml(job) {
  if (!job) return '';
  const total = Math.max(1, Number(job.totalPages) || 1);
  const done = Math.min(total, Number(job.pagesDone ?? job.completedPages?.length ?? 0));
  const pct = Math.min(100, Math.round((done / total) * 100));
  const isRunning = job.status === 'running';
  const isPaused = job.status === 'paused';
  const isDone = job.status === 'done';
  const badgeText = isRunning
    ? (job.mode === 'ai' ? 'Running · 5× fast AI' : 'Running · Offline')
    : isPaused
      ? 'Paused'
      : 'Complete';
  const badgeCls = isRunning ? 'is-running' : isPaused ? 'is-paused' : 'is-done';
  const speedText = isRunning && job.pagesPerMin ? ` · ~${job.pagesPerMin} pp/min (~${job.etaMin}m left)` : '';

  return `
    <section class="anki-panel book-job-card" id="bookJobCard" aria-label="Book conversion progress">
      <div class="book-job-head">
        <div class="min-w-0">
          <div class="d-flex align-items-center gap-2 flex-wrap">
            <strong class="text-truncate">${escapeHtml(job.bookTitle || 'Book Conversion')}</strong>
            <span class="book-job-badge ${badgeCls}" id="bookJobBadge">${badgeText}</span>
          </div>
          <div class="small text-body-secondary mt-1" id="bookJobStats">
            ${done.toLocaleString()} / ${total.toLocaleString()} pages (${pct}%)${speedText} · <strong>${(job.cardsAdded || 0).toLocaleString()}</strong> cards${job.topicsCovered ? ` · <strong>${job.topicsCovered.toLocaleString()}</strong> topics` : ''} · <strong>${(job.visualsCaptured || 0).toLocaleString()}</strong> visuals
          </div>
        </div>
        <div class="d-flex gap-2 flex-wrap align-items-center" id="bookJobActions">
          ${isRunning ? `<button type="button" class="btn btn-sm btn-outline-danger" id="bookJobStopBtn"><i class="bi bi-stop-circle me-1"></i>Stop</button>` : ''}
          ${isPaused ? `<button type="button" class="btn btn-sm btn-primary" id="bookJobContinueBtn"><i class="bi bi-play-fill me-1"></i>Continue</button><button type="button" class="btn btn-sm btn-outline-secondary" id="bookJobDiscardBtn">Clear</button>` : ''}
          ${isDone ? `<button type="button" class="btn btn-sm btn-outline-secondary" id="bookJobDiscardBtn">Dismiss</button>` : ''}
        </div>
      </div>
      <div class="anki-prog-track mt-2" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Book conversion progress">
        <div class="anki-prog-fill" id="bookJobProgFill" style="width:${pct}%"></div>
      </div>
      <div class="small mt-1 text-body-secondary" id="bookJobMsg">${escapeHtml(job.message || '')}</div>
      <input type="file" id="bookReattachInput" accept=".pdf,application/pdf" hidden>
      <div class="book-log-wrap">
        <div class="book-log-head">
          <span><i class="bi bi-terminal me-1"></i>Conversion Log</span>
          <span class="small text-body-secondary" id="bookLogCount">${(job.logs || []).length} events</span>
        </div>
        <div class="book-log-box" id="bookJobLog" aria-live="polite">${renderBookJobLogEntries(job.logs)}</div>
      </div>
    </section>`;
}

/** Updates the live job card DOM in-place without re-rendering the entire Flashcards page. */
function updateBookJobCardDom(job) {
  bookJobState = job ? { ...job } : null;
  const card = $('#bookJobCard');
  if (!job) {
    if (card && !session && viewMode === 'decks') renderFlashcards();
    return;
  }
  if (!card) {
    if (!session && viewMode === 'decks') renderFlashcards();
    return;
  }
  const total = Math.max(1, Number(job.totalPages) || 1);
  const done = Math.min(total, Number(job.pagesDone ?? job.completedPages?.length ?? 0));
  const pct = Math.min(100, Math.round((done / total) * 100));
  const fill = $('#bookJobProgFill');
  if (fill) fill.style.width = `${pct}%`;
  const stats = $('#bookJobStats');
  if (stats) {
    const speedText = job.status === 'running' && job.pagesPerMin ? ` · ~${job.pagesPerMin} pp/min (~${job.etaMin}m left)` : '';
    stats.innerHTML = `${done.toLocaleString()} / ${total.toLocaleString()} pages (${pct}%)${speedText} · <strong>${(job.cardsAdded || 0).toLocaleString()}</strong> cards${job.topicsCovered ? ` · <strong>${job.topicsCovered.toLocaleString()}</strong> topics` : ''} · <strong>${(job.visualsCaptured || 0).toLocaleString()}</strong> visuals`;
  }
  const msg = $('#bookJobMsg');
  if (msg) msg.textContent = job.message || '';
  const logCount = $('#bookLogCount');
  if (logCount) logCount.textContent = `${(job.logs || []).length} events`;
  const logBox = $('#bookJobLog');
  if (logBox) {
    logBox.innerHTML = renderBookJobLogEntries(job.logs);
    logBox.scrollTop = logBox.scrollHeight;
  }
  // If status transitioned (e.g. running -> paused or running -> done), re-render to swap Stop/Continue buttons & refresh deck counts
  const curBadge = $('#bookJobBadge')?.textContent || '';
  const wantRunning = job.status === 'running';
  const wasRunning = curBadge.startsWith('Running');
  if (wantRunning !== wasRunning && !session && viewMode === 'decks') {
    updateDueBadge().catch(() => {});
    renderFlashcards();
  }
}

function bookToAnkiPanelHtml(libraryPdfs = []) {
  if (!bookOpen) return '';
  const info = bookInfo;
  const isRunning = bookJobState?.status === 'running';
  return `
    <section class="anki-panel" aria-label="Convert medical book PDF to Anki flashcards">
      <div class="anki-panel-head">
        <div>
          <h3 class="anki-panel-title"><i class="bi bi-journal-arrow-up me-1"></i>Book → Anki Studio (600 MB+ / 1 GB+ PDF Ready)</h3>
          <p class="anki-panel-sub">Streams huge textbooks 100% locally in your browser (zero upload limit), runs 3× parallel Deep AI synthesis, preserves high-res diagrams/tables &amp; adds them straight to Flashcards.</p>
        </div>
        <button type="button" class="btn btn-icon" id="bookCloseBtn" aria-label="Close Book to Anki"><i class="bi bi-x-lg"></i></button>
      </div>
      <div class="anki-drop" id="bookDropZone">
        <input type="file" id="bookFileInput" accept=".pdf,application/pdf" hidden>
        <i class="bi bi-file-earmark-pdf anki-drop-ico"></i>
        <div><strong>Drop any textbook PDF (even 600 MB+)</strong> or <button type="button" class="btn btn-sm btn-primary ms-1" id="bookPickBtn">Choose PDF</button></div>
        <small class="text-body-secondary">Reads 1 MB byte-range chunks locally — never runs out of memory or hits upload caps.</small>
      </div>
      ${
        libraryPdfs.length
          ? `<div class="book-lib-row">
              <span class="small text-body-secondary align-self-center">Or pick from your Library:</span>
              ${libraryPdfs
                .slice(0, 6)
                .map((d) => {
                  const label = d.title || d.fileName || d.name || 'PDF Book';
                  return `<button type="button" class="book-lib-chip" data-book-lib="${escapeHtml(d.id)}" title="${escapeHtml(label)}"><i class="bi bi-book me-1"></i><span>${escapeHtml(label)}</span></button>`;
                })
                .join('')}
            </div>`
          : ''
      }
      <div class="anki-status" id="bookStatus" hidden></div>
      ${
        info
          ? `<div class="anki-preview">
              <div class="anki-preview-head">
                <div><strong>${escapeHtml(info.bookTitle)}</strong> · ${info.numPages.toLocaleString()} pages (${info.sizeMb} MB) · ${info.chapters.length} chapter${info.chapters.length === 1 ? '' : 's'}</div>
                <div class="d-flex gap-2">
                  <button type="button" class="btn btn-sm btn-light" id="bookSelAll">Select all</button>
                  <button type="button" class="btn btn-sm btn-light" id="bookSelNone">Clear</button>
                </div>
              </div>
              <div class="anki-subdeck-list" id="bookChapters">
                ${info.chapters
                  .map(
                    (ch, idx) => `<label class="anki-subdeck-item">
                      <input type="checkbox" class="form-check-input" data-book-ch="${escapeHtml(ch.id)}" ${idx === 0 || info.chapters.length <= 5 ? 'checked' : ''}>
                      <span class="anki-subdeck-name">${escapeHtml(ch.title)}</span>
                      <span class="anki-subdeck-count">pp. ${ch.startPage}–${ch.endPage}</span>
                    </label>`,
                  )
                  .join('')}
              </div>
              <div class="book-mode-row">
                <label class="form-check small mb-0">
                  <input type="radio" class="form-check-input" name="bookSynthMode" value="ai" checked>
                  <span><strong>Deep SmartMedicineLM AI (3× parallel)</strong> · zero-skip sweep + Cloze + First-Principles WHY</span>
                </label>
                <label class="form-check small mb-0">
                  <input type="radio" class="form-check-input" name="bookSynthMode" value="offline">
                  <span><strong>Instant Offline</strong> (0 tokens, fastest rule-based extraction)</span>
                </label>
              </div>
              <div class="anki-preview-foot">
                <label class="form-check small mb-0">
                  <input type="checkbox" class="form-check-input" id="bookKeepVisuals" checked>
                  <span>Preserve high-res diagrams, tables &amp; images (+ Visual Review deck)</span>
                </label>
                <div class="d-flex gap-2">
                  <button type="button" class="btn btn-primary btn-sm" id="bookConvertBtn" ${isRunning ? 'disabled' : ''}><i class="bi bi-magic me-1"></i>Convert to Anki</button>
                </div>
              </div>
            </div>`
          : ''
      }
    </section>`;
}

/** Renders recursive AnkiDroid-style collapsible tree rows. */
function renderTreeRows(nodes, depth = 0) {
  return nodes
    .map((n) => {
      const hasKids = n.children.length > 0;
      const isOpen = hasKids && expandedDecks.has(n.key);
      const padLeft = 10 + depth * 18;
      return `
        <div class="anki-tree-row ${depth > 0 ? 'is-sub' : ''}" style="padding-left:${padLeft}px">
          ${
            hasKids
              ? `<button type="button" class="anki-tree-toggle" data-tree-toggle="${escapeHtml(n.key)}" aria-expanded="${isOpen}" aria-label="${isOpen ? 'Collapse' : 'Expand'} ${escapeHtml(n.name)}"><i class="bi ${isOpen ? 'bi-chevron-down' : 'bi-chevron-right'}"></i></button>`
              : `<span class="anki-tree-spacer" aria-hidden="true"></span>`
          }
          <button type="button" class="anki-tree-main" data-tree-study="${escapeHtml(n.key)}">
            <span class="anki-tree-name">${escapeHtml(n.name)}</span>
            <span class="anki-counts" title="New · Learning · Due review">
              <span class="ac-new ${n.newCount ? '' : 'is-zero'}">${n.newCount}</span>
              <span class="ac-learn ${n.learnCount ? '' : 'is-zero'}">${n.learnCount}</span>
              <span class="ac-rev ${n.reviewCount ? '' : 'is-zero'}">${n.reviewCount}</span>
            </span>
          </button>
          <button type="button" class="anki-tree-browse" data-tree-browse="${escapeHtml(n.key)}" title="Browse &amp; read cards in ${escapeHtml(n.name)}" aria-label="Browse cards in ${escapeHtml(n.name)}"><i class="bi bi-card-list"></i></button>
        </div>
        ${isOpen ? renderTreeRows(n.children, depth + 1) : ''}`;
    })
    .join('');
}

export async function renderFlashcards() {
  const page = $('#flashcardsPage');
  if (session) return renderReview();
  detachReviewKeys();
  revokeMediaUrls();

  // Reattach to any running/paused Book-to-Anki job (and auto-resume after a browser refresh!)
  let hasSavedJob = Boolean(bookJobState);
  try {
    if (!hasSavedJob && localStorage.getItem('sm_book_anki_job_v1')) hasSavedJob = true;
  } catch { /* ignore */ }
  if (hasSavedJob) {
    const mod = await import('./book-to-anki.js');
    if (!bookJobUnsub) bookJobUnsub = mod.subscribeBookJob(updateBookJobCardDom);
    bookJobState = mod.getActiveBookJob();
    if (bookJobState?.status === 'running') {
      mod.autoResumeBookJobIfNeeded(async (res) => {
        await updateDueBadge();
        if (!res.aborted) {
          toast(`Book conversion complete: ${res.cardsAdded.toLocaleString()} cards & ${res.visualsCaptured.toLocaleString()} visuals!`, 'success', 4500);
        }
        if (!session && viewMode === 'decks') renderFlashcards();
      }).catch(() => {});
    }
  }

  const cards = (await db.all('flashcards')).sort((a, b) => a.due - b.due);
  await classifyMissing(cards);
  const now = Date.now();
  const due = cards.filter((c) => c.due <= now);
  const tree = buildDeckTree(cards, now);
  syncReviewDates(cards).catch(() => {});

  if (viewMode === 'browse') {
    return renderBrowseView(page, cards, tree);
  }

  const libraryPdfs = bookOpen
    ? (await db.all('documents').catch(() => [])).filter((d) => d.fileType === 'pdf' || /\.pdf$/i.test(d.name || ''))
    : [];

  page.innerHTML = `
    <div class="anki-top-bar">
      <div class="anki-top-main">
        <h2 class="anki-top-title">Flashcards</h2>
        <div class="anki-top-sub">${due.length.toLocaleString()} card${due.length === 1 ? '' : 's'} due · ${cards.length.toLocaleString()} total</div>
      </div>
      <div class="anki-top-actions">
        <button type="button" class="anki-icon-btn" id="openBrowseAll" title="Search &amp; browse all cards" aria-label="Search and browse all cards"><i class="bi bi-search"></i></button>
        <button type="button" class="btn btn-sm btn-outline-primary" id="openBookAnkiBtn"><i class="bi bi-journal-arrow-up me-1"></i>Book → Anki</button>
        <button type="button" class="btn btn-sm btn-outline-primary" id="importAnkiBtn"><i class="bi bi-box-arrow-in-down me-1"></i>Import Anki (.apkg)</button>
        <button type="button" class="anki-icon-btn" id="pairsBtn" title="Look-alike pairs" aria-label="Look-alike pairs"><i class="bi bi-intersect"></i></button>
      </div>
    </div>
    ${bookJobCardHtml(bookJobState)}
    ${bookToAnkiPanelHtml(libraryPdfs)}
    ${ankiImportPanelHtml()}
    ${forecastCard(cards)}
    ${
      cards.length
        ? `<div class="anki-tree-card">
            <div class="anki-tree-header">
              <span>Deck <small class="text-body-secondary">(tap deck to solve · <i class="bi bi-card-list"></i> to read)</small></span>
              <span class="anki-counts-head"><span class="ac-new">New</span><span class="ac-learn">Learn</span><span class="ac-rev">Due</span></span>
            </div>
            <div class="anki-tree-list">${renderTreeRows(tree, 0)}</div>
          </div>
          ${due.length ? `<div class="anki-home-foot"><button class="btn btn-primary btn-sm" id="startReview" type="button"><i class="bi bi-play-fill me-1"></i>Review all due (${Math.min(50, due.length)})</button></div>` : ''}`
        : `<div class="empty-block"><i class="bi bi-stack"></i><p class="mb-1 fw-semibold">No decks yet</p><p class="mb-2">Convert a textbook PDF (even 600 MB+) into Anki decks, or import existing <code>.apkg</code> decks directly.</p><div class="d-flex gap-2 justify-content-center flex-wrap"><button type="button" class="btn btn-primary btn-sm" id="emptyBookAnki"><i class="bi bi-journal-arrow-up me-1"></i>Book → Anki (PDF)</button><button type="button" class="btn btn-outline-primary btn-sm" id="emptyImportAnki"><i class="bi bi-box-arrow-in-down me-1"></i>Import .apkg</button></div></div>`
    }`;

  wireAnkiImportPanel(page);
  wireBookToAnkiPanel(page, libraryPdfs);

  $('#openBrowseAll')?.addEventListener('click', () => {
    viewMode = 'browse';
    browseNodeKey = null;
    browseTitle = 'All Cards';
    searchQuery = '';
    pageLimit = 50;
    expandedCardId = null;
    renderFlashcards();
  });
  $('#pairsBtn')?.addEventListener('click', () => openPairs({ onAdded: () => renderFlashcards() }));
  $('#reviewFading')?.addEventListener('click', () => {
    session = { queue: memoryForecast(cards, { days: 3 }).fading.slice(0, 20), shown: false, done: 0, deck: 'Fading cards', deckKey: null, fading: true };
    renderReview();
  });
  $('#startReview')?.addEventListener('click', () => {
    const deckKey = '__all__';
    session = { queue: buildResumedQueue(interleave(due), deckKey), history: [], shown: false, done: 0, deckTotal: cards.length, doneBefore: cards.length - due.length, deck: 'All Decks', deckKey };
    renderReview();
  });

  // Expand / collapse nested subdecks (AnkiDroid chevron)
  page.querySelectorAll('[data-tree-toggle]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const k = btn.dataset.treeToggle;
      if (expandedDecks.has(k)) expandedDecks.delete(k);
      else expandedDecks.add(k);
      renderFlashcards();
    }),
  );

  // Tap any deck row -> immediately launch focused Study / Solve view, resuming right where you left off!
  page.querySelectorAll('[data-tree-study]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const node = findTreeNode(tree, btn.dataset.treeStudy);
      if (!node || !node.cards.length) return;
      const dueInNode = node.cards.filter((c) => c.due <= Date.now());
      const pool = dueInNode.length ? dueInNode : node.cards;
      const doneBefore = dueInNode.length ? node.cards.length - dueInNode.length : 0;
      session = { queue: buildResumedQueue(pool, node.key), history: [], shown: false, done: 0, deckTotal: node.cards.length, doneBefore, deck: node.name, deckKey: node.key };
      renderReview();
    }),
  );

  // Tap Browse icon on any deck -> open dedicated Read / Search view for that deck
  page.querySelectorAll('[data-tree-browse]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const node = findTreeNode(tree, btn.dataset.treeBrowse);
      if (!node) return;
      viewMode = 'browse';
      browseNodeKey = node.key;
      browseTitle = node.fullPath;
      searchQuery = '';
      pageLimit = 50;
      expandedCardId = null;
      renderFlashcards();
    }),
  );
}

/** Dedicated Browse / Read & Search view — keeps the Decks home screen clean and never dumps cards below decks. */
function renderBrowseView(page, allCards, tree) {
  const node = browseNodeKey ? findTreeNode(tree, browseNodeKey) : null;
  let shown = node ? node.cards : allCards;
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
  const visibleCards = shown.slice(0, pageLimit);
  page.innerHTML = `
    <div class="anki-top-bar">
      <div class="d-flex align-items-center gap-2 min-w-0">
        <button type="button" class="anki-icon-btn" id="browseBackBtn" title="Back to Decks" aria-label="Back to Decks"><i class="bi bi-arrow-left"></i></button>
        <div class="min-w-0">
          <h2 class="anki-top-title text-truncate">${escapeHtml(node ? node.name : browseTitle)}</h2>
          <div class="anki-top-sub">${shown.length.toLocaleString()} card${shown.length === 1 ? '' : 's'} · tap any card to read answer</div>
        </div>
      </div>
      <div class="anki-top-actions">
        ${shown.length ? `<button type="button" class="btn btn-sm btn-primary" id="browseSolveBtn"><i class="bi bi-play-fill me-1"></i>Solve</button>` : ''}
        <button type="button" class="anki-icon-btn" id="shareDeck" title="Share cards" aria-label="Share cards"><i class="bi bi-share"></i></button>
        ${node ? `<button type="button" class="anki-icon-btn text-danger" id="deleteDeckBtn" title="Delete deck" aria-label="Delete deck"><i class="bi bi-trash"></i></button>` : ''}
      </div>
    </div>
    <div class="mb-2">
      <input type="search" class="form-control form-control-sm" id="cardSearchInput" placeholder="Search questions, answers, clozes, or tags…" value="${escapeHtml(searchQuery)}" aria-label="Search flashcards">
    </div>
    ${
      visibleCards.length
        ? `<div class="anki-browse-list">
            ${visibleCards
              .map((c) => {
                const isOpen = expandedCardId === c.id;
                const clean = displayQA(c);
                const preview = String(clean.q || '').replace(/\s+/g, ' ').trim();
                return `<div class="anki-browse-item ${isOpen ? 'is-open' : ''}" data-toggle-card="${c.id}">
                  <div class="anki-browse-head">
                    <div class="anki-browse-q">${c.source === 'anki' ? '<span class="anki-badge">Anki</span> ' : ''}${isOpen ? formatCardFace(clean.q) : escapeHtml(preview.length > 140 ? `${preview.slice(0, 140)}…` : preview)}</div>
                    <div class="anki-browse-meta">
                      ${c.due <= Date.now() ? '<span class="status status-processing">Due</span>' : `<span class="small text-body-secondary">${new Date(c.due).toLocaleDateString()}</span>`}
                      <button class="btn btn-icon" data-del-card="${c.id}" aria-label="Delete card"><i class="bi bi-trash"></i></button>
                    </div>
                  </div>
                  ${
                    isOpen
                      ? `<div class="card-read-drawer">
                          <div class="card-read-ans">${formatCardFace(clean.a)}</div>
                          ${c.mediaId || (Array.isArray(c.mediaIds) && c.mediaIds.length) ? `<div class="anki-card-media" data-card-media="${c.id}"></div>` : ''}
                          ${Array.isArray(c.tags) && c.tags.length ? `<div class="card-tags">${c.tags.slice(0, 6).map((t) => `<span class="card-tag">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
                          <div class="mt-2 d-flex gap-2 flex-wrap">
                            ${c.chatId ? `<button type="button" class="btn btn-sm btn-primary" data-open-chat="${c.id}"><i class="bi bi-chat-left-text me-1"></i>Open saved chat</button>` : ''}
                            <button type="button" class="btn btn-sm btn-outline-primary" data-explain-card="${c.id}"><i class="bi bi-stars me-1"></i>${c.chatId ? 'Ask again in Chat' : 'Teach me this card in Chat'}</button>
                          </div>
                        </div>`
                      : ''
                  }
                </div>`;
              })
              .join('')}
          </div>
          ${shown.length > visibleCards.length ? `<div class="text-center my-2"><button type="button" class="btn btn-sm btn-outline-primary" id="showMoreCards">Show 50 more (${(shown.length - visibleCards.length).toLocaleString()} remaining)</button></div>` : ''}`
        : `<div class="empty-block"><i class="bi bi-search"></i><p class="mb-0">No cards match your search.</p></div>`
    }`;

  $('#browseBackBtn')?.addEventListener('click', () => {
    viewMode = 'decks';
    browseNodeKey = null;
    searchQuery = '';
    renderFlashcards();
  });
  $('#browseSolveBtn')?.addEventListener('click', () => {
    const duePool = shown.filter((c) => c.due <= Date.now());
    const pool = duePool.length ? duePool : shown;
    const deckKey = browseNodeKey || '__search__';
    const doneBefore = duePool.length ? shown.length - duePool.length : 0;
    session = { queue: buildResumedQueue(pool, deckKey), history: [], shown: false, done: 0, deckTotal: shown.length, doneBefore, deck: node ? node.name : 'Search Results', deckKey };
    renderReview();
  });
  $('#shareDeck')?.addEventListener('click', () => shareItems('cards', node ? node.fullPath : 'SmartMedicineLM flashcards', shown.slice(0, 200)));
  $('#deleteDeckBtn')?.addEventListener('click', async () => {
    if (!node) return;
    if (!(await confirmDialog(`Delete "${node.fullPath}"?`, `This removes all ${node.cards.length.toLocaleString()} cards in this deck and its subdecks.`))) return;
    await db.delMany('flashcards', node.cards.map((c) => c.id));
    viewMode = 'decks';
    browseNodeKey = null;
    await updateDueBadge();
    toast(`Deleted "${node.name}".`);
    renderFlashcards();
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
  page.querySelectorAll('[data-toggle-card]').forEach((row) =>
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const id = row.dataset.toggleCard;
      expandedCardId = expandedCardId === id ? null : id;
      renderFlashcards();
    }),
  );
  page.querySelectorAll('[data-open-chat]').forEach((b) =>
    b.addEventListener('click', () => {
      const card = allCards.find((c) => c.id === b.dataset.openChat);
      openCardChat(card);
    }),
  );
  page.querySelectorAll('[data-explain-card]').forEach((b) =>
    b.addEventListener('click', () => {
      const card = allCards.find((c) => c.id === b.dataset.explainCard);
      explainCardInChat(card);
    }),
  );
  page.querySelectorAll('[data-del-card]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!(await confirmDialog('Delete card?', 'This card and its review history will be removed.'))) return;
      await db.del('flashcards', b.dataset.delCard);
      await updateDueBadge();
      renderFlashcards();
    }),
  );
  page.querySelectorAll('[data-card-media]').forEach((el) => {
    const card = allCards.find((c) => c.id === el.dataset.cardMedia);
    if (card) mountCardMedia(el, card);
  });
}

function wireAnkiImportPanel(page) {
  const openAnki = () => {
    ankiOpen = !ankiOpen;
    if (ankiOpen) bookOpen = false;
    if (!ankiOpen) ankiParsed = null;
    renderFlashcards();
  };
  $('#importAnkiBtn')?.addEventListener('click', openAnki);
  $('#emptyImportAnki')?.addEventListener('click', () => { ankiOpen = true; bookOpen = false; renderFlashcards(); });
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
      statusEl.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span><span>Saving cards &amp; visuals to your library…</span>`;
    }
    try {
      const { importAnkiCards } = await import('./anki-import.js');
      const res = await importAnkiCards(ankiParsed.cards, {
        selectedDecks,
        preserveProgress,
        mediaContext: ankiParsed.mediaContext || null,
        onProgress: (done, total, phase = 'cards') => {
          if (!statusEl) return;
          const label = phase === 'images' ? 'high-res visuals' : 'cards';
          statusEl.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span><span>Saving ${done.toLocaleString()} / ${total.toLocaleString()} ${label}…</span>`;
        },
      });
      await updateDueBadge();
      ankiOpen = false;
      ankiParsed = null;
      viewMode = 'decks';
      const imgNote = res.imagesSaved ? ` + ${res.imagesSaved.toLocaleString()} high-res visuals` : '';
      toast(`Imported ${res.added.toLocaleString()} Anki card${res.added === 1 ? '' : 's'}${imgNote}${res.skipped ? ` (${res.skipped.toLocaleString()} duplicates skipped)` : ''}!`, 'success', 3600);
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
}

function wireBookToAnkiPanel(page, libraryPdfs = []) {
  const onJobFinished = async (res) => {
    await updateDueBadge();
    if (!res.aborted) {
      const topicSummary = res.topicsCovered ? ` across ${res.topicsCovered.toLocaleString()} topics` : '';
      toast(`Added ${res.cardsAdded.toLocaleString()} cards${topicSummary} & ${res.visualsCaptured.toLocaleString()} high-res visuals from ${res.pagesDone.toLocaleString()} pages!`, 'success', 4500);
    }
    if (!session && viewMode === 'decks') renderFlashcards();
  };

  // Wire live job card controls (Stop / Continue / Clear / Re-attach PDF after refresh)
  $('#bookJobStopBtn')?.addEventListener('click', async () => {
    const { stopBookJob } = await import('./book-to-anki.js');
    stopBookJob();
    toast('Conversion paused — all saved cards & progress kept. Click Continue anytime.', 'info', 3000);
  });
  const resumeWithOptionalFile = async (file = null) => {
    const mod = await import('./book-to-anki.js');
    if (!bookJobUnsub) bookJobUnsub = mod.subscribeBookJob(updateBookJobCardDom);
    try {
      bookJobState = await mod.startOrResumeBookJob({ file, resume: true, onComplete: onJobFinished });
      renderFlashcards();
    } catch (err) {
      if (err?.message === 'NEED_PDF_REATTACH') {
        toast('Select your PDF once to continue right from where it paused.', 'info', 3500);
        $('#bookReattachInput')?.click();
      } else {
        toast(err?.message || 'Could not continue conversion.', 'warning', 3200);
      }
    }
  };
  $('#bookJobContinueBtn')?.addEventListener('click', () => resumeWithOptionalFile(null));
  $('#bookReattachInput')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (f) resumeWithOptionalFile(f);
  });
  $('#bookJobDiscardBtn')?.addEventListener('click', async () => {
    const { discardBookJob } = await import('./book-to-anki.js');
    await discardBookJob();
    bookJobState = null;
    renderFlashcards();
  });
  const logBox = $('#bookJobLog');
  if (logBox) logBox.scrollTop = logBox.scrollHeight;

  const toggleBook = () => {
    bookOpen = !bookOpen;
    if (bookOpen) { ankiOpen = false; ankiParsed = null; }
    else { bookInfo?.pdf?.destroy?.().catch(() => {}); bookInfo = null; bookFile = null; bookDocId = null; }
    renderFlashcards();
  };
  $('#openBookAnkiBtn')?.addEventListener('click', toggleBook);
  $('#emptyBookAnki')?.addEventListener('click', () => { bookOpen = true; ankiOpen = false; renderFlashcards(); });
  $('#bookCloseBtn')?.addEventListener('click', () => {
    bookOpen = false;
    bookInfo?.pdf?.destroy?.().catch(() => {});
    bookInfo = null;
    bookFile = null;
    bookDocId = null;
    renderFlashcards();
  });

  const handleBookBlob = async (fileOrBlob, fallbackName = 'Medical Book.pdf', docId = null) => {
    if (!fileOrBlob) return;
    const statusEl = $('#bookStatus');
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.className = 'anki-status';
      statusEl.innerHTML = `<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span><span>Streaming PDF bookmarks locally (zero upload)…</span>`;
    }
    try {
      const { inspectBookPdf } = await import('./book-to-anki.js');
      const file = fileOrBlob.name ? fileOrBlob : new File([fileOrBlob], fallbackName, { type: 'application/pdf' });
      bookInfo?.pdf?.destroy?.().catch(() => {});
      bookInfo = await inspectBookPdf(file);
      bookFile = file;
      bookDocId = docId;
      renderFlashcards();
    } catch (err) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.className = 'anki-status is-error';
        statusEl.innerHTML = `<i class="bi bi-exclamation-triangle me-1"></i>${escapeHtml(err?.message || 'Could not inspect this PDF.')}`;
      }
    }
  };

  const fileInput = $('#bookFileInput');
  const dropZone = $('#bookDropZone');
  $('#bookPickBtn')?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', () => handleBookBlob(fileInput.files?.[0], 'Medical Book.pdf', null));
  dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('is-over'); });
  dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('is-over'));
  dropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('is-over');
    handleBookBlob(e.dataTransfer?.files?.[0], 'Medical Book.pdf', null);
  });

  page.querySelectorAll('[data-book-lib]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const doc = libraryPdfs.find((d) => d.id === btn.dataset.bookLib);
      if (!doc) return;
      const targetId = doc.fileId || doc.id;
      const fileRec = await db.get('files', targetId).catch(() => null);
      if (!fileRec?.blob) {
        toast('Original PDF file is not stored locally on this device — choose it with "Choose PDF" instead.', 'warning', 3600);
        return;
      }
      handleBookBlob(fileRec.blob, doc.title || doc.fileName || doc.name || 'Library Book.pdf', targetId);
    }),
  );

  const updateConvertCount = () => {
    const btn = $('#bookConvertBtn');
    if (!btn || !bookInfo || bookJobState?.status === 'running') return;
    const checkedIds = new Set([...page.querySelectorAll('[data-book-ch]:checked')].map((x) => x.dataset.bookCh));
    const sel = bookInfo.chapters.filter((ch) => checkedIds.has(ch.id));
    const pages = sel.reduce((s, ch) => s + Math.max(0, ch.endPage - ch.startPage + 1), 0);
    btn.disabled = sel.length === 0;
    btn.innerHTML = `<i class="bi bi-magic me-1"></i>Convert ${sel.length} chapter${sel.length === 1 ? '' : 's'} (${pages.toLocaleString()} pp.)`;
  };
  page.querySelectorAll('[data-book-ch]').forEach((cb) => cb.addEventListener('change', updateConvertCount));
  $('#bookSelAll')?.addEventListener('click', () => { page.querySelectorAll('[data-book-ch]').forEach((cb) => (cb.checked = true)); updateConvertCount(); });
  $('#bookSelNone')?.addEventListener('click', () => { page.querySelectorAll('[data-book-ch]').forEach((cb) => (cb.checked = false)); updateConvertCount(); });
  if (bookInfo && bookJobState?.status !== 'running') updateConvertCount();

  $('#bookConvertBtn')?.addEventListener('click', async () => {
    if (!bookInfo || bookJobState?.status === 'running') return;
    const checkedIds = new Set([...page.querySelectorAll('[data-book-ch]:checked')].map((x) => x.dataset.bookCh));
    const chapters = bookInfo.chapters.filter((ch) => checkedIds.has(ch.id));
    if (!chapters.length) return;
    const mode = page.querySelector('input[name="bookSynthMode"]:checked')?.value || 'ai';
    const captureVisuals = Boolean($('#bookKeepVisuals')?.checked);

    try {
      const mod = await import('./book-to-anki.js');
      if (!bookJobUnsub) bookJobUnsub = mod.subscribeBookJob(updateBookJobCardDom);
      bookInfo?.pdf?.destroy?.().catch(() => {});
      const title = bookInfo.bookTitle;
      const fileToRun = bookFile;
      const docIdToRun = bookDocId;
      bookOpen = false;
      bookInfo = null;
      bookJobState = await mod.startOrResumeBookJob({
        file: fileToRun,
        docId: docIdToRun,
        bookTitle: title,
        chapters,
        mode,
        captureVisuals,
        exam: state.settings.exam || 'step1',
        resume: false,
        onComplete: onJobFinished,
      });
      renderFlashcards();
    } catch (err) {
      toast(err?.message || 'Could not start book conversion.', 'danger', 3400);
    }
  });
}

async function renderReview() {
  const page = $('#flashcardsPage');
  detachReviewKeys();
  revokeMediaUrls();
  const card = session.queue[0];
  if (!card) {
    saveResumeCard(session.deckKey, null);
    const n = session.done;
    const fading = session.fading;
    session = null;
    await renderFlashcards();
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

  // Remember exact card so going back and returning resumes right here!
  saveResumeCard(session.deckKey, card.id);
  if (!Array.isArray(session.history)) session.history = [];

  const now = Date.now();
  let qNew = 0, qLearn = 0, qRev = 0;
  for (const item of session.queue) {
    const b = cardBucket(item, now);
    if (b === 'learn') qLearn++;
    else if (b === 'review') qRev++;
    else qNew++;
  }

  const clean = displayQA(card);
  const canPrev = session.history.length > 0;
  const canNext = session.queue.length > 1;
  const deriveOn = Boolean(state.settings.deriveWhy);
  const hasWhy = Boolean(card.why);
  const editingWhy = session.editingWhyId === card.id;
  const showDerivePrompt = !session.shown && (deriveOn || Boolean(card.whyCheck));
  const totalDeck = Math.max(session.deckTotal || 0, (session.doneBefore || 0) + session.done + session.queue.length);
  const totalDone = Math.min(totalDeck, (session.doneBefore || 0) + session.done);
  const pctDone = totalDeck ? Math.round((totalDone / totalDeck) * 100) : 0;

  page.innerHTML = `
    <div class="anki-study-shell">
      <div class="anki-study-top">
        <button class="anki-icon-btn" id="endReview" type="button" title="Back to Decks" aria-label="Back to Decks"><i class="bi bi-arrow-left"></i></button>
        <div class="anki-study-title-wrap">
          <div class="anki-study-title">${escapeHtml(session.deck || card.deck || 'Review')}</div>
          <div class="anki-counts anki-counts-sm" aria-label="Remaining cards in deck">
            <span class="ac-new" title="New cards not yet graded">${qNew} new</span>
            <span class="ac-learn" title="Missed cards coming back soon">${qLearn} learn</span>
            <span class="ac-rev" title="Due review cards">${qRev} due</span>
            <span class="anki-prog-pill" title="Cards completed in this deck">${totalDone}/${totalDeck} done</span>
          </div>
        </div>
        <div class="d-flex gap-1">
          <button class="anki-icon-btn anki-derive-toggle ${deriveOn ? 'active' : ''}" id="deriveModeBtn" type="button" aria-pressed="${deriveOn}" title="Derive WHY mode: test understanding before flipping" aria-label="Toggle Derive WHY mode"><i class="bi bi-lightbulb"></i></button>
          ${session.deckKey && !session.deckKey.startsWith('__') ? `<button class="anki-icon-btn" id="reviewBrowseBtn" type="button" title="Browse &amp; read cards in this deck" aria-label="Browse cards in this deck"><i class="bi bi-card-list"></i></button>` : ''}
          <button class="anki-icon-btn ${state.settings.readAloud ? 'active' : ''}" id="readAloud" type="button" aria-pressed="${Boolean(state.settings.readAloud)}" title="Read cards aloud" aria-label="Read cards aloud"><i class="bi bi-volume-up"></i></button>
        </div>
      </div>
      <div class="anki-prog-track" role="progressbar" aria-valuenow="${pctDone}" aria-valuemin="0" aria-valuemax="100" aria-label="Deck completion progress">
        <div class="anki-prog-fill" style="width:${pctDone}%"></div>
      </div>

      <div class="anki-study-nav">
        <button type="button" class="anki-nav-btn" id="prevCardBtn" ${canPrev ? '' : 'disabled'}><i class="bi bi-chevron-left"></i>Prev</button>
        <span>Swipe card left for next</span>
        <button type="button" class="anki-nav-btn" id="nextCardBtn" ${canNext ? '' : 'disabled'}>Next<i class="bi bi-chevron-right"></i></button>
      </div>

      <div class="anki-study-card" id="ankiStudyCard">
        <div class="anki-study-card-head">
          <span class="anki-study-pill">${card.source === 'anki' ? 'ANKI' : 'CARD'}</span>
          ${card.topic ? `<span class="anki-study-topic">${escapeHtml(card.topic)}</span>` : ''}
        </div>
        <div class="anki-study-q">${formatCardFace(clean.q)}</div>
        ${
          showDerivePrompt
            ? `<div class="anki-derive-prompt"><i class="bi bi-lightbulb-fill me-1"></i><strong>Derive WHY first:</strong> ${escapeHtml(card.whyCheck || 'Before flipping, explain WHY this happens from first principles so you can derive it even if memory slips.')}</div>`
            : ''
        }
        ${
          session.shown
            ? `<div class="anki-study-ans-box">
                <div class="anki-study-ans-head"><i class="bi bi-info-circle-fill me-1"></i>Answer &amp; Explanation</div>
                <div class="anki-study-ans-body">${formatCardFace(clean.a)}</div>
                ${card.mediaId || (Array.isArray(card.mediaIds) && card.mediaIds.length) ? `<div class="anki-card-media" id="reviewCardMedia"></div>` : ''}
                ${
                  hasWhy && !editingWhy
                    ? `<div class="anki-why-box">
                        <div class="anki-why-head">
                          <span><i class="bi bi-lightbulb-fill me-1"></i>WHY — First-Principles Derivation</span>
                          <button type="button" class="btn btn-sm btn-link p-0 text-decoration-none" id="editWhyBtn">Edit</button>
                        </div>
                        ${card.whyChain ? `<div class="anki-why-chain">${escapeHtml(card.whyChain)}</div>` : ''}
                        <div class="anki-why-body">${escapeHtml(card.why)}</div>
                      </div>`
                    : ''
                }
                ${
                  editingWhy
                    ? `<div class="anki-why-edit">
                        <label class="small fw-semibold" for="whyInput">Your first-principles WHY (saved permanently on this card):</label>
                        <textarea class="form-control form-control-sm" id="whyInput" rows="3" placeholder="Explain in 1–2 sentences WHY this answer is true so you can always derive it…">${escapeHtml(card.why || '')}</textarea>
                        <div class="d-flex gap-2">
                          <button type="button" class="btn btn-sm btn-primary" id="saveWhyBtn">Save WHY</button>
                          <button type="button" class="btn btn-sm btn-light" id="cancelWhyBtn">Cancel</button>
                        </div>
                      </div>`
                    : ''
                }
                <div class="mt-3 pt-2 border-top d-flex flex-column gap-2">
                  ${!hasWhy && (card.lapses || 0) >= 1 ? `<div class="anki-why-nudge"><i class="bi bi-exclamation-circle me-1"></i>Missed before — lock in the WHY so you can derive it instead of rote-memorizing.</div>` : ''}
                  <div class="anki-why-actions">
                    ${card.chatId ? `<button type="button" class="btn btn-sm btn-primary" id="openCardChatBtn"><i class="bi bi-chat-left-text me-1"></i>Open saved chat</button>` : ''}
                    ${!hasWhy && !editingWhy ? `<button type="button" class="btn btn-sm btn-outline-warning" id="buildWhyBtn"><i class="bi bi-lightbulb me-1"></i>Lock in WHY (AI)</button><button type="button" class="btn btn-sm btn-light" id="editWhyBtn"><i class="bi bi-pencil me-1"></i>Write my WHY</button>` : ''}
                    <button type="button" class="btn btn-sm btn-outline-primary" id="explainReviewCard"><i class="bi bi-stars me-1"></i>${card.chatId ? 'Ask again in Chat' : 'Teach me this card in Chat'}</button>
                  </div>
                </div>
              </div>`
            : ''
        }
      </div>

      <div class="anki-bottom-bar">
        ${
          session.shown
            ? `<div class="anki-grade-bar">${GRADES
                .map((g) => `<button type="button" class="anki-grade-btn is-${g.key}" data-grade="${g.grade}"><small>${scheduler().preview(card, g.grade)}</small><strong>${g.label}</strong></button>`)
                .join('')}</div>`
            : `<button class="anki-show-btn" id="showAnswer" type="button">Show answer</button>`
        }
      </div>
    </div>`;

  if (session.shown) mountCardMedia($('#reviewCardMedia'), card);

  const goNextCard = () => {
    if (!session || session.queue.length <= 1) return;
    const skipped = session.queue.shift();
    session.history.push(skipped);
    session.queue.push(skipped);
    session.shown = false;
    session.editingWhyId = null;
    renderReview();
  };
  const goPrevCard = () => {
    if (!session || !session.history.length) return;
    const prev = session.history.pop();
    const backIdx = session.queue.lastIndexOf(prev);
    if (backIdx >= 0) session.queue.splice(backIdx, 1);
    session.queue.unshift(prev);
    session.shown = false;
    session.editingWhyId = null;
    renderReview();
  };

  $('#nextCardBtn')?.addEventListener('click', goNextCard);
  $('#prevCardBtn')?.addEventListener('click', goPrevCard);
  $('#deriveModeBtn')?.addEventListener('click', () => {
    saveSettings({ deriveWhy: !state.settings.deriveWhy });
    toast(state.settings.deriveWhy ? 'Derive WHY mode ON — explain the mechanism before flipping.' : 'Derive WHY mode OFF.', 'info', 2200);
    renderReview();
  });
  $('#editWhyBtn')?.addEventListener('click', () => {
    session.editingWhyId = card.id;
    renderReview();
    $('#whyInput')?.focus();
  });
  $('#cancelWhyBtn')?.addEventListener('click', () => {
    session.editingWhyId = null;
    renderReview();
  });
  $('#saveWhyBtn')?.addEventListener('click', async () => {
    const val = String($('#whyInput')?.value || '').trim();
    card.why = val;
    if (!val) { card.whyChain = ''; card.whyCheck = ''; }
    await db.put('flashcards', card);
    session.editingWhyId = null;
    toast(val ? 'Understanding WHY saved to this card!' : 'WHY cleared.', 'success', 2000);
    renderReview();
  });
  $('#buildWhyBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>Building WHY…`;
    try {
      const { generateJson } = await import('./ai-tasks.js');
      const res = await generateJson('cardwhy', { q: clean.q, a: clean.a, deck: card.deck || '', exam: state.settings.exam || 'step1' });
      if (!res?.why) throw new Error('Could not generate a WHY anchor right now.');
      card.why = String(res.why).trim();
      card.whyChain = String(res.chain || '').trim();
      card.whyCheck = String(res.check || '').trim();
      await db.put('flashcards', card);
      toast('Understanding WHY locked onto this card!', 'success', 2200);
      renderReview();
    } catch (err) {
      btn.disabled = false;
      btn.innerHTML = `<i class="bi bi-lightbulb me-1"></i>Lock in WHY (AI)`;
      toast(err?.message || 'Could not build WHY anchor.', 'warning', 2600);
    }
  });

  // Horizontal touch swipe on the study card (left -> Next, right -> Prev), preserving vertical scroll
  const cardEl = $('#ankiStudyCard');
  if (cardEl) {
    let sx = 0, sy = 0, swiping = false;
    cardEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      swiping = true;
    }, { passive: true });
    cardEl.addEventListener('touchmove', (e) => {
      if (!swiping || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - sx;
      const dy = e.touches[0].clientY - sy;
      if (Math.abs(dx) > 18 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        const clamped = Math.max(-72, Math.min(72, dx * 0.45));
        cardEl.style.transform = `translateX(${clamped}px)`;
      }
    }, { passive: true });
    cardEl.addEventListener('touchend', (e) => {
      if (!swiping) return;
      swiping = false;
      cardEl.style.transform = '';
      const tEnd = e.changedTouches?.[0];
      if (!tEnd) return;
      const dx = tEnd.clientX - sx;
      const dy = tEnd.clientY - sy;
      if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0 && canNext) goNextCard();
        else if (dx > 0 && canPrev) goPrevCard();
      }
    }, { passive: true });
  }

  $('#endReview').addEventListener('click', () => {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    saveResumeCard(session?.deckKey, card.id);
    detachReviewKeys();
    session = null;
    renderFlashcards();
  });
  $('#reviewBrowseBtn')?.addEventListener('click', () => {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    saveResumeCard(session?.deckKey, card.id);
    detachReviewKeys();
    browseNodeKey = session.deckKey;
    browseTitle = session.deck || 'Deck';
    session = null;
    viewMode = 'browse';
    renderFlashcards();
  });
  $('#openCardChatBtn')?.addEventListener('click', () => openCardChat(card));
  $('#explainReviewCard')?.addEventListener('click', () => explainCardInChat(card));
  $('#readAloud')?.addEventListener('click', () => {
    saveSettings({ readAloud: !state.settings.readAloud });
    if (!state.settings.readAloud) speechSynthesis?.cancel();
    renderReview();
  });
  if (state.settings.readAloud && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(session.shown ? clean.a : clean.q));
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
      const nowTs = Date.now();
      const next = scheduler().next(migrateCard(card), grade, nowTs);
      buzz(grade >= 3 ? 'ok' : 'no', state.settings.haptics !== false);
      await db.put('flashcards', next);
      await db.put('reviews', { id: uid('rev'), cardId: card.id, conceptId: card.conceptId || null, grade, at: nowTs, interval: next.interval, stability: next.stability ?? null });
      if (card.conceptId || card.topic) recordEvidence(card.conceptId ? { id: card.conceptId, name: card.topic, system: '' } : card.topic, { kind: 'card', grade }).catch(() => {});
      session.queue.shift();
      if (grade === 1) session.queue.push(next); // see it again this session
      else session.done++;
      session.shown = false;
      await updateDueBadge();
      renderReview();
    }),
  );
  reviewKeyHandler = (e) => {
    if (!session || e.target?.matches?.('input, textarea, select')) return;
    if (e.key === 'ArrowRight' && canNext) {
      e.preventDefault();
      goNextCard();
    } else if (e.key === 'ArrowLeft' && canPrev) {
      e.preventDefault();
      goPrevCard();
    } else if (!session.shown && (e.code === 'Space' || e.key === 'Enter')) {
      e.preventDefault();
      $('#showAnswer')?.click();
    } else if (session.shown && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault();
      page.querySelector(`[data-grade="${e.key}"]`)?.click();
    }
  };
  document.addEventListener('keydown', reviewKeyHandler);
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
