/*
 * Notebook: everything worth coming back to, in one place.
 *   Mistakes   – missed questions not yet answered correctly since, grouped by error type,
 *                plus lessons you rated "lost me"; one tap re-tests them.
 *   Highlights – every highlight, by ink colour, linking back; any can become a cloze card.
 *   Bookmarks  – saved passages.
 *   Reports    – errors you reported in answers (checked in future answers on that topic).
 */
import { db } from './store.js';
import { $, $$, escapeHtml, toast, confirmDialog, formatDate, promptDialog } from './ui.js';
import { ERROR_TYPES } from './learner-model.js';
import { INKS } from './highlights.js';
import { addCards } from './flashcards.js';
import { startBankBlock } from './questions.js';
import { composeAndSend, startBooklet } from './chat.js';
import { renderMessage } from './render.js';
import { buildCloze } from './notebook-pure.js';
import { analyzeErrorDna, classifyAttemptDna, buildDiscriminatorCards, buildVisualRemediationPrompt, renderErrorDnaCard, wireErrorDnaCard } from './error-dna.js';
export { buildCloze };

let tab = 'mistakes';
const TABS = [
  ['mistakes', 'bi-x-octagon', 'Mistakes'],
  ['highlights', 'bi-highlighter', 'Highlights'],
  ['bookmarks', 'bi-bookmark', 'Bookmarks'],
  ['reports', 'bi-flag', 'Reports'],
];

export async function renderNotebook(params = {}) {
  if (TABS.some(([k]) => k === params.tab)) tab = params.tab;
  const page = $('#notebookPage');
  page.innerHTML = `<div class="page-head"><div><h2 class="page-title">Notebook</h2>
      <p class="page-sub">Your mistakes, highlights, bookmarks and reports, collected so nothing you flagged gets lost.</p></div></div>
    <div class="seg nb-tabs" role="tablist">${TABS.map(([k, icon, label]) => `<button type="button" class="seg-btn ${tab === k ? 'active' : ''}" data-tab="${k}" role="tab" aria-selected="${tab === k}"><i class="bi ${icon}"></i><span>${label}</span></button>`).join('')}</div>
    <div id="nbBody"><div class="text-body-secondary small">Loading…</div></div>`;
  $$('[data-tab]', page).forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    renderNotebook();
  }));
  const body = $('#nbBody');
  if (tab === 'mistakes') return renderMistakes(body);
  if (tab === 'highlights') return renderHighlights(body);
  if (tab === 'bookmarks') return renderBookmarks(body);
  return renderReports(body);
}

/* ------------------------------------------------------------------ links */
async function whereOf(target = '') {
  const [kind, id, page] = target.split(':');
  if (kind === 'msg') {
    const m = await db.get('messages', id);
    const chat = m ? await db.get('chats', m.chatId) : null;
    return { href: m ? `#/chat/${m.chatId}` : '#/chat', label: chat?.title || 'A lesson', message: m };
  }
  if (kind === 'doc' || kind === 'pdf') {
    const d = await db.get('documents', id);
    return { href: `#/viewer/${id}/${page || 1}`, label: `${d?.title || 'Document'}, p. ${page || 1}`, docId: id, page: Number(page) || 1 };
  }
  return { href: '#/chat', label: '' };
}

/* ------------------------------------------------------------------ mistakes */
/** Missed questions whose most recent attempt is still wrong. */
export async function openMistakes() {
  const attempts = (await db.all('attempts')).sort((a, b) => a.at - b.at);
  const latest = new Map();
  for (const a of attempts) latest.set(a.questionId, a);
  const out = [];
  for (const a of latest.values()) if (!a.correct) out.push(a);
  return out.sort((a, b) => b.at - a.at);
}

