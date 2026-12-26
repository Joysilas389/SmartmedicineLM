/*
 * Synapse Pulse: ambient spaced-repetition recall display.
 * Quietly surfaces a sleek, editorial billboard-style reminder card at
 * spaced-repetition intervals — due flashcards, past vignette answers,
 * 4-way Synapse links, and Commit-to-Memory pearls — while strictly
 * staying out of the way whenever the learner is busy studying.
 */
import { state } from './state.js';
import { db } from './store.js';
import { escapeHtml, toast, uid } from './ui.js';
import { swipeToDismiss } from './swipe.js';
import { migrateCard, getScheduler } from './srs.js';
import { updateDueBadge } from './flashcards.js';
import { logMistake, noteAnswer, reasonButtonsHtml, weakTopicsOverTime, wireReasonButtons } from './mistakes.js';
import { parseSolvedQuestion, fromBankQuestion, isDue, gradeRecall, feedbackFor, readQuiz, writeQuiz, whenNext } from './recall-quiz.js';

const SEEN_KEY = 'sm.ambient.seen.v1';
const SNOOZE_KEY = 'sm.ambient.snooze.v1';
const INITIAL_DELAY_MS = 45_000;
const INTERVAL_MS = 180_000; // 3-minute calm rhythm
const CATCH_UP_MS = 90_000; // faster while several recall questions are due, so every question gets covered
const DEFER_RETRY_MS = 20_000;
const VISIBLE_MS = 14_000;
const TYPING_COOLDOWN_MS = 10_000;

const KIND_META = {
  flashcard: { label: 'Flashcard Due', icon: 'bi-stack', tone: 'hema' },
  synapse: { label: 'Synapse Link', icon: 'bi-diagram-3', tone: 'green' },
  quiz: { label: 'Recall question', icon: 'bi-patch-question', tone: 'amber' },
  vignette: { label: 'Vignette Recall', icon: 'bi-clipboard2-pulse', tone: 'amber' },
  pearl: { label: 'Memory Pearl', icon: 'bi-bookmark-star', tone: 'eosin' },
};

function cleanInline(text = '', max = 220) {
  const s = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/==(?:[a-z]:)?([^=]+)==/gi, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^>\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? `${s.slice(0, max - 1).trim()}…` : s;
}

function extractCallout(md = '', tag = 'COMMIT') {
  const re = new RegExp(`>\\s*\\[!${tag}\\][ \\t]*\\n((?:>.*(?:\\n|$)){1,4})`, 'i');
  const m = String(md || '').match(re);
  if (!m) return '';
  return cleanInline(m[1], 210);
}

function extractSynapseLines(md = '') {
  const m = String(md || '').match(/```synapse\s*\n([\s\S]*?)```/i);
  if (!m) return [];
  return m[1]
    .split('\n')
    .map((l) => l.trim().replace(/^[-*•]\s*/, ''))
    .filter(Boolean)
    .map((line) => {
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length < 3) return null;
      return { level: parts[0], clue: cleanInline(parts[1], 110), bridge: cleanInline(parts.slice(2).join(' | '), 180) };
    })
    .filter(Boolean);
}

/**
 * Builds an interleaved pool of ambient recall items from the learner's own
 * flashcards, past lessons (Synapse links, vignette answers, pearls), and questions.
 */
