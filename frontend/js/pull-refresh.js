/*
 * Swipe down to refresh. The app scrolls inside its own panels, and an installed app has no
 * browser pull-to-refresh, so this provides one: at the top of whatever you are scrolling, pull
 * down past the line and let go to reload SmartMedicineLM (which also picks up a new version).
 * It never starts inside drawings, the PDF reader, the whiteboard, pop-ups or text boxes, and it
 * waits while an answer is still being written.
 */
import { state } from './state.js';
import { toast } from './ui.js';

const THRESHOLD = 80; // px of pull before letting go refreshes
const MAX = 120;
const SKIP = '.diagram, .netter, svg, #pageText, #view-viewer, .pdf-page, .ex-overlay, .tutor-panel, #authScreen, #whiteboardPage, .modal, .offcanvas, .gps-sheet, .explain-sheet, input, textarea, select, [contenteditable="true"], .composer, .mlab-svg, [data-no-pull]';

/** Is this element (or an ancestor up to the page) scrolled away from its top? */
function scrolledDown(el) {
  for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
    if (n.scrollTop > 0) return true;
  }
  return (window.scrollY || document.documentElement.scrollTop || 0) > 0;
}

/** How far a pull of `dy` pixels moves the indicator: easy at first, then heavier. */
export function pullDistance(dy) {
  if (dy <= 0) return 0;
  return Math.min(MAX, dy < THRESHOLD ? dy : THRESHOLD + (dy - THRESHOLD) * 0.35);
}

export function initPullRefresh(reload = () => location.reload()) {
  if (typeof document === 'undefined' || !('ontouchstart' in window)) return;
  const ind = document.createElement('div');
  ind.className = 'pull-refresh';
  ind.setAttribute('aria-hidden', 'true');
  ind.innerHTML = '<i class="bi bi-arrow-clockwise"></i>';
  document.body.appendChild(ind);
  let start = null;
  let dist = 0;
  const reset = () => {
    start = null;
    dist = 0;
    ind.classList.remove('ready', 'pulling');
    ind.style.transform = '';
  };
  document.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1 || e.target.closest?.(SKIP) || scrolledDown(e.target)) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    },
    { passive: true },
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (dy < 0 || Math.abs(dx) > Math.abs(dy)) return reset(); // scrolling up or swiping sideways
      dist = pullDistance(dy);
      ind.classList.add('pulling');
      ind.classList.toggle('ready', dist >= THRESHOLD);
      ind.style.transform = `translate(-50%, ${dist - 44}px) rotate(${dist * 3}deg)`;
    },
    { passive: true },
  );
  document.addEventListener('touchend', () => {
    if (start && dist >= THRESHOLD) {
      if (state.streaming) toast('Wait for the answer to finish, then pull to refresh.', 'warning', 3000);
      else {
        ind.classList.add('spinning');
        reload();
        return;
      }
    }
    reset();
  });
  document.addEventListener('touchcancel', reset);
}
