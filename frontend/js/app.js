/* SmartMedicineLM entry point: hash router, theme, sidebar, model status. */
import { state, saveSettings, isOwnerView } from './state.js';
import { requestPersistence } from './store.js';
import { $, $$, toast, skeleton, escapeHtml } from './ui.js';
import { initChat, loadChats, renderChatList, openChat, scrollToMessage, startNewChat, updateTopbar, closeOffcanvas, currentChat } from './chat.js';
import { initLibrary, loadDocuments, renderLibrary, renderSourcesPage } from './library.js';
import { initViewer, openViewer } from './viewer.js';
import { renderFlashcards, updateDueBadge } from './flashcards.js';
import { initLearn } from './learn.js';
import { renderSettings, applyTheme, toggleNight } from './settings.js';
import { loadKnowledge, reloadKnowledge } from './knowledge-store.js';
import { repairStoredText } from './ingestion.js';
import { initAccount, renderAccountPill, earlyAuthScreen, restoreAccount } from './account.js';
import { initLocalFiles, renderBackupPill } from './data-ui.js';
import { scheduleIndexing, invalidateVectors } from './embeddings.js';
import { invalidateIndex, warmIndex } from './retrieval.js';
import { initNav, updateNav } from './nav.js';
import { initInstall } from './install.js';
import { initPullRefresh } from './pull-refresh.js';
import { initAmbientRecall } from './ambient-recall.js';
import { navFor } from './nav-items.js';

const TITLES = { library: 'Library', learn: 'Learn', flashcards: 'Flashcards', settings: 'Settings', questions: 'Questions', progress: 'Progress', whiteboard: 'Whiteboard', today: 'Today', notebook: 'Notebook', practice: 'Practice', search: 'Search', import: 'Shared with you', feedback: 'Owner dashboard', knowledge: 'Progress', sources: 'Library' };

function showView(name, nav = navFor(name)) {
  $$('.view').forEach((v) => (v.hidden = v.id !== `view-${name}`));
  updateNav(name);
  $$('.side-link[data-nav], .side-search[data-nav]').forEach((a) => {
    const on = a.dataset.nav === nav;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.body.dataset.view = name;
  if (name !== 'chat') $('#chatMenu').classList.add('d-none');
  // an empty page shows its placeholder shapes at once while its content loads
  const host = $(`#view-${name} .page`);
  if (host && !host.children.length) host.innerHTML = skeleton('page');
}

function setTitle(text) {
  $('#topbarTitle').textContent = text;
  document.title = text && text !== 'New chat' ? `${text} · SmartMedicineLM` : 'SmartMedicineLM';
}

/*
 * Page changes animate with the browser's View Transitions (where supported): the old page
 * fades and slides away as the new one arrives, and a tapped card (marked by the click
 * handler below) grows into the page it opens. The snapshot is taken as soon as the new
 * page shows (its placeholder shapes, at worst after 250 ms), so a slow page never freezes.
 */
let growFrom = null;
document.addEventListener(
  'click',
  (e) => {
    const card = e.target.closest('.today-task, .ld-feature, .practice-card, .deck-card, [data-grow]');
    growFrom = card && document.startViewTransition ? card : null;
  },
  true,
);
const canAnimate = () => document.startViewTransition && document.body.classList.contains('ready') && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

async function route() {
  if (!canAnimate()) return routeSafely();
  const from = growFrom;
  growFrom = null;
  if (from) from.style.viewTransitionName = 'sm-grow';
  let done;
  const vt = document.startViewTransition(() => {
    if (from) from.style.viewTransitionName = '';
    done = routeSafely();
    const page = document.querySelector('.view:not([hidden]) .page') || document.querySelector('.view:not([hidden])');
    return Promise.race([done, new Promise((r) => setTimeout(r, 250))]).then(() => {
      if (from && page) {
        page.style.viewTransitionName = 'sm-grow';
        vt.finished.finally(() => (page.style.viewTransitionName = ''));
      }
    });
  });
  vt.ready.catch(() => {});
  await done;
}

async function routeSafely() {
  try {
    await routeView();
  } catch (err) {
    console.error('Could not open this page', err);
    const storage = err?.message === 'STORAGE_BLOCKED' || err?.blocked || /object stores|storage/i.test(err?.message || '');
    if (storage) showBanner('storage');
    const host = document.querySelector('.view:not([hidden]) .page') || document.querySelector('.view:not([hidden])');
    if (host) {
      host.innerHTML = `<div class="empty-block"><i class="bi bi-exclamation-triangle"></i>
        <p class="mb-1 fw-semibold">This page could not open</p>
        <p class="mb-2">${storage ? 'The app cannot reach its storage in this browser. Close any other tabs of SmartMedicineLM and reload.' : 'Something went wrong loading this page.'}</p>
        <button class="btn btn-sm btn-primary" type="button" data-action="reload">Reload</button></div>`;
      host.querySelector('[data-action="reload"]')?.addEventListener('click', () => location.reload());
    }
  }
}

/*
 * Pages that are not needed to start are loaded the first time they open (smaller first
 * download on mobile data); after the first screen is up, the rest is warmed in the background.
 */
const PAGES = {
  questions: () => import('./questions.js'),
  progress: () => import('./progress.js'),
  knowledge: () => import('./knowledge.js'),
  whiteboard: () => import('./whiteboard.js'),
  notebook: () => import('./notebook.js'),
  pages: () => import('./pages.js'),
  feedback: () => import('./feedback.js'),
};
const page = (name) => PAGES[name]();
let pagesWarmed = false;
export function warmPages() {
  if (pagesWarmed) return;
  pagesWarmed = true;
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1200));
  idle(() => Object.values(PAGES).forEach((load) => load().catch(() => {})));
}