export function buildAmbientPool({ flashcards = [], messages = [], chats = [], questions = [], quizState = {}, now = Date.now() } = {}) {
  const quizItems = [];
  // The learner's own message just before each lesson (the pasted question).
  const askedBefore = new Map();
  const byChat = new Map();
  for (const x of messages) if (x?.chatId) (byChat.get(x.chatId) || byChat.set(x.chatId, []).get(x.chatId)).push(x);
  for (const list of byChat.values()) {
    list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    let lastUser = null;
    for (const x of list) {
      if (x.role === 'user') lastUser = x;
      else if (x.role === 'assistant' && lastUser) askedBefore.set(x.id, lastUser);
    }
  }
  const chatMap = new Map(chats.map((c) => [c.id, c]));
  const dueCards = [];
  const synapseItems = [];
  const vignetteItems = [];
  const pearlItems = [];

  // 1. Due (or soonest) FSRS flashcards
  const sortedCards = [...flashcards]
    .filter((c) => c && c.q && c.a)
    .sort((a, b) => (a.due || 0) - (b.due || 0));
  for (const c of sortedCards.slice(0, 12)) {
    const isDue = (c.due || 0) <= now;
    dueCards.push({
      id: `fc:${c.id}`,
      kind: 'flashcard',
      card: c,
      badge: isDue ? 'Flashcard Due' : 'Quick Recall',
      meta: [c.topic || c.concept, c.system].filter(Boolean).join(' · '),
      prompt: cleanInline(c.q, 180),
      answer: cleanInline(c.a, 240),
      href: '#/flashcards',
      hrefLabel: 'Open deck',
      priority: isDue ? 10 : 5,
    });
  }

  // 2. Past assistant lessons → Synapse links, vignette answers, and pearls
  const recentAi = [...messages]
    .filter((m) => m && m.role === 'assistant' && !m.error && m.mode !== 'offline' && m.content && m.content.length > 120)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 40);

  for (const m of recentAi) {
    const chat = chatMap.get(m.chatId);
    if (chat?.archived) continue;
    const title = cleanInline(chat?.title || m.concept || 'Earlier scenario', 64);
    const meta = [m.concept || title, m.system || chat?.subject].filter(Boolean).slice(0, 2).join(' · ');
    const href = `#/chat/${encodeURIComponent(m.chatId)}?msg=${encodeURIComponent(m.id)}`;

    // Synapse links
    const links = extractSynapseLines(m.content);
    if (links.length) {
      const pick = links[0];
      synapseItems.push({
        id: `syn:${m.id}`,
        kind: 'synapse',
        badge: `Concept link · ${pick.level}`,
        meta,
        prompt: `“${pick.clue}”`,
        answer: pick.bridge,
        revealedByDefault: true,
        href,
        hrefLabel: 'Open scenario',
        priority: 8,
      });
    }

    // A solved exam question comes back to be answered again, on its own spaced schedule.
    const asked = askedBefore.get(m.id);
    // A lesson whose answer an independent check disputed never becomes a recall question.
    const quiz = asked && m.answerCheck?.agree !== false ? parseSolvedQuestion(asked.content, m.content) : null;
    if (quiz) {
      const qid = `rq:${m.id}`;
      if (isDue(quizState[qid], m.createdAt || 0, now)) {
        const topic = (m.conceptName || m.content.match(/^##\s+(.+)$/m)?.[1] || m.concept || title || '').replace(/[*_`]/g, '').slice(0, 90);
        quizItems.push({ id: qid, kind: 'quiz', badge: 'Recall question', meta, prompt: quiz.stem, quiz, topic, href, hrefLabel: 'Open lesson', priority: 10, rec: quizState[qid] || null });
      }
    }

    // Vignette answer callout (a lesson that is not a full exam question)
    const ans = !quiz && (extractCallout(m.content, 'ANSWER') || extractCallout(m.content, 'SYNTHESIS'));
    if (ans) {
      vignetteItems.push({
        id: `vig:${m.id}`,
        kind: 'vignette',
        badge: 'Vignette Recall',
        meta,
        prompt: title,
        answer: ans,
        href,
        hrefLabel: 'Open scenario',
        priority: 7,
      });
    }

    // Commit-to-memory or High-yield pearl
    const pearl = extractCallout(m.content, 'COMMIT') || extractCallout(m.content, 'HIGHYIELD');
    if (pearl) {
      pearlItems.push({
        id: `prl:${m.id}`,
        kind: 'pearl',
        badge: 'Memory Pearl',
        meta,
        prompt: title,
        answer: pearl,
        revealedByDefault: true,
        href,
        hrefLabel: 'Open lesson',
        priority: 6,
      });
    }
  }

  // 3. Bank questions with saved stems + correct options
  for (const q of [...questions].slice(-15).reverse()) {
    if (!q?.stem || !Array.isArray(q.options)) continue;
    const right = q.options.find((o) => o.correct);
    if (!right) continue;
    const bq = fromBankQuestion(q);
    if (bq) {
      const qid = `rq:q:${q.id}`;
      if (isDue(quizState[qid], q.createdAt || q.answeredAt || 0, now)) quizItems.push({ id: qid, kind: 'quiz', badge: 'Recall question', meta: [q.concept, q.system].filter(Boolean).join(' · '), prompt: bq.stem, quiz: bq, topic: q.concept || '', href: '#/questions', hrefLabel: 'Practice bank', priority: 9, rec: quizState[qid] || null });
      continue;
    }
    vignetteItems.push({
      id: `q:${q.id}`,
      kind: 'vignette',
      badge: 'Vignette Recall',
      meta: [q.concept, q.system].filter(Boolean).join(' · '),
      prompt: cleanInline(q.stem, 175),
      answer: `${right.id}. ${right.text}${q.takeaway ? ` — ${cleanInline(q.takeaway, 130)}` : ''}`,
      href: '#/questions',
      hrefLabel: 'Practice bank',
      priority: 6,
    });
  }

  // Interleave buckets so the display rotates cleanly across types
  const buckets = [dueCards, synapseItems, vignetteItems, pearlItems];
  const out = [];
  const maxLen = Math.max(...buckets.map((b) => b.length), 0);
  for (let i = 0; i < maxLen; i++) {
    for (const b of buckets) {
      if (b[i]) out.push(b[i]);
    }
  }
  // Questions whose review is due come first; they are what keeps the answers from fading.
  return [...quizItems, ...out];
}

/**
 * Strict non-interference check: returns true whenever the learner is actively
 * busy typing, streaming, testing, reviewing flashcards, or inside a dialog.
 */
export function isLearnerBusy({
  appState = state,
  doc = typeof document !== 'undefined' ? document : null,
  now = Date.now(),
  lastTypingAt = 0,
  snoozedUntil = 0,
} = {}) {
  if (appState?.settings?.ambientRecall === false) return true;
  if (now < snoozedUntil) return true;
  if (appState?.streaming) return true;
  if (now - lastTypingAt < TYPING_COOLDOWN_MS) return true;
  if (!doc) return false;
  if (doc.visibilityState === 'hidden') return true;
  if (doc.documentElement?.classList?.contains('auth-pending') || doc.getElementById?.('authScreen')) return true;

  const active = doc.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)) {
    return true;
  }
  if (doc.querySelector?.('#view-questions:not([hidden]) .q-card, .q-usmle')) return true;
  if (doc.querySelector?.('#view-flashcards:not([hidden]) .fc-review, #view-flashcards:not([hidden]) #showAnswer')) return true;
  if (doc.querySelector?.('.modal.show, .offcanvas.show, .xs:not([hidden]), .ex-overlay, .tutor-panel')) return true;
  return false;
}

