/*
 * Small moments that make studying feel rewarding: a study streak (consecutive days with any
 * question answered, card reviewed or lesson asked), a confetti burst for a personal best,
 * and an end-of-session summary that leads to the progress map. Streak maths is pure
 * (tested); the confetti is a short canvas animation that respects reduced motion.
 */
import { db } from './store.js';

const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** Consecutive study days ending today (or yesterday, so a streak is not lost before you study today). */
export function streakFrom(times, now = Date.now()) {
  const days = new Set(times.filter(Boolean).map(dayKey));
  if (!days.size) return { days: 0, today: false };
  const today = days.has(dayKey(now));
  let n = 0;
  const d = new Date(now);
  if (!today) d.setDate(d.getDate() - 1);
  while (days.has(dayKey(d.getTime()))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return { days: n, today };
}

export async function studyStreak() {
  try {
    const [attempts, reviews, messages] = await Promise.all([db.all('attempts'), db.all('reviews'), db.all('messages')]);
    return streakFrom([...attempts.map((a) => a.at), ...reviews.map((r) => r.at), ...messages.filter((m) => m.role === 'user').map((m) => m.createdAt)]);
  } catch {
    return { days: 0, today: false };
  }
}

export const streakChip = (s) =>
  s.days > 0
    ? `<span class="streak-chip ${s.today ? 'lit' : ''}" title="${s.today ? 'You studied today' : 'Study today to keep it going'}"><i class="bi bi-fire"></i> ${s.days}-day streak</span>`
    : '';

/** True when this score beats every earlier finished block of at least 5 questions. */
export function isPersonalBest(score, size, earlier = []) {
  if (size < 5) return false;
  const prior = earlier.filter((b) => b.status === 'done' && (b.planned || b.questionIds?.length || 0) >= 5).map((b) => b.score || 0);
  return prior.length > 0 && score > Math.max(...prior);
}

/** A short confetti burst from the top of the screen. */
export function confetti({ pieces = 120, ms = 2200 } = {}) {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  c.setAttribute('aria-hidden', 'true');
  document.body.appendChild(c);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = (c.width = innerWidth * dpr);
  const H = (c.height = innerHeight * dpr);
  const ctx = c.getContext('2d');
  const colors = ['#4a3f8f', '#c2185b', '#ffd54a', '#2fbf71', '#5cc8ff', '#ff8a65'];
  const bits = Array.from({ length: pieces }, () => ({
    x: W * (0.2 + Math.random() * 0.6),
    y: -20 * dpr - Math.random() * H * 0.2,
    vx: (Math.random() - 0.5) * 7 * dpr,
    vy: (2 + Math.random() * 4) * dpr,
    r: (4 + Math.random() * 5) * dpr,
    a: Math.random() * Math.PI,
    va: (Math.random() - 0.5) * 0.3,
    color: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = performance.now();
  const frame = (now) => {
    const t = now - t0;
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = Math.max(0, 1 - Math.max(0, t - ms * 0.7) / (ms * 0.3));
    for (const b of bits) {
      b.vy += 0.12 * dpr;
      b.vx *= 0.99;
      b.x += b.vx;
      b.y += b.vy;
      b.a += b.va;
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.a);
      ctx.fillStyle = b.color;
      ctx.fillRect(-b.r / 2, -b.r / 4, b.r, b.r / 2);
      ctx.restore();
    }
    if (t < ms) requestAnimationFrame(frame);
    else c.remove();
  };
  requestAnimationFrame(frame);
}

/** The end-of-session card: what was done, the streak, and a way into the progress map. */
export function summaryCard({ title, lines = [], streak, best = false, cta = { href: '#/progress', label: 'See it on your progress map' } }) {
  return `<div class="session-summary${best ? ' best' : ''}" role="status">
    <div class="ss-head">${best ? '<span class="ss-badge"><i class="bi bi-trophy-fill"></i> New personal best</span>' : ''}${streak ? streakChip(streak) : ''}</div>
    <b class="ss-title">${title}</b>
    ${lines.length ? `<ul class="ss-lines">${lines.map((l) => `<li>${l}</li>`).join('')}</ul>` : ''}
    <a class="btn btn-sm btn-light ss-cta" href="${cta.href}"><i class="bi bi-diagram-3 me-1"></i>${cta.label}</a>
  </div>`;
}

/** A short buzz on phones that support it (Android): right and wrong feel different. */
export function buzz(kind = 'ok', on = true) {
  if (!on || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
  try {
    return navigator.vibrate(kind === 'ok' ? 15 : kind === 'streak' ? [15, 50, 15, 50, 45] : [35, 60, 35]);
  } catch {
    return false;
  }
}
