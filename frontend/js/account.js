/*
 * Accounts (spec §71 authentication). Optional: when the deployment has a database, the
 * learner signs in and their data syncs across devices; without one the app stays a
 * single-user, local-first app and none of this UI appears.
 */
import { state } from './state.js';
import { db } from './store.js';
import { $, escapeHtml, toast, confirmDialog, promptDialog } from './ui.js';
import { sync, syncNow, startAutoSync, adoptDevice, forgetDevice } from './sync.js';
import { accountItems } from './nav-items.js';
import { renderLanding, setLandingDonate } from './landing.js';
import { isStandalone } from './install.js';

state.account = { enabled: false, user: null, loginRequired: false, signupCode: false };

/* What this device last knew: 'in' (signed in), 'out' (sign-in required, signed out), 'off' (no accounts). */
const MEMO = 'sm.account';
const remembered = () => {
  try {
    return localStorage.getItem(MEMO);
  } catch {
    return null;
  }
};
const remember = (v) => {
  try {
    localStorage.setItem(MEMO, v);
    if (v !== 'in') localStorage.removeItem(USER_MEMO);
  } catch {
    /* private mode */
  }
};

/* The signed-in profile (no secrets: the session itself stays in an HttpOnly cookie), so the
   next start can show "signed in as …" and begin syncing at once, while the server confirms. */
const USER_MEMO = 'sm.user';
const rememberUser = (u) => {
  try {
    if (u?.id) localStorage.setItem(USER_MEMO, JSON.stringify({ id: u.id, email: u.email, name: u.name || '', owner: u.owner || undefined, improve: Boolean(u.improve), createdAt: u.createdAt }));
  } catch {
    /* private mode */
  }
};
const cachedUser = () => {
  try {
    const u = JSON.parse(localStorage.getItem(USER_MEMO) || 'null');
    return u && typeof u.id === 'string' && typeof u.email === 'string' ? u : null;
  } catch {
    return null;
  }
};

/**
 * Instant start for a device that was signed in: show the account and start syncing from
 * the first frame, using the remembered profile. initAccount() confirms it with the server
 * moments later (and signs out if the session has ended). Sync sends the expected account,
 * and the server refuses it if the session belongs to someone else, so nothing can mix.
 */
export function restoreAccount() {
  if (remembered() !== 'in') return false;
  const u = cachedUser();
  if (!u) return false;
  Object.assign(state.account, { enabled: true, loginRequired: true, user: u, cached: true });
  document.addEventListener('sync:status', renderAccountPill);
  renderAccountPill();
  document.dispatchEvent(new CustomEvent('account:ready'));
  db.get('meta', 'owner')
    .then((m) => {
      if (m?.value === u.id && state.account.user?.id === u.id) startAutoSync();
    })
    .catch(() => {});
  return true;
}
const revealApp = () => document.documentElement.classList.remove('auth-pending');

/** Called first thing at start-up: a device that was signed out sees the sign-in screen from the first frame. */
export function earlyAuthScreen() {
  if (remembered() === 'out') showAuthScreen('login', '', { open: false });
}

export async function initAccount() {
  try {
    // The page starts this request in its first inline script, before any module loads.
    const early = window.__smAuth;
    window.__smAuth = null;
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000));
    const res = await Promise.race([early || fetch('/api/auth', { cache: 'no-store' }), timeout]);
    if (res.ok) {
      const j = await res.json();
      Object.assign(state.account, j, { user: j.user || null, cached: false });
      state.account.checked = true;
    }
    else if (res.status === 503) {
      // Accounts are configured but the database can't be reached right now.
      const j = await res.json().catch(() => ({}));
      Object.assign(state.account, { enabled: true, loginRequired: true, checked: true, error: j.error || 'The account service is unavailable.' });
    }
  } catch {
    /* offline or an older deployment: stay local-only */
  }
  if (!state.account.cached) document.addEventListener('sync:status', renderAccountPill);
  state.account.cached = false;
  document.addEventListener('account:signedout', () => {
    state.account.user = null;
    state.account.enabled = true; // the server asked for a sign-in, so accounts are on
    remember('out');
    renderAccountPill();
    if (state.account.enabled) showAuthScreen('login', 'Your session has ended. Please sign in again.');
  });
  const early = $('#authScreen');
  const needsLogin = !state.account.user && state.account.enabled && state.account.loginRequired;
  if (state.account.user) {
    remember('in');
    rememberUser(state.account.user);
    early?.remove(); // shown from memory, but the session is still valid
    revealApp();
    await adoptDevice(state.account.user, async () => true);
    startAutoSync();
  } else if (needsLogin) {
    remember('out');
    const modalOpen = early && !$('#authModal')?.hidden;
    const mode = modalOpen ? early.dataset.mode : 'login';
    // The home page stays on display; the pop-up opens only when there is something to say,
    // or is repainted if it is open and needs the sign-up code field.
    if (state.account.error) showAuthScreen(mode || 'login', `${state.account.error} Your work on this device is safe; try again in a moment.`);
    else if (!early || early.hidden) showAuthScreen('login', '', { open: false });
    else if (modalOpen && mode === 'signup' && state.account.signupCode) showAuthScreen('signup');
  } else {
    // Accounts off or sign-in optional: open the app. If the check failed (offline), keep what we knew.
    if (state.account.checked) remember('off');
    early?.remove();
    revealApp();
  }
  renderAccountPill();
  document.dispatchEvent(new CustomEvent('account:ready'));
}

