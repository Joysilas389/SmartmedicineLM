import { bookQuotes, bestSentence, recordTested, topSentences, pageSentencesForAI, cleanSectionLabel, readBookPick, isFirstAidDoc, preferredFirstAidDoc, isFirstAidContentPage, mapQAPairToDoc, extractAnswerFromLesson, extractConceptFromLesson, extractResponseSummary } from './tested-notes.js';
import { generateJson } from './ai-tasks.js';
import { logMistake, noteAnswer } from './mistakes.js';
import { isPastedVignette } from './vignette-rule.js';
import { initTutor, activeSession, addQuestion, setLesson, removeQuestion, removeChatQuestions, breakCardHtml, runBreak, openTutorPanel, setChatFocus } from './tutor.js';
import { printedPage } from './page-labels.js';
import { studyPages } from './study-pages.js';
/* Chat workspace: history, composer, retrieval → teaching controller → streaming render. */
import { state, saveSettings, POLICY_TOGGLES, isOwnerView } from './state.js';
import { db } from './store.js';
import { $, $$, uid, escapeHtml, safeImageSrc, toast, confirmDialog, promptDialog, selectDialog, downloadText, debounce } from './ui.js';
import { CHAT_TOPICS, OTHER_TOPIC, classifyChatTopic, topicIcon, shortTopicLabel } from './chat-classifier.js';
import { renderMessage, handleDiagramAction, extractConceptBlock, markDeckAdded } from './render.js';
import { planFor, mergeLessonBlock, recordEvidence } from './knowledge-store.js';
import { enableHighlighting } from './highlights.js';
import { suggestPrompts, classifyInput, PROMPT_LIBRARY, firstPlaceholder } from './prompt-coach.js';
import { graph } from './knowledge-store.js';
import { offlineAnswer } from './offline-gather.js';
import { estimateCost, formatUsd, SYSTEM_PROMPT_CHARS, pricesForModel } from './cost.js';
import { checkCitations } from './validators.js';
import { search, indexReady } from './retrieval.js';
import { imageForModel, classifyFile } from './ingestion.js';
import { uploadFiles } from './library.js';
import { addCards } from './flashcards.js';
import { openBookletSetup, bookletOpening, bookletBarHtml, printPages, buildStoryMap } from './booklet.js';
import { questionHeadings, questionsDone, nextRange, looksCutOffMidSentence, formatPastedQuestionDisplay, replaceFencedBlock } from './booklet-pure.js';
import { continuationBase, stitch } from './continue-text.js';
import { openDialogue } from './dialogue.js';
import { findMemoryEchoes, renderMemoryEchoesHtml } from './memory-echo.js';
import { docsForExam, examLabel } from './exams.js';

const els = {};
const composer = { images: [], pinned: null, uploads: new Map(), imageKind: 'auto', imageTask: 'explain' };

/* Phase 3: what kind of medical image is attached, and whether to explain it or practise reading it. */
const IMAGE_KIND_OPTIONS = [
  ['auto', 'Auto-detect'],
  ['ecg', 'ECG'],
  ['radiology', 'X-ray / CT / MRI'],
  ['histology', 'Histology'],
  ['pathology', 'Pathology'],
  ['clinical', 'Clinical photo'],
  ['diagram', 'Diagram / notes'],
];
let lastRequest = null;
let allMessagesCache = null;
let allReportsCache = null;
if (typeof document !== 'undefined') {
  const clearMsgCache = () => {
    allMessagesCache = null;
    allReportsCache = null;
  };
  document.addEventListener('db:changed', clearMsgCache);
  document.addEventListener('sync:applied', clearMsgCache);
}
async function cachedAllMessages() {
  if (!allMessagesCache) allMessagesCache = await db.all('messages');
  return allMessagesCache;
}
async function cachedReports() {
  if (!allReportsCache) allReportsCache = await db.all('reports');
  return allReportsCache;
}

const BRAND_SVG = document.querySelector('.brand-mark')?.innerHTML || '';
const MODE_LABEL = { auto: 'Auto', learn: 'Learn', review: 'Review', recall: 'Active recall', booklet: 'Illustrated', spoterror: 'Spot the error', vignette: 'Case breakdown' };
const KNOW_LABEL = { hybrid: 'Hybrid', library: 'My library', general: 'General' };
const TAG_LABEL = { learn: 'Learn', review: 'Review', recall: 'Active recall', concise: 'Direct answer', standard: 'Explain', image: 'Image', image_quiz: 'Image practice', image_eval: 'Image feedback', continue: 'Continued', offline: 'Offline · your material', booklet: 'Illustrated notes', spoterror: 'Spot the error', vignette: 'Case breakdown', case: 'Clinical case', compare: 'Compare' };

export function currentChat() {
  return state.chats.find((c) => c.id === state.currentChatId) || null;
}

/* ============================== init ============================== */
/** A pasted exam question (a long stem that asks for one answer): the same rule as the server. */
const isPastedQuestion = isPastedVignette;

/** A tutor session started right after a question was pasted: that question becomes number 1. */
async function countOpenQuestion() {
  const chat = currentChat();
  if (!chat) return;
  const msgs = (await db.byIndex('messages', 'chatId', chat.id)).sort((a, b) => a.createdAt - b.createdAt);
  const users = msgs.filter((m) => m.role === 'user');
  const last = users[users.length - 1];
  if (!last || last.tutorN || Date.now() - last.createdAt > 3 * 3600e3 || !isPastedQuestion(last.content || '')) return;
  const tutor = activeSession();
  if (!tutor) return;
  last.tutorN = addQuestion({ chatId: chat.id, userId: last.id });
  last.tutorGoal = tutor.goal;
  await db.put('messages', last);
  const ai = msgs.find((m) => m.role === 'assistant' && m.createdAt >= last.createdAt);
  if (ai) {
    ai.tutorN = last.tutorN;
    await db.put('messages', ai);
    setLesson(last.tutorN, ai.id);
  }
}

export function initChat() {
  initTutor();
  Object.assign(els, {
    thread: $('#thread'),
    empty: $('#emptyState'),
    form: $('#composer'),
    input: $('#prompt'),
    send: $('#sendBtn'),
    chips: $('#composerChips'),
    list: $('#chatList'),
    search: $('#chatSearch'),
    title: $('#topbarTitle'),
    menu: $('#chatMenu'),
    mic: $('#micBtn'),
    drop: $('#dropOverlay'),
  });
  document.addEventListener('tutor:started', () => countOpenQuestion().catch(() => {}));
  // Keep the conversation from sliding sideways (a scrollIntoView or a stray wide element can nudge it).
  els.thread?.addEventListener('scroll', () => { if (els.thread.scrollLeft) els.thread.scrollLeft = 0; }, { passive: true });

  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (state.streaming) stop();
    else send();
  });
  els.input.addEventListener('keydown', (e) => {
    const touch = matchMedia('(hover: none)').matches;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch) {
      e.preventDefault();
      if (!state.streaming) send();
    }
  });
  els.input.addEventListener('input', autosize);
  els.input.addEventListener('input', () => {
    clearTimeout(ideasTimer);
    ideasTimer = setTimeout(renderIdeas, 250);
  });
  buildPromptLibrary();
  els.input.addEventListener('paste', onPaste);

  $$('#starters .starter').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.action === 'attach-image') return $('#fileImage').click();
      els.input.value = b.dataset.prompt;
      autosize();
      send();
    })
  );

  // attach menu
  $$('[data-attach]').forEach((b) =>
    b.addEventListener('click', () => {
      const t = b.dataset.attach;
      if (t === 'pdf') $('#filePdf').click();
      if (t === 'image') $('#fileImage').click();
      if (t === 'doc') $('#fileDoc').click();
      if (t === 'library') openScopeModal();
    })
  );
  $('#filePdf').addEventListener('change', (e) => handleFiles(e.target.files, e.target));
  $('#fileDoc').addEventListener('change', (e) => handleFiles(e.target.files, e.target));
  $('#fileImage').addEventListener('change', (e) => handleFiles(e.target.files, e.target));

  // composer controls
  $$('input[name="mode"]').forEach((r) => r.addEventListener('change', () => saveSettings({ mode: r.value })));
  $('#bookletBtn')?.addEventListener('click', () => {
    bootstrap.Dropdown.getInstance($('#modeBtn'))?.hide();
    const typed = els.input.value.trim();
    els.input.value = '';
    autosize();
    openBooklet(typed);
  });
  $$('input[name="depth"]').forEach((r) => r.addEventListener('change', () => saveSettings({ depth: r.value })));
  $$('input[name="knowledge"]').forEach((r) => r.addEventListener('change', () => saveSettings({ knowledgeMode: r.value })));
  $$('input[name="webmode"]').forEach((r) => r.addEventListener('change', () => saveSettings({ webMode: r.value })));
  buildPolicyMenu();
  syncControls();
  document.addEventListener('settings:changed', syncControls);

  // thread delegation: citations, sources, diagrams, flashcards, copy, retry
  els.thread.addEventListener('click', onThreadClick);
  document.addEventListener('chats:regroup', () => {
    if (state.settings.chatView !== 'starred') {
      state.settings.chatView = state.settings.chatGrouping === 'flat' ? 'recent' : 'topics';
    }
    renderChatList();
  });
  // Interactive diagrams: turn a tapped diagram box or chain step into a follow-up question.
  els.thread.addEventListener('diagram:node', (e) => prefill(`In the diagram above, explain "${e.detail.label}": what causes it, and what does it lead to?`));
  els.thread.addEventListener('chain:step', (e) =>
    prefill(e.detail.prev ? `In the chain above, why does "${e.detail.prev}" lead to "${e.detail.step}"?` : `In the chain above, explain "${e.detail.step}" from first principles.`)
  );
  // Enhance visual redraws a plate in place; keep the new drawing in the saved message.
  els.thread.addEventListener('illust:replaced', async (e) => {
    const id = e.target.closest('.msg')?.dataset.id;
    if (!id || !e.detail?.old) return;
    const msg = await db.get('messages', id);
    if (!msg) return;
    const next = replaceFencedBlock(msg.content, e.detail.old, e.detail.code);
    if (next === msg.content) return;
    msg.content = next;
    await db.put('messages', msg);
  });

  // sidebar list + quick-view bar
  ensureChatViewBar();
  els.search?.addEventListener('input', debounce(renderChatList, 120)); // searching chats now lives in Search everything
  $('#toggleArchived').addEventListener('click', (e) => {
    state.showArchived = !state.showArchived;
    e.target.textContent = state.showArchived ? 'Hide archived' : 'Show archived';
    renderChatList();
  });
  els.list.addEventListener('click', onChatListClick);

  // topbar chat menu
  $$('[data-chat-action]').forEach((b) => b.addEventListener('click', () => chatAction(b.dataset.chatAction, currentChat())));

  // scope modal
  $('#scopeSave').addEventListener('click', saveScope);
  $('#scopeAll').addEventListener('change', (e) => $$('#scopeList input').forEach((i) => (i.disabled = e.target.checked)));

  setupDragDrop();
  setupMic();
}

/* ============================== chat list ============================== */
export async function loadChats() {
  state.chats = (await db.all('chats')).sort((a, b) => b.updatedAt - a.updatedAt);
  renderChatList();
  // Non-blocking pass: auto-classify existing unlocked chats from their stored messages & concepts.
  autoClassifyUnlockedChats();
}

const CHAT_PAGE = 60;
let chatListLimit = CHAT_PAGE;

/* ---------------- chat list: auto-classified by topic + quick-view bar ---------------- */
const OTHER = OTHER_TOPIC;
const GROUP_PAGE = 25;
const subjectCache = new Map();
const chatTextCache = new Map();
const groupShowAll = new Set();
let autoClassifyInFlight = false;

function cleanCoreTitle(chat) {
  return String(chat?.booklet?.topic || chat?.title || '')
    .replace(/^Booklet\s*·\s*/i, '')
    .replace(/\s+—\s+(From zero|Review|Recall)\s*$/i, '')
    .trim() || 'this topic';
}

