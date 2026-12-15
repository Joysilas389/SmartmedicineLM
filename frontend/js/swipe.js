/* Swipe-to-dismiss for pop-ups (reminder cards, notices, install and share sheets). */

/**
 * Swipe a pop-up away: drag it sideways (or down, if allowed) past `threshold` px, or flick it,
 * and it slides off and `onDismiss()` runs. Short drags spring back; taps still work as taps.
 *   el:      the element that listens for the swipe
 *   move():  the element that visibly moves (defaults to el)
 */
export function swipeToDismiss(el, onDismiss, { down = false, threshold = 70, move = () => el } = {}) {
  if (!el || el._swipe) return;
  el._swipe = true;
  // On touch screens the browser claims a finger drag for scrolling and cancels it, unless told
  // which directions are ours: sideways only (page can still scroll up and down), or all for sheets.
  el.style.touchAction = down ? 'none' : 'pan-y';
  let s = null;
  const reset = (node, animate) => {
    if (!node) return;
    node.style.transition = animate ? 'transform .2s ease, opacity .2s ease' : '';
    node.style.transform = '';
    node.style.opacity = '';
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    s = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, axis: null, dx: 0, dy: 0 };
  });
  el.addEventListener('pointermove', (e) => {
    if (!s || e.pointerId !== s.id) return;
    s.dx = e.clientX - s.x;
    s.dy = e.clientY - s.y;
    if (!s.axis) {
      if (Math.hypot(s.dx, s.dy) < 10) return;
      s.axis = Math.abs(s.dx) > Math.abs(s.dy) ? 'x' : down && s.dy > 0 ? 'y' : 'none';
      if (s.axis === 'none') return;
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    }
    if (s.axis === 'none') return;
    const node = move();
    if (!node) return;
    node.style.transition = 'none';
    const d = s.axis === 'x' ? s.dx : Math.max(0, s.dy);
    node.style.transform = s.axis === 'x' ? `translateX(${d}px)` : `translateY(${d}px)`;
    node.style.opacity = String(Math.max(0.2, 1 - Math.abs(d) / 320));
    e.preventDefault();
  });
  const end = (e) => {
    if (!s || e.pointerId !== s.id) return;
    const { axis, dx, dy, t } = s;
    s = null;
    if (!axis || axis === 'none') return;
    // swallow the click that follows a drag, so swiping over a button does not press it
    const swallow = (c) => { c.preventDefault(); c.stopPropagation(); };
    el.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => el.removeEventListener('click', swallow, { capture: true }), 300);
    const d = axis === 'x' ? dx : dy;
    const fast = Math.abs(d) / Math.max(1, performance.now() - t) > 0.6;
    const node = move();
    if (e.type !== 'pointercancel' && (Math.abs(d) > threshold || (fast && Math.abs(d) > 24)) && (axis === 'x' || d > 0)) {
      if (node) {
        node.style.transition = 'transform .2s ease, opacity .2s ease';
        node.style.transform = axis === 'x' ? `translateX(${d > 0 ? 120 : -120}%)` : 'translateY(120%)';
        node.style.opacity = '0';
      }
      setTimeout(() => {
        onDismiss();
        setTimeout(() => reset(node, false), 50);
      }, 200);
    } else reset(node, true);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