/* ------------------------------ sign-in screen ------------------------------ */
export function showAuthScreen(mode = 'login', notice = '', { open = true } = {}) {
  let el = $('#authScreen');
  if (!el) {
    el = document.createElement('div');
    el.id = 'authScreen';
    el.className = 'auth-screen';
    document.body.appendChild(el);
  }
  el.hidden = false;
  el.classList.remove('closing');
  // The public home page sits underneath; the sign-in card opens over it as a pop-up.
  if (!el.querySelector('.ld')) {
    renderLanding(el, { onAuth: (m) => showAuthScreen(m), donate: state.modelInfo?.donate });
    document.addEventListener('models:ready', () => setLandingDonate($('#authScreen'), state.modelInfo?.donate));
    const modalEl = document.createElement('div');
    modalEl.className = 'auth-modal';
    modalEl.id = 'authModal';
    modalEl.hidden = true;
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-labelledby', 'authTitle');
    modalEl.innerHTML = '<div class="auth-modal-backdrop" data-close-auth></div><div class="auth-slot"></div>';
    el.appendChild(modalEl);
    modalEl.addEventListener('click', (e) => e.target.closest('[data-close-auth]') && closeAuthModal());
    document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('#authModal')?.hidden && closeAuthModal());
  }
  if (!open) return;
  const signup = mode === 'signup';
  const reset = mode === 'reset';
  el.dataset.mode = signup ? 'signup' : reset ? 'reset' : 'login';
  const modal = $('#authModal');
  const wasOpen = !modal.hidden;
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add('show'));
  el.classList.add('modal-open');
  const slot = el.querySelector('.auth-slot');
  const old = slot.querySelector('.auth-card');
  const paint = () => {
    let i = 0;
    const st = () => `class="st" style="--i:${i++}"`;
    slot.innerHTML = `
    <form class="auth-card" id="authForm" novalidate>
      <button type="button" class="btn-close auth-close" data-close-auth aria-label="Close"></button>
      <div ${st()}><div class="auth-brand"><span class="brand-mark"><i class="bi bi-heart-pulse"></i></span><span class="wm">SmartMedicine<span class="text-eosin">LM</span></span></div></div>
      <h1 class="auth-title st" style="--i:${i++}" id="authTitle">${signup ? 'Create your account' : reset ? 'Reset your password' : 'Welcome back'}</h1>
      <p class="auth-sub st" style="--i:${i++}">${signup ? 'Your lessons, questions, flashcards and progress will sync across your phone and computer.' : reset ? 'Ask the person who invited you for a reset code. It works once, for one hour.' : 'Sign in to continue learning. Your progress syncs across devices.'}</p>
      ${notice ? `<div class="alert alert-warning py-2 small st" style="--i:${i++}">${escapeHtml(notice)}</div>` : ''}
      <div class="alert alert-danger py-2 small" id="authError" hidden></div>
      ${signup ? `<div ${st()}><div class="field"><label class="form-label small" for="authName">Name <span class="text-body-secondary">(optional)</span></label><input class="form-control mb-3" id="authName" autocomplete="name" maxlength="80"></div></div>` : ''}
      <div ${st()}><div class="field"><label class="form-label small" for="authEmail">Email</label>
      <input class="form-control mb-3" id="authEmail" type="email" autocomplete="email" inputmode="email" required></div></div>
      ${reset ? `<div ${st()}><div class="field"><label class="form-label small" for="authReset">Reset code</label><input class="form-control mb-3" id="authReset" autocomplete="one-time-code" autocapitalize="characters" placeholder="e.g. K7P-29Q" required></div></div>` : ''}
      <div ${st()}><div class="field"><label class="form-label small" for="authPassword">${reset ? 'New password' : 'Password'}</label>
      <div class="input-group mb-3">
        <input class="form-control" id="authPassword" type="password" autocomplete="${signup || reset ? 'new-password' : 'current-password'}" minlength="${signup || reset ? 8 : 1}" required>
        <button class="btn btn-outline-secondary" type="button" id="authShow" aria-label="Show password"><i class="bi bi-eye"></i></button>
      </div></div>
      ${signup || reset ? '<div class="auth-strength" aria-hidden="true"><span id="authStrength"></span></div><div class="form-text mb-3" id="authStrengthText">At least 8 characters.</div>' : '<div class="text-end mt-n2 mb-3"><a href="#" class="small" id="authForgot">Forgot password?</a></div>'}</div>
      ${signup && state.account.signupCode ? `<div ${st()}><label class="form-label small" for="authCode">Sign-up code</label><input class="form-control mb-3" id="authCode" autocomplete="off" required><div class="form-text mt-n2 mb-3">The owner of this site shares this code with invited learners.</div></div>` : ''}
      <div ${st()}><button class="btn btn-primary w-100" type="submit" id="authSubmit">${signup ? 'Create account' : reset ? 'Set new password' : 'Sign in'}</button></div>
      <p class="small text-center mt-3 mb-0 st" style="--i:${i++}">${reset ? 'Remembered it?' : signup ? 'Already have an account?' : 'New here?'} <a href="#" id="authSwitch">${signup || reset ? 'Sign in' : 'Create an account'}</a></p>
    </form>`;
    $('#authSwitch').addEventListener('click', (e) => {
      e.preventDefault();
      showAuthScreen(signup || reset ? 'login' : 'signup');
    });
    $('#authForgot')?.addEventListener('click', (e) => {
      e.preventDefault();
      showAuthScreen('reset');
    });
    $('#authShow').addEventListener('click', () => {
      const p = $('#authPassword');
      p.type = p.type === 'password' ? 'text' : 'password';
      $('#authShow i').className = p.type === 'password' ? 'bi bi-eye' : 'bi bi-eye-slash';
    });
    if (signup || reset) $('#authPassword').addEventListener('input', (e) => showStrength(e.target.value));
    $('#authForm').addEventListener('submit', (e) => submitAuth(e, signup, reset));
    setTimeout(() => $('#authEmail')?.focus({ preventScroll: true }), 50);
  };
  if (old && wasOpen && !reducedMotion()) {
    old.classList.add('leaving');
    setTimeout(paint, 200);
  } else paint();
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function closeAuthModal() {
  const modal = $('#authModal');
  if (!modal || modal.hidden) return;
  modal.classList.remove('show');
  $('#authScreen')?.classList.remove('modal-open');
  setTimeout(() => (modal.hidden = true), reducedMotion() ? 0 : 240);
}