function buildChatCacheEntry(msgs) {
  const list = Array.isArray(msgs) ? msgs : [];
  // Keep opening questions + latest turns so both the original question and recent focus inform classification.
  const sampled = list.length <= 12 ? list : [...list.slice(0, 4), ...list.slice(-8)];
  const messages = sampled
    .filter((m) => m && !m.error && m.content)
    .map((m) => ({ role: m.role, content: String(m.content).slice(0, 2200) }));
  const concepts = [];
  const seen = new Set();
  for (const m of list) {
    if (!m?.concept && !m?.system) continue;
    const k = `${m.system || ''}|${m.concept || ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    concepts.push({ name: m.concept || '', system: m.system || '' });
  }
  return { messages, concepts, sig: `${list.length}|${list.at(-1)?.id || ''}|${concepts.length}` };
}

function collectChatConcepts(chat, cache = null, extraMsg = null) {
  const concepts = [...(cache?.concepts || [])];
  if (extraMsg && (extraMsg.concept || extraMsg.system)) {
    concepts.push({ name: extraMsg.concept || '', system: extraMsg.system || '' });
  }
  const cleanTitle = cleanCoreTitle(chat);
  const gMatch = graph.match(cleanTitle) || graph.find(cleanTitle);
  if (gMatch) concepts.push({ name: gMatch.name, system: gMatch.system });
  return concepts;
}

/** The medical topic a chat belongs to: respects manual edits (`subjectLocked`) or auto-classifies with multi-signal NLP. */
export function subjectOf(chat) {
  if (!chat) return OTHER;
  if (chat.subjectLocked && chat.subject) return chat.subject;
  const cached = chatTextCache.get(chat.id);
  const key = `${chat.id}|${chat.title || ''}|${(chat.tags || []).join(',')}|${chat.subject || ''}|${cached?.sig || ''}`;
  if (!subjectCache.has(key)) {
    const topic = classifyChatTopic({
      title: chat.title || '',
      messages: cached?.messages || [],
      tags: chat.tags || [],
      concepts: collectChatConcepts(chat, cached),
      existingSubject: chat.subject || '',
      subjectLocked: Boolean(chat.subjectLocked),
    });
    subjectCache.set(key, topic);
  }
  return subjectCache.get(key);
}

/** Auto-classify existing unlocked chats in the background using stored messages & concepts. */
async function autoClassifyUnlockedChats() {
  if (autoClassifyInFlight || !state.chats.length) return;
  autoClassifyInFlight = true;
  try {
    const allMsgs = await db.all('messages');
    const byChat = new Map();
    for (const m of allMsgs) {
      if (!m?.chatId) continue;
      if (!byChat.has(m.chatId)) byChat.set(m.chatId, []);
      byChat.get(m.chatId).push(m);
    }
    let changed = false;
    for (const chat of state.chats) {
      const msgs = (byChat.get(chat.id) || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const entry = buildChatCacheEntry(msgs);
      const prev = chatTextCache.get(chat.id);
      if (!prev || prev.sig !== entry.sig) {
        chatTextCache.set(chat.id, entry);
        changed = true;
      }
      if (chat.subjectLocked && chat.subject) continue;
      const detected = classifyChatTopic({
        title: chat.title || '',
        messages: entry.messages,
        tags: chat.tags || [],
        concepts: collectChatConcepts(chat, entry),
        existingSubject: chat.subject || '',
        subjectLocked: false,
      });
      if (detected && detected !== chat.subject) {
        chat.subject = detected;
        changed = true;
        await db.put('chats', chat);
      }
    }
    if (changed) {
      subjectCache.clear();
      renderChatList();
    }
  } catch { /* offline/unavailable store: title-based classification still active */ } finally {
    autoClassifyInFlight = false;
  }
}

function currentChatView() {
  if (state.settings.chatView === 'starred') return 'starred';
  if (state.settings.chatView === 'recent' || state.settings.chatGrouping === 'flat') return 'recent';
  return 'topics';
}

function ensureChatViewBar() {
  if (!els.list || els.viewBar) return els.viewBar;
  const existing = document.getElementById('chatViewBar');
  if (existing) {
    els.viewBar = existing;
    return existing;
  }
  const bar = document.createElement('div');
  bar.id = 'chatViewBar';
  bar.className = 'chat-view-bar';
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', 'Chat history view');
  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-chat-view]');
    if (!btn) return;
    const next = btn.dataset.chatView;
    if (state.showArchived) {
      state.showArchived = false;
      const tgl = $('#toggleArchived');
      if (tgl) tgl.textContent = 'Show archived';
    }
    if (next === 'topics') saveSettings({ chatView: 'topics', chatGrouping: 'grouped' });
    else if (next === 'recent') saveSettings({ chatView: 'recent', chatGrouping: 'flat' });
    else if (next === 'starred') saveSettings({ chatView: 'starred' });
    renderChatList();
  });
  els.list.insertAdjacentElement('beforebegin', bar);
  els.viewBar = bar;
  return bar;
}

function renderChatViewBar() {
  const bar = ensureChatViewBar();
  if (!bar) return;
  const active = state.chats.filter((c) => !c.archived);
  const view = state.showArchived ? '' : currentChatView();
  const topicCount = new Set(active.map(subjectOf).filter((t) => t && t !== OTHER)).size;
  const starredCount = active.filter((c) => c.favorite).length;
  bar.innerHTML = `<button type="button" class="chat-view-btn${view === 'topics' ? ' active' : ''}" data-chat-view="topics" role="tab" aria-selected="${view === 'topics'}" title="Group chats automatically by medical topic"><i class="bi bi-folder2-open"></i><span>By Topic</span></button>` +
    `<button type="button" class="chat-view-btn${view === 'recent' ? ' active' : ''}" data-chat-view="recent" role="tab" aria-selected="${view === 'recent'}" title="Sort all chats by most recent"><i class="bi bi-clock-history"></i><span>Recent</span></button>` +
    `<button type="button" class="chat-view-btn${view === 'starred' ? ' active' : ''}" data-chat-view="starred" role="tab" aria-selected="${view === 'starred'}" title="Show starred chats only"><i class="bi bi-star-fill"></i><span>Starred${starredCount ? ` (${starredCount})` : ''}</span></button>`;
  const head = els.list?.closest('.recent')?.querySelector('.recent-head');
  if (head) {
    let badge = head.querySelector('#chatTopicCount');
    if (!badge) {
      badge = document.createElement('span');
      badge.id = 'chatTopicCount';
      badge.className = 'chat-group-badge ms-1 me-auto';
      head.firstElementChild?.insertAdjacentElement('afterend', badge);
    }
    badge.hidden = !active.length;
    badge.textContent = `${topicCount} ${topicCount === 1 ? 'topic' : 'topics'}`;
    badge.title = `${topicCount} distinct medical ${topicCount === 1 ? 'topic' : 'topics'} in your chat history`;
  }
}

export function renderChatList() {
  renderChatViewBar();
  const q = (els.search?.value || '').trim().toLowerCase();
  const view = currentChatView();
  if (!q && !state.showArchived && view === 'topics') return renderGroupedChats();
  if (q !== renderChatList.lastQuery) {
    chatListLimit = CHAT_PAGE;
    renderChatList.lastQuery = q;
  }
  const chats = state.chats
    .filter((c) => (state.showArchived ? c.archived : !c.archived))
    .filter((c) => (!q && !state.showArchived && view === 'starred' ? Boolean(c.favorite) : true))
    .filter((c) => {
      if (!q) return true;
      // "#renal" filters by tag; anything else searches titles, tags, and classified topic.
      if (q.startsWith('#')) return (c.tags || []).some((t) => t.toLowerCase().startsWith(q.slice(1)));
      return c.title.toLowerCase().includes(q) || subjectOf(c).toLowerCase().includes(q) || (c.tags || []).some((t) => t.toLowerCase().includes(q));
    })
    .sort((a, b) => (view === 'recent' && !q ? b.updatedAt - a.updatedAt : (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || b.updatedAt - a.updatedAt));
  if (!chats.length) {
    const emptyMsg = q
      ? 'No chats match your search.'
      : state.showArchived
      ? 'No archived chats.'
      : view === 'starred'
      ? 'No starred chats yet. Star any chat from its ⋯ menu.'
      : 'Your chats will appear here.';
    els.list.innerHTML = `<li class="chat-list-empty">${emptyMsg}</li>`;
    return;
  }
  const shown = chats.slice(0, chatListLimit);
  els.list.innerHTML = shown.map((c) => chatItemHtml(c, { showTopic: true })).join('');
  if (chats.length > shown.length)
    els.list.insertAdjacentHTML(
      'beforeend',
      `<li class="chat-more"><button type="button" class="btn btn-sm btn-link" id="moreChats">Show ${Math.min(CHAT_PAGE, chats.length - shown.length)} more of ${chats.length}</button></li>`
    );
}

function chatItemHtml(c, { showTopic = false } = {}) {
  const cid = escapeHtml(c.id);
  const topic = subjectOf(c);
  const topicBadge = showTopic
    ? `<button type="button" class="chat-topic-pill flex-shrink-0 me-1" data-act="subject" title="Topic: ${escapeHtml(topic)}${c.subjectLocked ? ' (edited)' : ' (auto)'} — click to edit"><i class="bi ${topicIcon(topic)}"></i><span>${escapeHtml(shortTopicLabel(topic))}</span></button>`
    : '';
  return `<li class="chat-item${c.id === state.currentChatId ? ' active' : ''}" data-id="${cid}">
      <a href="#/chat/${cid}" title="${escapeHtml(c.title)}">${c.favorite ? '<i class="bi bi-star-fill"></i>' : ''}<span class="chat-title-text">${escapeHtml(c.title)}</span>${(c.tags || []).length ? `<span class="chat-tags">${c.tags.map((t) => `<span>#${escapeHtml(t)}</span>`).join('')}</span>` : ''}</a>${topicBadge}
      <div class="dropdown">
        <button class="btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Options for ${escapeHtml(c.title)}"><i class="bi bi-three-dots"></i></button>
        <ul class="dropdown-menu dropdown-menu-end">
          <li><button class="dropdown-item" data-act="subject"><i class="bi bi-tag me-2"></i>Edit topic…</button></li>
          <li><button class="dropdown-item" data-act="quiz"><i class="bi bi-lightning-charge me-2"></i>Quiz me on this chat</button></li>
          <li><button class="dropdown-item" data-act="booklet"><i class="bi bi-journal-richtext me-2"></i>Make Illustrated Note</button></li>
          <li><hr class="dropdown-divider"></li>
          <li><button class="dropdown-item" data-act="rename"><i class="bi bi-pencil me-2"></i>Rename</button></li>
          <li><button class="dropdown-item" data-act="tags"><i class="bi bi-hash me-2"></i>Tags…</button></li>
          <li><button class="dropdown-item" data-act="favorite"><i class="bi ${c.favorite ? 'bi-star-fill' : 'bi-star'} me-2"></i>${c.favorite ? 'Remove from favourites' : 'Add to favourites'}</button></li>
          <li><button class="dropdown-item" data-act="export"><i class="bi bi-download me-2"></i>Export</button></li>
          <li><button class="dropdown-item" data-act="archive"><i class="bi bi-archive me-2"></i>${c.archived ? 'Unarchive' : 'Archive'}</button></li>
          <li><hr class="dropdown-divider"></li>
          <li><button class="dropdown-item text-danger" data-act="delete"><i class="bi bi-trash me-2"></i>Delete</button></li>
        </ul>
      </div></li>`;
}

function renderGroupedChats() {
  const chats = state.chats.filter((c) => !c.archived).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!chats.length) {
    els.list.innerHTML = `<li class="chat-list-empty">Your chats will appear here.</li>`;
    return;
  }
  const groups = new Map();
  const favourites = chats.filter((c) => c.favorite);
  for (const c of chats) {
    if (c.favorite) continue;
    const g = subjectOf(c);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(c);
  }
  // Most recently used subject first: what you are working on stays at the top.
  const ordered = [...groups.entries()].sort((a, b) => b[1][0].updatedAt - a[1][0].updatedAt);
  const saved = state.settings.chatGroupsOpen || {};
  const current = state.currentChatId;
  const isOpen = (name, list, i) => (name in saved ? saved[name] : list.some((c) => c.id === current) || (i === 0 && !favourites.some((c) => c.id === current)));
  const section = (name, list, icon, i, showTopic = false) => {
    const open = isOpen(name, list, i);
    const limit = groupShowAll.has(name) ? list.length : GROUP_PAGE;
    return `<li class="chat-group"><button type="button" class="chat-group-head" data-group="${escapeHtml(name)}" aria-expanded="${open}">
        <i class="bi ${open ? 'bi-chevron-down' : 'bi-chevron-right'}"></i><i class="bi ${icon}"></i><span class="label">${escapeHtml(name)}</span><span class="chat-group-count">${list.length}</span></button></li>
      ${open ? list.slice(0, limit).map((c) => chatItemHtml(c, { showTopic })).join('') : ''}
      ${open && list.length > limit ? `<li class="chat-more"><button type="button" class="btn btn-sm btn-link" data-group-all="${escapeHtml(name)}">Show all ${list.length}</button></li>` : ''}`;
  };
  els.list.innerHTML =
    (favourites.length ? section('Favourites', favourites, 'bi-star-fill', -1, true) : '') +
    ordered.map(([name, list], i) => section(name, list, topicIcon(name), i, false)).join('');
}

function onChatListClick(e) {
  const head = e.target.closest('[data-group]');
  if (head) {
    const name = head.dataset.group;
    const open = head.getAttribute('aria-expanded') === 'true';
    saveSettings({ chatGroupsOpen: { ...(state.settings.chatGroupsOpen || {}), [name]: !open } });
    renderChatList();
    return;
  }
  const all = e.target.closest('[data-group-all]');
  if (all) {
    groupShowAll.add(all.dataset.groupAll);
    renderChatList();
    return;
  }
  if (e.target.closest('#moreChats')) {
    chatListLimit += CHAT_PAGE;
    renderChatList();
    return;
  }
  const act = e.target.closest('[data-act]');
  if (act) {
    e.preventDefault();
    e.stopPropagation();
    const id = act.closest('.chat-item')?.dataset.id;
    if (id) chatAction(act.dataset.act, state.chats.find((c) => c.id === id));
    return;
  }
  if (e.target.closest('a')) closeOffcanvas();
}

export function closeOffcanvas() {
  const oc = bootstrap.Offcanvas.getInstance($('#sidebar'));
  if (oc && matchMedia('(max-width: 991.98px)').matches) oc.hide();
}

async function chatAction(action, chat) {
  if (!chat) return;
  if (action === 'rename') {
    const name = await promptDialog('Rename chat', chat.title, 'Chat name');
    if (name) {
      const patch = { title: name };
      if (!chat.subjectLocked) {
        const cached = chatTextCache.get(chat.id);
        patch.subject = classifyChatTopic({
          title: name,
          messages: cached?.messages || [],
          tags: chat.tags || [],
          concepts: collectChatConcepts({ ...chat, title: name }, cached),
          existingSubject: chat.subject || '',
          subjectLocked: false,
        });
      }
      subjectCache.clear();
      await updateChat(chat, patch);
    }
  } else if (action === 'subject') {
    const currentTopic = subjectOf(chat);
    const statusNote = chat.subjectLocked ? 'edited manually' : `auto-detected: ${currentTopic}`;
    const options = [
      ['__auto__', 'Auto-detect topic'],
      ...CHAT_TOPICS.map((t) => [t.id, t.label]),
      [OTHER, OTHER],
    ];
    const selected = chat.subjectLocked && chat.subject ? chat.subject : currentTopic;
    const choice = await selectDialog('Edit topic', `Topic for "${chat.title}" (${statusNote})`, options, selected);
    if (choice === null) return;
    subjectCache.clear();
    if (choice === '__auto__') {
      const msgs = await chatMessages(chat.id);
      const entry = buildChatCacheEntry(msgs);
      chatTextCache.set(chat.id, entry);
      const detected = classifyChatTopic({
        title: chat.title || '',
        messages: entry.messages,
        tags: chat.tags || [],
        concepts: collectChatConcepts(chat, entry),
        existingSubject: '',
        subjectLocked: false,
      });
      await updateChat(chat, { subject: detected, subjectLocked: false }, false);
      toast(`Auto-classified under ${detected}.`, 'success', 2500);
    } else {
      await updateChat(chat, { subject: choice, subjectLocked: true }, false);
      toast(`Topic set to ${choice}.`, 'success', 2500);
    }
  } else if (action === 'quiz') {
    closeOffcanvas();
    const msgs = await chatMessages(chat.id);
    const entry = buildChatCacheEntry(msgs);
    chatTextCache.set(chat.id, entry);
    const topic = subjectOf(chat);
    const core = cleanCoreTitle(chat);
    const conceptNames = [...new Set(entry.concepts.map((c) => c.name).filter(Boolean))].slice(0, 4);
    const focus = conceptNames.length ? ` focusing on ${conceptNames.join(', ')}` : '';
    const opening = msgs.find((m) => m.role === 'user' && m.content)?.content?.replace(/\s+/g, ' ').trim().slice(0, 260);
    const ctx = opening && opening.toLowerCase() !== core.toLowerCase() ? `\n\nContext from my earlier question: "${opening}"` : '';
    await composeAndSend(
      `Quiz me on ${core}. Ask 3 targeted active-recall questions one at a time (${topic}${focus}), wait for my answer before revealing each explanation, and test mechanisms and common USMLE exam traps.${ctx}`,
      { newChat: true }
    );
  } else if (action === 'booklet') {
    closeOffcanvas();
    const core = cleanCoreTitle(chat);
    const topic = subjectOf(chat);
    const noteTopic = topic && topic !== OTHER ? `${core} (${topic})` : core;
    startBooklet({
      topic: noteTopic,
      total: 1,
      perBatch: 1,
      style: 'sketch',
      options: { illustrate: true, handwritten: true, spellOut: true, noTables: true, audit: true },
    });
  } else if (action === 'tags') {
    const raw = await promptDialog('Tags', (chat.tags || []).join(', '), 'Comma-separated, e.g. renal, step1, rotation');
    if (raw === null) return;
    const tags = [...new Set(raw.split(',').map((t) => t.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-')).filter(Boolean))].slice(0, 8);
    const patch = { tags };
    if (!chat.subjectLocked) {
      const cached = chatTextCache.get(chat.id);
      patch.subject = classifyChatTopic({
        title: chat.title || '',
        messages: cached?.messages || [],
        tags,
        concepts: collectChatConcepts(chat, cached),
        existingSubject: chat.subject || '',
        subjectLocked: false,
      });
    }
    subjectCache.clear();
    await updateChat(chat, patch, false);
  } else if (action === 'favorite') {
    await updateChat(chat, { favorite: !chat.favorite }, false);
  } else if (action === 'archive') {
    await updateChat(chat, { archived: !chat.archived }, false);
    toast(chat.archived ? 'Chat archived.' : 'Chat restored.');
    if (chat.archived && chat.id === state.currentChatId) {
      startNewChat({ focus: false });
      location.hash = '#/chat';
    }
  } else if (action === 'export') {
    const msgs = await chatMessages(chat.id);
    const md = [`# ${chat.title}`, '', ...msgs.map((m) => `## ${m.role === 'user' ? 'You' : 'SmartMedicineLM'}\n\n${m.content}${sourcesMarkdown(m)}\n`)].join('\n');
    downloadText(`${chat.title.replace(/[^\w\- ]+/g, '').slice(0, 60) || 'chat'}.md`, md);
  } else if (action === 'scope') {
    openScopeModal();
  } else if (action === 'delete') {
    if (!(await confirmDialog('Delete chat?', `"${chat.title}" and all its messages will be permanently deleted.`))) return;
    await db.delByIndex('messages', 'chatId', chat.id);
    await db.del('chats', chat.id);
    removeChatQuestions(chat.id);
    chatTextCache.delete(chat.id);
    subjectCache.clear();
    state.chats = state.chats.filter((c) => c.id !== chat.id);
    if (chat.id === state.currentChatId) {
      startNewChat({ focus: false });
      location.hash = '#/chat';
    }
    renderChatList();
    toast('Chat deleted.');
  }
  updateTopbar();
}

function sourcesMarkdown(m) {
  if (!m.sources?.length) return '';
  return '\n\nSources:\n' + m.sources.map((s) => `- [${s.tag}] ${s.docName}${s.page ? `, p. ${s.page}` : ''}`).join('\n');
}

async function updateChat(chat, patch, touch = true) {
  Object.assign(chat, patch, touch ? { updatedAt: Date.now() } : {});
  await db.put('chats', chat);
  renderChatList();
  updateTopbar();
}

async function chatMessages(chatId) {
  return (await db.byIndex('messages', 'chatId', chatId)).sort((a, b) => a.createdAt - b.createdAt);
}

/* ============================== open / new ============================== */
export function scrollToMessage(msgId) {
  if (!msgId || !els.thread) return false;
  const target = [...els.thread.querySelectorAll('.msg')].find((m) => m.dataset.id === msgId);
  if (!target) return false;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.remove('msg-echo-highlight');
  void target.offsetWidth;
  target.classList.add('msg-echo-highlight');
  setTimeout(() => target.classList.remove('msg-echo-highlight'), 2600);
  return true;
}

const mountedScenes3D = new Map();
const generatingScenes3D = new Set();
function destroyScene3D(msgId) {
  const inst = mountedScenes3D.get(msgId);
  if (inst) {
    inst.destroy?.();
    mountedScenes3D.delete(msgId);
  }
}
function destroyAllScenes3D() {
  for (const inst of mountedScenes3D.values()) inst.destroy?.();
  mountedScenes3D.clear();
  generatingScenes3D.clear();
}

export async function openChat(id, { focusMsgId = null, returnToCard = null } = {}) {
  if (state.streaming && state.currentChatId !== id) stop();
  destroyAllScenes3D();
  renderCardReturnBar(returnToCard);
  const chat = state.chats.find((c) => c.id === id);
  if (!chat) {
    location.hash = '#/chat';
    return;
  }
  state.currentChatId = id;
  const msgs = await chatMessages(id);
  const entry = buildChatCacheEntry(msgs);
  chatTextCache.set(id, entry);
  if (!chat.subjectLocked) {
    const detected = classifyChatTopic({
      title: chat.title || '',
      messages: entry.messages,
      tags: chat.tags || [],
      concepts: collectChatConcepts(chat, entry),
      existingSubject: chat.subject || '',
      subjectLocked: false,
    });
    if (detected && detected !== chat.subject) {
      chat.subject = detected;
      subjectCache.clear();
      await db.put('chats', chat);
    }
  }
  els.thread.querySelectorAll('.msg').forEach((m) => m.remove());
  els.empty.hidden = msgs.length > 0;
  for (const m of msgs) await appendMessage(m);
  renderChatList();
  updateTopbar();
  renderChips();
  if (!focusMsgId || !scrollToMessage(focusMsgId)) scrollToBottom(true);
}

export function startNewChat({ focus = true } = {}) {
  if (state.streaming) stop();
  destroyAllScenes3D();
  state.currentChatId = null;
  state.pendingScope = null;
  composer.pinned = null;
  els.thread.querySelectorAll('.msg').forEach((m) => m.remove());
  els.empty.hidden = false;
  renderChatList();
  updateTopbar();
  renderChips();
  if (focus && matchMedia('(hover: hover)').matches) els.input.focus();
}

export function updateTopbar() {
  const chat = currentChat();
  els.title.textContent = chat ? chat.title : 'New chat';
  els.menu.classList.toggle('d-none', !chat);
  if (chat) {
    $('[data-chat-action="favorite"] span').textContent = chat.favorite ? 'Remove from favourites' : 'Add to favourites';
    $('[data-chat-action="archive"] span').textContent = chat.archived ? 'Unarchive' : 'Archive';
  }
}

function renderCardReturnBar(returnToCard = null) {
  const bar = document.getElementById('cardReturnBar');
  if (!bar) return;
  if (!returnToCard) {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  bar.hidden = false;
  bar.innerHTML = `
    <span class="card-return-label"><i class="bi bi-stack me-1"></i>Studying: <strong>${escapeHtml(returnToCard.deck || 'Flashcards')}</strong></span>
    <div class="d-flex align-items-center gap-1">
      <button type="button" class="btn btn-sm btn-primary" id="backToCardBtn"><i class="bi bi-arrow-left me-1"></i>Back to card</button>
      <button type="button" class="btn btn-icon btn-sm" id="dismissCardReturnBtn" aria-label="Dismiss return bar"><i class="bi bi-x-lg"></i></button>
    </div>`;
  bar.querySelector('#backToCardBtn')?.addEventListener('click', async () => {
    renderCardReturnBar(null);
    const { resumeFromChat } = await import('./flashcards.js');
    resumeFromChat(returnToCard);
  });
  bar.querySelector('#dismissCardReturnBtn')?.addEventListener('click', () => renderCardReturnBar(null));
}

/** Used by Learn, the viewer and the library to start a prompt programmatically. */
export async function composeAndSend(text, { pinned = null, images = [], newChat = true, docIds = null, imageTask = null, imageKind = null, explainBack = false, booklet = null, bookletTurn = null, webMode = null, returnToCard = null, onChatCreated = null } = {}) {
  if (!newChat && state.currentChatId) location.hash = `#/chat/${state.currentChatId}`;
  else location.hash = '#/chat';
  await new Promise((r) => setTimeout(r, 0));
  if (newChat) startNewChat({ focus: false });
  renderCardReturnBar(returnToCard);
  composer.onChatCreated = onChatCreated;
  composer.newBooklet = booklet;
  composer.bookletTurn = bookletTurn;
  if (docIds) state.pendingScope = docIds;
  composer.pinned = pinned;
  composer.images.push(...images);
  if (imageTask) composer.imageTask = imageTask;
  if (imageKind) composer.imageKind = imageKind;
  composer.explainBack = explainBack;
  composer.webMode = webMode;
  els.input.value = text;
  autosize();
  renderChips();
  send();
}

export function prefill(text, { pinned = null, images = [] } = {}) {
  location.hash = state.currentChatId ? `#/chat/${state.currentChatId}` : '#/chat';
  if (pinned) composer.pinned = pinned;
  composer.images.push(...images);
  els.input.value = text;
  autosize();
  renderChips();
  els.input.focus();
}

/* ============================== title ============================== */
export function autoTitle(text) {
  const t = text.replace(/\s+/g, ' ').trim();
  const fromZero = /absolute zero|from zero|from scratch|know nothing/i.test(t);
  const review = /\b\d+[- ]?min(ute)?s?\b|\breview\b|\brecap\b/i.test(t);
  const test = /\b(test|quiz) me\b/i.test(t);
  let core = t
    .replace(/^(hi|hello|hey)[,!.\s]+/i, '')
    .replace(/^(please\s+)?(can|could) you\s+/i, '')
    .replace(/^(please\s+)?(teach|explain|tell|give|show|help|describe)( me)?( about| on| with)?\s+/i, '')
    .replace(/^(test|quiz) me( on| about)?\s*/i, '')
    .replace(/^(a|an)\s+\d+[- ]?min(ute)?s?\s+(review|recap|summary)\s+(of|on)\s+/i, '')
    .replace(/\bi know nothing about\b/gi, '')
    .replace(/\b(from (absolute )?zero|from scratch|in detail|please)\b/gi, '')
    .replace(/[?.!]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!core || core.length < 3) core = t.slice(0, 48) || 'New chat';
  core = core.charAt(0).toUpperCase() + core.slice(1);
  if (core.length > 46) core = core.slice(0, 44).replace(/\s\S*$/, '') + '…';
  const suffix = test ? ' — Recall' : fromZero ? ' — From zero' : review ? ' — Review' : '';
  return core + suffix;
}

/* ============================== sending ============================== */
async function send() {
  const text = els.input.value.trim();
  if (!text && !composer.images.length) return;
  if (composer.uploads.size) {
    toast('Wait for your files to finish processing, then send.', 'warning');
    return;
  }
  const ideasBox = document.getElementById('promptIdeas');
  if (ideasBox) ideasBox.hidden = true;
  const practising = composer.images.length && composer.imageTask === 'quiz';
  const prompt = text || (practising ? 'I want to read this image myself first.' : 'Explain this image from absolute zero.');

  let chat = currentChat();
  if (!chat) {
    chat = {
      id: uid('chat'),
      title: autoTitle(prompt),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      favorite: false,
      archived: false,
      docIds: state.pendingScope,
    };
    if (composer.newBooklet) {
      const b = composer.newBooklet;
      chat.booklet = { topic: b.topic.replace(/\s+/g, ' ').slice(0, 200), total: b.total, perBatch: b.perBatch, style: b.style || 'sketch', options: b.options, ...(b.repair ? { repair: b.repair } : {}) };
      if (b.total > 1) chat.title = `Booklet · ${chat.booklet.topic.length > 40 ? chat.booklet.topic.slice(0, 38).replace(/\s\S*$/, '') + '…' : chat.booklet.topic}`;
      composer.bookletTurn = b.total > 1 ? nextRange(b.total, 0, b.perBatch) : true;
    }
    const initMessages = [{ role: 'user', content: prompt.slice(0, 2200) }];
    chatTextCache.set(chat.id, { messages: initMessages, concepts: [], sig: `init|${prompt.length}` });
    chat.subject = classifyChatTopic({
      title: chat.title,
      messages: initMessages,
      tags: chat.tags || [],
      concepts: collectChatConcepts(chat),
      subjectLocked: false,
    });
    chat.subjectLocked = false;
    subjectCache.clear();
    state.pendingScope = null;
    state.chats.unshift(chat);
    await db.put('chats', chat);
    state.currentChatId = chat.id;
    history.replaceState(null, '', `#/chat/${chat.id}`);
    renderChatList();
    updateTopbar();
  }
  const onChatCreated = composer.onChatCreated;
  composer.onChatCreated = null;
  onChatCreated?.(chat.id);

  const images = composer.images.splice(0);
  const pinned = composer.pinned;
  composer.pinned = null;
  const explainBack = Boolean(composer.explainBack);
  composer.explainBack = false;
  const webModeOverride = composer.webMode || null;
  composer.webMode = null;
  const imageKind = composer.imageKind;
  const imageTask = images.length ? composer.imageTask : null;
  composer.imageTask = 'explain';
  const userMsg = {
    id: uid('msg'),
    chatId: chat.id,
    role: 'user',
    content: prompt,
    images: images.map((i) => i.preview),
    // Full-size copies stay on this device so an image-practice answer can be checked against the image.
    imageData: images.length ? images.map(({ mediaType, data }) => ({ mediaType, data })) : undefined,
    imageKind: images.length ? imageKind : undefined,
    imageTask: imageTask || undefined,
    explainBack: explainBack || undefined,
    webMode: webModeOverride || undefined,
    bookletTurn: composer.bookletTurn || undefined,
    context: pinned
      ? `${pinned.title}, p. ${pinned.page}`
      : images.length && (imageKind !== 'auto' || imageTask === 'quiz')
      ? [IMAGE_KIND_OPTIONS.find(([k]) => k === imageKind)?.[1], imageTask === 'quiz' ? 'reading practice' : ''].filter((x) => x && x !== 'Auto-detect').join(' · ')
      : '',
    createdAt: Date.now(),
  };
  composer.newBooklet = null;
  composer.bookletTurn = null;
  // In a tutor session every pasted question (including image-based vignettes) is numbered ("Question 24 of 100").
  const tutor = activeSession();
  if (tutor && imageTask !== 'quiz' && isPastedQuestion(userMsg.content)) {
    userMsg.tutorN = addQuestion({ chatId: chat.id, userId: userMsg.id });
    userMsg.tutorGoal = tutor.goal;
  }
  await db.put('messages', userMsg);
  els.input.value = '';
  autosize();
  renderChips();
  els.empty.hidden = true;
  await appendMessage(userMsg);
  scrollToBottom(true);

  await runAssistant(chat, userMsg, images, pinned);
}

async function runAssistant(chat, userMsg, images, pinned) {
  userStopped = false;
  const s = state.settings;
  const aiMsg = { id: uid('msg'), chatId: chat.id, role: 'assistant', content: '', sources: [], createdAt: Date.now() };
  if (userMsg.tutorN) Object.assign(aiMsg, { tutorN: userMsg.tutorN, tutorGoal: userMsg.tutorGoal });
  const node = await appendMessage(aiMsg, { streaming: true });
  const body = node.querySelector('.prose');
  const typingStatus = (msg) => `<div class="typing-status"><span class="stream-cursor" aria-hidden="true"></span><span>${escapeHtml(msg)}</span></div>`;
  body.innerHTML = typingStatus('Thinking…');
  scrollToBottom(true);

  const raceTimeout = (promise, ms, fallbackVal) =>
    Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallbackVal), ms))]);

  // ---- parallel pre-fetch (strictly time-bounded so /api/chat fires in <1.2s) ----
  let sources = [];
  let errCode = null;
  let netFail = false;
  const continuing = /^(please )?(continue|carry on|keep going|go on)\b/i.test(userMsg.content.trim()) && userMsg.content.split(/\s+/).length <= 12;
  const bookletMode = Boolean(userMsg.bookletTurn) || (s.mode === 'booklet' && !images.length);
  const readyDocs = state.documents.filter((d) => d.status === 'ready');
  const readyIds = new Set(readyDocs.map((d) => d.id));
  const examScopedIds = docsForExam(readyDocs, s.exam).map((d) => d.id);
  const scope = chat.docIds?.length ? chat.docIds.filter((id) => readyIds.has(id)) : examScopedIds;
  // A pasted exam question is not searched word by word: once the answer names the concept it tested,
  // that concept alone finds the page, which is highlighted and linked to the question in one step.
  const pastedQuestion = isPastedQuestion(userMsg.content);
  const needRetrieval = s.knowledgeMode !== 'general' && scope.length > 0 && (!pastedQuestion || s.knowledgeMode === 'library');
  // An independent second opinion runs alongside the lesson (no extra wait): it sees only the
  // question, so if it picks a different option, one of the two is wrong and the app says so.
  if (pastedQuestion && !images.length) pendingChecks.set(aiMsg.id, generateJson('answercheck', { question: userMsg.content, exam: s.exam || 'step1' }).catch(() => null));

  const retrievalTask = needRetrieval
    ? raceTimeout(
        (async () => {
          try {
            const previousUser = [...els.thread.querySelectorAll('.msg-user .bubble')].slice(-2, -1)[0]?.textContent || '';
            const followUp = userMsg.content.split(/\s+/).length < 8;
            const query = followUp ? `${userMsg.content} ${chat.title.replace(/ — .*/, '')} ${previousUser}` : userMsg.content;
            // A pasted vignette has many clinical clues and much filler: weigh more clues, accept a lower share.
            const vignette = userMsg.content.split(/\s+/).length >= 40;
            const hits = await search(query, { docIds: scope, k: vignette ? Math.max(s.retrievalK || 6, 8) : s.retrievalK, pinned, ...(vignette ? { minCoverage: 0.18 } : {}) });
            const titles = new Map(state.documents.map((d) => [d.id, d.title]));
            const docOf = new Map(state.documents.map((d) => [d.id, d]));
            return hits.map((h, i) => ({
              tag: `S${i + 1}`,
              docId: h.chunk.docId,
              docName: titles.get(h.chunk.docId) || 'Document',
              page: h.chunk.page,
              label: printedPage(docOf.get(h.chunk.docId), h.chunk.page),
              section: h.chunk.section || '',
              text: h.chunk.text,
            }));
          } catch (err) {
            console.warn('Retrieval failed', err);
            return [];
          }
        })(),
        // A big book's index takes a few seconds to build on a phone the first time; wait for it then.
        indexReady() ? 1200 : 9000,
        [],
      )
    : Promise.resolve([]);

  const historyTask = chatMessages(chat.id);
  const prereqTask = raceTimeout(
    planFor(userMsg.content).catch((err) => {
      console.warn('Prerequisite engine failed', err);
      return null;
    }),
    500,
    null,
  );
  const reportsTask = raceTimeout(cachedReports().catch(() => []), 500, []);
  const allMsgsTask = !bookletMode && !continuing ? raceTimeout(cachedAllMessages().catch(() => []), 500, []) : Promise.resolve([]);

  const [retrievedSources, allChatMsgs, foundPrereq, allReports, allMsgs] = await Promise.all([
    retrievalTask,
    historyTask,
    prereqTask,
    reportsTask,
    allMsgsTask,
  ]);
  sources = retrievedSources;

  // ---- request ----
  const earlier = allChatMsgs.filter((m) => m.id !== userMsg.id && !m.error && m.content).slice(-6);
  // Image practice: if the learner is answering an image question, resend that image so it can be checked.
  const lastAi = earlier.filter((m) => m.role === 'assistant').at(-1);
  const imageEval = !images.length && lastAi?.mode === 'image_quiz';
  const imageSource = imageEval ? earlier.filter((m) => m.role === 'user' && m.imageData?.length).at(-1) : null;
  // Illustrated notes / booklets: every page stands alone, so a new batch sends only the request
  // (plus the titles already written); "Continue" sends the END of the answer that was cut off.
  const lastAiId = lastAi?.id;
  const compactEarlierAssistant = (txt = '') =>
    String(txt)
      .replace(/```(?:svg|medscene|mermaid|flashcards|concepts|synapse|websources)\b[\s\S]*?```/gi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 2000);
  const history = (bookletMode && !continuing ? [] : earlier).map((m) => ({
    role: m.role,
    content:
      m.role === 'assistant'
        ? continuing && m.id === lastAiId
          ? `[…earlier part omitted…]\n${m.content.slice(-9000)}`
          : compactEarlierAssistant(m.content)
        : m.content,
    ...(imageSource && m.id === imageSource.id ? { images: m.imageData } : {}),
  }));
  let bookletControls = null;
  if (bookletMode && chat.booklet && userMsg.bookletTurn && userMsg.bookletTurn !== true) {
    const covered = allChatMsgs.filter((m) => m.role === 'assistant' && m.mode === 'booklet' && m.id !== aiMsg.id).flatMap((m) => questionHeadings(m.content).map((h) => h.title));
    bookletControls = { ...chat.booklet, topic: chat.booklet.topic, start: userMsg.bookletTurn.start, end: userMsg.bookletTurn.end, covered };
  } else if (bookletMode && chat.booklet) bookletControls = { ...chat.booklet, total: 1, start: 1, end: 1, covered: [] };
  // ---- prerequisite engine (spec §29) ----
  let prereq = null;
  if (foundPrereq) {
    prereq = { concept: foundPrereq.concept.name, items: foundPrereq.plan.map(({ name, decision }) => ({ name, decision })) };
    aiMsg.prereq = { concept: foundPrereq.concept.name, items: foundPrereq.plan.filter((p) => p.decision !== 'skip').map(({ name, decision }) => ({ name, decision })) };
    renderPrereq(node, aiMsg);
  }

  let corrections = [];
  if (prereq?.concept) {
    corrections = allReports.filter((r) => r.status !== 'resolved' && r.concept === prereq.concept).map((r) => ({ note: r.note }));
  }
  let echoes = [];
  if (!bookletMode && !continuing && allMsgs.length) {
    try {
      echoes = findMemoryEchoes(userMsg.content, { currentChatId: chat.id, chats: state.chats, messages: allMsgs, limit: 2 });
      if (echoes.length) {
        aiMsg.echoes = echoes;
        renderEchoes(node, aiMsg);
      }
    } catch (err) {
      console.warn('Memory Echo lookup failed', err);
    }
  }
  const payload = {
    corrections,
    prerequisites: prereq,
    memoryEchoes: echoes.map(({ tag, chatTitle, concept, system, excerpt }) => ({ tag, chatTitle, concept, system, excerpt })),
    messages: [...history, { role: 'user', content: userMsg.content, images: images.map(({ mediaType, data }) => ({ mediaType, data })) }],
    sources: sources.map(({ tag, docName, page, label, section, text }) => ({ tag, docName, page: label || page, section, text })),
    controls: {
      mode: bookletMode ? 'booklet' : s.mode,
      booklet: bookletControls || undefined,
      depth: aiMsg.tutorN ? 'quick' : s.depth,
      tutorQuick: Boolean(aiMsg.tutorN),
      knowledgeMode: s.knowledgeMode,
      webMode: userMsg.webMode || s.webMode || 'fallback',
      exam: s.exam || 'step1',
      level: s.level || 'auto',
      temperature: s.temperature,
      policy: s.policy,
      imageKind: userMsg.imageKind || imageSource?.imageKind || 'auto',
      imageTask: userMsg.imageTask || 'explain',
      imageEval,
      explainBack: Boolean(userMsg.explainBack),
      rotation: s.rotation || 'none',
      autoContinue: s.autoContinue !== false,
    },
  };
  lastRequest = { chat, userMsg, images, pinned };

  const ac = new AbortController();
  state.streaming = ac;
  setSending(true);
  let text = '';
  let serverContinued = false;
  let renderTimer = null;
  let slowTimer = null;
  let stallTimer = null;
  let paintedFirst = false;
  const FIRST_BYTE_TIMEOUT_MS = 22_000;
  const paint = async (final) => {
    const stick = nearBottom();
    const threadTop = els.thread.getBoundingClientRect().top;
    const msgTop = node.getBoundingClientRect().top;
    const keepTopReadable = !final && msgTop <= threadTop + 28;
    await renderMessage(body, text, { final, sources, echoes, booklet: aiMsg.mode === 'booklet', spot: aiMsg.mode === 'spoterror' });
    if (stick && !keepTopReadable) scrollToBottom();
  };

  // Up to 3 attempts: at most 1 transient network/stall retry + 1 empty-budget retry.
  // Any retry disables slow server-side web search so the learner gets a fast, reliable reply.
  const offlineChosen = s.answerMode === 'offline';
  let netRetried = false;
  let emptyRetried = false;
  for (let attempt = 1; attempt <= 3 && !offlineChosen; attempt++) {
    let stalled = false;
    const attemptAc = new AbortController();
    const forwardAbort = () => attemptAc.abort();
    ac.signal.addEventListener('abort', forwardAbort, { once: true });
    try {
      clearTimeout(slowTimer);
      clearTimeout(stallTimer);
      slowTimer = setTimeout(() => {
        if (!text && !attemptAc.signal.aborted) body.innerHTML = typingStatus('Preparing your lesson…');
      }, 2500);
      stallTimer = setTimeout(() => {
        if (!text && !ac.signal.aborted) {
          stalled = true;
          attemptAc.abort();
        }
      }, FIRST_BYTE_TIMEOUT_MS);
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(s.accessCode ? { 'x-access-code': s.accessCode } : {}) },
        body: JSON.stringify(payload),
        signal: attemptAc.signal,
      });
      if (!res.ok) {
        let msg = `The request failed (${res.status}).`;
        try {
          const j = await res.json();
          msg = j.error || msg;
          errCode = j.code || null;
          if (j.code === 'ACCESS_CODE') msg += ' Open Settings to add it.';
          if (j.code === 'LOGIN') document.dispatchEvent(new CustomEvent('account:signedout'));
        } catch { /* not JSON */ }
        throw new Error(msg);
      }
      aiMsg.mode = res.headers.get('x-teaching-mode') || '';
      aiMsg.provider = res.headers.get('x-provider') || '';
      aiMsg.web = res.headers.get('x-web-search') === '1' || undefined;
      serverContinued = res.headers.get('x-server-continue') === '1';
      if (aiMsg.web) body.innerHTML = typingStatus('Checking reputable medical sources…');
      aiMsg.depth = res.headers.get('x-teaching-depth') || '';
      if (res.headers.get('x-source-locked')) sources = [];
      setModeTag(node, aiMsg.mode);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        clearTimeout(slowTimer);
        clearTimeout(stallTimer);
        text += decoder.decode(value, { stream: true });
        if (!paintedFirst) {
          paintedFirst = true;
          await paint(false);
        } else if (!renderTimer) {
          renderTimer = setTimeout(async () => {
            renderTimer = null;
            await paint(false);
          }, 35);
        }
      }
      text += decoder.decode();
    } catch (err) {
      if (stalled && !ac.signal.aborted) {
        netFail = true;
        aiMsg.error = 'The AI model took too long to start responding.';
      } else if (err.name === 'AbortError' || ac.signal.aborted) {
        text += text ? '\n\n*Stopped.*' : '*Stopped before a response arrived.*';
      } else {
        aiMsg.error = err.message || 'Something went wrong.';
        netFail = err instanceof TypeError; // the network, not the model
      }
    } finally {
      ac.signal.removeEventListener('abort', forwardAbort);
      clearTimeout(renderTimer);
      clearTimeout(slowTimer);
      clearTimeout(stallTimer);
      state.streaming = null;
      setSending(false);
    }
    const stripEmptyCheck = (t) => String(t || '').replace(/```websources[\s\S]*?```/gi, '').replace(/\[\[SM:[A-Z]+\]\]/g, '').trim();
    const onlyEmpty = /\[\[SM:EMPTY\]\]/.test(text) && !stripEmptyCheck(text);
    const transientNet = (netFail || stalled) && !text && !netRetried && !ac.signal.aborted && navigator.onLine !== false;
    if (transientNet) {
      netRetried = true;
      aiMsg.error = undefined;
      netFail = false;
      payload.controls.webMode = 'off';
      if (stalled && payload.controls.depth !== 'quick') payload.controls.depth = 'quick';
      paintedFirst = false;
      body.innerHTML = typingStatus(stalled ? 'Switching to a faster route…' : 'Connection hiccup — retrying…');
      state.streaming = ac;
      setSending(true);
      await new Promise((r) => setTimeout(r, stalled ? 150 : 800));
      if (ac.signal.aborted) break;
      continue;
    }
    if (!onlyEmpty || emptyRetried || ac.signal.aborted) break;
    emptyRetried = true;
    payload.controls.budgetBoost = 2.5;
    payload.controls.webMode = 'off';
    text = '';
    paintedFirst = false;
    body.innerHTML = typingStatus('Retrying for a faster, fuller answer…');
    state.streaming = ac;
    setSending(true);
  }

  if (/\[\[SM:EMPTY\]\]/.test(text) && !String(text).replace(/```websources[\s\S]*?```/gi, '').replace(/\[\[SM:[A-Z]+\]\]/g, '').trim()) {
    text = '';
    aiMsg.error = 'The model used its whole length budget before writing anything, even after a retry with more room. Try asking for one part at a time (for example "the recommendations on mode of delivery"), or set Depth to Comprehensive in Settings.';
  }
  if (offlineChosen) {
    // No request was made, so release the composer here (normally done after the request).
    state.streaming = null;
    setSending(false);
  }
  const fallback =
    offlineChosen ||
    (!text && aiMsg.error && s.offlineFallback !== false && (errCode === 'NO_CREDIT' || netFail || navigator.onLine === false));
  if (fallback) {
    const reason = offlineChosen
      ? 'You chose to save AI credits (Settings → Answers).'
      : errCode === 'NO_CREDIT'
      ? 'Your AI credit has run out.'
      : 'The AI service could not be reached (you may be offline).';
    state.aiUnavailable = errCode === 'NO_CREDIT' ? 'credit' : offlineChosen ? null : 'network';
    document.dispatchEvent(new CustomEvent('ai:status'));
    const out = await offlineAnswer(userMsg.content, reason, { docIds: chat.docIds?.length ? chat.docIds : null });
    text = out.markdown;
    sources = out.sources;
    aiMsg.error = undefined;
    aiMsg.mode = 'offline';
    setModeTag(node, 'offline');
  } else if (text && state.aiUnavailable) {
    state.aiUnavailable = null; // AI answered again
    document.dispatchEvent(new CustomEvent('ai:status'));
  }
  if (/^\s*\[\[SM:REFUSED\]\]\s*$/.test(text)) {
    text = '';
    aiMsg.error = 'The model declined to answer this request. Rephrasing it as an educational question usually helps.';
  }
  text = text.replace(/\n*\[\[SM:REFUSED\]\]/g, '\n\n> [!NOTE]\n> The model stopped here because it declined to continue.');

  aiMsg.content = text;
  if (aiMsg.error && !text) {
    body.innerHTML = `<div class="msg-error"><strong>Couldn't get a response.</strong> ${escapeHtml(aiMsg.error)}
      <div class="mt-2"><button class="btn btn-sm btn-outline-primary" data-action="retry" type="button">Try again</button></div></div>`;
    await db.put('messages', aiMsg);
    return;
  }

  if (aiMsg.mode === 'booklet') aiMsg.bookletTurn = userMsg.bookletTurn || true;
  await finishAnswer({ chat, node, aiMsg, text, sources, inputChars: JSON.stringify(payload.messages).length });
  if (fallback && !offlineChosen) {
    body.insertAdjacentHTML('afterbegin', '<div class="offline-retry-bar mb-2"><button class="btn btn-sm btn-outline-primary" data-action="retry" type="button"><i class="bi bi-arrow-clockwise me-1"></i>Retry with AI</button></div>');
  }
  const hasOpenFence = Boolean(continuationBase(text).openLang);
  const startRound = serverContinued && !hasOpenFence ? Math.max(0, AUTO_ROUNDS - 1) : 0;
  autoContinue(node, text, startRound, { booklet: aiMsg.mode === 'booklet', mode: aiMsg.mode || '' });
}