let started = false;
let hostEl = null;
let scheduleTimer = null;
let hideTimer = null;
let lastTypingAt = 0;
let hovering = false;
let revealed = false;
let currentItem = null;
let poolCache = [];
let pickedId = null;
let lastMistake = '';
let lastRec = null;
let nextNote = '';

function readSeen() {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}');
  } catch {
    return {};
  }
}

function markSeen(id) {
  try {
    const map = readSeen();
    map[id] = Date.now();
    // Keep map compact
    const entries = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 120);
    localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* ignore */ }
}

function getSnoozeUntil() {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY) || 0) || 0;
  } catch {
    return 0;
  }
}

function setSnooze(ms) {
  try {
    localStorage.setItem(SNOOZE_KEY, String(Date.now() + ms));
  } catch { /* ignore */ }
}

/** Topics the learner keeps missing (from the mistake log); their questions come back first. */
let weakSet = new Set();

/**
 * Due recall questions first, ordered so every question gets covered again and again:
 * weak topics, then the least-reviewed, then the longest overdue.
 */
export function orderRecall(items, weak = new Set()) {
  const reviews = (x) => (x.rec?.right || 0) + (x.rec?.wrong || 0);
  return [...items].sort((a, b) => {
    const wa = weak.has(a.topic) ? 1 : 0;
    const wb = weak.has(b.topic) ? 1 : 0;
    if (wa !== wb) return wb - wa;
    if (reviews(a) !== reviews(b)) return reviews(a) - reviews(b);
    return (a.rec?.due || 0) - (b.rec?.due || 0);
  });
}