/** Password strength for sign-up: length plus variety, shown as a growing coloured bar. */
export function passwordScore(pw = '') {
  if (!pw) return 0;
  let score = pw.length >= 8 ? 1 : 0;
  if (pw.length >= 12) score++;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (kinds >= 2) score++;
  if (kinds >= 3 && pw.length >= 10) score++;
  return Math.min(4, score);
}

function showStrength(pw) {
  const bar = $('#authStrength');
  const text = $('#authStrengthText');
  if (!bar) return;
  const s = passwordScore(pw);
  const look = [
    ['8%', 'var(--bs-danger)', 'At least 8 characters.'],
    ['30%', 'var(--bs-warning)', 'Okay. Longer is stronger.'],
    ['55%', 'var(--bs-warning)', 'Good.'],
    ['80%', 'var(--bs-success)', 'Strong.'],
    ['100%', 'var(--bs-success)', 'Very strong.'],
  ][pw ? s : 0];
  bar.style.width = pw ? look[0] : '0';
  bar.style.backgroundColor = look[1];
  text.textContent = pw && pw.length < 8 ? `${8 - pw.length} more character${pw.length === 7 ? '' : 's'}.` : look[2];
}

function shakeCard() {
  const card = $('#authForm');
  if (!card) return;
  card.classList.remove('shake');
  void card.offsetWidth; // restart the animation
  card.classList.add('shake');
}