async function routeView() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = (path || 'chat').split('/').map(decodeURIComponent);
  const params = Object.fromEntries(new URLSearchParams(query));
  const [view, a, b, c] = parts;
  closeOffcanvas();

  switch (view) {
    case 'chat': {
      showView('chat');
      if (a) {
        if (a !== state.currentChatId) await openChat(a, { focusMsgId: params.msg || null });
        else if (params.msg) scrollToMessage(params.msg);
      } else if (state.currentChatId) {
        // Returning to the workspace keeps the open conversation; "New chat" resets explicitly.
        history.replaceState(null, '', `#/chat/${state.currentChatId}`);
      }
      updateTopbar();
      setTitle(currentChat()?.title || 'New chat');
      if (state.currentChatId) $('#chatMenu').classList.remove('d-none');
      break;
    }
    case 'viewer':
      showView('viewer', 'library');
      setTitle(TITLES.library);
      await openViewer(a, Number(b) || 1, c || '');
      // The document's name is shown once, next to the back arrow; the top bar says where you are.
      document.title = `${state.documents.find((d) => d.id === a)?.title || 'Document'} · SmartMedicineLM`;
      break;
    case 'library':
      showView('library');
      setTitle(TITLES.library);
      renderLibrary();
      break;
    case 'learn':
      showView('learn');
      setTitle(TITLES.learn);
      break;
    case 'flashcards':
      showView('flashcards');
      setTitle(TITLES.flashcards);
      await renderFlashcards();
      break;
    case 'sources':
      showView('sources');
      setTitle(TITLES.sources);
      renderSourcesPage();
      break;
    case 'settings':
      showView('settings');
      setTitle(TITLES.settings);
      renderSettings();
      break;
    case 'questions':
      showView('questions');
      setTitle(TITLES.questions);
      await (await page('questions')).renderQuestions(params);
      break;
    case 'progress':
      showView('progress');
      setTitle(TITLES.progress);
      await (await page('progress')).renderProgress();
      break;
    case 'knowledge':
      showView('knowledge');
      setTitle(TITLES.knowledge);
      await (await page('knowledge')).renderKnowledge(a, params);
      break;
    case 'today':
      showView('today');
      setTitle(TITLES.today);
      await (await page('pages')).renderToday();
      break;
    case 'notebook':
      showView('notebook');
      setTitle(TITLES.notebook);
      await (await page('notebook')).renderNotebook(params);
      break;
    case 'practice':
      showView('practice');
      setTitle(TITLES.practice);
      await (await page('pages')).renderPractice(params);
      break;
    case 'search':
      showView('search');
      setTitle(TITLES.search);
      await (await page('pages')).renderSearch(params);
      break;
    case 'import':
      showView('import');
      setTitle(TITLES.import);
      await (await page('pages')).renderImport(params);
      break;
    case 'feedback':
      showView('feedback');
      setTitle(TITLES.feedback);
      await (await page('feedback')).renderFeedbackInbox();
      break;
    case 'whiteboard':
      showView('whiteboard');
      setTitle(TITLES.whiteboard);
      await (await page('whiteboard')).renderWhiteboard(a);
      break;
    default:
      location.replace('#/chat');
  }
  $('#main').scrollTop = 0;
}

/* ---------------- sidebar collapse (desktop rail) ---------------- */
function applySidebar() {
  const collapsed = !!state.settings.sidebarCollapsed;
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  const btn = $('#collapseSidebar');
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  btn.setAttribute('aria-label', label);
  btn.setAttribute('data-bs-original-title', label);
  bootstrap.Tooltip.getInstance(btn)?.setContent({ '.tooltip-inner': label });
}