/*
 * When an answer still runs out of room, fetch the rest straight away and join it onto the
 * same message (up to two extra rounds), unless the learner pressed Stop. The Continue button
 * remains for anything beyond that.
 */
const AUTO_ROUNDS = 2;
let userStopped = false;
function autoContinue(node, text, round, { booklet = false, mode = '' } = {}) {
  if (userStopped || round >= AUTO_ROUNDS || state.settings.autoContinue === false) return;
  const isCut = /\[\[SM:TRUNCATED\]\]/.test(text || '') || looksCutOffMidSentence(text, { booklet, mode });
  if (!isCut || !node?.isConnected) return;
  node.dataset.autoRound = String(round + 1);
  const note = node.querySelector('.truncated-note');
  if (note) note.innerHTML = '<span class="typing-status"><span class="stream-cursor" aria-hidden="true"></span><span>Continuing the answer…</span></span>';
  setTimeout(() => continueInPlace(node, { auto: round + 1 }), 250);
}

/** Everything after the final text is known: render, citations, concepts, cards, cost, save. */
async function finishAnswer({ chat, node, aiMsg, text, sources, inputChars, outChars = null, addCost = false }) {
  const body = node.querySelector('.prose');
  const { citedTags } = await renderMessage(body, text, { final: true, sources, echoes: aiMsg.echoes || [], booklet: aiMsg.mode === 'booklet', spot: aiMsg.mode === 'spoterror' });
  const check = checkCitations(citedTags, sources);
  const used = sources.filter((s2) => check.valid.includes(s2.tag));
  aiMsg.sources = (used.length ? used : sources).map(({ tag, docId, docName, page, label, section, text: t }) => ({ tag, docId, docName, page, label: label || page, section, snippet: t.slice(0, 280) }));
  aiMsg.sourcesCited = used.length > 0;
  aiMsg.invalidCitations = check.invalid;
  renderGroundingBadge(node, aiMsg);
  renderEchoes(node, aiMsg);
  let askedBy = node.previousElementSibling;
  while (askedBy && !askedBy.classList.contains('msg-user')) askedBy = askedBy.previousElementSibling;
  aiMsg.studyFor = (askedBy?.querySelector('.bubble')?.textContent || '').slice(0, 1500);
  const block = extractConceptBlock(text);
  // Concept mapping: the answer names the concept it tested; find THAT in the learner's books (a short,
  // precise query, on the device, after the answer has arrived), so the pages to study are the concept's
  // pages rather than whatever shares words with the question stem.
  const fallbackConcept = !block?.concept && !aiMsg.error && text.trim().length > 80
    ? extractConceptFromLesson(text, aiMsg.studyFor || '')
    : '';
  const conceptQuery = block?.concept || fallbackConcept;
  aiMsg.conceptName = conceptQuery;
  aiMsg.conceptPages = conceptQuery ? await conceptPagesFor(block || { concept: conceptQuery, relations: [] }, aiMsg, text).catch(() => []) : [];
  renderGroundingBadge(node, aiMsg);
  linkToBook(aiMsg, text, chat).catch((err) => console.warn('Could not mark the book', err));
  renderSources(node, aiMsg);
  if (TEACHING_MODES.has(aiMsg.mode) && aiMsg.askUnderstood === undefined) aiMsg.askUnderstood = true;
  renderUnderstood(node, aiMsg);
  applyAnswerCheck(node, aiMsg, text).catch(() => {});
  if (aiMsg.tutorN) setLesson(aiMsg.tutorN, aiMsg.id);
  renderTutorExtras(node, aiMsg);
  if (block) {
    const concept = mergeLessonBlock(block);
    if (concept) {
      aiMsg.concept = concept.name;
      aiMsg.system = concept.system;
    }
  }
  renderLessonCheck(node, aiMsg);
  enableHighlighting(node.querySelector('.prose'), `msg:${aiMsg.id}`);
  addSectionDials(node.querySelector('.prose'));
  addSourcesToggle(node, aiMsg);
  // Lesson flashcards go straight into the deck (duplicates are skipped), unless turned off.
  const deckEl = node.querySelector('.fc-deck');
  if (deckEl?._cards?.length && state.settings.autoAddCards !== false && aiMsg.mode !== 'offline') {
    const n = await addCards(deckEl._cards, { chatId: chat.id, topic: chat.title?.replace(/ — .*/, '') || '', concept: aiMsg.concept || '', system: aiMsg.system || '', source: 'lesson' });
    aiMsg.cardsAdded = true;
    markDeckAdded(deckEl, n);
    if (n) toast(`${n} flashcard${n === 1 ? '' : 's'} added to your deck.`, 'success', 2500);
  }
  if ((aiMsg.mode === 'booklet' || aiMsg.mode === 'vignette') && state.settings.autoAddCards !== false) {
    const boxes = [...node.querySelectorAll('.recall-box')].filter((b) => b._cards?.length);
    let n = 0;
    for (const b of boxes) {
      const added = await addCards(b._cards, { chatId: chat.id, topic: chat.booklet?.topic || chat.title?.replace(/ — .*/, '') || '', source: 'lesson' });
      n += added;
      markDeckAdded(b, added);
    }
    if (boxes.length) aiMsg.cardsAdded = true;
    if (n) toast(`${n} recall card${n === 1 ? '' : 's'} added to your deck.`, 'success', 2500);
  }
  const prices = pricesForModel({
    provider: aiMsg.provider || state.modelInfo?.provider || '',
    model: aiMsg.provider && state.modelInfo?.provider === aiMsg.provider ? state.modelInfo?.model : aiMsg.provider ? '' : state.modelInfo?.model || '',
    custom: state.settings.prices || null,
  });
  const cost = aiMsg.mode === 'offline' ? { inTok: 0, outTok: 0, usd: 0 } : estimateCost(inputChars + SYSTEM_PROMPT_CHARS, outChars ?? text.length, prices);
  const prev = aiMsg.cost;
  aiMsg.cost = addCost && prev ? { inTok: (prev.inTok || 0) + cost.inTok, outTok: (prev.outTok || 0) + cost.outTok, usd: (prev.usd || 0) + cost.usd } : cost;
  renderCost(node, aiMsg);
  await db.put('messages', aiMsg);
  const patch = {};
  if (!chat.subjectLocked) {
    try {
      const allMsgs = await chatMessages(chat.id);
      const entry = buildChatCacheEntry(allMsgs);
      chatTextCache.set(chat.id, entry);
      subjectCache.clear();
      const detected = classifyChatTopic({
        title: chat.title || '',
        messages: entry.messages,
        tags: chat.tags || [],
        concepts: collectChatConcepts(chat, entry, aiMsg),
        existingSubject: chat.subject || '',
        subjectLocked: false,
      });
      if (detected && detected !== chat.subject) patch.subject = detected;
    } catch { /* non-blocking */ }
  }
  await updateChat(chat, patch);
  if (aiMsg.mode === 'booklet') await renderBookletBar(node, aiMsg);
  if (nearBottom()) scrollToBottom();
}