function pickNextItem(pool) {
  if (!pool.length) return null;
  const quiz = pool.filter((x) => x.kind === 'quiz');
  if (quiz.length) return orderRecall(quiz, weakSet)[0];
  const seen = readSeen();
  const sorted = [...pool].sort((a, b) => {
    const sa = seen[a.id] || 0;
    const sb = seen[b.id] || 0;
    if (sa !== sb) return sa - sb; // least recently shown first
    return (b.priority || 0) - (a.priority || 0);
  });
  return sorted[0];
}

function ensureHost() {
  if (hostEl && document.body.contains(hostEl)) return hostEl;
  hostEl = document.createElement('aside');
  hostEl.id = 'synapsePulse';
  hostEl.className = 'sp-dock';
  hostEl.setAttribute('aria-label', 'Synapse Pulse spaced recall reminder');
  hostEl.setAttribute('aria-live', 'polite');
  hostEl.hidden = true;
  document.body.appendChild(hostEl);

  hostEl.addEventListener('mouseenter', () => {
    hovering = true;
    clearTimeout(hideTimer);
    hostEl.classList.add('paused');
  });
  hostEl.addEventListener('mouseleave', () => {
    hovering = false;
    hostEl.classList.remove('paused');
    if (!revealed && !hostEl.hidden) armAutoHide(6000);
  });
  hostEl.addEventListener('click', onCardClick);
  swipeToDismiss(hostEl, hideCard, { move: () => hostEl.querySelector('.sp-card') });
  return hostEl;
}

function hideCard() {
  clearTimeout(hideTimer);
  hideTimer = null;
  revealed = false;
  currentItem = null;
  if (hostEl) {
    hostEl.classList.remove('open', 'paused');
    hostEl.hidden = true;
    hostEl.innerHTML = '';
  }
}

function armAutoHide(ms = VISIBLE_MS) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (!hovering && !revealed) hideCard();
  }, ms);
}

/** The body of a recall question: the stem and its options, then the feedback once picked. */
function quizBody(item) {
  const { quiz } = item;
  const fb = pickedId ? feedbackFor(quiz, pickedId) : null;
  const opts = quiz.options
    .map((o) => {
      const state = !fb ? '' : o.correct ? ' is-right' : o.id === pickedId ? ' is-wrong' : ' is-dim';
      return `<button type="button" class="rq-opt${state}" data-sp="pick" data-opt="${escapeHtml(o.id)}" ${fb ? 'disabled' : ''}><b>${escapeHtml(o.id)}.</b> ${escapeHtml(o.text)}${fb && o.correct ? ' <i class="bi bi-check-circle-fill"></i>' : ''}${fb && !o.correct && o.id === pickedId ? ' <i class="bi bi-x-circle-fill"></i>' : ''}</button>`;
    })
    .join('');
  const feedback = fb
    ? `<div class="rq-fb ${fb.correct ? 'rq-good' : 'rq-miss'}" role="status"><div class="rq-fb-title">${escapeHtml(fb.title)}</div>${fb.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}<p class="rq-score">Your record on this question: <b class="rq-t-right">right ${lastRec?.right || 0}×</b> · <b class="rq-t-wrong">wrong ${lastRec?.wrong || 0}×</b></p><p class="rq-next">${escapeHtml(nextNote)}</p>${!fb.correct && lastMistake ? reasonButtonsHtml(lastMistake) : ''}${dueCount() ? `<button type="button" class="rq-next-due" data-sp="nextdue">Next due question (${dueCount()} left) →</button>` : ''}</div>`
    : '';
  const rec = pickedId ? lastRec : item.rec;
  const tally = rec && (rec.right || rec.wrong)
    ? `<div class="rq-tally"><span class="rq-t-right"><i class="bi bi-check-circle-fill"></i> Right ${rec.right || 0}×</span><span class="rq-t-wrong"><i class="bi bi-x-circle-fill"></i> Wrong ${rec.wrong || 0}×</span></div>`
    : '<div class="rq-tally rq-first">First review of this question</div>';
  const reviewNo = ((item.rec?.right || 0) + (item.rec?.wrong || 0)) + 1;
  return `${tally.replace('</div>', `<span class="rq-review-no">Review #${reviewNo}</span></div>`)}<div class="rq-stem">${escapeHtml(quiz.stem)}</div><div class="rq-opts">${opts}</div>${feedback}`;
}