async function submitAuth(e, signup, reset = false) {
  e.preventDefault();
  const err = $('#authError');
  const btn = $('#authSubmit');
  err.hidden = true;
  const body = {
    action: signup ? 'signup' : reset ? 'reset' : 'login',
    code: $('#authReset')?.value.trim(),
    email: $('#authEmail').value.trim(),
    password: $('#authPassword').value,
    name: $('#authName')?.value.trim(),
    signupCode: $('#authCode')?.value.trim(),
  };
  if (!body.email || !body.password || (reset && !body.code)) {
    err.textContent = reset ? 'Enter your email, the reset code and a new password.' : 'Enter your email and password.';
    err.hidden = false;
    shakeCard();
    return;
  }
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner-border spinner-border-sm me-2"></span>${signup ? 'Creating account…' : reset ? 'Saving…' : 'Signing in…'}`;
  try {
    const res = await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `Something went wrong (${res.status}).`);
    await signedIn(j.user);
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
    shakeCard();
    btn.disabled = false;
    btn.textContent = signup ? 'Create account' : reset ? 'Set new password' : 'Sign in';
  }
}

/** A short tick on the card, then the screen fades into the app. */
async function celebrate(user) {
  const card = $('#authForm');
  const screen = $('#authScreen');
  if (!card || !screen || reducedMotion()) return;
  const done = document.createElement('div');
  done.className = 'auth-done';
  done.innerHTML = `<svg viewBox="0 0 76 76"><circle cx="38" cy="38" r="34"/><path d="M24 39 l9 9 l19 -20"/></svg><b>${escapeHtml(user.name ? `Welcome, ${user.name.split(' ')[0]}` : 'You are in')}</b>`;
  card.appendChild(done);
  await new Promise((r) => setTimeout(r, 1050));
  screen.classList.add('closing');
  await new Promise((r) => setTimeout(r, 420));
}

async function signedIn(user) {
  const hadData = await db.hasUserData();
  state.account.user = user;
  await adoptDevice(user, async () => true);
  remember('in');
  rememberUser(user);
  await celebrate(user);
  $('#authScreen')?.remove();
  revealApp();
  startAutoSync();
  await syncNow();
  document.dispatchEvent(new CustomEvent('sync:applied'));
  renderAccountPill();
  document.dispatchEvent(new CustomEvent('account:ready'));
  toast(hadData ? `Signed in. This device's existing work was added to your account.` : `Signed in as ${user.email}.`, 'success');
}

/* ------------------------------ sidebar pill + settings section ------------------------------ */
/** The sidebar's single account row and its menu (settings, feedback, support, sign out). */
export function renderAccountPill() {
  const row = $('#accountRow');
  const menu = $('#accountDropdown');
  if (!row || !menu) return;
  const a = state.account;
  const user = a.enabled ? a.user : null;
  if (user) {
    const dot = { syncing: 'syncing', ok: 'ok', error: 'err', offline: 'off', idle: 'ok' }[sync.status] || 'ok';
    const label = sync.status === 'syncing' ? 'Syncing…' : sync.status === 'error' ? 'Sync problem' : sync.status === 'offline' ? 'Offline: will sync later' : sync.pending ? `${sync.pending} change${sync.pending === 1 ? '' : 's'} to sync` : 'Synced';
    row.innerHTML = `<span class="avatar">${escapeHtml((user.name || user.email)[0].toUpperCase())}</span>
      <span class="label min-w-0 text-start"><b class="text-truncate d-block">${escapeHtml(user.name || user.email)}</b><small><i class="sync-dot ${dot}"></i>${label}</small></span>
      <i class="bi bi-chevron-expand label ms-auto"></i>`;
    row.title = user.email;
  } else if (a.enabled) {
    row.innerHTML = `<span class="avatar ghost"><i class="bi bi-person"></i></span><span class="label text-start"><b>Sign in</b><small>Sync across your devices</small></span><i class="bi bi-chevron-expand label ms-auto"></i>`;
    row.title = 'Account';
  } else {
    row.innerHTML = `<span class="avatar ghost"><i class="bi bi-gear"></i></span><span class="label text-start"><b>Settings</b><small>Stored on this device</small></span><i class="bi bi-chevron-expand label ms-auto"></i>`;
    row.title = 'Settings';
  }
  menu.innerHTML = accountItems({ enabled: a.enabled, user, donate: state.modelInfo?.donate, installable: !isStandalone() })
    .map((it) =>
      it.divider
        ? '<li><hr class="dropdown-divider"></li>'
        : `<li>${
            it.href
              ? `<a class="dropdown-item${it.tone ? ` tone-${it.tone}` : ''}" href="${escapeHtml(it.href)}" data-menu="${it.id}"${it.external ? ' target="_blank" rel="noopener noreferrer"' : ''}><i class="bi ${it.icon} me-2"></i>${escapeHtml(it.label)}</a>`
              : `<button class="dropdown-item" type="button" data-menu="${it.id}"${it.id === 'install' ? ' data-install' : ''}><i class="bi ${it.icon} me-2"></i>${escapeHtml(it.label)}</button>`
          }</li>`,
    )
    .join('');
  document.dispatchEvent(new CustomEvent('account:render'));
}