/**
 * Continue a cut-off answer in place: the model sees the answer so far (its end in full) and
 * writes the rest, which is appended to the same message, with any repeated text removed.
 * A fenced block (illustration, chain, cards) cut in half is rewritten whole.
 */
async function continueInPlace(node, { auto = 0 } = {}) {
  if (state.streaming) return;
  if (!auto) userStopped = false;
  const chat = currentChat();
  const msg = await db.get('messages', node?.dataset.id);
  if (!chat || !msg) return;
  const s = state.settings;
  const all = await chatMessages(chat.id);
  const idx = all.findIndex((m) => m.id === msg.id);
  const before = all.slice(0, idx).filter((m) => !m.error && m.content).slice(-8);
  const { base } = continuationBase(msg.content);
  const shown = base.length > 16000 ? `[…the earlier part of this answer is omitted…]\n${base.slice(-16000)}` : base;
  const booklet = msg.mode === 'booklet';
  const sources = (msg.sources || []).map((x) => ({ tag: x.tag, docId: x.docId, docName: x.docName, page: x.page, section: x.section, text: x.snippet || '' }));
  const turn = msg.bookletTurn && msg.bookletTurn !== true ? msg.bookletTurn : null;
  const payload = {
    messages: [
      ...before.map((m) => ({ role: m.role, content: m.role === 'assistant' ? m.content.slice(0, 4000) : m.content })),
      { role: 'assistant', content: shown },
      { role: 'user', content: 'Continue' },
    ],
    sources: sources.map(({ tag, docName, page, section, text }) => ({ tag, docName, page, section, text })),
    controls: {
      mode: booklet ? 'booklet' : 'continue',
      booklet: booklet && chat.booklet ? { ...chat.booklet, ...(turn || { total: 1, start: 1, end: 1 }), covered: [] } : undefined,
      depth: msg.depth || s.depth,
      knowledgeMode: sources.length ? s.knowledgeMode : s.knowledgeMode === 'library' ? 'general' : s.knowledgeMode,
      webMode: 'off', // a continuation carries on from the text; it does not search again
      exam: s.exam || 'step1',
      level: s.level || 'auto',
      temperature: s.temperature,
      policy: s.policy,
      rotation: s.rotation || 'none',
      autoContinue: s.autoContinue !== false,
    },
  };

  const body = node.querySelector('.prose');
  const ac = new AbortController();
  state.streaming = ac;
  setSending(true);
  let text = '';
  let failed = '';
  let timer = null;
  const paint = async (final) => {
    const stick = nearBottom();
    await renderMessage(body, stitch(base, text), { final, sources, booklet, spot: msg.mode === 'spoterror' });
    if (stick) scrollToBottom();
  };
  await paint(false);
  body.insertAdjacentHTML('beforeend', '<div class="thinking" aria-label="Continuing"><span></span><span></span><span></span></div>');
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(s.accessCode ? { 'x-access-code': s.accessCode } : {}) },
      body: JSON.stringify(payload),
      signal: ac.signal,
    });
    if (!res.ok) {
      let m = `The request failed (${res.status}).`;
      try {
        m = (await res.json()).error || m;
      } catch { /* not JSON */ }
      throw new Error(m);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (!timer)
        timer = setTimeout(async () => {
          timer = null;
          await paint(false);
        }, 35);
    }
    text += decoder.decode();
  } catch (err) {
    if (err.name !== 'AbortError') failed = err.message || 'Something went wrong.';
  } finally {
    clearTimeout(timer);
    state.streaming = null;
    setSending(false);
  }
  const nothing = !text.replace(/\[\[SM:[A-Z]+\]\]/g, '').trim();
  if (nothing) {
    await renderMessage(body, msg.content, { final: true, sources, booklet, spot: msg.mode === 'spoterror' });
    toast(failed ? `Couldn't continue: ${failed}` : 'The model had nothing more to add. Try Continue again, or ask for the missing part directly.', 'warning', 5000);
    return;
  }
  const added = text.replace(/\n*\[\[SM:REFUSED\]\]/g, '\n\n> [!NOTE]\n> The model stopped here because it declined to continue.');
  msg.content = stitch(base, added);
  await finishAnswer({ chat, node, aiMsg: msg, text: msg.content, sources, inputChars: JSON.stringify(payload.messages).length, outChars: added.length, addCost: true });
  if (failed) toast(`The answer stopped early: ${failed}`, 'warning', 5000);
  else autoContinue(node, msg.content, auto, { booklet, mode: msg.mode || '' });
}

