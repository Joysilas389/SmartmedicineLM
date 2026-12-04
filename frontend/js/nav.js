/*
 * Phone tab bar (Today · Chat · Study · Library · Me) with its two sheets, the in-page tabs for
 * merged pages (Library | Sources, Progress | Concept map), and the account-menu actions.
 */
import { state } from './state.js';
import { $, $$, escapeHtml } from './ui.js';
import { TABS, STUDY_ITEMS, ME_ITEMS, tabFor, pageTabsFor, accountItems } from './nav-items.js';
import { accountAction, showAuthScreen } from './account.js';
import { openFeedback } from './feedback.js';
import { isStandalone } from './install.js';
import { openShareDialog } from './social-share.js';

let currentView = '';

export function initNav() {
  // bottom bar
  const bar = document.createElement('nav');
  bar.className = 'tab-bar d-lg-none';
  bar.id = 'tabBar';
  bar.setAttribute('aria-label', 'Main sections');
  bar.innerHTML = TABS.map(
    (t) =>
      `${t.href ? `<a href="${t.href}"` : `<button type="button" data-sheet="${t.sheet}"`} class="tab" data-tab="${t.id}">
        <span class="tab-ico"><i class="bi ${t.icon}"></i>${t.id === 'study' ? '<span class="tab-badge" id="tabDue" hidden></span>' : ''}</span><span class="tab-label">${t.label}</span>
      ${t.href ? '</a>' : '</button>'}`,
  ).join('');
  document.body.appendChild(bar);

  // sheets
  for (const id of ['study', 'me']) {
    const el = document.createElement('div');
    el.className = 'offcanvas offcanvas-bottom nav-sheet d-lg-none';
    el.id = `${id}Sheet`;
    el.tabIndex = -1;
    el.setAttribute('aria-label', id === 'study' ? 'Study' : 'Me');
    document.body.appendChild(el);
  }
  renderStudySheet();
  renderMeSheet();
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sheet]');
    if (!b) return;
    bootstrap.Offcanvas.getOrCreateInstance(`#${b.dataset.sheet}Sheet`).toggle();
  });
  // close a sheet when its link is followed
  document.addEventListener('click', (e) => {
    const link = e.target.closest('.nav-sheet a[href^="#/"]');
    if (link) bootstrap.Offcanvas.getInstance(link.closest('.nav-sheet'))?.hide();
  });

  // menu actions shared by the sidebar dropdown and the Me sheet
  document.addEventListener('click', (e) => {
    const it = e.target.closest('[data-menu]');
    if (!it) return;
    const id = it.dataset.menu;
    if (id === 'feedback') {
      e.preventDefault();
      closeSheets();
      openFeedback();
    } else if (id === 'signout') {
      e.preventDefault();
      accountAction('signout', () => {});
    } else if (id === 'share') {
      e.preventDefault();
      closeSheets();
      openShareDialog();
    } else if (id === 'install') {
      closeSheets(); // install.js handles the click itself
    } else if (id === 'signin') {
      e.preventDefault();
      closeSheets();
      showAuthScreen('login');
    }
  });

  // mirror the flashcard due badge on the Study tab
  const due = $('#dueBadge');
  if (due) {
    const copy = () => {
      const t = $('#tabDue');
      if (!t) return;
      const n = due.classList.contains('d-none') ? '' : due.textContent.trim();
      t.hidden = !n;
      t.textContent = n;
      $$('.nav-sheet [data-due]').forEach((x) => {
        x.hidden = !n;
        x.textContent = n;
      });
    };
    new MutationObserver(copy).observe(due, { attributes: true, childList: true, characterData: true, subtree: true });
    copy();
  }

  for (const ev of ['account:render', 'models:ready']) document.addEventListener(ev, renderMeSheet);

  // page tabs host, under the top bar
  const host = document.createElement('nav');
  host.className = 'page-tabs';
  host.id = 'pageTabs';
  host.hidden = true;
  host.setAttribute('aria-label', 'Page sections');
  $('.topbar').after(host);
}

function closeSheets() {
  $$('.nav-sheet.show').forEach((s) => bootstrap.Offcanvas.getInstance(s)?.hide());
}

const sheetHead = (title) => `<div class="offcanvas-header"><span class="sheet-grip" aria-hidden="true"></span><h2 class="offcanvas-title h6">${title}</h2>
  <button type="button" class="btn-close" data-bs-dismiss="offcanvas" aria-label="Close"></button></div>`;

const tile = (i) => `<a class="sheet-tile" href="#/${i.view}" data-view="${i.view}"><i class="bi ${i.icon}"></i><span><b>${i.label}</b><small>${i.sub}</small></span>${
  i.badge ? '<span class="tab-badge static" data-due hidden></span>' : ''
}</a>`;

function renderStudySheet() {
  const el = $('#studySheet');
  if (el) el.innerHTML = `${sheetHead('Study')}<div class="offcanvas-body"><div class="sheet-grid">${STUDY_ITEMS.map(tile).join('')}</div></div>`;
}

function renderMeSheet() {
  const el = $('#meSheet');
  if (!el) return;
  const a = state.account || {};
  const user = a.enabled ? a.user : null;
  const head = user
    ? `<div class="me-card"><span class="avatar lg">${escapeHtml((user.name || user.email)[0].toUpperCase())}</span><div class="min-w-0"><b class="d-block text-truncate">${escapeHtml(user.name || 'Your account')}</b><small class="text-body-secondary text-truncate d-block">${escapeHtml(user.email)}</small></div></div>`
    : '';
  const items = accountItems({ enabled: a.enabled, user, donate: state.modelInfo?.donate, installable: !isStandalone() }).filter((x) => !x.divider);
  el.innerHTML = `${sheetHead('Me')}<div class="offcanvas-body">${head}
    <div class="sheet-grid">${ME_ITEMS.map(tile).join('')}</div>
    <div class="sheet-list">${items
      .map((it) =>
        it.href
          ? `<a href="${escapeHtml(it.href)}" data-menu="${it.id}" class="${it.tone ? `tone-${it.tone}` : ''}"${it.external ? ' target="_blank" rel="noopener noreferrer"' : ''}><i class="bi ${it.icon}"></i>${escapeHtml(it.label)}<i class="bi bi-chevron-right ms-auto"></i></a>`
          : `<button type="button" data-menu="${it.id}"${it.id === 'install' ? ' data-install' : ''}><i class="bi ${it.icon}"></i>${escapeHtml(it.label)}<i class="bi bi-chevron-right ms-auto"></i></button>`,
      )
      .join('')}</div></div>`;
  markSheets();
}

function markSheets() {
  $$('.nav-sheet .sheet-tile').forEach((t) => t.classList.toggle('active', t.dataset.view === currentView || (currentView === 'knowledge' && t.dataset.view === 'progress')));
}

/** Called on every route change. */
export function updateNav(view) {
  currentView = view;
  const tab = tabFor(view);
  $$('#tabBar .tab').forEach((t) => {
    const on = t.dataset.tab === tab;
    t.classList.toggle('active', on);
    if (on) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  markSheets();
  const host = $('#pageTabs');
  if (!host) return;
  const tabs = pageTabsFor(view);
  host.hidden = !tabs;
  host.innerHTML = tabs
    ? tabs.map((t) => `<a href="#/${t.view}" class="${t.view === view ? 'active' : ''}"${t.view === view ? ' aria-current="page"' : ''}><i class="bi ${t.icon}"></i>${t.label}</a>`).join('')
    : '';
}