export function accountSectionHtml() {
  const a = state.account;
  if (!a.enabled)
    return `<section class="settings-section"><h3>Account &amp; sync</h3>
      <p class="small text-body-secondary mb-0">This deployment has no database, so everything is stored only in this browser. To sign in and sync across your phone and computer, add a Postgres database in Vercel (Storage → Create → Neon) and redeploy. See docs/DEPLOY.md.</p></section>`;
  if (!a.user)
    return `<section class="settings-section"><h3>Account &amp; sync</h3><p class="small">Sign in to sync your work across devices.</p>
      <button class="btn btn-primary btn-sm" type="button" data-acct="signin">Sign in</button></section>`;
  const last = sync.lastSync ? new Date(sync.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'not yet';
  return `<section class="settings-section"><h3>Account &amp; sync</h3>
    <div class="acct-row"><span class="avatar lg">${escapeHtml((a.user.name || a.user.email)[0].toUpperCase())}</span>
      <div><b>${escapeHtml(a.user.name || 'Your account')}</b><div class="small text-body-secondary">${escapeHtml(a.user.email)}</div></div></div>
    <p class="small mt-2 mb-2">Last synced: <b>${last}</b>${sync.pending ? ` · ${sync.pending} change${sync.pending === 1 ? '' : 's'} waiting` : ''}${sync.error && sync.status === 'error' ? ` · <span class="text-danger">${escapeHtml(sync.error)}</span>` : ''}</p>
    <p class="small text-body-secondary">Chats, documents' text, flashcards, questions, progress, whiteboards and settings sync. Original PDF and image files stay on the device you uploaded them from.</p>
    <div class="d-flex flex-wrap gap-2">
      <button class="btn btn-outline-primary btn-sm" type="button" data-acct="sync"><i class="bi bi-arrow-repeat me-1"></i>Sync now</button>
      <button class="btn btn-outline-secondary btn-sm" type="button" data-acct="signout">Sign out</button>
      <button class="btn btn-outline-secondary btn-sm" type="button" data-acct="signout_all">Sign out everywhere</button>
      <button class="btn btn-outline-danger btn-sm" type="button" data-acct="delete">Delete account</button>
    </div></section>`;
}

export async function accountAction(action, rerender) {
  if (action === 'signin') return showAuthScreen('login');
  if (action === 'sync') {
    await syncNow();
    toast(sync.status === 'ok' ? 'Everything is synced.' : `Sync did not finish: ${sync.error}`, sync.status === 'ok' ? 'success' : 'warning');
    return rerender();
  }
  if (action === 'signout' || action === 'signout_all') {
    await syncNow();
    if (sync.pending && !(await confirmDialog('Sign out?', `${sync.pending} change${sync.pending === 1 ? " hasn't" : "s haven't"} reached the server yet and will be lost from this browser.`, 'Sign out anyway')))
      return;
    await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: action === 'signout_all' ? 'logout_all' : 'logout' }) });
    await forgetDevice(); // account data is safe on the server; only your own PDF files stay here
    remember(state.account.loginRequired ? 'out' : 'off');
    location.hash = '#/chat';
    location.reload();
    return;
  }
  if (action === 'delete') {
    const pw = await promptDialog('Delete your account', '', 'Type your password to permanently delete your account and all synced data', 'password');
    if (!pw) return;
    const res = await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'delete', password: pw }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return toast(j.error || 'Could not delete the account.', 'danger');
    await forgetDevice({ keepFiles: false });
    remember(state.account.loginRequired ? 'out' : 'off');
    location.hash = '#/chat';
    location.reload();
  }
}