async function saveErrorDnaCards(misses, questions) {
  const generated = buildDiscriminatorCards(misses, questions);
  if (!generated.length) return toast('No open mistakes available to build discriminator cards.', 'warning');
  const byConcept = new Map();
  for (const c of generated) {
    const key = `${c.concept || ''}||${c.system || ''}`;
    if (!byConcept.has(key)) byConcept.set(key, { concept: c.concept || '', system: c.system || '', list: [] });
    byConcept.get(key).list.push(c);
  }
  let added = 0;
  for (const g of byConcept.values()) {
    added += await addCards(g.list, { concept: g.concept, topic: g.concept, system: g.system, source: 'error-dna' });
  }
  toast(
    added
      ? `Added ${added} Error-DNA discriminator card${added === 1 ? '' : 's'} to your FSRS deck.`
      : 'Those discriminator cards are already in your deck.',
    added ? 'success' : 'dark',
    3000,
  );
}

async function renderMistakes(body) {
  const [misses, attempts, allMessages] = await Promise.all([openMistakes(), db.all('attempts'), db.all('messages')]);
  const lost = allMessages.filter((m) => m.rating === 'lost');
  if (!misses.length && !lost.length) {
    body.innerHTML = `<div class="empty-block"><i class="bi bi-emoji-smile"></i><p class="mb-1 fw-semibold">No open mistakes</p><p class="mb-0">Missed questions and lessons you rated "Lost me" collect here until you get them right.</p></div>`;
    return;
  }
  const groups = new Map();
  for (const a of misses) {
    const k = a.errorType || 'unclassified';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  const questions = new Map();
  for (const a of misses) questions.set(a.questionId, await db.get('questions', a.questionId));
  const dna = analyzeErrorDna({
    attempts,
    questions: [...questions.values()].filter(Boolean),
    openMisses: misses,
    lostMessages: lost,
  });
  const missesByQid = new Map(misses.map((a) => [a.questionId, a]));

  body.innerHTML = `
    <div id="nbErrorDna" class="mb-3">${renderErrorDnaCard(dna, { compact: true, title: 'Error-DNA Root-Cause Coach' })}</div>
    ${misses.length ? `<div class="nb-actions"><button type="button" class="btn btn-primary btn-sm" data-retest="all"><i class="bi bi-arrow-repeat me-1"></i>Re-test all ${misses.length}</button>
      <button type="button" class="btn btn-outline-primary btn-sm" data-edna-cards="1" title="Build offline FSRS contrast cards from your missed questions"><i class="bi bi-stack me-1"></i>Discriminator flashcards</button>
      <button type="button" class="btn btn-outline-primary btn-sm" data-repair="1" title="An illustrated page for each missed question, built around the option that caught you"><i class="bi bi-bandaid me-1"></i>Repair booklet (${Math.min(misses.length, REPAIR_MAX)} page${Math.min(misses.length, REPAIR_MAX) === 1 ? '' : 's'})</button></div>` : ''}
    ${[...groups.entries()]
      .map(
        ([k, list]) => `<section class="nb-group"><h3 class="section-title">${escapeHtml(ERROR_TYPES[k]?.label || 'Not yet classified')} <small class="text-body-secondary fw-normal">${list.length}</small>
          <button type="button" class="btn btn-sm btn-link ms-1" data-retest="${escapeHtml(k)}">Re-test these</button></h3>
          ${list
            .map((a) => {
              const q = questions.get(a.questionId);
              if (!q) return '';
              const right = q.options?.find((o) => o.correct);
              const mine = q.options?.find((o) => o.id === a.chosen);
              return `<div class="nb-item"><b>${escapeHtml(q.concept)}</b><p class="mb-1 small">${escapeHtml(q.stem.slice(0, 180))}…</p>
                <div class="small"><span class="text-danger">You: ${escapeHtml(mine?.text || '—')}</span> · <span class="text-success">Answer: ${escapeHtml(right?.text || '')}</span></div>
                <div class="d-flex flex-wrap align-items-center gap-2 mt-1"><span class="small text-body-secondary">${formatDate(a.at)}</span>
                  <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" data-edna-item-visual="${escapeHtml(a.questionId)}"><i class="bi bi-stars me-1"></i>Live visual</button></div></div>`;
            })
            .join('')}</section>`
      )
      .join('')}
    ${lost.length ? `<section class="nb-group"><h3 class="section-title">Lessons that lost you <small class="text-body-secondary fw-normal">${lost.length}</small></h3>
      ${lost.map((m) => `<div class="nb-item"><b>${escapeHtml(m.concept || 'Lesson')}</b><div><button type="button" class="btn btn-sm btn-outline-primary mt-1" data-relearn="${escapeHtml(m.concept || '')}">Explain it differently</button> <a class="btn btn-sm btn-link mt-1" href="#/chat/${escapeHtml(m.chatId)}">Open lesson</a></div></div>`).join('')}</section>` : ''}`;

  wireErrorDnaCard($('#nbErrorDna', body), dna, {
    onVisual: (prompt) => composeAndSend(prompt),
    onMakeCards: () => saveErrorDnaCards(misses, questions),
    onRetest: () => startBankBlock([...new Set(misses.map((a) => a.questionId))].slice(0, 20), 'Error-DNA mistake re-test', 'tutor'),
    onNavigate: (href) => {
      location.hash = href;
    },
  });

  $$('[data-retest]', body).forEach((b) =>
    b.addEventListener('click', () => {
      const pickFrom = b.dataset.retest === 'all' ? misses : groups.get(b.dataset.retest) || [];
      startBankBlock([...new Set(pickFrom.map((a) => a.questionId))], 'Mistake re-test', 'tutor');
    })
  );
  $('[data-edna-cards]', body)?.addEventListener('click', () => saveErrorDnaCards(misses, questions));
  $('[data-repair]', body)?.addEventListener('click', () => startRepairBooklet(misses, questions));
  $$('[data-edna-item-visual]', body).forEach((b) =>
    b.addEventListener('click', () => {
      const qid = b.dataset.ednaItemVisual;
      const a = missesByQid.get(qid);
      const q = questions.get(qid);
      const right = q?.options?.find((o) => o.correct);
      const mine = q?.options?.find((o) => o.id === a?.chosen);
      const archetype = classifyAttemptDna(a, q, { rushSeconds: dna.rushSeconds });
      composeAndSend(
        buildVisualRemediationPrompt({
          concept: q?.concept || a?.concept || '',
          chosenText: mine?.text || '',
          correctText: right?.text || '',
          archetype,
        }),
      );
    })
  );
  $$('[data-relearn]', body).forEach((b) => b.addEventListener('click', () => composeAndSend(`I didn't understand ${b.dataset.relearn} the first time. Explain it differently, from first principles, one step at a time.`)));
}

/* ------------------------------------------------------------------ repair booklet */
const REPAIR_MAX = 10;

/**
 * An illustrated booklet with one page per open mistake (most recent first, at most 10):
 * the learner's own stem, the option that caught them and why it was tempting.
 */
export function repairItems(misses, questions, max = REPAIR_MAX) {
  const out = [];
  for (const a of misses) {
    const q = questions.get(a.questionId);
    if (!q?.stem || !q.options?.length) continue;
    const right = q.options.find((o) => o.correct);
    const mine = q.options.find((o) => o.id === a.chosen);
    out.push({
      concept: q.concept || '',
      stem: q.stem,
      chosen: mine?.text || '',
      chosenWhy: mine?.explanation || '',
      correct: right?.text || '',
      error: ERROR_TYPES[a.errorType || a.suggestedError]?.label || '',
    });
    if (out.length >= max) break;
  }
  return out;
}

function startRepairBooklet(misses, questions) {
  const repair = repairItems(misses, questions);
  if (!repair.length) return toast('These mistakes have no saved question text to build pages from.', 'warning');
  startBooklet({
    topic: `Repair booklet: ${repair.length} missed question${repair.length === 1 ? '' : 's'}`,
    total: repair.length,
    perBatch: 2,
    style: 'sketch',
    options: { illustrate: true, handwritten: true, spellOut: true, noTables: true, audit: true },
    repair,
  });
}

/* ------------------------------------------------------------------ highlights + cloze */
async function renderHighlights(body) {
  const all = (await db.all('highlights')).sort((a, b) => b.createdAt - a.createdAt);
  if (!all.length) {
    body.innerHTML = `<div class="empty-block"><i class="bi bi-highlighter"></i><p class="mb-1 fw-semibold">No highlights yet</p><p class="mb-0">Select text in a lesson or document and tap an ink colour.</p></div>`;
    return;
  }
  const wheres = await Promise.all(all.map((h) => whereOf(h.target)));
  body.innerHTML = INKS.filter((ink) => all.some((h) => h.color === ink.key))
    .map(
      (ink) => `<section class="nb-group"><h3 class="section-title"><span class="ink-dot" style="background:${ink.color}"></span>${ink.label} <small class="text-body-secondary fw-normal">${all.filter((h) => h.color === ink.key).length}</small>
        <button class="btn btn-sm btn-link ms-1" data-cloze-all="${ink.key}">Make cards from all</button></h3>
        ${all
          .map((h, i) => [h, i])
          .filter(([h]) => h.color === ink.key)
          .map(
            ([h, i]) => `<div class="nb-item"><mark class="hl hl-${h.color}">${escapeHtml(h.text)}</mark>
              <div class="small mt-1"><a href="${wheres[i].href}">${escapeHtml(wheres[i].label)}</a> · ${formatDate(h.createdAt)}</div>
              <div class="mt-1"><button class="btn btn-sm btn-outline-primary" data-cloze="${i}"><i class="bi bi-input-cursor-text me-1"></i>Make a fill-in-the-blank card</button>
              <button class="btn btn-sm btn-link text-danger" data-del-hl="${h.id}">Remove</button></div></div>`
          )
          .join('')}</section>`
    )
    .join('');
  $$('[data-cloze]', body).forEach((b) =>
    b.addEventListener('click', async () => {
      const i = Number(b.dataset.cloze);
      const n = await makeClozeCards([all[i]], [wheres[i]]);
      toast(n ? 'Card added to your flashcards.' : 'That card is already in your deck.', n ? 'success' : 'info', 2500);
    })
  );
  $$('[data-cloze-all]', body).forEach((b) =>
    b.addEventListener('click', async () => {
      const idx = all.map((h, i) => i).filter((i) => all[i].color === b.dataset.clozeAll);
      const n = await makeClozeCards(idx.map((i) => all[i]), idx.map((i) => wheres[i]));
      toast(`${n} card${n === 1 ? '' : 's'} added.`, 'success', 2500);
    })
  );
  $$('[data-del-hl]', body).forEach((b) =>
    b.addEventListener('click', async () => {
      await db.del('highlights', b.dataset.delHl);
      renderNotebook();
    })
  );
}

/** The full readable text a highlight came from, so a cloze card can use the whole sentence. */
async function contextText(where) {
  if (where.message) {
    const holder = document.createElement('div');
    holder.style.cssText = 'position:absolute;left:-9999px;width:600px';
    document.body.appendChild(holder);
    try {
      await renderMessage(holder, where.message.content, { final: true, sources: where.message.sources || [] });
      return holder.innerText;
    } finally {
      holder.remove();
    }
  }
  if (where.docId) {
    const chunks = (await db.byIndex('chunks', 'docId', where.docId)).filter((c) => c.page === where.page);
    return chunks.map((c) => c.text).join(' ');
  }
  return '';
}

async function makeClozeCards(highlights, wheres) {
  const cards = [];
  for (let i = 0; i < highlights.length; i++) {
    const card = buildCloze(await contextText(wheres[i]), highlights[i].text);
    if (card) cards.push({ ...card, type: 'cloze' });
  }
  const concept = wheres[0]?.message?.concept || '';
  return addCards(cards, { concept, topic: wheres[0]?.label || '', source: 'highlight' });
}

/* ------------------------------------------------------------------ bookmarks */
async function renderBookmarks(body) {
  const all = (await db.all('bookmarks')).sort((a, b) => b.createdAt - a.createdAt);
  if (!all.length) {
    body.innerHTML = `<div class="empty-block"><i class="bi bi-bookmark"></i><p class="mb-1 fw-semibold">No bookmarks yet</p><p class="mb-0">Select a passage and tap the bookmark at the end of the ink palette.</p></div>`;
    return;
  }
  const wheres = await Promise.all(all.map((b) => whereOf(b.target)));
  body.innerHTML = all
    .map(
      (b, i) => `<div class="nb-item"><blockquote class="nb-quote">${escapeHtml(b.text)}</blockquote>
        ${b.note ? `<div class="small mb-1"><i class="bi bi-sticky me-1"></i>${escapeHtml(b.note)}</div>` : ''}
        <div class="small"><a href="${escapeHtml(wheres[i].href)}">${escapeHtml(wheres[i].label)}</a> · ${formatDate(b.createdAt)}</div>
        <div class="mt-1"><button class="btn btn-sm btn-link" data-note="${escapeHtml(b.id)}">${b.note ? 'Edit note' : 'Add note'}</button><button class="btn btn-sm btn-link" data-ask="${i}">Explain this</button><button class="btn btn-sm btn-link text-danger" data-del-bm="${escapeHtml(b.id)}">Remove</button></div></div>`
    )
    .join('');
  $$('[data-note]', body).forEach((btn) =>
    btn.addEventListener('click', async () => {
      const bm = all.find((x) => x.id === btn.dataset.note);
      const note = await promptDialog('Note', bm.note || '', 'Your note on this passage');
      if (note === null) return;
      await db.put('bookmarks', { ...bm, note });
      renderNotebook();
    })
  );
  $$('[data-ask]', body).forEach((btn) => btn.addEventListener('click', () => composeAndSend(`Explain this passage in plain language, then the mechanism behind it:\n\n${all[Number(btn.dataset.ask)].text}`)));
  $$('[data-del-bm]', body).forEach((btn) =>
    btn.addEventListener('click', async () => {
      await db.del('bookmarks', btn.dataset.delBm);
      renderNotebook();
    })
  );
}

/* ------------------------------------------------------------------ reports */
async function renderReports(body) {
  const all = (await db.all('reports')).sort((a, b) => b.createdAt - a.createdAt);
  if (!all.length) {
    body.innerHTML = `<div class="empty-block"><i class="bi bi-flag"></i><p class="mb-1 fw-semibold">No reports</p><p class="mb-0">If an answer contains a mistake, tap the flag under it. Open reports are checked in future answers on that topic.</p></div>`;
    return;
  }
  body.innerHTML = all
    .map(
      (r) => `<div class="nb-item"><div class="d-flex flex-wrap gap-2 align-items-center"><b>${escapeHtml(r.concept || 'Answer')}</b><span class="badge ${r.status === 'resolved' ? 'text-bg-success' : 'text-bg-warning'}">${r.status === 'resolved' ? 'Resolved' : 'Open'}</span></div>
        <p class="mb-1">${escapeHtml(r.note)}</p><div class="small text-body-secondary">${formatDate(r.createdAt)}${r.chatId ? ` · <a href="#/chat/${escapeHtml(r.chatId)}">Open the answer</a>` : ''}</div>
        <div class="mt-1"><button class="btn btn-sm btn-link" data-toggle-rep="${escapeHtml(r.id)}">${r.status === 'resolved' ? 'Reopen' : 'Mark resolved'}</button><button class="btn btn-sm btn-link text-danger" data-del-rep="${escapeHtml(r.id)}">Delete</button></div></div>`
    )
    .join('');
  $$('[data-toggle-rep]', body).forEach((b) =>
    b.addEventListener('click', async () => {
      const r = all.find((x) => x.id === b.dataset.toggleRep);
      await db.put('reports', { ...r, status: r.status === 'resolved' ? 'open' : 'resolved' });
      renderNotebook();
    })
  );
  $$('[data-del-rep]', body).forEach((b) =>
    b.addEventListener('click', async () => {
      if (!(await confirmDialog('Delete report?', 'It will no longer be checked in future answers.'))) return;
      await db.del('reports', b.dataset.delRep);
      renderNotebook();
    })
  );
}