/* ---------------- AI status ---------------- */
/** The model name lives in Settings; the sidebar only shows a line when something needs attention. */
function renderAiStatus() {
  const pill = $('#modelPill');
  const text = $('#modelPillText');
  if (!pill || !text) return;
  let warn = '';
  let title = '';
  if (state.settings.answerMode === 'offline') {
    warn = 'Saving credits · own material';
    title = 'Questions are answered from your documents, lessons and flashcards (Settings → Answers).';
  } else if (state.aiUnavailable === 'credit') {
    warn = 'AI credit used up · offline answers';
    title = 'Top up your API credit to restore full AI answers.';
  } else if (state.modelInfo === null) {
    warn = 'AI offline';
    title = 'The /api routes are not reachable. Deploy to Vercel or run `vercel dev`.';
  } else if (state.modelInfo && !state.modelInfo.configured) {
    warn = 'Demo mode (no API key)';
    title = 'Add an API key in Vercel to connect a model.';
  }
  // Learners are not told about API keys or credit; the owner sees the reason.
  if (!isOwnerView()) warn = '';
  pill.hidden = !warn;
  pill.classList.toggle('warn', Boolean(warn));
  text.textContent = warn;
  pill.title = title;
}
document.addEventListener('ai:status', renderAiStatus);
document.addEventListener('account:ready', renderAiStatus);

async function loadModelInfo() {
  try {
    const r = await fetch('/api/models');
    if (!r.ok) throw new Error(r.status);
    state.modelInfo = await r.json();
  } catch {
    state.modelInfo = null;
  }
  renderAiStatus();
  renderAccountPill(); // the Support entry needs the donation link
  document.dispatchEvent(new CustomEvent('models:ready'));
  if (document.body.dataset.view === 'settings') renderSettings();
}

/* ---------------- boot ---------------- */
const BANNERS = {
  storage: {
    icon: 'bi-window-stack',
    title: 'Another tab is using an older version of this app',
    text: 'Close the other SmartMedicineLM tabs (or restart your browser), then tap Reload. Your saved work is safe.',
  },
  'storage-error': {
    icon: 'bi-exclamation-triangle',
    title: 'This browser would not open its storage',
    text: 'Chats and progress cannot be saved right now. Private browsing blocks storage; otherwise closing other tabs and reloading usually fixes it.',
  },
};

function showBanner(kind, err) {
  const b = BANNERS[kind] || BANNERS['storage-error'];
  let el = $('#appBanner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'appBanner';
    el.className = 'app-banner';
    el.setAttribute('role', 'alert');
    document.body.prepend(el);
  }
  el.hidden = false;
  document.body.classList.add('has-banner');
  el.innerHTML = `<i class="bi ${b.icon}"></i><div><b>${b.title}</b><div class="small">${b.text}${err && !BANNERS[kind] ? ` (${escapeHtml(String(err.message || err).slice(0, 80))})` : ''}</div></div>
    <button class="btn btn-sm btn-light ms-auto" type="button" id="bannerReload">Reload</button>`;
  $('#bannerReload').addEventListener('click', () => location.reload());
}

const hideBanner = () => {
  const el = $('#appBanner');
  if (el) el.hidden = true;
  document.body.classList.remove('has-banner');
};