function renderCard(item) {
  const el = ensureHost();
  const meta = KIND_META[item.kind] || KIND_META.pearl;
  const showAns = Boolean(item.revealedByDefault || revealed);
  const inChat = !document.querySelector('#view-chat')?.hidden;
  el.classList.toggle('sp-top', inChat);
  el.hidden = false;
  el.innerHTML = `
    <div class="sp-card sp-tone-${escapeHtml(meta.tone)}">
      <div class="sp-accent" aria-hidden="true"></div>
      <div class="sp-head">
        <span class="sp-badge"><i class="bi ${escapeHtml(meta.icon)}"></i><span>${escapeHtml(item.badge || meta.label)}</span></span>
        ${item.meta ? `<span class="sp-meta">${escapeHtml(item.meta)}</span>` : ''}
        <div class="sp-ctrls">
          <button type="button" class="sp-icon-btn" data-sp="next" aria-label="Next reminder" title="Next"><i class="bi bi-chevron-right"></i></button>
          <button type="button" class="sp-icon-btn" data-sp="snooze" aria-label="Snooze reminders for 30 minutes" title="Snooze 30m"><i class="bi bi-moon"></i></button>
          <button type="button" class="sp-icon-btn" data-sp="close" aria-label="Dismiss reminder" title="Dismiss"><i class="bi bi-x-lg"></i></button>
        </div>
      </div>
      <div class="sp-body">
        ${item.kind === 'quiz' ? quizBody(item) : `<div class="sp-prompt">${escapeHtml(item.prompt)}</div>
        ${
          showAns
            ? `<div class="sp-answer">${escapeHtml(item.answer)}</div>`
            : `<button type="button" class="sp-reveal-btn" data-sp="reveal"><i class="bi bi-eye"></i><span>Tap to reveal answer</span></button>`
        }`}
      </div>
      <div class="sp-foot">
        ${
          item.kind === 'flashcard' && showAns
            ? `<div class="sp-grades">
                <button type="button" class="sp-grade sp-again" data-sp="grade" data-grade="1">Again</button>
                <button type="button" class="sp-grade sp-good" data-sp="grade" data-grade="3">Got it</button>
              </div>`
            : `<span class="sp-brand"><i class="bi bi-sparkles"></i> Study Reminder</span>`
        }
        <a class="sp-open" href="${escapeHtml(item.href)}" data-sp="open">${escapeHtml(item.hrefLabel || 'Open')} <i class="bi bi-arrow-right-short"></i></a>
      </div>
      <div class="sp-progress" aria-hidden="true"><span></span></div>
    </div>`;
  el.classList.toggle('sp-quiz', item.kind === 'quiz');
  requestAnimationFrame(() => el.classList.add('open'));
  // A question waits longer to be answered; once answered it stays until the learner moves on.
  if (!hovering && !revealed) armAutoHide(item.kind === 'quiz' ? 45_000 : VISIBLE_MS);
}

async function onCardClick(e) {
  const btn = e.target.closest('[data-sp]');
  if (!btn || !currentItem) return;
  const act = btn.dataset.sp;
  if (act === 'close') {
    hideCard();
  } else if (act === 'snooze') {
    setSnooze(30 * 60_000);
    hideCard();
    toast('Study Reminders snoozed for 30 minutes.', 'info', 2200);
  } else if (act === 'open') {
    hideCard();
  } else if (act === 'pick' && currentItem.kind === 'quiz' && !pickedId) {
    pickedId = btn.dataset.opt;
    const now = Date.now();
    const fb = feedbackFor(currentItem.quiz, pickedId, now);
    const rec = gradeRecall(currentItem.rec, fb.correct, now);
    writeQuiz(currentItem.id, rec);
    lastRec = rec;
    noteAnswer(currentItem.topic, fb.correct);
    lastMistake = fb.correct ? '' : logMistake({ qid: currentItem.id, topic: currentItem.topic, stem: currentItem.quiz.stem, source: 'recall', picked: pickedId, right: currentItem.quiz.answer.id });
    nextNote = fb.correct ? `Next review ${whenNext(rec.due - now)}.` : `It will come back ${whenNext(rec.due - now)} so it sticks.`;
    revealed = true;
    clearTimeout(hideTimer);
    renderCard(currentItem);
    // Bring the feedback into view inside the card.
    requestAnimationFrame(() => {
      const fbEl = hostEl?.querySelector('.rq-fb');
      const body = hostEl?.querySelector('.sp-body');
      if (fbEl && body) body.scrollTo({ top: fbEl.offsetTop - body.offsetTop - 120, behavior: 'smooth' });
    });
  } else if (act === 'reveal') {
    revealed = true;
    clearTimeout(hideTimer);
    renderCard(currentItem);
  } else if (act === 'next' || act === 'nextdue') {
    revealed = false;
    await showNextFromPool(true);
  } else if (act === 'grade' && currentItem.card) {
    const grade = Number(btn.dataset.grade || 3);
    try {
      const now = Date.now();
      const next = getScheduler(state.settings.scheduler).next(migrateCard(currentItem.card), grade, now);
      await db.put('flashcards', next);
      await db.put('reviews', { id: uid('rev'), cardId: currentItem.card.id, conceptId: currentItem.card.conceptId || null, grade, at: now, interval: next.interval, stability: next.stability ?? null });
      await updateDueBadge().catch(() => {});
      toast(grade >= 3 ? 'Marked remembered — next interval scheduled.' : 'Scheduled to reappear soon.', 'success', 2000);
    } catch { /* ignore */ }
    hideCard();
  }
}

async function refreshPool() {
  const [flashcards, messages, questions] = await Promise.all([
    db.all('flashcards').catch(() => []),
    db.all('messages').catch(() => []),
    db.all('questions').catch(() => []),
  ]);
  poolCache = buildAmbientPool({ flashcards, messages, chats: state.chats || [], questions, quizState: readQuiz(), now: Date.now() });
  weakSet = new Set(weakTopicsOverTime().slice(0, 10).map((w) => w.topic));
  return poolCache;
}

async function showNextFromPool(force = false) {
  if (!force && isLearnerBusy({ lastTypingAt, snoozedUntil: getSnoozeUntil() })) {
    scheduleNext(DEFER_RETRY_MS);
    return;
  }
  const pool = await refreshPool();
  const next = pickNextItem(pool);
  if (!next) {
    scheduleNext(INTERVAL_MS);
    return;
  }
  currentItem = next;
  pickedId = null;
  lastMistake = '';
  nextNote = '';
  revealed = Boolean(next.revealedByDefault);
  markSeen(next.id);
  renderCard(next);
  scheduleNext(dueCount() >= 3 ? CATCH_UP_MS : INTERVAL_MS);
}

/** Recall questions due now (other than the one on screen). */
function dueCount() {
  return (poolCache || []).filter((x) => x.kind === 'quiz' && x.id !== currentItem?.id).length;
}

function scheduleNext(ms) {
  clearTimeout(scheduleTimer);
  scheduleTimer = setTimeout(() => {
    showNextFromPool(false).catch(() => {});
  }, ms);
}

/** Starts the non-intrusive Synapse Pulse ambient recall scheduler. */
export function initAmbientRecall() {
  if (started || typeof document === 'undefined') return;
  started = true;
  wireReasonButtons(document);

  // Quietly detect active typing and immediately defer/dismiss if learner starts typing.
  const markTyping = (e) => {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
      lastTypingAt = Date.now();
      if (hostEl && !hostEl.hidden) hideCard();
    }
  };
  document.addEventListener('keydown', markTyping, true);
  document.addEventListener('input', markTyping, true);
  document.addEventListener('settings:changed', () => {
    if (state.settings.ambientRecall === false) hideCard();
  });
  window.addEventListener('hashchange', () => {
    if (hostEl && !hostEl.hidden && isLearnerBusy({ lastTypingAt, snoozedUntil: getSnoozeUntil() })) {
      hideCard();
    }
  });

  scheduleNext(INITIAL_DELAY_MS);
}