function stop() {
  userStopped = true;
  state.streaming?.abort();
}

function setSending(on) {
  els.send.classList.toggle('stop', on);
  els.send.innerHTML = on ? '<i class="bi bi-stop-fill"></i>' : '<i class="bi bi-arrow-up"></i>';
  els.send.setAttribute('aria-label', on ? 'Stop generating' : 'Send');
}

/* ============================== message DOM ============================== */
async function appendMessage(m, { streaming = false } = {}) {
  const el = document.createElement('div');
  el.className = `msg msg-${m.role === 'user' ? 'user' : 'ai'}`;
  el.dataset.id = m.id;
  if (m.role === 'user') {
    const imgs = (m.images || []).map(safeImageSrc).filter(Boolean);
    el.innerHTML = `${imgs.length ? `<div class="msg-images">${imgs.map((src) => `<img src="${escapeHtml(src)}" alt="Attached image">`).join('')}</div>` : ''}
      <div class="bubble"></div>${m.context ? `<div class="msg-context"><i class="bi bi-pin-angle me-1"></i>${escapeHtml(m.context)}</div>` : ''}`;
    el.querySelector('.bubble').textContent = formatPastedQuestionDisplay(m.content);
    if (m.tutorN) el.querySelector('.bubble').insertAdjacentHTML('beforebegin', `<div class="tutor-q"><i class="bi bi-mortarboard"></i> Question ${m.tutorN} of ${m.tutorGoal || '?'}</div>`);
  } else {
    el.innerHTML = `<div class="msg-head"><span class="brand-mark">${BRAND_SVG}</span>SmartMedicineLM<span class="mode-tag d-none"></span><span class="grounding-tag d-none"></span></div>
      <div class="msg-verify"></div>
      <div class="msg-prereq"></div>
      <div class="msg-echoes"></div>
      <div class="prose">${streaming ? '<div class="thinking" aria-label="Thinking"><span></span><span></span><span></span></div>' : ''}</div>
      <div class="msg-sources"></div>
      <div class="msg-booklet"></div>
      <div class="msg-check"></div>
      <div class="msg-prove"></div>
      <div class="msg-scene3d"></div>
      <div class="msg-understood"></div>
      <div class="msg-tutor"></div>
      <div class="msg-actions">
        <button class="msg-act" data-action="visualize-3d" title="Generate an interactive GPU 3D visual model of this concept"><i class="bi bi-box"></i><span>Visualize in 3D</span></button>
        <button class="msg-act" data-action="prove-it" title="30-second twist question to lock this concept in"><i class="bi bi-lightning-charge"></i><span>Prove it</span></button>
        <button class="msg-act" data-action="reexplain" title="Explain this differently"><i class="bi bi-arrow-repeat"></i><span>Explain differently</span></button>
        <button class="msg-act" data-action="explainback" title="Explain it back in your own words and get graded"><i class="bi bi-chat-square-quote"></i><span>Explain it back</span></button>
        <button class="msg-act" data-action="verify" title="Cross-check facts, alleles, targets, and guidelines against reputable sources"><i class="bi bi-shield-check"></i><span>Verify facts</span></button>
        <button class="btn-icon" data-action="share-card" type="button" aria-label="Share takeaway card" title="Share Exam Bottom Line card (WhatsApp / PNG)"><i class="bi bi-share"></i></button>
        <button class="btn-icon" data-action="focus" type="button" aria-label="Read full screen" title="Read full screen"><i class="bi bi-arrows-fullscreen"></i></button>
        <button class="btn-icon" data-action="listen" type="button" aria-label="Listen" title="Listen"><i class="bi bi-volume-up"></i></button>
        <button class="btn-icon" data-action="dialogue" type="button" aria-label="Listen as a tutor dialogue" title="Listen as a tutor–student dialogue"><i class="bi bi-headphones"></i></button>
        <button class="btn-icon" data-action="print" type="button" aria-label="Print summary" title="Print a one-page summary"><i class="bi bi-printer"></i></button>
        <button class="btn-icon" data-action="report" type="button" aria-label="Report an error" title="Report an error in this answer"><i class="bi bi-flag"></i></button><button class="btn-icon" data-action="copy" type="button" aria-label="Copy response" title="Copy"><i class="bi bi-copy"></i></button><button class="btn-icon" data-action="delete-turn" type="button" aria-label="Delete this question and answer" title="Delete this question & answer"><i class="bi bi-trash"></i></button></div>
      <div class="synapse-bar" aria-label="Active study tools">
        <button type="button" class="synapse-bar-label synapse-toggle" data-action="synapse-toggle" aria-expanded="false" title="Show or hide study tools"><i class="bi bi-diagram-3"></i> Study tools <i class="bi bi-chevron-down synapse-chev"></i></button>
        <div class="synapse-pills" hidden>
        <button type="button" class="synapse-pill" data-action="synapse-reason" title="Walk through clinical reasoning: problem summary, pivot clue, differential rule-in/rule-out, and next clinical decision"><i class="bi bi-lightbulb"></i><span>Clinical reasoning</span></button>
        <button type="button" class="synapse-pill" data-action="synapse-flip" title="Change one clinical clue at a time to see how the diagnosis shifts"><i class="bi bi-shuffle"></i><span>Change 1 clue</span></button>
        <button type="button" class="synapse-pill" data-action="synapse-rewind" title="Start from the key lab or exam finding and trace backward to the root cause"><i class="bi bi-rewind"></i><span>Trace backward</span></button>
        <button type="button" class="synapse-pill" data-action="synapse-timelapse" title="Follow this patient before, during, untreated, and after treatment"><i class="bi bi-clock-history"></i><span>Disease timeline</span></button>
        <button type="button" class="synapse-pill" data-action="synapse-phantom" title="Given only the mechanism, predict the patient's presentation yourself"><i class="bi bi-person-bounding-box"></i><span>Build the case</span></button>
        <button type="button" class="synapse-pill" data-action="synapse-xray" title="Separate key diagnostic clues from planted exam distractors"><i class="bi bi-eyeglasses"></i><span>Distractor check</span></button>
        </div>
      </div>`;
    setModeTag(el, m.mode);
    if (!streaming) {
      const body = el.querySelector('.prose');
      if (m.error && !m.content) body.innerHTML = `<div class="msg-error"><strong>Couldn't get a response.</strong> ${escapeHtml(m.error)}</div>`;
      else await renderMessage(body, m.content, { final: true, sources: m.sources || [], echoes: m.echoes || [], booklet: m.mode === 'booklet', spot: m.mode === 'spoterror' });
      renderGroundingBadge(el, m);
      renderEchoes(el, m);
      renderSources(el, m);
      renderPrereq(el, m);
      renderLessonCheck(el, m);
      renderVerify(el, m);
      renderUnderstood(el, m);
      renderTutorExtras(el, m);
      renderCost(el, m);
      if (m.scene3d) {
        const s3box = el.querySelector('.msg-scene3d');
        if (s3box) s3box.innerHTML = `<button type="button" class="s3d-saved-pill" data-action="visualize-3d"><i class="bi bi-box"></i> Open saved 3D model: <strong>${escapeHtml(m.scene3d.title || 'Interactive 3D')}</strong></button>`;
      }
      if (m.role === 'assistant' && !m.error) {
        if (m.cardsAdded) el.querySelectorAll('.fc-deck, .recall-box').forEach((d) => markDeckAdded(d));
        enableHighlighting(body, `msg:${m.id}`);
        addSectionDials(body);
        addSourcesToggle(el, m);
      }
    }
  }
  els.thread.appendChild(el);
  if (!streaming && m.role === 'assistant' && m.mode === 'booklet' && !m.error) renderBookletBar(el, m);
  return el;
}

function renderEchoes(node, m) {
  const box = node?.querySelector('.msg-echoes');
  if (!box) return;
  box.innerHTML = m?.echoes?.length ? renderMemoryEchoesHtml(m.echoes) : '';
}

/* ---- illustrated notes & booklets ---- */
/** Progress / Next / Print under a booklet answer. In a booklet chat only the newest answer carries the bar. */
async function renderBookletBar(node, m) {
  const box = node.querySelector('.msg-booklet');
  if (!box) return;
  const chat = state.chats.find((c) => c.id === m.chatId);
  if (!chat?.booklet || chat.booklet.total <= 1) {
    box.innerHTML = bookletBarHtml({ total: 1 });
    return;
  }
  const all = (await chatMessages(chat.id)).filter((x) => x.role === 'assistant' && x.mode === 'booklet' && x.content);
  if (all.at(-1)?.id !== m.id) {
    box.innerHTML = '';
    return;
  }
  els.thread.querySelectorAll('.msg-booklet').forEach((b) => b !== box && (b.innerHTML = ''));
  const done = questionsDone(all.map((x) => x.content));
  box.innerHTML = bookletBarHtml({ total: chat.booklet.total, done, perBatch: chat.booklet.perBatch, isLast: true, busy: Boolean(state.streaming) });
}

/** Starts a new illustrated page or booklet from the setup form. */
export function startBooklet(cfg) {
  composeAndSend(bookletOpening(cfg), { booklet: cfg });
}

async function bookletNext() {
  const chat = currentChat();
  if (!chat?.booklet || state.streaming) return;
  const all = (await chatMessages(chat.id)).filter((x) => x.role === 'assistant' && x.mode === 'booklet' && x.content);
  const range = nextRange(chat.booklet.total, questionsDone(all.map((x) => x.content)), chat.booklet.perBatch);
  if (!range) return toast('This booklet is complete.', 'success');
  composeAndSend(`Next: question${range.end > range.start ? `s ${range.start}–${range.end}` : ` ${range.start}`} of ${chat.booklet.total}.`, { newChat: false, bookletTurn: range });
}

function bookletPrint(msgEl) {
  const chat = currentChat();
  const whole = chat?.booklet?.total > 1;
  let pages = [...(whole ? els.thread : msgEl).querySelectorAll('.booklet-page')];
  // An answer that was not split into pages prints whole.
  if (!pages.length) pages = [...(whole ? els.thread : msgEl).querySelectorAll('.msg-ai .prose')].filter((p) => p.textContent.trim());
  printPages(pages, { title: whole ? `Study booklet: ${chat.booklet.topic}` : chat?.title || 'Illustrated notes', subtitle: whole ? `${chat.booklet.total} questions` : '' });
}

export function openBooklet(topic = '') {
  openBookletSetup({ topic, onStart: startBooklet });
}

const DECISION_LABEL = { teach: 'teaching first', review: 'quick review' };

function renderPrereq(el, m) {
  const box = el.querySelector('.msg-prereq');
  if (!box || !m.prereq?.items?.length) return;
  box.innerHTML = `<i class="bi bi-diagram-3 me-1"></i>Prerequisites for ${escapeHtml(m.prereq.concept)}: ${m.prereq.items
    .map((i) => `<span class="prereq-chip prereq-${i.decision}">${escapeHtml(i.name)} · ${DECISION_LABEL[i.decision] || i.decision}</span>`)
    .join(' ')}`;
}

/** "How well did this make sense?" after a lesson feeds the learner model's understanding score. */
function renderLessonCheck(el, m) {
  const box = el.querySelector('.msg-check');
  if (!box || !m.concept || !['learn', 'continue', 'standard'].includes(m.mode)) return;
  const opts = [
    ['lost', 'Lost me', 'bi-emoji-frown'],
    ['partly', 'Partly', 'bi-emoji-neutral'],
    ['got', 'Got it', 'bi-emoji-smile'],
  ];
  box.innerHTML = `<div class="lesson-check"><span>How well did <b>${escapeHtml(m.concept)}</b> make sense?</span>
    <div class="btn-group btn-group-sm" role="group">${opts
      .map(([k, label, icon]) => `<button type="button" class="btn ${m.rating === k ? 'btn-primary' : 'btn-outline-secondary'}" data-action="rate" data-rating="${k}"><i class="bi ${icon} me-1"></i>${label}</button>`)
      .join('')}</div>
    ${m.rating ? `<a class="small ms-1" href="#/questions?concept=${encodeURIComponent(m.concept)}">Test yourself on it →</a>` : ''}</div>`;
}

function setModeTag(el, mode) {
  const tag = el.querySelector('.mode-tag');
  if (!tag || !mode) return;
  tag.textContent = TAG_LABEL[mode] || mode;
  tag.classList.remove('d-none');
}