async function boot() {
  applyTheme();
  document.getElementById('nightToggle')?.addEventListener('click', toggleNight);
  earlyAuthScreen();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  applySidebar();

  $$('[data-bs-toggle="tooltip"]').forEach((el) => new bootstrap.Tooltip(el, { trigger: 'hover' }));
  $('#collapseSidebar').addEventListener('click', () => {
    saveSettings({ sidebarCollapsed: !state.settings.sidebarCollapsed });
    applySidebar();
  });
  $('#newChatBtn').addEventListener('click', () => {
    startNewChat();
    if (location.hash !== '#/chat') location.hash = '#/chat';
    closeOffcanvas();
  });
  // Close the mobile menu after any navigation tap.
  $$('.side-link').forEach((a) => a.addEventListener('click', closeOffcanvas));
  // Keyboard shortcut: Ctrl/Cmd+Shift+O = new chat (like most AI workspaces).
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      $('#newChatBtn').click();
    }
  });

  initChat();
  initLibrary();
  initNav();
  initInstall();
  initPullRefresh();
  warmIndex(); // the library search index is ready before the first question
  initAmbientRecall();
  initViewer();
  initLearn();

  // Navigation first: even if start-up work below fails, the app still opens and routes.
  window.addEventListener('hashchange', route);
  document.addEventListener('storage:blocked', () => showBanner('storage'));
  document.addEventListener('storage:unblocked', () => hideBanner());

  const step = async (name, fn, onFail) => {
    try {
      await fn();
    } catch (err) {
      console.error(`${name} failed`, err);
      onFail?.(err);
    }
  };

  await step('storage', () => Promise.all([loadChats(), loadDocuments(), loadKnowledge()]), (err) =>
    showBanner(err?.message === 'STORAGE_BLOCKED' || err?.blocked ? 'storage' : 'storage-error', err)
  );
  renderChatList();
  updateDueBadge().catch(() => {});
  requestPersistence();
  loadModelInfo();

  const warmWhenEntered = () => {
    if (!document.documentElement.classList.contains('auth-pending') && !document.getElementById('authScreen')) warmPages();
  };
  document.addEventListener('account:ready', warmWhenEntered);

  restoreAccount(); // a signed-in device shows its account and starts syncing right away
  await route();
  document.body.classList.add('ready');
  warmWhenEntered();
  // documents uploaded before the letter repair existed are fixed once, in the background
  setTimeout(repairStoredText, 5000);

  // Everything below is optional: accounts, Excel files, background indexing.
  // Never leave the app hidden if the account check itself breaks.
  await step('accounts', initAccount, () => document.documentElement.classList.remove('auth-pending'));
  await step('local files', initLocalFiles);
  document.addEventListener('localfiles:status', renderBackupPill);
  // signing in or out changes whether the backup reminder is needed
  for (const ev of ['account:ready', 'sync:applied', 'account:signedout']) document.addEventListener(ev, renderBackupPill);
  document.addEventListener('localfiles:restored', async (e) => {
    await Promise.all([loadChats(), loadDocuments(), reloadKnowledge()]);
    invalidateIndex();
    renderChatList();
    updateDueBadge().catch(() => {});
    toast(`Restored ${e.detail.restored} records from your saved Excel file.`, 'success', 5000);
    route();
  });

  // Another device's changes arrived: refresh only what depends on the stores that actually changed.
  document.addEventListener('sync:applied', async (e) => {
    const stores = Array.isArray(e?.detail?.stores) ? new Set(e.detail.stores) : null;
    const docsChanged = !stores || stores.has('documents') || stores.has('chunks');
    const chatsChanged = !stores || stores.has('chats') || stores.has('messages');
    const knChanged = !stores || stores.has('mastery') || stores.has('graph') || stores.has('attempts') || stores.has('questions');
    const cardsChanged = !stores || stores.has('flashcards');
    const jobs = [];
    if (chatsChanged) jobs.push(loadChats());
    if (docsChanged) jobs.push(loadDocuments());
    if (knChanged) jobs.push(reloadKnowledge());
    if (jobs.length) await Promise.all(jobs);
    if (docsChanged) {
      invalidateIndex();
      invalidateVectors();
      scheduleIndexing();
    }
    if (chatsChanged) renderChatList();
    if (cardsChanged) updateDueBadge().catch(() => {});
    if (!document.querySelector('#view-chat:not([hidden]) .msg') && !document.querySelector('.view:not([hidden]) .q-card')) route();
  });
  setTimeout(scheduleIndexing, 3000); // index existing documents by meaning in the background
  try {
    if (localStorage.getItem('sm_book_anki_job_v1')) {
      import('./book-to-anki.js').then((m) => m.autoResumeBookJobIfNeeded(() => updateDueBadge().catch(() => {}))).catch(() => {});
    }
  } catch { /* ignore */ }
  // Instant repeat visits and offline use: the app is served from the phone (sw.js); a new
  // version downloads in the background as a complete set, then a "Refresh" offer appears.
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'sm-update-ready') showUpdateReady();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') navigator.serviceWorker.controller?.postMessage({ type: 'sm-check' });
    });
  }
}

/** A quiet offer to switch to the newer version that has just finished downloading. */
function showUpdateReady() {
  if (document.getElementById('updateReady')) return;
  const bar = document.createElement('div');
  bar.id = 'updateReady';
  bar.className = 'update-ready';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<i class="bi bi-stars"></i><span>A new version of SmartMedicineLM is ready.</span><button type="button" class="btn btn-sm btn-light">Refresh</button><button type="button" class="btn-close btn-close-white" aria-label="Later"></button>';
  bar.querySelector('.btn-light').addEventListener('click', () => location.reload());
  bar.querySelector('.btn-close').addEventListener('click', () => bar.remove());
  document.body.appendChild(bar);
}

boot().catch((err) => {
  console.error(err);
  toast(`Startup error: ${err.message}`, 'danger', 10000);
});

// Copyright year follows the clock, so it rolls over on 1 January by itself.
document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });
