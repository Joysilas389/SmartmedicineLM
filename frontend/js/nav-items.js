/*
 * Navigation model, shared by the desktop sidebar, the phone tab bar and its sheets, and the
 * in-page tabs. Pure data and small functions (no DOM), so it is easy to test and the three
 * menus can never drift apart.
 */

/** Phone bottom bar. A tab either links straight to a view or opens a sheet. */
export const TABS = [
  { id: 'today', icon: 'bi-sunrise', label: 'Today', href: '#/today' },
  { id: 'chat', icon: 'bi-chat-left-text', label: 'Chat', href: '#/chat' },
  { id: 'study', icon: 'bi-mortarboard', label: 'Study', sheet: 'study' },
  { id: 'library', icon: 'bi-journal-medical', label: 'Library', href: '#/library' },
  { id: 'me', icon: 'bi-person-circle', label: 'Me', sheet: 'me' },
];

export const STUDY_ITEMS = [
  { view: 'learn', icon: 'bi-mortarboard', label: 'Learn', sub: 'Guided topics and lessons' },
  { view: 'questions', icon: 'bi-ui-checks', label: 'Questions', sub: 'Vignettes and question blocks' },
  { view: 'flashcards', icon: 'bi-stack', label: 'Flashcards', sub: 'Spaced review', badge: 'due' },
  { view: 'practice', icon: 'bi-calculator', label: 'Practice', sub: 'ECG, physiology, calculations' },
];

export const ME_ITEMS = [
  { view: 'progress', icon: 'bi-graph-up', label: 'Progress', sub: 'Scores and concept map' },
  { view: 'notebook', icon: 'bi-journal-bookmark', label: 'Notebook', sub: 'Mistakes, highlights, bookmarks' },
  { view: 'whiteboard', icon: 'bi-easel', label: 'Whiteboard', sub: 'Draw and map ideas' },
];

/** Which bottom tab lights up for a view. */
export function tabFor(view) {
  if (view === 'chat') return 'chat';
  if (view === 'today') return 'today';
  if (['library', 'sources', 'viewer'].includes(view)) return 'library';
  if (STUDY_ITEMS.some((i) => i.view === view)) return 'study';
  return 'me'; // progress, knowledge, notebook, whiteboard, settings, search, feedback…
}

/** Which sidebar link lights up for a view (merged pages light their parent). */
export function navFor(view) {
  return { sources: 'library', viewer: 'library', knowledge: 'progress' }[view] || view;
}

/** Pages that share one place in the menu show tabs at the top. */
export const PAGE_TABS = {
  library: [
    { view: 'library', label: 'Documents', icon: 'bi-journal-medical' },
    { view: 'sources', label: 'Sources & citations', icon: 'bi-bookmark-check' },
  ],
  progress: [
    { view: 'progress', label: 'Overview', icon: 'bi-graph-up' },
    { view: 'knowledge', label: 'Concept map', icon: 'bi-diagram-3' },
  ],
};
export function pageTabsFor(view) {
  const group = { library: 'library', sources: 'library', progress: 'progress', knowledge: 'progress' }[view];
  return group ? PAGE_TABS[group] : null;
}

/** Account menu entries (desktop dropdown and the phone "Me" sheet). */
export function accountItems({ enabled = false, user = null, donate = null, installable = false } = {}) {
  const items = [{ id: 'settings', icon: 'bi-gear', label: 'Settings', href: '#/settings' }];
  if (installable) items.push({ id: 'install', icon: 'bi-plus-square', label: 'Add to Home Screen' });
  if (user) items.push({ id: 'feedback', icon: 'bi-chat-heart', label: 'Send feedback' });
  if (user?.owner) items.push({ id: 'inbox', icon: 'bi-inbox', label: 'Owner dashboard', href: '#/feedback' });
  items.push({ id: 'share', icon: 'bi-share', label: 'Share SmartMedicineLM' });
  if (donate) items.push({ id: 'support', icon: 'bi-heart-fill', label: 'Support SmartMedicineLM', href: donate, external: true, tone: 'support' });
  if (enabled && user) items.push({ divider: true }, { id: 'signout', icon: 'bi-box-arrow-right', label: 'Sign out' });
  if (enabled && !user) items.push({ divider: true }, { id: 'signin', icon: 'bi-person', label: 'Sign in' });
  return items;
}

/*
 * The gentle Support card on Today: at most once every 30 days, only once the learner has
 * actually used the app, shown for that one day unless dismissed. Never a pop-up.
 */
export const SUPPORT_EVERY = 30 * 86400000;
const DAY = 86400000;
export function supportCardState({ donate, active, shownAt = 0, dismissedAt = 0, now = Date.now() } = {}) {
  if (!donate || !active) return { show: false, markShown: false };
  if (now - shownAt >= SUPPORT_EVERY) return { show: true, markShown: true };
  return { show: now - shownAt < DAY && dismissedAt < shownAt, markShown: false };
}
