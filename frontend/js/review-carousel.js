/*
 * The "pulse carousel": real, owner-approved reviews ride a shallow 3D arc. Each time the
 * carousel advances, a heartbeat runs along the line beneath it and the centre card lifts on
 * the R wave. Swipe or drag, arrow keys, dots; pauses on hover, focus or touch; a plain
 * scrolling list for reduced motion. Never filled with invented reviews.
 */
import { cardPose, ringOffset, wrap } from './monitor-pure.js';
import { mountPulseLine } from './monitor.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const stars = (n) => `<span class="rv-stars" aria-label="${n} out of 5 stars">${'★'.repeat(n)}<span>${'★'.repeat(5 - n)}</span></span>`;

export function mountReviews(host, reviews, { onReview } = {}) {
  if (!reviews.length) {
    host.innerHTML = `<div class="rv-empty reveal">
      <div class="rv-empty-card"><span class="rv-quote" aria-hidden="true">“</span>
        <p>SmartMedicineLM is brand new. Real reviews from learners will appear here, after we have read them.</p>
        <b>Be among the first to review it.</b>
        <button class="btn btn-sm btn-primary mt-2" type="button" data-review>Create a free account and share your thoughts</button></div></div>`;
    host.querySelector('[data-review]')?.addEventListener('click', () => onReview?.());
    return () => {};
  }
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  host.innerHTML = `<div class="rv" tabindex="0" aria-roledescription="carousel" aria-label="Reviews from learners">
    <div class="rv-stage">${reviews
      .map(
        (r, i) => `<figure class="rv-card" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${reviews.length}" data-i="${i}">
        <span class="rv-quote" aria-hidden="true">“</span>
        ${stars(r.rating)}
        <blockquote>${esc(r.text)}</blockquote>
        <figcaption><span class="rv-avatar" aria-hidden="true">${esc(r.name[0] || 'L')}</span><span><b>${esc(r.name)}</b><small>${esc(r.exam)}</small></span></figcaption>
      </figure>`,
      )
      .join('')}</div>
    <canvas class="rv-pulse" aria-hidden="true"></canvas>
    <div class="rv-controls">
      <button class="rv-nav" type="button" data-d="-1" aria-label="Previous review"><i class="bi bi-chevron-left"></i></button>
      <div class="rv-dots">${reviews.map((_, i) => `<button type="button" data-go="${i}" aria-label="Review ${i + 1}"></button>`).join('')}</div>
      <button class="rv-nav" type="button" data-d="1" aria-label="Next review"><i class="bi bi-chevron-right"></i></button>
    </div></div>`;

  const root = host.querySelector('.rv');
  const cards = [...host.querySelectorAll('.rv-card')];
  const dots = [...host.querySelectorAll('.rv-dots button')];
  const n = cards.length;
  let current = 0;
  let drag = 0; // fractional offset while dragging
  let paused = false;
  let timer = 0;
  const pulse = mountPulseLine(host.querySelector('.rv-pulse'));

  const narrow = () => root.clientWidth < 620;
  function layout() {
    const opts = narrow() ? { spread: 34, radius: 320 } : { spread: 28, radius: 560 };
    cards.forEach((c, i) => {
      const off = ringOffset(i, current, n) - drag;
      const p = cardPose(off, opts);
      c.style.transform = `translate3d(calc(-50% + ${p.x}px), 0, ${p.z}px) rotateY(${p.rotateY}deg) scale(${p.scale})`;
      c.style.opacity = p.hidden ? 0 : p.opacity;
      c.style.zIndex = p.z_index;
      c.style.pointerEvents = Math.abs(off) < 0.5 ? 'auto' : 'none';
      c.classList.toggle('center', Math.abs(off) < 0.5);
      c.setAttribute('aria-hidden', String(Math.abs(off) >= 0.5));
    });
    dots.forEach((d, i) => d.classList.toggle('on', i === wrap(current, n)));
  }
  function go(to, { beat = true } = {}) {
    current = wrap(to, n);
    drag = 0;
    root.classList.remove('dragging');
    layout();
    if (beat) {
      pulse.beat();
      // lift the centre card as the R wave reaches the head of the line
      const c = cards[current];
      c.classList.remove('lift');
      setTimeout(() => {
        void c.offsetWidth;
        c.classList.add('lift');
      }, 230);
    }
  }
  function schedule() {
    clearTimeout(timer);
    if (still || n < 2) return;
    timer = setTimeout(() => {
      if (!paused && !document.hidden) go(current + 1);
      schedule();
    }, 5200);
  }

  host.querySelectorAll('[data-d]').forEach((b) => b.addEventListener('click', () => (go(current + Number(b.dataset.d)), schedule())));
  dots.forEach((d) => d.addEventListener('click', () => (go(Number(d.dataset.go)), schedule())));
  root.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') (go(current + 1), schedule());
    if (e.key === 'ArrowLeft') (go(current - 1), schedule());
  });
  for (const ev of ['mouseenter', 'focusin']) root.addEventListener(ev, () => (paused = true));
  for (const ev of ['mouseleave', 'focusout']) root.addEventListener(ev, () => (paused = false));

  // swipe / drag
  let startX = null;
  let width = 1;
  const stage = host.querySelector('.rv-stage');
  stage.addEventListener('pointerdown', (e) => {
    startX = e.clientX;
    width = Math.max(220, stage.clientWidth * 0.5);
    paused = true;
    root.classList.add('dragging');
    stage.setPointerCapture?.(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (startX == null) return;
    drag = Math.max(-1.2, Math.min(1.2, (startX - e.clientX) / width));
    layout();
  });
  const end = () => {
    if (startX == null) return;
    startX = null;
    paused = false;
    const d = drag;
    if (Math.abs(d) > 0.22) go(current + Math.sign(d));
    else go(current, { beat: false });
    schedule();
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);

  new ResizeObserver(layout).observe(root);
  go(0);
  schedule();
  return () => {
    clearTimeout(timer);
    pulse.stop();
  };
}