function renderGroundingBadge(el, m) {
  const badge = el.querySelector('.grounding-tag');
  if (!badge) return;
  if (!m || m.error || m.mode === 'offline') {
    badge.className = 'grounding-tag d-none';
    return;
  }
  badge.removeAttribute('data-action');
  badge.removeAttribute('role');
  badge.removeAttribute('tabindex');
  const hasLib = Boolean(m.sourcesCited && m.sources?.length);
  const hasWeb = Boolean(m.web || /```websources\b/i.test(m.content || ''));
  // Say plainly where the answer came from: which of your books (and how many pages), the web, or neither.
  const books = [...new Set((m.sources || []).map((x) => x.docName).filter(Boolean))];
  const pages = new Set((m.sources || []).map((x) => `${x.docId}:${x.page}`)).size;
  const bookText = `From your book${books.length > 1 ? 's' : ''}: ${books.slice(0, 2).join(', ')}${books.length > 2 ? ` +${books.length - 2}` : ''} · ${pages} page${pages === 1 ? '' : 's'}`;
  if (hasLib && hasWeb) {
    badge.className = 'grounding-tag grounding-verified';
    badge.textContent = `${bookText} + the web`;
    badge.title = 'From passages in your own uploaded books, cross-checked with reputable medical websites (listed under the answer).';
  } else if (hasLib) {
    badge.className = 'grounding-tag grounding-library';
    badge.textContent = bookText;
    badge.title = 'From passages in your own uploaded books, on this device. The pages are listed under the answer.';
  } else if (hasWeb && m.conceptPages?.length) {
    const p = m.conceptPages[0];
    badge.className = 'grounding-tag grounding-verified';
    badge.textContent = `In your book: ${String(p.docName || '').replace(/_/g, ' ')} p. ${p.label} + web`;
    badge.title = 'Mapped to your uploaded book (listed under the answer) and supported by reputable medical websites.';
  } else if (hasWeb) {
    badge.className = 'grounding-tag grounding-web';
    badge.textContent = m.bookNone ? 'From the web (not in your books)' : 'From reputable web sources';
    badge.title = m.bookNone ? 'Your books did not cover this; it comes from reputable medical websites, listed under the answer.' : 'Grounded in reputable medical websites, listed under the answer.';
  } else if (m.conceptPages?.length) {
    const p = m.conceptPages[0];
    badge.className = 'grounding-tag grounding-library';
    badge.textContent = `In your book: ${String(p.docName || '').replace(/_/g, ' ')} p. ${p.label} · tap to add web evidence`;
    badge.title = 'Your book covers this concept on the pages listed under the answer. Tap to back the explanation with cited reputable sources.';
    asEvidenceButton(badge);
  } else {
    badge.className = 'grounding-tag grounding-general';
    badge.textContent = 'No source cited yet · Find the evidence';
    badge.title = 'This answer has no cited source yet. Tap to look up reputable medical sources for its key facts and cite them.';
    asEvidenceButton(badge);
  }
}

/** The source label becomes a button that backs the answer with cited sources. */
function asEvidenceButton(badge) {
  badge.dataset.action = 'evidence';
  badge.setAttribute('role', 'button');
  badge.setAttribute('tabindex', '0');
}

/** Extracts a clean one-line correct answer from the lesson (callout or bold answer line). */
function extractAnswerLine(text = '') {
  const s = String(text || '');
  const callout = s.match(/\[!ANSWER\][^\n]*\n>\s*([^\n]+)/i);
  if (callout) return callout[1].replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 240);
  const bold = s.match(/\*\*\s*(?:Correct\s+)?answer[^*]*\*\*[^\n]*/i);
  return bold ? bold[0].replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 240) : '';
}

/**
 * Marks the book: the phrase the lesson quoted (📖) — or, failing that, the concept page's key
 * sentence — is permanently highlighted on the real PDF page with a side-margin USMLE vignette
 * card pointing to the highlighted answer. Always continues mapping new questions onto First Aid
 * when present in the library so First Aid stays up-to-date automatically.
 */
async function linkToBook(aiMsg, text, chat) {
  const stem = (aiMsg.studyFor || '').replace(/\s+/g, ' ').trim();
  if (!stem) return;
  const topPage = aiMsg.conceptPages?.[0];
  const answer = extractAnswerFromLesson(text);
  const concept = extractConceptFromLesson(text, aiMsg.conceptName || '');
  const response = extractResponseSummary(text);
  const test = {
    chatId: chat.id,
    msgId: aiMsg.id,
    concept,
    answer,
    why: topPage?.why || '',
    response,
    stem: stem.slice(0, 1600),
    at: aiMsg.createdAt || Date.now(),
  };
  const marks = [];
  for (const q of bookQuotes(text).slice(0, 3)) {
    const doc = state.documents.find((d) => d.title === q.book) || state.documents.find((d) => (aiMsg.sources || []).some((s) => s.docId === d.id));
    if (!doc) continue;
    const pdfPage = q.page + (Number(doc.pageOffset) || 0);
    let phrase = q.phrase;
    // If the quote is a short 3-4 word fragment and bookpick already found the full First Aid sentence on the same page, highlight the full sentence.
    if (phrase.length < 42 && topPage?.docId === doc.id && topPage?.page === pdfPage && topPage?.snippet && topPage.snippet.length > phrase.length + 10) {
      phrase = topPage.snippet;
    }
    marks.push({ docId: doc.id, page: pdfPage, phrase });
  }
  if (!marks.length && topPage) {
    // The full sentence/bullet the book check chose, highlighted permanently.
    marks.push({ docId: topPage.docId, page: topPage.page, phrase: topPage.snippet || bestSentence(topPage.text || '', `${concept} ${answer} ${stem}`.split(/\W+/)) });
  }
  for (const m of marks) await recordTested({ ...m, test });

  // Guarantee incremental continuation onto First Aid (e.g. First Aid 2027) for every new question —
  // AI-verified highlighting on real medical content pages, or topic-page addendum if not in First Aid.
  const faDoc = preferredFirstAidDoc(state.documents);
  if (faDoc && !marks.some((m) => m.docId === faDoc.id)) {
    const mapped = await mapQAPairToDoc({
      pair: { chatId: chat.id, msgId: aiMsg.id, stem: test.stem, text, concept, answer, response, conceptPages: aiMsg.conceptPages || [], at: test.at },
      doc: faDoc,
      searchFn: search,
      verifyFn: (payload) => generateJson('bookpick', payload),
    });
    if (mapped) await recordTested({ ...mapped, test: { ...mapped.test, why: mapped.test.why || test.why } });
  }
}

/**
 * The page of the learner's books to study for this answer. The concept (not the question's words)
 * finds a few candidate pages; for a pasted exam question a short AI check then picks the ONE
 * sentence that explains the answer, so the question links to one page that makes sense.
 */
async function conceptPagesFor(block, aiMsg, answerText = '') {
  const readyDocs = state.documents.filter((d) => d.status === 'ready');
  const ids = readyDocs.map((d) => d.id);
  if (!ids.length) return [];
  const answer = extractAnswerFromLesson(answerText);
  const links = (Array.isArray(block.relations) ? block.relations : []).map((r) => (Array.isArray(r) ? r[1] : '')).filter(Boolean).slice(0, 3);
  const query = [block.concept, ...links].join(' ').slice(0, 300);
  const terms = [block.concept, answer, ...links].join(' ').split(/[^\p{L}\p{N}+-]+/u);
  const topFa = preferredFirstAidDoc(readyDocs);
  const faIds = new Set(readyDocs.filter(isFirstAidDoc).map((d) => d.id));
  const rawHits = await search(query, { docIds: ids, k: 8 });
  const hits = topFa
    ? [
        ...rawHits.filter((h) => h.chunk.docId === topFa.id),
        ...rawHits.filter((h) => h.chunk.docId !== topFa.id && faIds.has(h.chunk.docId)),
        ...rawHits.filter((h) => !faIds.has(h.chunk.docId)),
      ]
    : rawHits;
  const titles = new Map(state.documents.map((d) => [d.id, d.title]));
  const docOf = new Map(state.documents.map((d) => [d.id, d]));
  const seen = new Set();
  const pages = [];
  for (const h of hits) {
    const key = `${h.chunk.docId}:${h.chunk.page}`;
    if (seen.has(key)) continue;
    if (!isFirstAidContentPage(docOf.get(h.chunk.docId), h.chunk.page, h.chunk.text)) continue;
    seen.add(key);
    const sentences = pageSentencesForAI(h.chunk.text, terms, 6);
    if (!sentences.length) continue;
    pages.push({ docId: h.chunk.docId, docName: titles.get(h.chunk.docId) || 'Document', page: h.chunk.page, label: printedPage(docOf.get(h.chunk.docId), h.chunk.page), section: cleanSectionLabel(h.chunk.section || ''), sentences, concept: block.concept });
    if (pages.length >= 5) break;
  }
  if (!pages.length) return [];
  const one = (p, sentence, why = '', checked = false) => [{ ...p, snippet: sentence, why, checked }];
  const stem = (aiMsg?.studyFor || '').trim();
  const pasted = stem.split(/\s+/).length >= 40;
  if (!pasted) return one(pages[0], pages[0].sentences[0]);
  try {
    const response = extractResponseSummary(answerText);
    const reply = await generateJson('bookpick', { stem, concept: block.concept, answer, response, pages: pages.map((p) => ({ label: p.label, section: p.section, sentences: p.sentences })) });
    if (reply && reply.page == null) {
      aiMsg.bookNone = true;
      return [];
    }
    const pick = readBookPick(reply, pages);
    if (pick) return one(pages[pick.page], pages[pick.page].sentences[pick.sentence], pick.why, true);
  } catch (err) {
    console.warn('Book check unavailable', err);
  }
  return one(pages[0], pages[0].sentences[0]);
}

/** Second-opinion checks still running, by answer id (never stored with the message). */
const pendingChecks = new Map();

/** The option letter in a lesson's answer box ("> **D. T lymphocytes** — …"). */
export function lessonLetter(text = '') {
  const m = String(text).match(/\[!ANSWER\][^\n]*\n>\s*\*\*\s*\(?([A-H])[.):]/i);
  return m ? m[1].toUpperCase() : '';
}

/** Compares the lesson's answer with the independent check, saves it, shows it, and re-checks on a disagreement. */
async function applyAnswerCheck(node, aiMsg, text) {
  const pending = pendingChecks.get(aiMsg.id);
  if (!pending) return;
  pendingChecks.delete(aiMsg.id);
  const mine = lessonLetter(text);
  const box = node.querySelector('.msg-verify');
  if (box && mine) box.innerHTML = '<div class="verify-tag verify-wait" data-no-highlight><span class="spinner-border spinner-border-sm"></span> Double-checking the answer…</div>';
  const res = await pending;
  const letterMatch = String(res?.letter || '').trim().toUpperCase().match(/^(?:(?:OPTION|ANSWER)\s*[:.)]?\s*)?\(?([A-H])\)?(?:[\s.)]|$)/);
  const theirs = letterMatch ? letterMatch[1] : '';
  if (!mine || !/^[A-H]$/.test(theirs)) {
    if (box) box.innerHTML = '';
    return;
  }
  aiMsg.answerCheck = { mine, theirs, answer: String(res.answer || '').slice(0, 160), decisive: String(res.decisive || '').slice(0, 200), confidence: String(res.confidence || ''), agree: mine === theirs, at: Date.now() };
  await db.put('messages', aiMsg);
  renderVerify(node, aiMsg);
  if (!aiMsg.answerCheck.agree && !state.streaming) {
    // Correct itself: ask the tutor to re-solve the question weighing both picks.
    const c = aiMsg.answerCheck;
    composeAndSend(
      `Check your answer again. Your lesson chose ${c.mine}, but an independent check chose ${c.theirs}${c.answer ? ` (${c.answer})` : ''} because: "${c.decisive}". Re-solve the question from the stem alone. Weigh ${c.mine} against ${c.theirs} using the decisive clue, say plainly which one is correct and why, and if your earlier answer was wrong, say so clearly and give the corrected answer with a short, simple explanation.`,
      { newChat: false },
    );
  }
}

/** "✓ Double-checked" or a clear warning when the independent check picked another option. */
function renderVerify(el, m) {
  const box = el.querySelector('.msg-verify');
  if (!box) return;
  const c = m.answerCheck;
  if (!c) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = c.agree
    ? `<div class="verify-tag verify-ok" data-no-highlight title="A separate check solved the question on its own and chose the same option."><i class="bi bi-shield-check"></i> Double-checked: an independent check also chose ${escapeHtml(c.theirs)}</div>`
    : `<div class="verify-tag verify-warn" role="alert" data-no-highlight><i class="bi bi-exclamation-triangle-fill"></i><span><b>Answers disagree.</b> This lesson chose ${escapeHtml(c.mine)}, but an independent check chose ${escapeHtml(c.theirs)}${c.answer ? ` (${escapeHtml(c.answer)})` : ''}${c.decisive ? `: ${escapeHtml(c.decisive)}` : ''}. SmartMedicineLM re-checks it in the next reply.</span></div>`;
}

/** Under a tutor-session lesson: "Full lesson" and, every 10 questions, a break card. */
function renderTutorExtras(el, m) {
  const box = el.querySelector('.msg-tutor');
  if (!box) return;
  const guide = m.mode === 'vignette' && !m.error ? '<button type="button" class="tutor-full" data-action="guide-me"><i class="bi bi-signpost-split"></i> Guide me through it</button>' : '';
  if (!m.tutorN || m.error) {
    box.innerHTML = guide;
    return;
  }
  box.innerHTML = `<button type="button" class="tutor-full" data-action="tutor-full"><i class="bi bi-book"></i> Full lesson for this question</button>${guide}${breakCardHtml(m.tutorN, m.tutorGoal || 100)}`;
}

/** Modes that teach; each such answer asks whether it landed. */
const TEACHING_MODES = new Set(['learn', 'standard', 'vignette', 'case', 'compare', 'reexplain', 'review']);

/**
 * "Did this make sense?" under a lesson. The tutor is not done until the learner says yes:
 * "Not yet" asks for a completely different, more basic approach, and each further "Not yet"
 * tells it how many attempts have failed so it goes simpler and more concrete every time.
 */
function renderUnderstood(el, m) {
  const box = el.querySelector('.msg-understood');
  if (!box) return;
  if (!m.askUnderstood || m.error) {
    box.innerHTML = '';
    return;
  }
  if (m.understood === 'yes') {
    box.innerHTML = `<div class="understood-bar done" data-no-highlight><span>👍 Great, you've got it.</span><button type="button" data-action="understood-check">Check me with one quick question</button></div>`;
  } else if (m.understood === 'no') {
    box.innerHTML = `<div class="understood-bar done" data-no-highlight><span>🔄 Explained again below in a different way.</span></div>`;
  } else {
    box.innerHTML = `<div class="understood-bar" data-no-highlight><span class="ub-q">Did this make sense?</span><button type="button" class="ub-yes" data-action="understood" data-v="yes">Yes, I get it</button><button type="button" class="ub-no" data-action="understood" data-v="no">Not yet</button></div>`;
  }
}

function renderSources(el, m) {
  const box = el.querySelector('.msg-sources');
  if (!box) return;
  const list = m.sources || [];
  let html = '';
  // Where to study: the exact pages of the learner's own book this answer drew on.
  // When the answer named its concept, its pages are the ones to study (stem word-matches can mislead).
  const conceptKnown = Array.isArray(m.conceptPages) && m.conceptName;
  const pages = studyPages(conceptKnown ? m.conceptPages : [...(m.conceptPages || []), ...list], `${m.studyFor || ''} ${m.concept || ''}`);
  const haveBooks = state.documents.some((d) => d.status === 'ready');
  if (!pages.length && haveBooks && !m.truncated && !m.error && (conceptKnown || m.bookNone))
    html += `<div class="study-pages"><div class="sp-title"><i class="bi bi-bookmark-x me-1"></i>Not in your books</div><div class="sp-none">No page in your uploaded books covers ${conceptKnown ? `<b>${escapeHtml(m.conceptName)}</b>` : 'this question'}. ${m.web ? 'The answer used reputable web sources instead.' : 'The answer is from general medical knowledge.'}</div></div>`;
  if (pages.length)
    html += `<div class="study-pages"><div class="sp-title"><i class="bi bi-bookmark-star me-1"></i>${pages.length === 1 ? 'Study this page in your book' : 'Study these pages in your book'}${m.conceptPages?.length ? ` <small>· ${escapeHtml(m.conceptPages[0].concept)}</small>` : ''}</div>${pages
      .map(
        (p) => `<button type="button" class="sp-page" data-study-doc="${escapeHtml(p.docId)}" data-page="${p.page}" data-find="${escapeHtml(p.find)}">
          <span class="sp-where"><b>p. ${p.label}</b> · ${escapeHtml(String(p.docName || '').replace(/_/g, ' '))}${p.section ? ` · ${escapeHtml(p.section)}` : ''}</span>
          <span class="sp-text">${p.html}</span>${p.why ? `<span class="sp-why"><i class="bi bi-check2-circle me-1"></i>${escapeHtml(p.why)}</span>` : ''}<i class="bi bi-chevron-right"></i></button>`
      )
      .join('')}</div>`;
  if (list.length) {
    const cid = `src-${m.id}`;
    html += `<button class="sources-toggle" type="button" data-bs-toggle="collapse" data-bs-target="#${cid}" aria-expanded="false" aria-controls="${cid}">
        <i class="bi bi-journal-text"></i>${m.sourcesCited ? 'Sources' : 'Retrieved passages'} (${list.length})<i class="bi bi-chevron-down small"></i></button>
      <div class="collapse" id="${cid}"><ul class="sources-list">${list
        .map(
          (s) => `<li><button type="button" data-open-source="${s.docId}" data-page="${s.page || 1}" title="${escapeHtml(s.snippet || '')}">
            <span class="tag">${s.tag}</span><span><span class="d-block">${escapeHtml(String(s.docName || '').replace(/_/g, ' '))}</span><span class="where">${s.page ? `Page ${s.label || s.page}` : ''}${s.section ? ` · ${escapeHtml(s.section)}` : ''}</span></span></button></li>`
        )
        .join('')}</ul></div>`;
  }
  if (m.invalidCitations?.length)
    html += `<div class="validation-note"><i class="bi bi-exclamation-triangle me-1"></i>${m.invalidCitations.length} citation${m.invalidCitations.length > 1 ? 's' : ''} (${m.invalidCitations.join(', ')}) didn't match a retrieved passage and ${m.invalidCitations.length > 1 ? 'are' : 'is'} marked as unverified.</div>`;
  box.innerHTML = html;
}

