/*
 * Share SmartMedicineLM to WhatsApp, Telegram, Facebook, X, LinkedIn, email, or with the
 * phone's own share sheet (which also reaches Instagram, Snapchat and group chats).
 * Buttons carry data-share="whatsapp|telegram|facebook|x|linkedin|email|copy|native".
 */
import { swipeToDismiss } from './swipe.js';
export const SHARE_URL = 'https://smartmedicinelm.vercel.app/';
export const SHARE_TEXT = 'SmartMedicineLM: a free AI tutor for USMLE Step 1, Step 2 CK and Step 3. It teaches medicine from first principles, then helps you remember it with flashcards and active recall.';

export function shareLink(kind, url = SHARE_URL, text = SHARE_TEXT) {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  return {
    whatsapp: `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`,
    telegram: `https://t.me/share/url?url=${u}&text=${t}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    x: `https://x.com/intent/post?text=${t}&url=${u}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${u}`,
    email: `mailto:?subject=${encodeURIComponent('Try SmartMedicineLM for USMLE prep')}&body=${encodeURIComponent(`${text}\n\n${url}`)}`,
  }[kind];
}

export const SHARE_TARGETS = [
  ['native', 'bi-share', 'Share…'],
  ['whatsapp', 'bi-whatsapp', 'WhatsApp'],
  ['telegram', 'bi-telegram', 'Telegram'],
  ['facebook', 'bi-facebook', 'Facebook'],
  ['x', 'bi-twitter-x', 'X'],
  ['linkedin', 'bi-linkedin', 'LinkedIn'],
  ['email', 'bi-envelope', 'Email'],
  ['copy', 'bi-link-45deg', 'Copy link'],
];

export function shareButtonsHtml({ compact = false } = {}) {
  return `<div class="share-row${compact ? ' compact' : ''}">${SHARE_TARGETS.map(
    ([k, icon, label]) =>
      `<button type="button" class="share-btn s-${k}" data-share="${k}"${k === 'native' ? ' hidden' : ''} aria-label="Share on ${label}" title="${label}"><i class="bi ${icon}"></i><span>${label}</span></button>`,
  ).join('')}</div>`;
}

export function initShare(root = document) {
  // the phone's own share sheet, when the browser has one
  if (navigator.share) root.querySelectorAll('[data-share="native"]').forEach((b) => (b.hidden = false));
}

let wired = false;
export function wireShare() {
  if (wired) return;
  wired = true;
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-share]');
    if (!b) return;
    e.preventDefault();
    const kind = b.dataset.share;
    if (kind === 'native') {
      try {
        await navigator.share({ title: 'SmartMedicineLM', text: SHARE_TEXT, url: SHARE_URL });
      } catch {
        /* cancelled */
      }
      return;
    }
    if (kind === 'copy') {
      try {
        await navigator.clipboard.writeText(SHARE_URL);
        const label = b.querySelector('span');
        const old = label?.textContent;
        if (label) label.textContent = 'Copied!';
        b.classList.add('done');
        setTimeout(() => {
          if (label) label.textContent = old;
          b.classList.remove('done');
        }, 1600);
      } catch {
        window.prompt('Copy this link:', SHARE_URL);
      }
      return;
    }
    const href = shareLink(kind);
    if (href) window.open(href, kind === 'email' ? '_self' : '_blank', 'noopener,noreferrer');
  });
}

/** In the app: the phone's own share sheet, or a small panel of share buttons. */
export async function openShareDialog() {
  wireShare();
  if (navigator.share) {
    try {
      await navigator.share({ title: 'SmartMedicineLM', text: SHARE_TEXT, url: SHARE_URL });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  let el = document.getElementById('shareHelp');
  if (!el) {
    el = document.createElement('div');
    el.id = 'shareHelp';
    el.className = 'install-help';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'shareTitle');
    document.body.appendChild(el);
  }
  el.innerHTML = `<div class="install-card">
    <button class="btn-close" type="button" aria-label="Close" data-close></button>
    <h2 id="shareTitle"><i class="bi bi-share me-2"></i>Share SmartMedicineLM</h2>
    <p class="install-sub">Know someone preparing for the USMLE? Send them the link, or post it in your study group.</p>
    ${shareButtonsHtml({ compact: true })}</div>`;
  initShare(el);
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  const close = () => {
    el.classList.remove('show');
    setTimeout(() => (el.hidden = true), 250);
  };
  el.querySelector('[data-close]').addEventListener('click', close);
  el.addEventListener('click', (e) => e.target === el && close());
  swipeToDismiss(el, close, { down: true, move: () => el.querySelector('.install-card') });
}
