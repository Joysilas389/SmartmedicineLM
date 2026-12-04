/*
 * Accounts (spec §71 authentication). Optional: when the deployment has a database, the
 * learner signs in and their data syncs across devices; without one the app stays a
 * single-user, local-first app and none of this UI appears.
 */
import { state } from './state.js';
import { db } from './store.js';
import { $, escapeHtml, toast, confirmDialog, promptDialog } from './ui.js';
import { sync, syncNow, startAutoSync, adoptDevice, forgetDevice } from './sync.js';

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
  } catch {
    /* private mode */
  }
};
const revealApp = () => document.documentElement.classList.remove('auth-pending');

/** Called first thing at start-up: a device that was signed out sees the sign-in screen from the first frame. */
export function earlyAuthScreen() {
  if (remembered() === 'out') showAuthScreen('login');
}

export async function initAccount() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch('/api/auth', { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      Object.assign(state.account, await res.json());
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
  document.addEventListener('sync:status', renderAccountPill);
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
    early?.remove(); // shown from memory, but the session is still valid
    revealApp();
    await adoptDevice(state.account.user, async () => true);
    startAutoSync();
  } else if (needsLogin) {
    remember('out');
    const mode = early && !early.hidden ? early.dataset.mode : 'login';
    // Keep the screen already on display; repaint only if it must show something new.
    if (!early || early.hidden || state.account.error || (mode === 'signup' && state.account.signupCode))
      showAuthScreen(mode || 'login', state.account.error ? `${state.account.error} Your work on this device is safe; try again in a moment.` : '');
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
export function showAuthScreen(mode = 'login', notice = '') {
  let el = $('#authScreen');
  if (!el) {
    el = document.createElement('div');
    el.id = 'authScreen';
    el.className = 'auth-screen';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'authTitle');
    document.body.appendChild(el);
  }
  const signup = mode === 'signup';
  el.hidden = false;
  el.dataset.mode = signup ? 'signup' : 'login';
  el.classList.remove('closing');
  // The backdrop and side panel are built once and keep moving while the form switches.
  if (!el.querySelector('.auth-bg')) {
    el.innerHTML = `${authBackdrop()}<div class="auth-wrap">${authAside()}<div class="auth-slot"></div></div>`;
    startFeatureRotation(el);
  }
  const slot = el.querySelector('.auth-slot');
  const old = slot.querySelector('.auth-card');
  const paint = () => {
    let i = 0;
    const st = () => `class="st" style="--i:${i++}"`;
    slot.innerHTML = `
    <form class="auth-card" id="authForm" novalidate>
      <div ${st()}><div class="auth-brand"><span class="brand-mark"><i class="bi bi-heart-pulse"></i></span><span>SmartMedicine<span class="text-eosin">LM</span></span></div></div>
      <h1 class="auth-title st" style="--i:${i++}" id="authTitle">${signup ? 'Create your account' : 'Welcome back'}</h1>
      <p class="auth-sub st" style="--i:${i++}">${signup ? 'Your lessons, questions, flashcards and progress will sync across your phone and computer.' : 'Sign in to continue learning. Your progress syncs across devices.'}</p>
      ${notice ? `<div class="alert alert-warning py-2 small st" style="--i:${i++}">${escapeHtml(notice)}</div>` : ''}
      <div class="alert alert-danger py-2 small" id="authError" hidden></div>
      ${signup ? `<div ${st()}><div class="field"><label class="form-label small" for="authName">Name <span class="text-body-secondary">(optional)</span></label><input class="form-control mb-3" id="authName" autocomplete="name" maxlength="80"></div></div>` : ''}
      <div ${st()}><div class="field"><label class="form-label small" for="authEmail">Email</label>
      <input class="form-control mb-3" id="authEmail" type="email" autocomplete="email" inputmode="email" required></div></div>
      <div ${st()}><div class="field"><label class="form-label small" for="authPassword">Password</label>
      <div class="input-group mb-3">
        <input class="form-control" id="authPassword" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="${signup ? 8 : 1}" required>
        <button class="btn btn-outline-secondary" type="button" id="authShow" aria-label="Show password"><i class="bi bi-eye"></i></button>
      </div></div>
      ${signup ? '<div class="auth-strength" aria-hidden="true"><span id="authStrength"></span></div><div class="form-text mb-3" id="authStrengthText">At least 8 characters.</div>' : ''}</div>
      ${signup && state.account.signupCode ? `<div ${st()}><label class="form-label small" for="authCode">Sign-up code</label><input class="form-control mb-3" id="authCode" autocomplete="off" required><div class="form-text mt-n2 mb-3">The owner of this site shares this code with invited learners.</div></div>` : ''}
      <div ${st()}><button class="btn btn-primary w-100" type="submit" id="authSubmit">${signup ? 'Create account' : 'Sign in'}</button></div>
      <p class="small text-center mt-3 mb-0 st" style="--i:${i++}">${signup ? 'Already have an account?' : 'New here?'} <a href="#" id="authSwitch">${signup ? 'Sign in' : 'Create an account'}</a></p>
    </form>`;
    $('#authSwitch').addEventListener('click', (e) => {
      e.preventDefault();
      showAuthScreen(signup ? 'login' : 'signup');
    });
    $('#authShow').addEventListener('click', () => {
      const p = $('#authPassword');
      p.type = p.type === 'password' ? 'text' : 'password';
      $('#authShow i').className = p.type === 'password' ? 'bi bi-eye' : 'bi bi-eye-slash';
    });
    if (signup) $('#authPassword').addEventListener('input', (e) => showStrength(e.target.value));
    $('#authForm').addEventListener('submit', (e) => submitAuth(e, signup));
    setTimeout(() => $('#authEmail')?.focus({ preventScroll: true }), 50);
  };
  if (old && !reducedMotion()) {
    old.classList.add('leaving');
    setTimeout(paint, 200);
  } else paint();
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A repeating PQRST complex, drawn twice so the strip can scroll seamlessly. */
function ecgPath(width = 1200, beats = 4, mid = 70) {
  const w = width / beats;
  let d = `M0 ${mid}`;
  for (let b = 0; b < beats * 2; b++) {
    const x = b * w;
    const at = (f) => (x + f * w).toFixed(1);
    d += ` L${at(0.18)} ${mid} Q${at(0.22)} ${mid - 9} ${at(0.26)} ${mid}` + // P
      ` L${at(0.33)} ${mid} L${at(0.355)} ${mid + 8} L${at(0.385)} ${mid - 52} L${at(0.415)} ${mid + 16} L${at(0.44)} ${mid}` + // QRS
      ` L${at(0.54)} ${mid} Q${at(0.62)} ${mid - 16} ${at(0.7)} ${mid} L${at(1)} ${mid}`; // T
  }
  return d;
}

function authBackdrop() {
  const cells = Array.from({ length: 9 }, (_, k) => {
    const size = 14 + ((k * 7) % 18);
    return `<span class="auth-cell" style="left:${(k * 11 + 6) % 96}%;width:${size}px;height:${size}px;animation-duration:${16 + ((k * 5) % 12)}s;animation-delay:-${(k * 3.1).toFixed(1)}s"></span>`;
  }).join('');
  const d = ecgPath();
  return `<div class="auth-bg" aria-hidden="true">
    <span class="auth-blob b1"></span><span class="auth-blob b2"></span><span class="auth-blob b3"></span>
    ${cells}
    <div class="auth-ecg"><svg viewBox="0 0 2400 140" preserveAspectRatio="none"><path class="glow" d="${d}"/><path d="${d}"/></svg></div>
  </div>`;
}

const FEATURES = [
  ['bi-mortarboard', 'Taught like a tutor', 'Step-by-step USMLE explanations at your level'],
  ['bi-journal-richtext', 'Illustrated notes', 'Sketch-note and Netter-style booklets, ready to print'],
  ['bi-activity', 'ECG strips on demand', 'Generated rhythms to read and interpret'],
  ['bi-ui-checks', 'Practice that adapts', 'Vignettes, flashcards and spaced review'],
  ['bi-globe2', 'Evidence you can check', 'Your library first, reputable sources when it has nothing'],
];

function authAside() {
  return `<aside class="auth-aside" aria-hidden="true">
    <h2>Learn medicine<br>the way it <em>clicks</em>.</h2>
    <p>Your AI medical educator for USMLE: lessons, illustrated notes, practice and review in one place, synced across your devices.</p>
    <div class="auth-feature">${FEATURES.map(([icon, t, d], k) => `<div class="${k ? '' : 'on'}"><i class="bi ${icon}"></i><span><b>${t}</b><small>${d}</small></span></div>`).join('')}</div>
    <div class="auth-dots">${FEATURES.map((_, k) => `<span class="${k ? '' : 'on'}"></span>`).join('')}</div>
  </aside>`;
}

function startFeatureRotation(el) {
  if (reducedMotion()) return;
  let k = 0;
  const timer = setInterval(() => {
    if (!el.isConnected || el.hidden) return clearInterval(timer);
    const items = el.querySelectorAll('.auth-feature div');
    const dots = el.querySelectorAll('.auth-dots span');
    if (!items.length) return clearInterval(timer);
    items[k].classList.replace('on', 'off');
    dots[k].classList.remove('on');
    const prev = items[k];
    setTimeout(() => prev.classList.remove('off'), 650);
    k = (k + 1) % items.length;
    items[k].classList.add('on');
    dots[k].classList.add('on');
  }, 3200);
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

async function submitAuth(e, signup) {
  e.preventDefault();
  const err = $('#authError');
  const btn = $('#authSubmit');
  err.hidden = true;
  const body = {
    action: signup ? 'signup' : 'login',
    email: $('#authEmail').value.trim(),
    password: $('#authPassword').value,
    name: $('#authName')?.value.trim(),
    signupCode: $('#authCode')?.value.trim(),
  };
  if (!body.email || !body.password) {
    err.textContent = 'Enter your email and password.';
    err.hidden = false;
    shakeCard();
    return;
  }
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner-border spinner-border-sm me-2"></span>${signup ? 'Creating account…' : 'Signing in…'}`;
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
    btn.textContent = signup ? 'Create account' : 'Sign in';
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
  await celebrate(user);
  $('#authScreen')?.remove();
  revealApp();
  startAutoSync();
  await syncNow();
  document.dispatchEvent(new CustomEvent('sync:applied'));
  renderAccountPill();
  toast(hadData ? `Signed in. This device's existing work was added to your account.` : `Signed in as ${user.email}.`, 'success');
}

/* ------------------------------ sidebar pill + settings section ------------------------------ */
export function renderAccountPill() {
  const pill = $('#accountPill');
  if (!pill) return;
  const a = state.account;
  if (!a.enabled) {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  if (!a.user) {
    pill.innerHTML = `<button class="btn btn-sm btn-outline-primary w-100" type="button" id="pillSignIn"><i class="bi bi-person me-1"></i><span class="label">Sign in</span></button>`;
    $('#pillSignIn').addEventListener('click', () => showAuthScreen('login'));
    return;
  }
  const dot = { syncing: 'syncing', ok: 'ok', error: 'err', offline: 'off', idle: '' }[sync.status] || '';
  const label = sync.status === 'syncing' ? 'Syncing…' : sync.status === 'error' ? 'Sync problem' : sync.status === 'offline' ? 'Offline: will sync later' : sync.pending ? `${sync.pending} change${sync.pending === 1 ? '' : 's'} to sync` : 'Synced';
  pill.innerHTML = `<a class="account-link" href="#/settings" title="${escapeHtml(a.user.email)}">
    <span class="avatar">${escapeHtml((a.user.name || a.user.email)[0].toUpperCase())}</span>
    <span class="label min-w-0"><b class="text-truncate d-block">${escapeHtml(a.user.name || a.user.email)}</b><small><i class="sync-dot ${dot}"></i>${label}</small></span></a>`;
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
    await forgetDevice(); // your data is safe on the server; this browser is left clean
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
    await forgetDevice();
    remember(state.account.loginRequired ? 'out' : 'off');
    location.hash = '#/chat';
    location.reload();
  }
}