async function onThreadClick(e) {
  const cite = e.target.closest('button.cite[data-tag]');
  if (cite) {
    const msgEl = cite.closest('.msg');
    const msg = await db.get('messages', msgEl.dataset.id);
    const s = msg?.sources?.find((x) => x.tag === cite.dataset.tag);
    if (s) location.hash = `#/viewer/${s.docId}/${s.page || 1}`;
    else toast('That citation does not match any passage that was retrieved for this answer.', 'warning');
    return;
  }
  const study = e.target.closest('[data-study-doc]');
  if (study) {
    location.hash = `#/viewer/${study.dataset.studyDoc}/${study.dataset.page || 1}/${encodeURIComponent(study.dataset.find || '')}`;
    return;
  }
  const src = e.target.closest('[data-open-source]');
  if (src) {
    location.hash = `#/viewer/${src.dataset.openSource}/${src.dataset.page}`;
    return;
  }
  const d = e.target.closest('[data-diagram]');
  if (d) return handleDiagramAction(d);
  const act = e.target.closest('[data-action]');
  if (!act) return;
  if (act.dataset.action === 'synapse-toggle') {
    const pills = act.parentElement.querySelector('.synapse-pills');
    const open = act.getAttribute('aria-expanded') !== 'true';
    act.setAttribute('aria-expanded', String(open));
    if (pills) pills.hidden = !open;
    return;
  }
  if (act.dataset.action === 'copy') {
    const msg = await db.get('messages', act.closest('.msg').dataset.id);
    try {
      await navigator.clipboard.writeText(msg?.content || '');
      toast('Copied.');
    } catch {
      toast('Copying isn’t allowed in this browser.', 'warning');
    }
  } else if (act.dataset.action === 'booklet-next') {
    act.disabled = true;
    bookletNext();
  } else if (act.dataset.action === 'booklet-map') {
    const host = act.closest('.booklet-bar')?.querySelector('.story-host');
    if (!host) return;
    if (host.firstChild) {
      host.innerHTML = '';
      act.classList.remove('active');
    } else {
      const map = buildStoryMap([...els.thread.querySelectorAll('.booklet-page')]);
      if (map) host.appendChild(map);
      else toast('The story map needs at least two finished questions.', 'info');
      act.classList.toggle('active', Boolean(map));
    }
  } else if (act.dataset.action === 'booklet-print') {
    bookletPrint(act.closest('.msg'));
  } else if (act.dataset.action === 'save-cards') {
    const deck = act.closest('.fc-deck, .recall-box');
    const msgId = act.closest('.msg')?.dataset.id;
    const msg = msgId ? await db.get('messages', msgId) : null;
    const n = await addCards(deck._cards || [], {
      chatId: state.currentChatId,
      topic: currentChat()?.title?.replace(/ — .*/, '') || '',
      concept: msg?.concept || '',
      system: msg?.system || '',
      source: 'lesson',
    });
    if (msg) {
      msg.cardsAdded = true;
      await db.put('messages', msg);
    }
    markDeckAdded(deck, n);
    toast(`${n} card${n === 1 ? '' : 's'} added to your deck.`, 'success');
  } else if (act.dataset.action === 'explainback') {
    els.input.value = 'In my own words: ';
    composer.explainBack = true;
    autosize();
    els.input.focus();
    els.input.setSelectionRange(els.input.value.length, els.input.value.length);
    toast('Write your explanation, then send it to be graded.', 'info', 3500);
  } else if (act.dataset.action === 'dialogue') {
    if (window.speechSynthesis?.speaking) window.speechSynthesis.cancel();
    openDialogue(act.closest('.msg').dataset.id, act);
  } else if (act.dataset.action === 'listen') {
    speak(act.closest('.msg').querySelector('.prose'), act);
  } else if (act.dataset.action === 'print') {
    printSummary(act.closest('.msg'));
  } else if (act.dataset.action === 'report') {
    const msg = await db.get('messages', act.closest('.msg').dataset.id);
    const note = await promptDialog('Report an error', '', 'What is wrong in this answer? (It will be checked in future answers on this topic.)');
    if (!note) return;
    await db.put('reports', { id: uid('rep'), msgId: msg?.id, chatId: msg?.chatId, concept: msg?.concept || currentChat()?.title?.replace(/ — .*/, '') || '', note: note.slice(0, 600), status: 'open', createdAt: Date.now() });
    toast('Thanks. Future answers on this topic will check this point.', 'success', 3500);
  } else if (act.dataset.action === 'sources-view') {
    const prose = act.closest('.msg').querySelector('.prose');
    prose.classList.toggle('src-view');
    act.classList.toggle('on', prose.classList.contains('src-view'));
  } else if (act.dataset.action === 'section') {
    if (state.streaming) return;
    els.input.value = `${act.dataset.dir === 'deeper' ? 'Go deeper on' : 'Explain more simply'} the section "${act.dataset.heading}" of your last answer.`;
    send();
  } else if (act.dataset.action === 'focus') {
    setChatFocus(true);
    act.closest('.msg')?.scrollIntoView({ block: 'start' });
  } else if (act.dataset.action === 'evidence') {
    if (state.streaming) return;
    composeAndSend(
      'Find the evidence for your last answer. Look up reputable medical sources (StatPearls or the NCBI Bookshelf, current guidelines, review articles) for its key facts: the answer itself, the decisive mechanism and any number or drug. Cite them. Say plainly, in short simple sentences, which facts the sources confirm, and correct anything they contradict.',
      { newChat: false, webMode: 'always' },
    );
  } else if (act.dataset.action === 'tutor-break') {
    runBreak(act);
  } else if (act.dataset.action === 'tutor-panel') {
    openTutorPanel();
  } else if (act.dataset.action === 'guide-me') {
    if (state.streaming) return;
    composeAndSend('Guide me through this question step by step. Ask me one question at a time and let me work out the answer myself.', { newChat: false });
  } else if (act.dataset.action === 'delete-turn') {
    if (state.streaming) return;
    const node = act.closest('.msg');
    if (!node) return;
    if (!(await confirmDialog('Delete this question & answer?', 'This removes the question and response from this chat and from your session counter.'))) return;
    const aiId = node.dataset.id;
    const aiMsg = aiId ? await db.get('messages', aiId).catch(() => null) : null;
    let userNode = node.previousElementSibling;
    while (userNode && !userNode.classList.contains('msg-user')) userNode = userNode.previousElementSibling;
    const userId = userNode?.dataset.id || '';
    if (aiId) await db.del('messages', aiId).catch(() => {});
    if (userId) await db.del('messages', userId).catch(() => {});
    const chatId = aiMsg?.chatId || state.currentChatId;
    if (aiId) destroyScene3D(aiId);
    removeQuestion({ chatId, userId, aiId, n: aiMsg?.tutorN });
    node.remove();
    userNode?.remove();
    if (chatId) chatTextCache.delete(chatId);
    if (!els.thread.querySelector('.msg')) els.empty.hidden = false;
    toast('Question & answer deleted.');
  } else if (act.dataset.action === 'visualize-3d') {
    const node = act.closest('.msg');
    const box = node?.querySelector('.msg-scene3d');
    const msgId = node?.dataset.id;
    if (!node || !box || !msgId) return;
    if (generatingScenes3D.has(msgId)) return;
    // Toggle off if already mounted
    if (mountedScenes3D.has(msgId)) {
      destroyScene3D(msgId);
      const saved = await db.get('messages', msgId).catch(() => null);
      box.innerHTML = saved?.scene3d
        ? `<button type="button" class="s3d-saved-pill" data-action="visualize-3d"><i class="bi bi-box"></i> Open saved 3D model: <strong>${escapeHtml(saved.scene3d.title || 'Interactive 3D')}</strong></button>`
        : '';
      return;
    }
    const msg = await db.get('messages', msgId).catch(() => null);
    if (!msg?.content) return;
    const mountSaved = async (specObj) => {
      const [{ mountScene3D }, { normalizeScene3D }] = await Promise.all([import('./webgl3d.js'), import('./scene3d-spec.js')]);
      const clean = normalizeScene3D(specObj);
      if (!clean) throw new Error('Could not build a 3D model for this answer.');
      // Keep at most 1 live WebGL context in the chat thread for smooth mobile performance.
      for (const [otherId, otherInst] of [...mountedScenes3D.entries()]) {
        if (otherId === msgId) continue;
        otherInst.destroy?.();
        mountedScenes3D.delete(otherId);
        const otherBox = els.thread.querySelector(`.msg[data-id="${CSS.escape(otherId)}"] .msg-scene3d`);
        if (otherBox && otherInst.spec?.title) {
          otherBox.innerHTML = `<button type="button" class="s3d-saved-pill" data-action="visualize-3d"><i class="bi bi-box"></i> Open saved 3D model: <strong>${escapeHtml(otherInst.spec.title)}</strong></button>`;
        }
      }
      destroyScene3D(msgId);
      const inst = mountScene3D(box, clean, {
        onClose: () => {
          destroyScene3D(msgId);
          box.innerHTML = `<button type="button" class="s3d-saved-pill" data-action="visualize-3d"><i class="bi bi-box"></i> Open saved 3D model: <strong>${escapeHtml(clean.title || 'Interactive 3D')}</strong></button>`;
        },
        onRegenerate: async () => {
          if (generatingScenes3D.has(msgId)) return;
          destroyScene3D(msgId);
          generatingScenes3D.add(msgId);
          try { await generateFresh3D(); } finally { generatingScenes3D.delete(msgId); }
        },
      });
      mountedScenes3D.set(msgId, inst);
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    const generateFresh3D = async () => {
      box.innerHTML = `<div class="s3d-loading" data-no-highlight><span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Building interactive GPU 3D model…</div>`;
      const concept = msg.conceptName || msg.concept || currentChat()?.title || 'Medical mechanism';
      const raw = await generateJson('scene3d', {
        concept,
        question: String(msg.studyFor || '').slice(0, 1200),
        context: String(msg.content || '').slice(0, 2400),
        exam: state.settings.exam || 'usmle1',
      });
      const { normalizeScene3D } = await import('./scene3d-spec.js');
      const clean = normalizeScene3D(raw);
      if (!clean) throw new Error('AI returned an incomplete 3D scene. Please try again.');
      msg.scene3d = clean;
      await db.put('messages', msg).catch(() => {});
      await mountSaved(clean);
    };
    generatingScenes3D.add(msgId);
    try {
      if (msg.scene3d) await mountSaved(msg.scene3d);
      else await generateFresh3D();
    } catch (err) {
      box.innerHTML = `<div class="s3d-error" data-no-highlight><i class="bi bi-exclamation-triangle me-1"></i>${escapeHtml(err?.message || 'Could not generate 3D visualization.')}</div>`;
    } finally {
      generatingScenes3D.delete(msgId);
    }
  } else if (act.dataset.action === 'tutor-full') {
    if (state.streaming) return;
    composeAndSend('Give me the full lesson for this question: the complete step-by-step mechanism from zero, the high-yield contrasts and the treatment, in plain language.', { newChat: false });
  } else if (act.dataset.action === 'share-card') {
    const node = act.closest('.msg');
    const msg = await db.get('messages', node?.dataset.id);
    if (!msg?.content) return;
    act.disabled = true;
    try {
      const { shareTakeawayCard } = await import('./takeaway-card.js');
      const res = await shareTakeawayCard({
        markdown: msg.content,
        title: msg.concept || currentChat()?.title?.replace(/ — .*/, '') || 'Medical Concept',
        examLabel: examLabel(),
      });
      if (res === 'downloaded') toast('Takeaway card saved as PNG — ready to share!', 'success', 2600);
      else if (res === 'shared') toast('Takeaway card shared!', 'success', 2200);
    } catch (err) {
      toast(err?.message || 'Could not generate takeaway card.', 'warning');
    } finally {
      act.disabled = false;
    }
  } else if (act.dataset.action === 'prove-it') {
    const node = act.closest('.msg');
    const box = node?.querySelector('.msg-prove');
    if (!node || !box) return;
    if (box.querySelector('.prove-card')) {
      box.innerHTML = '';
      return;
    }
    const msg = await db.get('messages', node.dataset.id);
    if (!msg?.content) return;
    const topic = msg.concept || currentChat()?.title?.replace(/ — .*/, '') || 'This concept';
    box.innerHTML = `<div class="prove-card"><div class="prove-head"><span><i class="bi bi-lightning-charge"></i> 30-second mastery check</span><button type="button" class="prove-close" aria-label="Close">✕</button></div><div class="prove-loading"><span class="spinner-border spinner-border-sm"></span> Crafting a fresh twist on ${escapeHtml(topic)}…</div></div>`;
    box.querySelector('.prove-close')?.addEventListener('click', () => (box.innerHTML = ''));
    try {
      const [{ readNewQuestion }, raw] = await Promise.all([
        import('./exam-pure.js'),
        generateJson('examq', { concept: topic, original: msg.content.slice(0, 2600), exam: state.settings?.exam || 'step1' }),
      ]);
      const q = readNewQuestion(raw, topic);
      if (!box.isConnected || !box.querySelector('.prove-card')) return;
      if (!q) {
        box.innerHTML = '';
        toast('Could not craft a twist question for this reply. Try again.', 'info');
        return;
      }
      box.innerHTML = `<div class="prove-card" data-no-highlight>
        <div class="prove-head"><span><i class="bi bi-lightning-charge"></i> Prove it · ${escapeHtml(topic)}</span><button type="button" class="prove-close" aria-label="Close">✕</button></div>
        <div class="prove-stem">${escapeHtml(q.stem)}</div>
        <div class="prove-opts">${q.options.map((o) => `<button type="button" class="prove-opt" data-opt="${o.id}"><b>${o.id}.</b> ${escapeHtml(o.text)}</button>`).join('')}</div>
        <div class="prove-fb" hidden></div>
      </div>`;
      box.querySelector('.prove-close')?.addEventListener('click', () => (box.innerHTML = ''));
      box.querySelector('.prove-opts')?.addEventListener('click', (ev) => {
        const btn = ev.target.closest('.prove-opt');
        if (!btn || btn.disabled) return;
        const pickedId = btn.dataset.opt;
        const picked = q.options.find((o) => o.id === pickedId);
        const right = q.options.find((o) => o.correct);
        const ok = Boolean(picked?.correct);
        noteAnswer(topic, ok);
        if (!ok) logMistake({ qid: msg.id, topic, stem: q.stem, source: 'prove-it', picked: pickedId, right: right?.id || '' });
        box.querySelectorAll('.prove-opt').forEach((b) => {
          b.disabled = true;
          const oid = b.dataset.opt;
          if (oid === right?.id) b.classList.add('right');
          else if (oid === pickedId) b.classList.add('wrong');
          else b.classList.add('dim');
        });
        const fb = box.querySelector('.prove-fb');
        if (fb) {
          fb.hidden = false;
          fb.className = `prove-fb ${ok ? 'ok' : 'no'}`;
          fb.innerHTML = ok
            ? `<b>Locked in ✓</b> ${escapeHtml(right?.why || 'You applied the mechanism cleanly to a new patient.')}`
            : `<b>Answer: ${escapeHtml(right?.id || '')}.</b> ${escapeHtml(right?.why || '')}${picked?.flip ? ` <em>(${escapeHtml(picked.id)} would fit if ${escapeHtml(picked.flip)}.)</em>` : ''}`;
        }
      });
    } catch {
      if (box.isConnected) box.innerHTML = '';
      toast('Could not load a mastery check right now.', 'warning');
    }
  } else if (act.dataset.action === 'understood' || act.dataset.action === 'understood-check') {
    if (state.streaming) return;
    const node = act.closest('.msg');
    const msgs = state.currentChatId ? await chatMessages(state.currentChatId) : [];
    const m = msgs.find((x) => x.id === node?.dataset.id);
    if (!m) return;
    if (act.dataset.action === 'understood-check') {
      node.querySelector('[data-action="prove-it"]')?.click();
      return;
    }
    m.understood = act.dataset.v;
    await db.put('messages', m);
    renderUnderstood(node, m);
    if (m.understood === 'no') {
      logMistake({ qid: `rq:${m.id}`, topic: (m.conceptName || m.content.match(/^##\s+(.+)$/m)?.[1] || '').replace(/[*_`]/g, ''), stem: '', source: 'not-yet' });
      // How many explanations of this topic in a row have not landed.
      let tries = 0;
      for (const x of [...msgs].reverse()) {
        if (x.role !== 'assistant') continue;
        if (x.understood === 'no') tries += 1;
        else if (x.understood === 'yes') break;
      }
      const how = tries <= 1
        ? 'Please explain it again in a completely different way, much more basic, as if I have never heard of this topic. Use one simple everyday comparison.'
        : `That is attempt ${tries} that has not worked for me. Try a totally different method from all your earlier explanations, even simpler and more concrete, with very short sentences.`;
      composeAndSend(`I still don't understand. ${how}`, { newChat: false });
    }
  } else if (act.dataset.action === 'reexplain') {
    if (state.streaming) return;
    composeAndSend("I don't understand that explanation. Please explain it differently, from first principles.", { newChat: false });
  } else if (act.dataset.action === 'verify') {
    if (state.streaming) return;
    composeAndSend(
      'Audit your previous answer for USMLE accuracy: cross-check every key medical claim, exact gene/HLA allele, receptor/drug target, diagnostic threshold, and specialty guideline against reputable sources. List what is confirmed, flag anything imprecise or outdated, and give the exact correction.',
      { newChat: false, webMode: 'always' },
    );
  } else if (act.dataset.action === 'synapse-ask') {
    if (state.streaming) return;
    const lvl = act.dataset.level || 'Concept';
    const clue = act.dataset.clue ? ` from the case clue "${act.dataset.clue}"` : '';
    const bridge = act.dataset.bridge || '';
    composeAndSend(
      `Walk me through this ${lvl} connection${clue}: "${bridge}". Start with a plain-English mental picture of how both sides connect physically, link to the exact exam terminology, and show one exam twist that tests this exact connection.`,
      { newChat: false },
    );
  } else if (act.dataset.action === 'synapse-reason') {
    if (state.streaming) return;
    composeAndSend(
      'Walk me through this using Clinical Reasoning Discovery: (1) One-line problem representation (age, tempo, core syndrome), (2) The single pivot clue that splits the differential in two, (3) Hypothesis testing — how the underlying mechanism explains why the true diagnosis wins and why the #1 look-alike fails, and (4) The decisive next clinical action (diagnostic test, stabilization, or treatment) and why.',
      { newChat: false },
    );
  } else if (act.dataset.action === 'synapse-flip') {
    if (state.streaming) return;
    composeAndSend(
      'Compare 3 clinical variations on this exact patient: keep the same patient in front of me and change ONE single clinical clue at a time (3 variations). For each change show: (1) the single clue changed, (2) the new diagnosis or mechanism that takes over, and (3) the plain-English physical reason the diagnosis shifts.',
      { newChat: false },
    );
  } else if (act.dataset.action === 'synapse-rewind') {
    if (state.streaming) return;
    composeAndSend(
      'Trace backward from the key finding in this case: start ONLY from the single most decisive lab value or physical exam finding, and walk strictly backward step-by-step from bedside finding → tissue/organ → cell → exact molecule/receptor, showing why each alternative pathway is ruled out.',
      { newChat: false },
    );
  } else if (act.dataset.action === 'synapse-timelapse') {
    if (state.streaming) return;
    composeAndSend(
      'Walk through the disease timeline for this exact patient across 4 stages: (1) Before presentation (early/subclinical changes), (2) Right now (current exam & lab picture), (3) +48 hours to +2 weeks untreated (classic complication & histology/lab shift), and (4) After first-line treatment (what normalizes first vs. last).',
      { newChat: false },
    );
  } else if (act.dataset.action === 'synapse-phantom') {
    if (state.streaming) return;
    composeAndSend(
      'Let me build the case from first principles: give me ONLY the underlying molecular defect, receptor, or drug target (hide the diagnosis and clinical story), and challenge me to predict the patient (age, chief complaint, decisive physical/lab finding, and the #1 distractor an exam writer would include). Stop and wait for my reply, then grade my predicted case.',
      { newChat: false },
    );
  } else if (act.dataset.action === 'synapse-xray') {
    if (state.streaming) return;
    composeAndSend(
      'Run a distractor check on this clinical case: sort every clinical detail into two clear lists — (1) Essential diagnostic clues (remove one and the diagnosis collapses) vs. (2) Exam distractors (naming the exact wrong answer choice each detail was included to tempt a student toward, and why it fails here).',
      { newChat: false },
    );
  } else if (act.dataset.action === 'rate') {
    const node = act.closest('.msg');
    const msg = await db.get('messages', node.dataset.id);
    if (!msg?.concept) return;
    const first = !msg.rating;
    msg.rating = act.dataset.rating;
    await db.put('messages', msg);
    if (first) await recordEvidence(msg.concept, { kind: 'lesson', rating: msg.rating }, msg.system);
    renderLessonCheck(node, msg);
    toast(first ? 'Noted. Your progress map is updated.' : 'Rating changed.', 'success', 2500);
  } else if (act.dataset.action === 'continue') {
    if (state.streaming) return;
    act.disabled = true;
    continueInPlace(act.closest('.msg'));
  } else if (act.dataset.action === 'retry' && lastRequest) {
    if (state.streaming) return;
    act.closest('.msg').remove();
    const { chat, userMsg, images, pinned } = lastRequest;
    await runAssistant(chat, userMsg, images, pinned);
  }
}

/* ============================== composer ============================== */
function autosize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, window.innerHeight * 0.4) + 'px';
}

function nearBottom() {
  const t = els.thread;
  return t.scrollHeight - t.scrollTop - t.clientHeight < 140;
}

function scrollToBottom(force = false) {
  const t = els.thread;
  if (force || nearBottom()) t.scrollTop = t.scrollHeight;
}

function syncControls() {
  const s = state.settings;
  $$('input[name="mode"]').forEach((r) => (r.checked = r.value === s.mode));
  $$('input[name="depth"]').forEach((r) => (r.checked = r.value === s.depth));
  $$('input[name="knowledge"]').forEach((r) => (r.checked = r.value === s.knowledgeMode));
  $$('input[name="webmode"]').forEach((r) => (r.checked = r.value === (s.webMode || 'fallback')));
  $('#modeLabel').textContent = MODE_LABEL[s.mode] || 'Auto';
  $('#knowledgeLabel').textContent = KNOW_LABEL[s.knowledgeMode] || 'Hybrid';
  $$('#policyMenu input[data-policy]').forEach((i) => (i.checked = Boolean(s.policy[i.dataset.policy])));
}

function buildPolicyMenu() {
  const menu = $('#policyMenu');
  menu.insertAdjacentHTML(
    'beforeend',
    POLICY_TOGGLES.map(
      (p) => `<label class="menu-option"><input class="form-check-input" type="checkbox" data-policy="${p.key}"><span><strong>${p.label}</strong><small>${p.hint}</small></span></label>`
    ).join('')
  );
  menu.addEventListener('change', (e) => {
    const k = e.target.dataset.policy;
    if (k) saveSettings({ policy: { ...state.settings.policy, [k]: e.target.checked } });
  });
}

export function renderChips() {
  const chips = [];
  for (const [id, u] of composer.uploads)
    chips.push(`<span class="chip" data-chip="upload" data-id="${escapeHtml(id)}"><span class="spinner-border" role="status"></span><span>${escapeHtml(u.name)} · ${Math.round(u.progress * 100)}%</span></span>`);
  composer.images.forEach((img, i) => {
    const prev = safeImageSrc(img.preview);
    chips.push(`<span class="chip">${prev ? `<img src="${escapeHtml(prev)}" alt="">` : ''}<span>${escapeHtml(img.name || 'Image')}</span><button type="button" data-remove-image="${i}" aria-label="Remove image"><i class="bi bi-x"></i></button></span>`);
  });
  if (composer.images.length)
    chips.push(`<div class="image-opts">
      <label class="visually-hidden" for="imgKind">Image type</label>
      <select class="form-select form-select-sm" id="imgKind">${IMAGE_KIND_OPTIONS.map(([k, l]) => `<option value="${k}" ${composer.imageKind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <div class="btn-group btn-group-sm" role="group" aria-label="What to do with the image">
        <button type="button" class="btn ${composer.imageTask === 'explain' ? 'btn-primary' : 'btn-outline-secondary'}" data-img-task="explain">Explain it</button>
        <button type="button" class="btn ${composer.imageTask === 'quiz' ? 'btn-primary' : 'btn-outline-secondary'}" data-img-task="quiz">Let me read it first</button>
      </div></div>`);
  if (composer.pinned)
    chips.push(`<span class="chip"><i class="bi bi-pin-angle"></i><span>${escapeHtml(composer.pinned.title)}, p. ${composer.pinned.page}</span><button type="button" data-remove-pin aria-label="Remove pinned page"><i class="bi bi-x"></i></button></span>`);
  const scope = currentChat()?.docIds ?? state.pendingScope;
  if (scope?.length)
    chips.push(`<span class="chip"><i class="bi bi-collection"></i><span>${scope.length} document${scope.length > 1 ? 's' : ''} selected</span><button type="button" data-remove-scope aria-label="Use whole library"><i class="bi bi-x"></i></button></span>`);
  els.chips.innerHTML = chips.join('');
  els.chips.querySelector('#imgKind')?.addEventListener('change', (e) => (composer.imageKind = e.target.value));
  els.chips.querySelectorAll('[data-img-task]').forEach((b) =>
    b.addEventListener('click', () => {
      composer.imageTask = b.dataset.imgTask;
      renderChips();
    })
  );
  els.chips.querySelectorAll('[data-remove-image]').forEach((b) =>
    b.addEventListener('click', () => {
      composer.images.splice(Number(b.dataset.removeImage), 1);
      renderChips();
    })
  );
  els.chips.querySelector('[data-remove-pin]')?.addEventListener('click', () => {
    composer.pinned = null;
    renderChips();
  });
  els.chips.querySelector('[data-remove-scope]')?.addEventListener('click', async () => {
    const chat = currentChat();
    if (chat) await updateChat(chat, { docIds: null }, false);
    else state.pendingScope = null;
    renderChips();
  });
}

async function handleFiles(fileList, input) {
  const files = Array.from(fileList || []);
  if (input) input.value = '';
  if (!files.length) return;
  const images = files.filter((f) => classifyFile(f) === 'image');
  const docs = files.filter((f) => classifyFile(f) && classifyFile(f) !== 'image');
  const unknown = files.filter((f) => !classifyFile(f));
  unknown.forEach((f) => toast(`${f.name}: this file type isn't supported.`, 'danger'));

  const slots = Math.max(0, 4 - composer.images.length);
  for (const f of images.slice(0, slots)) {
    if (f.size > 15 * 1024 * 1024) {
      toast(`${f.name} is larger than 15 MB.`, 'danger');
      continue;
    }
    try {
      const img = await imageForModel(f);
      composer.images.push({ ...img, name: f.name });
    } catch (err) {
      toast(err.message, 'danger');
    }
  }
  if (images.length > slots) toast('Up to 4 images can be attached to one message.', 'warning');
  renderChips();

  if (docs.length) {
    const added = await uploadFiles(docs, {
      onProgress: (doc, p, tempId) => {
        if (p >= 1) composer.uploads.delete(tempId);
        else composer.uploads.set(tempId, { name: doc.title, progress: p });
        renderChips();
      },
    });
    const ok = added.filter((d) => d.status === 'ready');
    if (ok.length) {
      const chat = currentChat();
      const current = chat ? chat.docIds : state.pendingScope;
      if (current) {
        const next = [...new Set([...current, ...ok.map((d) => d.id)])];
        if (chat) await updateChat(chat, { docIds: next }, false);
        else state.pendingScope = next;
      }
      toast(`${ok.length === 1 ? ok[0].title : ok.length + ' documents'} ready. Ask me anything about ${ok.length === 1 ? 'it' : 'them'}.`, 'success');
    }
    renderChips();
  }
  els.input.focus();
}

async function onPaste(e) {
  const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  await handleFiles(files);
}

function setupDragDrop() {
  const view = $('#view-chat');
  let depth = 0;
  view.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    depth++;
    els.drop.classList.add('show');
  });
  view.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  view.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) els.drop.classList.remove('show');
  });
  view.addEventListener('drop', (e) => {
    e.preventDefault();
    depth = 0;
    els.drop.classList.remove('show');
    handleFiles(e.dataTransfer.files);
  });
}

function setupMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  els.mic.classList.remove('d-none');
  let rec = null;
  els.mic.addEventListener('click', () => {
    if (rec) {
      rec.stop();
      return;
    }
    rec = new SR();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = true;
    const base = els.input.value ? els.input.value.trimEnd() + ' ' : '';
    rec.onresult = (ev) => {
      els.input.value = base + Array.from(ev.results).map((r) => r[0].transcript).join('');
      autosize();
    };
    rec.onend = () => {
      rec = null;
      els.mic.classList.remove('listening');
    };
    rec.onerror = () => toast('Voice input stopped. Check microphone permission.', 'warning');
    els.mic.classList.add('listening');
    rec.start();
  });
}

/* ============================== scope modal ============================== */
function openScopeModal() {
  const chat = currentChat();
  const scope = chat ? chat.docIds : state.pendingScope;
  const docs = state.documents.filter((d) => d.status === 'ready' && d.chunkCount > 0);
  $('#scopeAll').checked = !scope;
  $('#scopeList').innerHTML = docs.length
    ? docs
        .map(
          (d) => `<div class="form-check"><input class="form-check-input" type="checkbox" value="${d.id}" id="sc-${d.id}" ${scope?.includes(d.id) ? 'checked' : ''} ${!scope ? 'disabled' : ''}>
        <label class="form-check-label" for="sc-${d.id}">${escapeHtml(d.title)} <small class="text-body-secondary">· ${d.pageCount} p.</small></label></div>`
        )
        .join('')
    : '<p class="text-body-secondary mb-0">No searchable documents yet. Upload PDFs or notes in the Library.</p>';
  bootstrap.Modal.getOrCreateInstance($('#scopeModal')).show();
}

async function saveScope() {
  const all = $('#scopeAll').checked;
  const ids = all ? null : $$('#scopeList input:checked').map((i) => i.value);
  const value = ids && ids.length ? ids : null;
  const chat = currentChat();
  if (chat) await updateChat(chat, { docIds: value }, false);
  else state.pendingScope = value;
  bootstrap.Modal.getInstance($('#scopeModal'))?.hide();
  renderChips();
}

/* ------------------------------------------------------------------ prompt coach */
let ideasTimer = null;
const KIND_LABEL = { vignette: 'Looks like a question vignette', passage: 'Looks like a passage you are reading', labs: 'Looks like laboratory results', topic: 'Ways to learn this', question: 'Ways to ask this' };

/** Suggests prompts for whatever is in the box: a topic, a pasted passage, a vignette, lab values. */
function renderIdeas() {
  const box = document.getElementById('promptIdeas');
  if (!box) return;
  const text = els.input.value;
  const kind = classifyInput(text);
  const ideas = kind === 'empty' ? [] : suggestPrompts(text, { graph, exam: state.settings.exam, pinned: composer.pinned }, 5);
  if (!ideas.length) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  box.innerHTML = `<div class="ideas-head"><i class="bi bi-lightbulb"></i>${escapeHtml(KIND_LABEL[kind] || 'Suggested prompts')}<button type="button" class="ideas-close" aria-label="Hide suggestions">×</button></div>
    <div class="ideas-row">${ideas.map((d, i) => `<button type="button" class="idea" data-idea="${i}" title="${escapeHtml(d.why || '')}">${escapeHtml(d.label)}</button>`).join('')}</div>`;
  box.querySelectorAll('[data-idea]').forEach((b) =>
    b.addEventListener('click', () => {
      els.input.value = ideas[Number(b.dataset.idea)].prompt;
      autosize();
      box.hidden = true;
      els.input.focus();
      els.input.setSelectionRange(els.input.value.length, els.input.value.length);
    })
  );
  box.querySelector('.ideas-close').addEventListener('click', () => (box.hidden = true));
}

/** The lightbulb menu: a categorised library of prompt templates. */
function buildPromptLibrary() {
  const menu = document.getElementById('promptLibrary');
  if (!menu) return;
  menu.innerHTML = `<div class="menu-heading">Prompt ideas</div><p class="lib-hint">Tap one, then replace the part in [brackets].</p>${PROMPT_LIBRARY.map(
    (g, gi) => `<div class="lib-group"><div class="lib-title">${escapeHtml(g.title)}</div>${g.items
      .map(([label], ii) => `<button type="button" class="dropdown-item lib-item" data-lib="${gi}:${ii}">${escapeHtml(label)}</button>`)
      .join('')}</div>`
  ).join('')}`;
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lib]');
    if (!b) return;
    const [gi, ii] = b.dataset.lib.split(':').map(Number);
    const template = PROMPT_LIBRARY[gi].items[ii][1];
    els.input.value = template;
    autosize();
    bootstrap.Dropdown.getInstance(document.getElementById('ideasBtn'))?.hide();
    els.input.focus();
    const ph = firstPlaceholder(template);
    if (ph) els.input.setSelectionRange(ph.start, ph.end); // type straight over the placeholder
  });
}

/** Small "≈ $0.03" note under an answer: an estimate from characters, labelled as such. */
function renderCost(el, m) {
  if (!m.cost || !state.settings.showCost || !isOwnerView()) return; // learners don't pay, so costs are the owner's business
  const box = el.querySelector('.msg-actions');
  if (!box || box.querySelector('.msg-cost')) return;
  box.insertAdjacentHTML('beforeend', `<span class="msg-cost" title="Estimated from length: about ${m.cost.inTok.toLocaleString()} tokens in, ${m.cost.outTok.toLocaleString()} out">≈ ${formatUsd(m.cost.usd)}</span>`);
}

/** "Deeper · Simpler" on each main section of a lesson. */
function addSectionDials(prose) {
  if (!prose) return;
  prose.querySelectorAll('h2').forEach((h) => {
    if (h.querySelector('.sec-dial')) return;
    const heading = h.textContent.trim().slice(0, 80).replace(/"/g, "'");
    h.insertAdjacentHTML('beforeend', `<span class="sec-dial" data-no-highlight><button type="button" data-action="section" data-dir="deeper" data-heading="${escapeHtml(heading)}" title="Go deeper on this section">Deeper</button><button type="button" data-action="section" data-dir="simpler" data-heading="${escapeHtml(heading)}" title="Explain this section more simply">Simpler</button></span>`);
  });
}

/** When an answer cites your documents, a toggle dims everything that is not cited. */
function addSourcesToggle(el, m) {
  if (!m.sources?.length || !el.querySelector('.prose .cite, .prose [data-cite], .prose a.citation')) return;
  const box = el.querySelector('.msg-actions');
  if (!box || box.querySelector('[data-action="sources-view"]')) return;
  box.insertAdjacentHTML('afterbegin', `<button class="msg-act" data-action="sources-view" title="Show which parts come from your documents"><i class="bi bi-journal-check"></i><span>From my sources</span></button>`);
}

/* ---- audio: read an answer aloud in short chunks (long utterances get cut off on phones) ---- */
let activeSpeakBtn = null;
function speak(prose, btn) {
  if (!('speechSynthesis' in window)) return toast('Your browser cannot read aloud.', 'warning');
  const wasSame = activeSpeakBtn === btn && speechSynthesis.speaking;
  if (speechSynthesis.speaking) {
    speechSynthesis.cancel();
  }
  if (activeSpeakBtn) {
    activeSpeakBtn.classList.remove('on');
    activeSpeakBtn = null;
  }
  if (wasSame) return;
  const clone = prose.cloneNode(true);
  clone.querySelectorAll('pre, svg, .diagram, .sec-dial, .chain-tools, .flashcards').forEach((n) => n.remove());
  const text = clone.innerText.replace(/[↑]/g, ' increased ').replace(/[↓]/g, ' decreased ').replace(/→/g, ' leads to ').replace(/\s+/g, ' ').trim();
  const chunks = text.match(/[^.!?]+[.!?]*/g) || [text];
  activeSpeakBtn = btn;
  btn.classList.add('on');
  const finish = () => {
    btn.classList.remove('on');
    if (activeSpeakBtn === btn) activeSpeakBtn = null;
  };
  chunks.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c.trim());
    u.rate = 1;
    u.onerror = finish;
    if (i === chunks.length - 1) u.onend = finish;
    speechSynthesis.speak(u);
  });
}

/* ---- print: the lesson's summary section if it has one, otherwise the whole lesson ---- */
function printSummary(msgEl) {
  const prose = msgEl.querySelector('.prose');
  const heads = [...prose.querySelectorAll('h2, h3')];
  const start = heads.find((h) => /five things|synthesis|summary|must[- ]know|mental model|remember/i.test(h.textContent));
  const parts = [];
  if (start) {
    for (let n = start; n; n = n.nextElementSibling) parts.push(n.cloneNode(true));
  } else parts.push(prose.cloneNode(true));
  const holder = document.createElement('div');
  parts.forEach((p) => holder.appendChild(p));
  holder.querySelectorAll('.sec-dial, .chain-tools, button, script, iframe, object, embed').forEach((n) => n.remove());
  const title = currentChat()?.title || 'SmartMedicineLM';
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to print.', 'warning');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
    <style>body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Helvetica,Arial,sans-serif;max-width:720px;margin:24px auto;padding:0 18px;color:#111;line-height:1.5}
    h1{font-size:1.4rem;margin:0 0 4px}h2{font-size:1.1rem;margin:18px 0 6px}.meta{color:#666;font-size:.85rem;margin-bottom:14px}
    svg{max-width:100%;height:auto}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 6px;font-size:.9rem}
    .callout{border:1px solid #ccc;border-radius:8px;padding:8px 12px;margin:10px 0}@media print{a{color:inherit;text-decoration:none}}</style></head>
    <body><h1>${escapeHtml(title)}</h1><div class="meta">${start ? 'Summary' : 'Lesson'} · SmartMedicineLM · ${new Date().toLocaleDateString()}</div>${holder.innerHTML}</body></html>`);
  w.document.close();
  setTimeout(() => { try { w.print(); } catch {} }, 600);
}

/** Opens a new chat with the box ready for the learner's own explanation, graded on send. */
export async function startExplainBack(concept) {
  location.hash = '#/chat';
  await new Promise((r) => setTimeout(r, 0));
  startNewChat({ focus: false });
  composer.explainBack = true;
  els.input.value = `In my own words, ${concept}: `;
  autosize();
  els.input.focus();
  els.input.setSelectionRange(els.input.value.length, els.input.value.length);
  toast('Explain it as if teaching a classmate, then send it to be graded.', 'info', 4000);
}
