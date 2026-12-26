/*
 * Tutor session: the learner works through a day's questions in tutor mode (learn each question
 * before timing). Every exam question pasted while a session is active is numbered ("Question 24
 * of 100"), gets a short focused lesson, and a break is suggested every 10 questions. The session
 * list shows each question's topic and what needs another look. Kept on the device.
 */
import { db } from './store.js';
import { escapeHtml } from './ui.js';
import { weakTopicsOverTime, reasonMix, REASONS } from './mistakes.js';
import { studyChanged } from './study-sync.js';

const KEY = 'sm.tutor.v1';
const BREAK_EVERY = 10;

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}
function write(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    studyChanged();
  } catch { /* storage full: the session simply is not remembered */ }
}

/** The active session, or null. */
export function activeSession() {
  return read().active || null;
}

export function startSession(goal) {
  const data = read();
  data.active = { id: `ts_${Date.now().toString(36)}`, goal: Math.max(1, Math.min(300, Math.round(goal) || 100)), startedAt: Date.now(), items: [] };
  write(data);
  renderTutorBar();
  // The question already open on screen counts too, if it came just before the session started.
  try { document.dispatchEvent(new CustomEvent('tutor:started')); } catch { /* not in a browser */ }
  return data.active;
}

export function endSession() {
  const data = read();
  if (data.active) {
    data.active.endedAt = Date.now();
    data.history = [data.active, ...(data.history || [])].slice(0, 30);
    data.active = null;
    write(data);
  }
  renderTutorBar();
}

/** Counts a pasted question in the active session → its number, or 0 when no session runs. */
export function addQuestion({ chatId, userId }) {
  const data = read();
  if (!data.active) return 0;
  const n = data.active.items.length + 1;
  data.active.items.push({ n, chatId, userId, aiId: null, at: Date.now() });
  write(data);
  renderTutorBar();
  return n;
}

/** Links question n to the lesson that answered it. */
export function setLesson(n, aiId) {
  const data = read();
  const it = data.active?.items.find((x) => x.n === n);
  if (!it) return;
  it.aiId = aiId;
  write(data);
}

/** Removes a single question (by userId, aiId, or n) from the active session and renumbers remaining items. */
export function removeQuestion({ chatId, userId, aiId, n } = {}) {
  const data = read();
  if (!data.active?.items?.length) return false;
  const before = data.active.items.length;
  data.active.items = data.active.items
    .filter((it) => {
      if (userId && it.userId === userId) return false;
      if (aiId && it.aiId === aiId) return false;
      if (n && it.n === n && (!chatId || it.chatId === chatId)) return false;
      return true;
    })
    .map((it, idx) => ({ ...it, n: idx + 1 }));
  if (data.active.items.length === before) return false;
  write(data);
  renderTutorBar();
  return true;
}

/** Removes every question belonging to a deleted chat from the active session and renumbers remaining items. */
export function removeChatQuestions(chatId) {
  if (!chatId) return false;
  const data = read();
  if (!data.active?.items?.length) return false;
  const before = data.active.items.length;
  data.active.items = data.active.items
    .filter((it) => it.chatId !== chatId)
    .map((it, idx) => ({ ...it, n: idx + 1 }));
  if (data.active.items.length === before) return false;
  write(data);
  renderTutorBar();
  return true;
}

/** The break to suggest after question n of goal, or null. */
export function breakAfter(n, goal) {
  if (!n) return null;
  if (n >= goal) return { kind: 'done', minutes: 0 };
  if (n === Math.floor(goal / 2) && goal >= 20) return { kind: 'long', minutes: 20 };
  if (n % BREAK_EVERY === 0) return { kind: 'short', minutes: 5 };
  return null;
}

/** The card shown under a lesson when a break is due. */
export function breakCardHtml(n, goal) {
  const b = breakAfter(n, goal);
  if (!b) return '';
  if (b.kind === 'done')
    return `<div class="tutor-break done" data-no-highlight><b>🎉 Session goal reached: ${n} of ${goal} questions.</b><p>Great work. Open the session list to see what needs another look.</p><button type="button" data-action="tutor-panel">See session summary and start the timed exam</button></div>`;
  const head = b.kind === 'long' ? `Halfway there: ${n} of ${goal}.` : `${n} of ${goal} done.`;
  const tip = b.kind === 'long' ? 'Take a proper break: eat, walk, rest your eyes.' : 'Stand up, drink some water, look away from the screen.';
  return `<div class="tutor-break" data-no-highlight><b>☕ Break time. ${head}</b><p>${tip}</p><button type="button" data-action="tutor-break" data-min="${b.minutes}">Start ${b.minutes}-minute break timer</button><span class="tutor-timer" aria-live="polite"></span></div>`;
}

let breakTimer = null;
/** Runs a break countdown inside its card. */
export function runBreak(btn) {
  const card = btn.closest('.tutor-break');
  const out = card?.querySelector('.tutor-timer');
  if (!out) return;
  clearInterval(breakTimer);
  let left = Number(btn.dataset.min || 5) * 60;
  btn.hidden = true;
  const tick = () => {
    const m = Math.floor(left / 60);
    const s = String(left % 60).padStart(2, '0');
    out.textContent = left > 0 ? `Break: ${m}:${s} left` : 'Break over. Paste your next question when you are ready.';
    if (left-- <= 0) clearInterval(breakTimer);
  };
  tick();
  breakTimer = setInterval(tick, 1000);
}

/* ------------------------------------------------------------------ the bar above the chat */

let host = null;
export function renderTutorBar() {
  if (typeof document === 'undefined') return;
  host = host || document.getElementById('tutorBar');
  if (!host) return;
  const s = activeSession();
  if (!s) {
    host.innerHTML = `<button type="button" class="tutor-start" data-tutor="open-start"><i class="bi bi-mortarboard"></i> Start a tutor session</button>`;
    return;
  }
  const done = s.items.length;
  const pct = Math.min(100, Math.round((done / s.goal) * 100));
  host.innerHTML = `<div class="tutor-live"><button type="button" class="tutor-count" data-tutor="panel" title="Session list"><i class="bi bi-mortarboard-fill"></i><b>${done}</b>/${s.goal}<span class="tutor-progress"><span style="width:${pct}%"></span></span></button><button type="button" class="tutor-mini" data-tutor="focus" title="Full screen" aria-label="Full screen"><i class="bi bi-arrows-fullscreen"></i></button><button type="button" class="tutor-mini" data-tutor="end" title="End this session" aria-label="End this session"><i class="bi bi-stop-circle"></i></button></div>`;
}

function startPicker() {
  host.innerHTML = `<div class="tutor-pick"><span>How many questions today? Then paste each one into the chat.</span>${[20, 40, 60, 100].map((g) => `<button type="button" data-tutor="start" data-goal="${g}">${g}</button>`).join('')}<input type="number" min="1" max="300" placeholder="Other" aria-label="Other number of questions" class="tutor-other"><button type="button" data-tutor="start-other">Start</button><button type="button" class="tutor-cancel" data-tutor="cancel" aria-label="Cancel">✕</button></div>`;
}

/* ------------------------------------------------------------------ session list + summary */

async function lessonInfo(it) {
  const ai = it.aiId ? await db.get('messages', it.aiId).catch(() => null) : null;
  const heading = ai?.content?.match(/^##\s+(.+)$/m)?.[1] || '';
  const topic = ai?.conceptName || heading || 'Lesson not finished';
  let reexplain = false;
  if (ai) {
    const msgs = await db.byIndex('messages', 'chatId', it.chatId).catch(() => []);
    reexplain = msgs.some((m) => m.role === 'assistant' && m.createdAt >= ai.createdAt && m.understood === 'no');
  }
  return { ...it, topic: topic.replace(/[*_`]/g, '').slice(0, 90), disputed: ai?.answerCheck?.agree === false, checked: ai?.answerCheck?.agree === true, reexplain };
}

export async function openTutorPanel() {
  const s = activeSession() || read().history?.[0];
  if (!s) return;
  const rows = await Promise.all(s.items.map(lessonInfo));
  const mins = Math.round(((s.endedAt || Date.now()) - s.startedAt) / 60000);
  const weak = rows.filter((r) => r.reexplain || r.disputed);
  const overTime = weakTopicsOverTime().slice(0, 8);
  const mix = reasonMix();
  const mixTotal = mix.gap + mix.misread + mix.trap;
  const logHtml = overTime.length
    ? `<div class="mk-log"><b>Your mistake log (last 30 days)</b>${mixTotal ? `<p class="mk-mix">You miss questions mostly because: ${Object.entries(REASONS).map(([k, l]) => `${l} ${Math.round((mix[k] / mixTotal) * 100)}%`).join(' · ')}</p>` : ''}<ol>${overTime.map((w) => `<li>${escapeHtml(w.topic)} <span>missed ${w.misses}×${w.reason ? ` · ${REASONS[w.reason].toLowerCase()}` : ''}</span></li>`).join('')}</ol><p class="mk-note">Recall cards on these topics come back first.</p></div>`
    : '';
  const panel = document.createElement('div');
  panel.className = 'tutor-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Tutor session');
  panel.innerHTML = `<div class="tutor-panel-card">
    <div class="tutor-panel-head"><b>${s.endedAt ? 'Last tutor session' : 'Tutor session'}</b><button type="button" class="btn-icon" data-close aria-label="Close"><i class="bi bi-x-lg"></i></button></div>
    ${rows.length ? '<button type="button" class="tutor-exam" data-exam><i class="bi bi-stopwatch"></i> Start timed exam on these questions</button>' : ''}
    ${logHtml}
    <div class="tutor-sum"><span><b>${rows.length}</b> of ${s.goal} questions</span><span><b>${mins}</b> min</span><span><b>${weak.length}</b> to look at again</span></div>
    ${weak.length ? `<p class="tutor-weak"><b>Look at again:</b> ${weak.map((r) => `Q${r.n} ${escapeHtml(r.topic)}`).join(' · ')}</p>` : ''}
    <ol class="tutor-list">${rows
      .map(
        (r) => `<li><a href="#/chat/${encodeURIComponent(r.chatId)}${r.aiId ? `?msg=${encodeURIComponent(r.aiId)}` : ''}" data-close><span class="tq-n">Q${r.n}</span><span class="tq-t">${escapeHtml(r.topic)}</span>${r.checked ? '<i class="bi bi-shield-check text-success" title="Double-checked"></i>' : ''}${r.disputed ? '<i class="bi bi-exclamation-triangle-fill text-warning" title="Answers disagreed"></i>' : ''}${r.reexplain ? '<i class="bi bi-arrow-repeat" title="You asked for it again"></i>' : ''}</a></li>`,
      )
      .join('') || '<li class="text-body-secondary">No questions yet. Paste your first question into the chat.</li>'}</ol>
  </div>`;
  panel.addEventListener('click', async (e) => {
    if (e.target.closest('[data-exam]')) {
      panel.remove();
      const { openExamSetup } = await import('./exam.js');
      openExamSetup(s);
      return;
    }
    if (e.target === panel || e.target.closest('[data-close]')) panel.remove();
  });
  document.body.appendChild(panel);
}

/* ------------------------------------------------------------------ full-screen reading */

/** Full screen for reading lessons: hides the app bars and the session bar; a small button exits. */
export function setChatFocus(on) {
  document.body.classList.toggle('chat-focus', on);
  let exit = document.getElementById('chatFocusExit');
  if (on && !exit) {
    exit = document.createElement('button');
    exit.id = 'chatFocusExit';
    exit.type = 'button';
    exit.className = 'chat-focus-exit';
    exit.setAttribute('aria-label', 'Exit full screen');
    exit.innerHTML = '<i class="bi bi-fullscreen-exit"></i>';
    exit.addEventListener('click', () => setChatFocus(false));
    document.body.appendChild(exit);
  }
  if (exit) exit.hidden = !on;
  try {
    if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  } catch { /* some phones refuse; the app bars are still hidden */ }
}

/** The session bar slides away while the learner scrolls down a lesson and returns on scrolling up. */
function hideOnScroll() {
  const thread = document.getElementById('thread');
  if (!thread || !host) return;
  let last = thread.scrollTop;
  thread.addEventListener('scroll', () => {
    const y = thread.scrollTop;
    if (Math.abs(y - last) < 12) return;
    host.classList.toggle('tucked', y > last && y > 80);
    last = y;
  }, { passive: true });
}

/** Wires the bar (call once). */
export function initTutor() {
  host = document.getElementById('tutorBar');
  if (!host) return;
  renderTutorBar();
  hideOnScroll();
  document.addEventListener('sync:applied', () => renderTutorBar());
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && document.body.classList.contains('chat-focus')) setChatFocus(false);
  });
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#/chat')) setChatFocus(false);
  });
  host.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tutor]');
    if (!b) return;
    const act = b.dataset.tutor;
    if (act === 'open-start') startPicker();
    else if (act === 'cancel') renderTutorBar();
    else if (act === 'start') startSession(Number(b.dataset.goal));
    else if (act === 'start-other') {
      const v = Number(host.querySelector('.tutor-other')?.value);
      if (v > 0) startSession(v);
    } else if (act === 'panel') openTutorPanel();
    else if (act === 'focus') setChatFocus(true);
    else if (act === 'end') {
      const s = activeSession();
      endSession();
      if (s?.items.length) openTutorPanel();
    }
  });
}
