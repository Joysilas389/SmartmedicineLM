/*
 * "Add to Home Screen": SmartMedicineLM installs like an app on Android, iPhone/iPad and desktop.
 *   Android / Chrome / Edge / desktop: the browser's own install prompt (one tap).
 *   iPhone / iPad (Safari): Apple allows no prompt, so a short sheet shows Share → Add to Home Screen.
 *   Other browsers: the same idea, through the browser menu.
 * Buttons carry data-install; they hide themselves once the app is installed.
 */
import { swipeToDismiss } from './swipe.js';
let deferred = null;

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

/** Which install path this device needs: 'prompt' | 'ios' | 'android-menu' | 'desktop-menu' | 'installed' */
export function installKind(ua = navigator.userAgent, { standalone = isStandalone(), canPrompt = Boolean(deferred), touchMac = navigator.maxTouchPoints > 1 } = {}) {
  if (standalone) return 'installed';
  if (canPrompt) return 'prompt';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchMac);
  if (ios) return 'ios'; // Safari, and Chrome/Edge/Firefox on iOS 16.4+, all add to the home screen from Share
  if (/Android/i.test(ua)) return 'android-menu';
  return 'desktop-menu';
}

export function initInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    refreshInstallButtons();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    refreshInstallButtons();
    toastSafe('SmartMedicineLM is on your home screen.');
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-install]');
    if (!b) return;
    e.preventDefault();
    installApp();
  });
  refreshInstallButtons();
}

export function refreshInstallButtons() {
  const installed = isStandalone();
  document.querySelectorAll('[data-install], [data-install-hide]').forEach((b) => (b.hidden = installed));
}

export async function installApp() {
  const kind = installKind();
  if (kind === 'prompt' && deferred) {
    deferred.prompt();
    await deferred.userChoice.catch(() => null);
    deferred = null;
    refreshInstallButtons();
    return;
  }
  if (kind === 'installed') return toastSafe('You are already using the installed app.');
  showInstallHelp(kind);
}

const STEPS = {
  ios: ['Tap <b>Share</b> <i class="bi bi-box-arrow-up"></i>: at the bottom of Safari, or beside the address bar in Chrome.', 'Scroll down and tap <b>Add to Home Screen</b> <i class="bi bi-plus-square"></i>.', 'Tap <b>Add</b>. SmartMedicineLM opens full screen, like an app.'],
  'android-menu': ['Tap the browser menu <i class="bi bi-three-dots-vertical"></i>.', 'Tap <b>Install app</b> or <b>Add to Home screen</b>.', 'Confirm. The icon appears on your home screen.'],
  'desktop-menu': ['In Chrome or Edge, click the install icon <i class="bi bi-display"></i> in the address bar, or open the browser menu.', 'Choose <b>Install SmartMedicineLM</b>.', 'It opens in its own window and from your Start menu or Dock.'],
};

function showInstallHelp(kind) {
  let el = document.getElementById('installHelp');
  if (!el) {
    el = document.createElement('div');
    el.id = 'installHelp';
    el.className = 'install-help';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'installTitle');
    document.body.appendChild(el);
  }
  const steps = STEPS[kind] || STEPS['desktop-menu'];
  el.innerHTML = `<div class="install-card">
    <button class="btn-close" type="button" aria-label="Close" data-close></button>
    <img src="assets/icons/icon-192.png" alt="" width="64" height="64" class="install-icon">
    <h2 id="installTitle">Add SmartMedicineLM to your home screen</h2>
    <p class="install-sub">Opens full screen like an app, works offline for flashcards and saved lessons, and needs no app store.</p>
    <ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    ${kind === 'ios' ? '<div class="install-arrow" aria-hidden="true"><i class="bi bi-arrow-down"></i></div>' : ''}
    <button class="btn btn-primary w-100" type="button" data-close>Got it</button></div>`;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  const close = () => {
    el.classList.remove('show');
    setTimeout(() => (el.hidden = true), 250);
  };
  el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  el.addEventListener('click', (e) => e.target === el && close());
  swipeToDismiss(el, close, { down: true, move: () => el.querySelector('.install-card') });
  el.querySelector('.btn-primary').focus();
}

function toastSafe(msg) {
  import('./ui.js').then(({ toast }) => toast(msg, 'success')).catch(() => {});
}
