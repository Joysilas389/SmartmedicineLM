/*
 * Question engine (spec §26), error analysis (§27) and exam mode (§51).
 * Workflow: question → answer (+ confidence) → correct/incorrect → why the answer is right →
 * why every distractor is wrong → what would make each distractor right → mechanism →
 * error classification → knowledge gap / prerequisites → flashcard → spaced repetition.
 */
import { studyStreak, isPersonalBest, confetti, summaryCard } from './delight.js';
import { state } from './state.js';
import { db } from './store.js';
import { $, $$, escapeHtml, uid, toast, confirmDialog, formatDate } from './ui.js';
import { parseQuestions, countStems, parseClues, markStem } from './question-parse.js';
import { graph, records, loadKnowledge, recordEvidence } from './knowledge-store.js';
import { ERROR_TYPES, mastery, status, bottlenecks, errorBreakdown } from './learner-model.js';
import { SYSTEMS } from './graph-seed.js';
import { subjectsFor } from './subjects.js';
import { search } from './retrieval.js';
import { renderMessage, markDeckAdded } from './render.js';
import { addCards } from './flashcards.js';
import { composeAndSend } from './chat.js';
import { EXAMS, examKey, examShort, currentExam } from './exams.js';
import { shareItems } from './flashcards.js';
import { buzz } from './delight.js';
import { rushThreshold } from './fingerprint.js';
import { logMistake, setReason, reasonForError } from './mistakes.js';

const TRAP_LABEL = { differential_confusion: 'Look-alike', distractor_trap: 'Tempting trap', mechanism_gap: 'Mechanism gap', knowledge_gap: 'Fact gap', recognition_failure: 'Missed pattern', misread_clue: 'Misread clue', calculation_error: 'Calculation' };
import { STATUS_FILTERS, EXCLUDES, DIFFICULTIES, ORDERS, TIMERS, SECONDS_PER_QUESTION, MAX_QUESTIONS, emptyCriteria, questionStates, matching, facetCounts, ordered, planTest, resolveIds, shortId, describe } from './test-builder.js';

const FIRST_BATCH = 2; // start answering sooner
const BATCH = 5; // matches the server's 5-question batch cap for fewer round-trips and better caching
const MAX_EMPTY_BATCHES = 2;
let view = { name: 'home' }; // home | session | results
let block = null; // active block record
let bank = new Map(); // questionId -> question
let timer = null;
let generating = null; // AbortController
let crit = emptyCriteria(); // the test builder's choices

const page = () => $('#questionsPage');

/* ============================== entry ============================== */
/** Starts a block from questions already in the bank (mistake re-tests, shared blocks). */
export async function startBankBlock(ids, label = 'Question bank review', mode = 'tutor') {
  location.hash = '#/questions';
  await new Promise((r) => setTimeout(r, 0));
  await loadKnowledge();
  bank = new Map();
  await loadBank(ids);
  const found = ids.filter((id) => bank.has(id));
  if (!found.length) return toast('Those questions are no longer in your bank.', 'warning');
  block = { id: uid('blk'), createdAt: Date.now(), label, source: 'bank', mode, planned: found.length, questionIds: found, answers: {}, status: 'active', endsAt: null };
  await beginSession();
}

export async function renderQuestions(params = {}) {
  await loadKnowledge();
  clearInterval(timer);
  if (params.preset && ['mistakes', 'weak', 'fresh', 'exam'].includes(params.preset)) {
    view = { name: 'home' };
    await renderHome();
    return applyPreset(params.preset);
  }
  if (params.concept || params.system || params.source || params.count) {
    // Links from other pages ("Quiz me", study plan, mistake re-tests) pre-fill the builder.
    crit = { ...emptyCriteria(), exam: crit.exam };
    crit.topic = params.concept || '';
    if (SYSTEMS.includes(params.system)) crit.systems = [params.system];
    const n = Number(params.count);
    if (n >= 1 && n <= MAX_QUESTIONS) crit.count = n;
    if (['tutor', 'exam'].includes(params.mode)) Object.assign(crit, { mode: params.mode, timer: params.mode === 'exam' ? 'down' : 'none' });
    if (params.source === 'weak') Object.assign(crit, { order: 'weakest', focusWeak: true });
    if (params.source === 'bank') crit.write = 'none';
    if (params.source === 'library') crit.write = 'library';
    if (view.name !== 'session') view = { name: 'home' };
  }
  if (view.name === 'session' && block) return renderSession();
  if (view.name === 'results' && block) return renderResults();
  return renderHome();
}

/* ============================== home: create a test ============================== */
let data = null; // { questions, attempts, blocks, states } for the builder's live counts

const docsReady = () => state.documents.filter((d) => d.status === 'ready' && d.fileType !== 'image');
const examNow = () => crit.exam || currentExam();
const statusLabels = Object.fromEntries(STATUS_FILTERS.map(([k, l]) => [k, l]));

async function renderHome() {
  view = { name: 'home' };
  page().classList.remove('q-usmle');
  const [blocks, attempts, questions] = await Promise.all([db.all('blocks'), db.all('attempts'), db.all('questions')]);
  blocks.sort((a, b) => b.createdAt - a.createdAt);
  data = { questions, attempts, blocks, states: questionStates(attempts, blocks) };
  const active = blocks.find((b) => b.status === 'active');
  const correct = attempts.filter((a) => a.correct).length;
  const done = blocks.filter((b) => b.status === 'done');
  const docs = docsReady();
  const opt = (list, cur) => list.map(([k, l]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${l}</option>`).join('');

  page().innerHTML = `
    <div class="page-head"><div>
      <h2 class="page-title">Questions</h2>
      <p class="page-sub">Build a test from your own question bank. If it runs short, the rest are written for you from your Library or the built-in knowledge base. Every miss is analysed and turned into a flashcard.</p>
    </div></div>

    ${active ? `<div class="resume-card"><div><b>Test in progress</b><div class="small text-body-secondary">${escapeHtml(active.label)} · ${Object.values(active.answers || {}).filter((x) => x.chosen).length}/${active.questionIds.length} answered</div></div>
      <div class="d-flex gap-2"><button class="btn btn-sm btn-outline-secondary" data-q="discard" data-id="${active.id}">Discard</button><button class="btn btn-sm btn-primary" data-q="resume" data-id="${active.id}">Resume</button></div></div>` : ''}

    <div class="stat-row">
      <div class="stat"><b>${attempts.length}</b><span>answered</span></div>
      <div class="stat"><b>${attempts.length ? Math.round((correct / attempts.length) * 100) + '%' : '–'}</b><span>correct</span></div>
      <div class="stat"><b>${questions.length}</b><span>in your bank</span></div>
    </div>

    <div class="tb-presets" role="group" aria-label="Quick tests">
      ${[
        ['mistakes', 'bi-arrow-repeat', 'Redo my mistakes'],
        ['weak', 'bi-activity', 'My weak spots'],
        ['fresh', 'bi-stars', 'Something new'],
        ['exam', 'bi-stopwatch', 'Exam simulation'],
      ]
        .map(([k, i, l]) => `<button type="button" class="tb-preset" data-preset="${k}"><i class="bi ${i}"></i><span>${l}</span></button>`)
        .join('')}
    </div>

    <section class="builder tb" aria-labelledby="tbTitle">
      <h3 class="builder-title" id="tbTitle">Create a test</h3>
      <div class="tb-grid">
        <label class="tb-field span-2"><span>Name</span><input class="form-control form-control-sm" id="tbName" maxlength="60" placeholder="Test #${done.length + 1}" value="${escapeHtml(crit.name)}"></label>
        <label class="tb-field"><span>Exam</span><select class="form-select form-select-sm" id="tbExam">${opt(Object.entries(EXAMS).map(([k, v]) => [k, v.short]), examNow())}</select></label>
        <label class="tb-field" title="Tutor explains each answer as you go; Exam explains everything at the end"><span>Mode</span><select class="form-select form-select-sm" id="tbMode">${opt([['tutor', 'Tutor'], ['exam', 'Exam']], crit.mode)}</select></label>
        <label class="tb-field"><span>Timer</span><select class="form-select form-select-sm" id="tbTimer">${opt(TIMERS.map(([k, l]) => [k, k === 'down' ? `${l} (${SECONDS_PER_QUESTION}s/q)` : l]), crit.timer)}</select></label>
        <label class="tb-field" title="Exam day looks like a test-centre screen"><span>Screen</span><select class="form-select form-select-sm" id="tbTheme">${opt([['current', 'Standard'], ['usmle', 'Exam day']], crit.theme)}</select></label>
      </div>

      ${crit.focusWeak ? `<div class="tb-focus"><i class="bi bi-activity"></i><span>New questions will target your weakest concepts and the prerequisites under them.</span><button class="btn-close btn-sm" data-q="unweak" aria-label="Stop targeting weak spots"></button></div>` : ''}

      <div class="tb-picks">
        ${pick('status', 'Filters', `<div class="tb-chips">${STATUS_FILTERS.map(([k, l, h]) => chip('status', k, l, h)).join('')}</div>
          <div class="tb-sub">Leave out</div><div class="tb-chips">${EXCLUDES.map(([k, l]) => chip('exclude', k, l)).join('')}</div>`)}
        ${pick('subjects', 'Subjects', `<div class="tb-chips" id="tbSubjects">${subjectsFor(examNow()).map((s) => chip('subjects', s, s)).join('')}</div>`)}
        ${pick('systems', 'Systems', `<div class="tb-chips">${SYSTEMS.map((s) => chip('systems', s, s)).join('')}</div>`)}
        ${pick('difficulty', 'Difficulty', `<div class="tb-chips">${DIFFICULTIES.map(([k, l]) => chip('difficulty', k, l)).join('')}</div>`)}
      </div>

      <div class="tb-grid">
        <label class="tb-field span-2"><span>Topic <em>(optional)</em></span><input class="form-control form-control-sm" id="tbTopic" list="conceptList" placeholder="e.g. nephrotic syndrome" value="${escapeHtml(crit.topic)}"><datalist id="conceptList">${graph.all().map((c) => `<option value="${escapeHtml(c.name)}"></option>`).join('')}</datalist></label>
        <div class="tb-field"><span id="tbCountLbl">Questions</span>
          <div class="tb-stepper" role="group" aria-labelledby="tbCountLbl"><button type="button" class="btn btn-sm btn-light" data-step="-5" aria-label="Fewer">−</button>
            <input class="form-control form-control-sm" id="tbCount" type="number" inputmode="numeric" min="1" max="${MAX_QUESTIONS}" value="${crit.count}" aria-label="Number of questions">
            <button type="button" class="btn btn-sm btn-light" data-step="5" aria-label="More">+</button></div></div>
        <label class="tb-field"><span>Order</span><select class="form-select form-select-sm" id="tbOrder">${opt(ORDERS, crit.order)}</select></label>
      </div>

      <div class="tb-write">
        <div class="tb-sub mt-0">If your bank runs short, write the rest from</div>
        <div class="tb-chips">${[
          ['knowledge', 'bi-diagram-3', 'Built-in knowledge'],
          ['library', 'bi-journal-medical', 'My Library'],
          ['none', 'bi-slash-circle', 'Bank only (free)'],
        ]
          .map(([k, i, l]) => `<button type="button" class="tb-chip ${crit.write === k ? 'on' : ''}" data-write="${k}" aria-pressed="${crit.write === k}"><i class="bi ${i}"></i>${l}</button>`)
          .join('')}</div>
        ${
          crit.write === 'library'
            ? docs.length
              ? `<div class="tb-chips mt-2">${docs.map((d) => `<button type="button" class="tb-chip doc ${crit.docIds.includes(d.id) ? 'on' : ''}" data-doc="${d.id}" aria-pressed="${crit.docIds.includes(d.id)}"><i class="bi bi-file-earmark-text"></i><span class="text-truncate">${escapeHtml(d.title)}</span></button>`).join('')}</div>
                 <div class="form-check form-switch mt-2"><input class="form-check-input" type="checkbox" id="tbLocked" ${crit.sourceLocked ? 'checked' : ''}><label class="form-check-label small" for="tbLocked">Answers must come from these documents</label></div>`
              : `<div class="note-box mt-2"><i class="bi bi-info-circle me-2"></i>Upload a PDF or notes in the Library first.</div>`
            : ''
        }
      </div>

      <details class="tb-ids" ${crit.ids ? 'open' : ''}><summary>Or paste question IDs</summary>
        <textarea class="form-control form-control-sm mt-2" id="tbIds" rows="2" placeholder="Each question shows its ID, like #a1b2c3. Paste one or more, separated by spaces or commas.">${escapeHtml(crit.ids)}</textarea></details>

      <div class="tb-plan" id="tbPlan" aria-live="polite"></div>
      <div class="d-flex flex-wrap gap-2 mt-2">
        <button class="btn btn-primary" data-q="start" type="button"><i class="bi bi-play-fill me-1"></i>Start test</button>
        <button class="btn btn-light" data-q="reset" type="button">Reset form</button>
      </div>
    </section>

    ${
      done.length
        ? `<h3 class="section-title mt-4">Your tests</h3><div class="block-list">${done
            .slice(0, 30)
            .map(
              (b) => `<button class="block-row" data-q="open" data-id="${b.id}">
                <span class="score ${scoreClass(b.score)}">${b.score != null ? Math.round(b.score * 100) + '%' : '–'}</span>
                <span class="min-w-0"><b class="text-truncate d-block">${escapeHtml(b.label)}</b><small class="text-body-secondary">${formatDate(b.createdAt)} · ${b.questionIds.length} questions · ${b.mode === 'exam' ? 'Exam' : 'Tutor'}</small></span>
                <i class="bi bi-chevron-right ms-auto"></i></button>`
            )
            .join('')}</div>`
        : ''
    }

    ${
      attempts.length || blocks.length
        ? `<details class="tb-manage mt-4"><summary>Manage your bank</summary>
            <p class="small text-body-secondary mt-2">Your questions stay. Use these to start over.</p>
            <div class="d-flex flex-wrap gap-2"><button class="btn btn-sm btn-outline-danger" data-q="wipe-history">Reset answer history</button>
            <button class="btn btn-sm btn-outline-danger" data-q="wipe-marks">Clear stars and marks</button></div></details>`
        : ''
    }`;

  bindHome();
  refreshBuilder();
}

function pick(facet, title, body) {
  return `<details class="tb-pick" data-facet="${facet}" ${openPicks.has(facet) ? 'open' : ''}>
    <summary><span>${title}</span><b class="tb-sum" data-sum="${facet}"></b><i class="bi bi-chevron-down"></i></summary>
    <div class="tb-pick-body">${body}</div></details>`;
}

function chip(facet, key, label, hint = '') {
  const on = crit[facet].includes(key);
  return `<button type="button" class="tb-chip ${on ? 'on' : ''}" data-facet="${facet}" data-key="${escapeHtml(key)}" aria-pressed="${on}" ${hint ? `title="${escapeHtml(hint)}"` : ''}>
    <span>${escapeHtml(label)}</span>${facet === 'exclude' ? '' : '<small class="tb-n"></small>'}</button>`;
}

/** Updates every count, summary and the plan without redrawing the page. */
function refreshBuilder() {
  const p = page();
  if (!data || !p.querySelector('.tb')) return;
  const c = { ...crit, exam: examNow() };
  const f = facetCounts(data.questions, data.states, c);
  const counts = { status: f.status, subjects: f.subjects(subjectsFor(c.exam)), systems: f.systems(SYSTEMS), difficulty: f.difficulty };
  $$('.tb-chip[data-facet]', p).forEach((b) => {
    const n = counts[b.dataset.facet]?.[b.dataset.key];
    const el = b.querySelector('.tb-n');
    if (el) el.textContent = n ?? '';
    b.classList.toggle('none', n === 0 && !b.classList.contains('on'));
  });
  const sum = (facet, all, labels = {}) => (crit[facet].length ? crit[facet].map((k) => labels[k] || k).join(', ') : all);
  const sums = {
    status: [sum('status', 'All questions', statusLabels), crit.exclude.length ? `not ${crit.exclude.join(' or ')}` : ''].filter(Boolean).join('; '),
    subjects: sum('subjects', 'All subjects'),
    systems: sum('systems', 'All systems'),
    difficulty: sum('difficulty', 'All', Object.fromEntries(DIFFICULTIES)),
  };
  $$('[data-sum]', p).forEach((el) => (el.textContent = sums[el.dataset.sum]));

  const plan = $('#tbPlan', p);
  if (crit.ids.trim()) {
    const ids = resolveIds(crit.ids, data.questions);
    plan.innerHTML = `<b>${ids.length}</b> question${ids.length === 1 ? '' : 's'} found from the IDs you pasted.`;
    return;
  }
  const n = matching(data.questions, data.states, c).length;
  const pl = planTest(n, c, { libraryReady: docsReady().length > 0 });
  const where = crit.write === 'library' ? (crit.docIds.length === 1 ? `“${state.documents.find((d) => d.id === crit.docIds[0])?.title || 'your document'}”` : 'your Library') : 'the knowledge base';
  plan.innerHTML = `<div class="tb-plan-n"><b>${n}</b><span>match in your bank</span></div>
    <div class="tb-plan-text">${
      pl.total
        ? `This test: <b>${pl.fromBank}</b> from your bank${pl.toWrite ? ` + <b>${pl.toWrite}</b> new, written from ${escapeHtml(where)}` : ''}.
           <span class="text-body-secondary">${crit.timer === 'down' ? `${pl.minutes} min on the clock` : `About ${pl.minutes} min`}.</span>`
        : crit.write === 'library' && !crit.docIds.length
        ? 'Pick at least one document above.'
        : 'Nothing matches yet. Loosen the filters, or let the rest be written new.'
    }${pl.shortBy > 0 && pl.total ? ` <span class="text-body-secondary">(${pl.shortBy} short of ${crit.count}: ${crit.write === 'none' ? 'allow new questions to fill the gap' : 'new questions have no answer history, so history filters only use your bank'}.)</span>` : ''}</div>`;
}

const openPicks = new Set();

function bindHome() {
  const p = page();
  const on = (sel, ev, fn) => $(sel, p)?.addEventListener(ev, fn);
  $$('.tb-pick', p).forEach((d) => d.addEventListener('toggle', () => (d.open ? openPicks.add(d.dataset.facet) : openPicks.delete(d.dataset.facet))));
  $$('.tb-chip[data-facet]', p).forEach((b) =>
    b.addEventListener('click', () => {
      const { facet, key } = b.dataset;
      const list = crit[facet];
      crit[facet] = list.includes(key) ? list.filter((x) => x !== key) : [...list, key];
      b.classList.toggle('on');
      b.setAttribute('aria-pressed', String(crit[facet].includes(key)));
      refreshBuilder();
    })
  );
  $$('[data-write]', p).forEach((b) =>
    b.addEventListener('click', () => {
      readForm();
      crit.write = b.dataset.write;
      if (crit.write === 'library' && !crit.docIds.length && docsReady().length === 1) crit.docIds = [docsReady()[0].id];
      renderHome();
    })
  );
  $$('[data-doc]', p).forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.dataset.doc;
      crit.docIds = crit.docIds.includes(id) ? crit.docIds.filter((x) => x !== id) : [...crit.docIds, id];
      b.classList.toggle('on');
      b.setAttribute('aria-pressed', String(crit.docIds.includes(id)));
      refreshBuilder();
    })
  );
  $$('[data-step]', p).forEach((b) =>
    b.addEventListener('click', () => {
      const v = Number($('#tbCount', p).value) || 10;
      const next = Number(b.dataset.step) > 0 ? Math.min(MAX_QUESTIONS, v < 5 ? 5 : v + 5) : Math.max(1, v <= 5 ? 1 : v - 5);
      $('#tbCount', p).value = next;
      readForm();
      refreshBuilder();
    })
  );
  $$('[data-preset]', p).forEach((b) => b.addEventListener('click', () => applyPreset(b.dataset.preset)));
  on('#tbExam', 'change', () => {
    readForm();
    crit.subjects = crit.subjects.filter((s) => subjectsFor(crit.exam).includes(s));
    renderHome();
  });
  on('#tbMode', 'change', () => {
    readForm();
    // a sensible default; the learner can still change the timer
    if (crit.mode === 'exam' && crit.timer === 'none') crit.timer = 'down';
    $('#tbTimer', p).value = crit.timer;
    refreshBuilder();
  });
  ['#tbName', '#tbTopic', '#tbCount', '#tbIds'].forEach((s) => on(s, 'input', () => (readForm(), refreshBuilder())));
  ['#tbTimer', '#tbTheme', '#tbOrder', '#tbLocked'].forEach((s) => on(s, 'change', () => (readForm(), refreshBuilder())));
  $$('[data-q]', p).forEach((b) => b.addEventListener('click', () => homeAction(b.dataset.q, b.dataset.id)));
}

function readForm() {
  const p = page();
  const v = (id) => $(id, p)?.value;
  crit.name = (v('#tbName') ?? crit.name).trim();
  crit.exam = examKey(v('#tbExam') || examNow());
  crit.mode = v('#tbMode') || crit.mode;
  crit.timer = v('#tbTimer') || crit.timer;
  crit.theme = v('#tbTheme') || crit.theme;
  crit.topic = (v('#tbTopic') ?? crit.topic).trim();
  crit.count = Math.max(1, Math.min(MAX_QUESTIONS, Number(v('#tbCount')) || crit.count));
  crit.order = v('#tbOrder') || crit.order;
  crit.ids = v('#tbIds') ?? crit.ids;
  crit.sourceLocked = $('#tbLocked', p)?.checked ?? crit.sourceLocked;
}

function applyPreset(k) {
  readForm();
  const keep = { exam: crit.exam, docIds: crit.docIds, write: crit.write === 'none' ? 'knowledge' : crit.write };
  crit = { ...emptyCriteria(), ...keep };
  if (k === 'mistakes') Object.assign(crit, { status: ['incorrect', 'omitted'], order: 'weakest', count: 20, write: 'none' });
  if (k === 'weak') Object.assign(crit, { order: 'weakest', count: 10, focusWeak: true });
  if (k === 'fresh') Object.assign(crit, { status: ['unused'], count: 10 });
  if (k === 'exam') Object.assign(crit, { status: ['unused'], count: MAX_QUESTIONS, mode: 'exam', timer: 'down', theme: 'usmle', name: 'Exam simulation' });
  renderHome();
  page().querySelector('.tb')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function homeAction(action, id) {
  if (action === 'start') {
    readForm();
    return startTest();
  }
  if (action === 'reset') {
    crit = { ...emptyCriteria(), exam: crit.exam };
    openPicks.clear();
    return renderHome();
  }
  if (action === 'unweak') {
    readForm();
    crit.focusWeak = false;
    return renderHome();
  }
  if (action === 'resume' || action === 'open') {
    block = await db.get('blocks', id);
    if (!block) return renderHome();
    await loadBank(block.questionIds);
    view = { name: block.status === 'done' ? 'results' : 'session', index: firstUnanswered() };
    return block.status === 'done' ? renderResults() : renderSession();
  }
  if (action === 'discard') {
    if (!(await confirmDialog('Discard this test?', 'Answers you gave in it are kept in your statistics; the test itself is removed.', 'Discard'))) return;
    await db.del('blocks', id);
    block = null;
    renderHome();
  }
  if (action === 'wipe-history') {
    if (!(await confirmDialog('Reset answer history?', 'Every question becomes unused again and your past tests are removed. Your questions, flashcards and concept progress stay. This cannot be undone.', 'Reset history'))) return;
    for (const a of await db.all('attempts')) await db.del('attempts', a.id);
    for (const b of await db.all('blocks')) await db.del('blocks', b.id);
    block = null;
    toast('Answer history cleared.', 'success');
    renderHome();
  }
  if (action === 'wipe-marks') {
    if (!(await confirmDialog('Clear stars and marks?', 'Removes every star and review mark from your questions.', 'Clear'))) return;
    const starred = (await db.all('questions')).filter((q) => q.starred);
    for (const q of starred) delete q.starred;
    if (starred.length) await db.putMany('questions', starred);
    for (const b of await db.all('blocks')) {
      let changed = false;
      for (const a of Object.values(b.answers || {})) if (a?.marked) (delete a.marked, (changed = true));
      if (changed) await db.put('blocks', b);
    }
    toast('Stars and marks cleared.', 'success');
    renderHome();
  }
}

/* ============================== building a test ============================== */
function weakTopics() {
  const rated = graph
    .all()
    .map((c) => ({ c, rec: records.get(c.id), m: mastery(records.get(c.id)) }))
    .filter((x) => x.m != null && ['critical', 'review', 'moderate'].includes(status(x.rec)))
    .sort((a, b) => a.m - b.m)
    .slice(0, 4)
    .map((x) => ({ name: x.c.name, system: x.c.system, status: status(x.rec) }));
  const bn = bottlenecks(graph, records, 3)
    .filter((b) => !rated.some((r) => r.name === b.concept.name))
    .map((b) => ({ name: b.concept.name, system: b.concept.system, status: status(records.get(b.concept.id)) }));
  return [...rated, ...bn].slice(0, 6);
}

function randomConcepts(systems, n) {
  const pool = systems.length ? systems.flatMap((s) => graph.bySystem(s)) : graph.all().filter((c) => c.system !== 'Foundations');
  const shuffled = pool.slice().sort(() => Math.random() - 0.5);
  return shuffled.slice(0, n).map((c) => ({ name: c.name, system: c.system }));
}

async function libraryPassages(docId, focus, k = 8) {
  const doc = state.documents.find((d) => d.id === docId);
  if (!doc) return [];
  let chunks;
  if (focus) chunks = (await search(focus, { docIds: [docId], k, strict: false })).map((h) => h.chunk);
  else {
    const all = (await db.byIndex('chunks', 'docId', docId)).filter((c) => c.text.length > 250).sort((a, b) => a.page - b.page || a.order - b.order);
    const step = Math.max(1, Math.floor(all.length / k));
    chunks = all.filter((_, i) => i % step === 0).sort(() => Math.random() - 0.5).slice(0, k);
  }
  return chunks.map((c) => ({ docId, docName: doc.title, page: c.page, section: c.section || '', text: c.text }));
}

async function startTest() {
  const exam = examNow();
  const c = { ...crit, exam };
  const { questions, states, blocks } = data;
  let ids;
  let toWrite = 0;
  if (c.ids.trim()) {
    ids = resolveIds(c.ids, questions);
    if (!ids.length) return toast('None of those IDs are in your bank.', 'warning');
  } else {
    const pool = ordered(matching(questions, states, c), states, c.order);
    const pl = planTest(pool.length, c, { libraryReady: docsReady().length > 0 });
    if (!pl.total) return toast(c.write === 'library' && !c.docIds.length ? 'Pick at least one document.' : 'Nothing matches. Loosen the filters or allow new questions.', 'warning');
    ids = pool.slice(0, pl.fromBank).map((q) => q.id);
    toWrite = pl.toWrite;
  }

  let request = null;
  if (toWrite) {
    let topics = [];
    let sources = [];
    let focusErrors = [];
    if (c.write === 'library') {
      const per = Math.max(3, Math.ceil(8 / c.docIds.length));
      for (const id of c.docIds) sources.push(...(await libraryPassages(id, c.topic, per)));
      sources = sources.slice(0, 10).map((s, i) => ({ ...s, tag: `S${i + 1}` }));
      if (!sources.length) return toast('No readable text was found in those documents.', 'warning');
    } else if (c.topic) {
      const t = graph.find(c.topic) || graph.match(c.topic);
      topics = [{ name: t?.name || c.topic, system: t?.system || c.systems[0] || '' }];
    } else if (c.focusWeak && weakTopics().length) {
      topics = weakTopics();
      focusErrors = Object.entries(errorBreakdown(records)).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k);
    } else topics = randomConcepts(c.systems, Math.min(toWrite, 6));
    const recent = questions.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 30).map((q) => q.stem.slice(0, 90));
    request = {
      task: 'questions',
      exam,
      topics,
      sources,
      sourceLocked: c.write === 'library' && c.sourceLocked,
      difficulty: c.difficulty.length === 1 ? c.difficulty[0] : 'mixed',
      focusErrors,
      avoid: recent,
      subject: '',
      subjectPool: c.write === 'library' ? [] : c.subjects, // rotated across batches
    };
  }

  for (const old of blocks.filter((b) => b.status === 'active' && !Object.values(b.answers || {}).some((x) => x.chosen))) await db.del('blocks', old.id);

  const n = blocks.filter((b) => b.status === 'done').length + 1;
  const name = c.name || `Test #${n}`;
  block = {
    id: uid('blk'),
    createdAt: Date.now(),
    exam,
    label: `${name}${c.name ? '' : ` · ${describe(c, statusLabels)}`}${exam !== 'step1' ? ` · ${examShort(exam)}` : ''}`,
    source: toWrite ? (c.write === 'library' ? 'library' : 'topics') : 'bank',
    mode: c.mode,
    timer: c.timer,
    theme: c.theme,
    planned: ids.length + toWrite,
    questionIds: ids,
    answers: {},
    status: 'active',
    endsAt: null,
  };
  bank = new Map();
  if (ids.length) await loadBank(ids);
  if (!toWrite) return beginSession();
  await generateInto(request, block.planned);
}

async function generateInto(request, total) {
  const ac = new AbortController();
  generating = ac;
  let started = block.questionIds.length > 0; // bank questions first: answer them while the rest are written
  if (started) await beginSession();
  else renderGenerating(0, total);
  let batchNo = 0;
  let empty = 0;
  let attempts = 0;
  try {
    while (block.questionIds.length < total && !ac.signal.aborted && attempts < total + 3) {
      attempts++;
      const need = Math.min(started ? BATCH : FIRST_BATCH, total - block.questionIds.length);
      const base = block.questionIds.length;
      const pool = request.subjectPool || [];
      const subject = pool.length ? pool[batchNo++ % pool.length] : request.subject;
      const qs = await requestQuestions({ ...request, subject, count: need }, ac.signal, (n) => {
        if (!started) renderGenerating(base + n, total);
      });
      if (!qs.length) {
        // An empty or unreadable batch: try again once before giving up.
        if (++empty >= MAX_EMPTY_BATCHES) throw new Error('The questions could not be read. Please try again.');
        continue;
      }
      empty = 0;
      const srcMap = Object.fromEntries((request.sources || []).map((s) => [s.tag, { docId: s.docId, docName: s.docName, page: s.page }]));
      for (const q of qs) {
        q.blockId = block.id;
        q.exam = request.exam;
        q.sourceMap = srcMap;
        bank.set(q.id, q);
        block.questionIds.push(q.id);
      }
      await db.putMany('questions', qs);
      request.avoid = [...(request.avoid || []), ...qs.map((q) => q.stem.slice(0, 90))].slice(-40);
      await db.put('blocks', block);
      if (!started) {
        started = true;
        await beginSession(); // start answering while the rest are written
      } else if (view.name === 'session') {
        if (page().querySelector('.q-actions .spinner-border')) renderSession();
        else renderNav();
      }
      // A short batch (for example cut off by the length limit) just means we ask for the rest.
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    if (!started) {
      block = null;
      page().innerHTML = `<div class="page-head"><div><h2 class="page-title">Questions</h2></div></div>
        <div class="msg-error"><strong>Couldn't create questions.</strong> ${escapeHtml(err.message)}<div class="mt-2"><button class="btn btn-sm btn-outline-primary" id="qBack">Back</button></div></div>`;
      $('#qBack').addEventListener('click', renderHome);
      return;
    }
    toast(`Stopped at ${block.questionIds.length} questions: ${err.message}`, 'warning', 6000);
  } finally {
    generating = null;
    if (block && block.questionIds.length < block.planned) {
      block.planned = block.questionIds.length;
      await db.put('blocks', block);
      if (view.name === 'session' && block.questionIds.length) renderSession(); // refresh "of N" and the last button
    }
  }
}

function renderGenerating(n, total) {
  const pct = Math.round((Math.min(n, total) / total) * 100);
  page().innerHTML = `<div class="generating">
    <div class="sk-qcard" aria-hidden="true"><span class="sk sk-line" style="width:40%"></span><span class="sk sk-line" style="width:96%"></span><span class="sk sk-line" style="width:90%"></span><span class="sk sk-line" style="width:70%"></span>${'<span class="sk sk-option"></span>'.repeat(5)}</div>
    <h3>Writing your questions…</h3>
    <p class="text-body-secondary">Question ${Math.min(n + 1, total)} of ${total}. The test starts as soon as the first ones are ready.</p>
    <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div class="progress-bar" style="width:${Math.max(6, pct)}%"></div></div>
    <button class="btn btn-sm btn-light mt-3" id="qCancel">Cancel</button></div>`;
  $('#qCancel').addEventListener('click', () => {
    generating?.abort();
    block = null;
    renderHome();
  });
}

async function requestQuestions(body, signal, onProgress) {
  const s = state.settings;
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(s.accessCode ? { 'x-access-code': s.accessCode } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    let msg = `The request failed (${res.status}).`;
    try {
      const j = await res.json();
      msg = j.error || msg;
      if (j.code === 'LOGIN') document.dispatchEvent(new CustomEvent('account:signedout'));
      if (j.code === 'NO_CREDIT') msg += ' Questions you already have still work with no credit: choose "Question bank" as the source, or use Practice for calculations.';
    } catch { /* not JSON */ }
    throw new Error(msg);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    onProgress(Math.max(0, countStems(text) - 1));
  }
  text += dec.decode();
  const tags = new Set((body.sources || []).map((s2) => s2.tag));
  return parseQuestions(text, { uid: () => uid(), validTags: tags });
}

async function loadBank(ids) {
  for (const id of ids) if (!bank.has(id)) {
    const q = await db.get('questions', id);
    if (q) bank.set(id, q);
  }
}

async function beginSession() {
  block.timer ||= block.mode === 'exam' ? 'down' : 'none'; // older blocks and quick re-tests
  block.startedAt ||= Date.now();
  if (state.settings.slowNudge && block.rush === undefined) block.rush = rushThreshold(await db.all('attempts')); // seconds that count as rushed for this learner
  if (block.timer === 'down' && !block.endsAt) block.endsAt = Date.now() + block.planned * SECONDS_PER_QUESTION * 1000;
  await db.put('blocks', block);
  view = { name: 'session', index: 0 };
  renderSession();
}

const firstUnanswered = () => Math.max(0, block.questionIds.findIndex((id) => !block.answers[id]?.submitted));

/* ============================== session ============================== */
function renderSession() {
  clearInterval(timer);
  const i = Math.min(view.index ?? 0, block.questionIds.length - 1);
  view.index = i;
  const q = bank.get(block.questionIds[i]);
  if (!q) return renderHome();
  const a = block.answers[q.id] || {};
  const reveal = block.mode === 'tutor' && a.submitted;

  page().classList.toggle('q-usmle', block.theme === 'usmle');
  page().innerHTML = `
    <div class="q-top">
      <div class="q-top-left"><button class="btn btn-icon" data-q="home" aria-label="Back to questions"><i class="bi bi-arrow-left"></i></button>
        <b>Question ${i + 1}<span class="text-body-secondary fw-normal"> of ${block.planned}</span></b></div>
      <div class="q-top-right">
        ${block.timer && block.timer !== 'none' ? `<span class="q-timer" id="qTimer" aria-label="${block.timer === 'down' ? 'Time left' : 'Time taken'}"></span>` : ''}
        <button class="btn btn-sm ${q.starred ? 'btn-warning' : 'btn-outline-secondary'}" data-q="star" aria-pressed="${Boolean(q.starred)}" aria-label="${q.starred ? 'Unstar' : 'Star'} this question"><i class="bi bi-star${q.starred ? '-fill' : ''}"></i></button>
        <button class="btn btn-sm ${a.marked ? 'btn-warning' : 'btn-outline-secondary'}" data-q="mark"><i class="bi bi-flag${a.marked ? '-fill' : ''}"></i><span class="d-none d-sm-inline ms-1">${a.marked ? 'Marked' : 'Mark'}</span></button>
        <button class="btn btn-sm btn-outline-secondary" data-q="end">End</button>
      </div>
    </div>
    <div class="q-nav" id="qNav"></div>
    <article class="q-card">
      <div class="q-meta"><span>${escapeHtml([q.subject, q.system].filter(Boolean).join(' · '))}${q.difficulty ? ` · ${q.difficulty}` : ''}</span><button class="q-id" data-q="copyid" title="Copy this question's ID">#${shortId(q.id)}</button></div>
      <p class="q-stem">${reveal ? markStem(q.stem, parseClues(q.clues, q.stem)) : escapeHtml(q.stem)}</p>
      <div class="q-options" role="radiogroup" aria-label="Answer options">
        ${q.options.map((o) => optionHtml(q, o, a, reveal)).join('')}
      </div>
      ${
        a.submitted && block.mode === 'tutor'
          ? ''
          : `<div class="q-confidence"><span class="small text-body-secondary">How sure are you?</span>
          <div class="btn-group btn-group-sm" role="group">${[
            ['sure', 'Sure'],
            ['unsure', 'Unsure'],
            ['guess', 'Guessing'],
          ]
            .map(([k, l]) => `<button type="button" class="btn ${(a.confidence || 'unsure') === k ? 'btn-secondary' : 'btn-outline-secondary'}" data-conf="${k}">${l}</button>`)
            .join('')}</div></div>`
      }
      <div class="q-actions">
        ${i > 0 ? `<button class="btn btn-light" data-q="prev"><i class="bi bi-chevron-left"></i> Previous</button>` : '<span></span>'}
        ${
          block.mode === 'tutor' && !a.submitted
            ? `<button class="btn btn-primary" data-q="submit" ${a.chosen ? '' : 'disabled'}>Submit answer</button>`
            : i < block.questionIds.length - 1
            ? `<button class="btn btn-primary" data-q="next">Next <i class="bi bi-chevron-right"></i></button>`
            : block.questionIds.length < block.planned
            ? `<button class="btn btn-primary" disabled><span class="spinner-border spinner-border-sm me-1"></span>Writing next…</button>`
            : `<button class="btn btn-primary" data-q="finish">Finish test</button>`
        }
      </div>
    </article>
    <div id="qReveal"></div>`;

  renderNav();
  bindSession(q);
  if (reveal) renderReveal($('#qReveal'), q, a);
  if (block.timer && block.timer !== 'none') startTimer();
}

function optionHtml(q, o, a, reveal) {
  const chosen = a.chosen === o.id;
  const struck = (a.eliminated || []).includes(o.id);
  let cls = chosen ? 'chosen' : '';
  if (reveal) cls = o.correct ? 'correct' : chosen ? 'wrong' : 'dim';
  return `<div class="q-option ${cls} ${struck && !reveal ? 'struck' : ''}">
    <button type="button" class="q-opt-main" data-opt="${o.id}" role="radio" aria-checked="${chosen}" ${reveal ? 'disabled' : ''}>
      <span class="q-letter">${o.id}</span><span class="q-text">${escapeHtml(o.text)}</span>
      ${reveal && o.correct ? '<i class="bi bi-check-circle-fill ms-auto"></i>' : reveal && chosen ? '<i class="bi bi-x-circle-fill ms-auto"></i>' : ''}
    </button>
    ${reveal ? '' : `<button type="button" class="q-strike" data-strike="${o.id}" aria-label="${struck ? 'Restore' : 'Eliminate'} option ${o.id}" title="${struck ? 'Restore' : 'Eliminate'}"><i class="bi ${struck ? 'bi-arrow-counterclockwise' : 'bi-x-lg'}"></i></button>`}
  </div>`;
}

function renderNav() {
  const nav = $('#qNav');
  if (!nav || !block) return;
  const cells = [];
  for (let k = 0; k < block.planned; k++) {
    const id = block.questionIds[k];
    const a = id ? block.answers[id] : null;
    let cls = id ? '' : 'pending';
    if (a?.submitted && block.mode === 'tutor') cls = a.correct ? 'ok' : 'bad';
    else if (a?.chosen) cls = 'answered';
    cells.push(`<button class="q-cell ${cls} ${k === view.index ? 'current' : ''} ${a?.marked ? 'marked' : ''}" ${id ? `data-go="${k}"` : 'disabled'} aria-label="Question ${k + 1}">${k + 1}</button>`);
  }
  nav.innerHTML = cells.join('');
  $$('[data-go]', nav).forEach((b) =>
    b.addEventListener('click', () => {
      view.index = Number(b.dataset.go);
      renderSession();
    })
  );
}

function bindSession(q) {
  const p = page();
  const a = (block.answers[q.id] ||= { confidence: 'unsure', eliminated: [], shownAt: Date.now() });
  a.shownAt ||= Date.now();
  $$('[data-opt]', p).forEach((b) =>
    b.addEventListener('click', async () => {
      if (a.submitted && block.mode === 'tutor') return;
      a.chosen = b.dataset.opt;
      a.eliminated = (a.eliminated || []).filter((x) => x !== a.chosen);
      await saveBlock();
      renderSession();
    })
  );
  $$('[data-strike]', p).forEach((b) =>
    b.addEventListener('click', async () => {
      const id = b.dataset.strike;
      a.eliminated = a.eliminated?.includes(id) ? a.eliminated.filter((x) => x !== id) : [...(a.eliminated || []), id];
      if (a.chosen === id) delete a.chosen;
      await saveBlock();
      renderSession();
    })
  );
  $$('[data-conf]', p).forEach((b) =>
    b.addEventListener('click', async () => {
      a.confidence = b.dataset.conf;
      await saveBlock();
      renderSession();
    })
  );
  $$('[data-q]', p).forEach((b) => b.addEventListener('click', () => sessionAction(b.dataset.q, q)));
}

async function sessionAction(action, q) {
  const a = block.answers[q.id];
  if (action === 'home') {
    clearInterval(timer);
    page().classList.remove('q-usmle');
    view = { name: 'home' };
    return renderHome();
  }
  if (action === 'prev') view.index--;
  if (action === 'next') view.index++;
  if (action === 'star') {
    q.starred = !q.starred;
    if (!q.starred) delete q.starred;
    await db.put('questions', q);
  }
  if (action === 'copyid') {
    try {
      await navigator.clipboard.writeText(`#${shortId(q.id)}`);
      toast('Question ID copied.', 'success', 1500);
    } catch { /* clipboard blocked: the ID is visible anyway */ }
    return;
  }
  if (action === 'mark') {
    a.marked = !a.marked;
    await saveBlock();
  }
  if (action === 'submit') {
    // Slow-down nudge (from the mistake fingerprint): a much faster answer than usual gets one gentle check.
    const a = block.answers[q.id];
    const secs = (Date.now() - (a?.shownAt || Date.now())) / 1000;
    if (state.settings.slowNudge && block.rush && secs < block.rush && !a.nudged) {
      a.nudged = true;
      toast(`That was quick: ${Math.round(secs)} seconds. Reread the last line of the stem, then tap Submit again.`, 'warning', 5000);
      return;
    }
    await submit(q, true);
  }
  if (action === 'finish' || action === 'end') {
    const unanswered = block.questionIds.filter((id) => (block.mode === 'exam' ? !block.answers[id]?.chosen : !block.answers[id]?.submitted)).length;
    if (action === 'end' || unanswered) {
      const msg = unanswered ? `${unanswered} question${unanswered === 1 ? ' is' : 's are'} unanswered and will be marked omitted.` : 'End this test and see your results?';
      if (!(await confirmDialog('End test?', msg, 'End test', false))) return;
    }
    return finishBlock();
  }
  renderSession();
}

/** Records an answer. In tutor mode the learner model is updated immediately; in exam mode at the end. */
async function submit(q, reveal) {
  const a = block.answers[q.id];
  if (!a?.chosen) return;
  a.submitted = true;
  a.correct = a.chosen === q.answer;
  a.seconds = Math.round((Date.now() - (a.shownAt || Date.now())) / 1000);
  a.suggestedError = a.correct ? null : suggestError(q, a);
  await saveBlock();
  if (block.mode === 'tutor') await commitAttempt(q, a);
  if (reveal) renderSession();
}

async function commitAttempt(q, a) {
  if (a.committed) return;
  a.committed = true;
  if (block) block.streak = a.correct ? (block.streak || 0) + 1 : 0;
  // exam mode reveals nothing until the end; every fifth right answer in a row feels different
  if (block?.mode !== 'exam') buzz(a.correct ? (block.streak % 5 === 0 ? 'streak' : 'ok') : 'no', state.settings.haptics !== false);
  await db.put('attempts', {
    id: uid('att'),
    questionId: q.id,
    blockId: block.id,
    concept: q.concept,
    system: q.system,
    chosen: a.chosen || null,
    correct: Boolean(a.correct),
    confidence: a.confidence || 'unsure',
    seconds: a.seconds || null,
    suggestedError: a.suggestedError || null,
    at: Date.now(),
  });
  await recordEvidence(q.concept, { kind: 'question', correct: Boolean(a.correct), confidence: a.confidence || 'unsure' }, q.system);
  // A missed question becomes a flashcard (spec §26: knowledge gap → flashcard → spaced repetition).
  // A missed bank question also goes into the mistake log, so the tutor's weak topics and the
  // recall cards see every miss, wherever it happened. (The learner model has it already.)
  if (!a.correct && a.chosen && !a.mistakeId) {
    a.mistakeId = logMistake({ qid: q.id, topic: q.concept || '', stem: q.stem || '', source: 'bank', picked: a.chosen, right: q.answer || '' });
  }
  if (!a.correct && q.flashcard) {
    const n = await addCards([q.flashcard], { concept: q.concept, system: q.system, source: 'question' });
    a.cardAdded = n > 0 || a.cardAdded;
  }
  await saveBlock();
}

/** Best first guess at the error type: the chosen distractor's trap, adjusted for confidence. */
function suggestError(q, a) {
  const chosen = q.options.find((o) => o.id === a.chosen);
  if (!chosen) return 'knowledge_gap';
  if (a.confidence === 'guess') return 'knowledge_gap';
  return chosen.trap || (a.confidence === 'sure' ? 'mechanism_gap' : 'recognition_failure');
}

/* ============================== reveal (explanations + error analysis) ============================== */
async function renderReveal(host, q, a) {
  const clues = parseClues(q.clues, q.stem);
  const chosen = q.options.find((o) => o.id === a.chosen);
  const correct = q.options.find((o) => o.correct);
  const srcChips = (q.sources || [])
    .map((t) => q.sourceMap?.[t])
    .filter(Boolean)
    .map((s) => `<a class="src-chip" href="#/viewer/${s.docId}/${s.page || 1}"><i class="bi bi-file-earmark-text"></i>${escapeHtml(s.docName)}${s.page ? `, p. ${s.page}` : ''}</a>`)
    .join('');

  host.innerHTML = `
    <div class="verdict ${a.correct ? 'ok' : 'bad'}">
      <i class="bi ${a.correct ? 'bi-check-circle-fill' : 'bi-x-circle-fill'}"></i>
      <div><b>${a.correct ? 'Correct' : a.chosen ? 'Incorrect' : 'Not answered'}</b>${a.correct && a.confidence === 'guess' ? ' <span class="small">(a lucky guess counts less)</span>' : ''}
      <div class="small">The answer is <b>${correct.id}. ${escapeHtml(correct.text)}</b>${a.seconds ? ` · ${a.seconds}s` : ''}</div></div>
    </div>

    ${!a.correct && a.chosen ? errorPanel(q, a) : ''}

    <section class="rv-section"><h4>Why ${correct.id} is right</h4><p>${escapeHtml(correct.explanation)}</p></section>

    ${
      q.examinerLens
        ? `<div class="callout callout-examiner"><div class="callout-title"><i class="bi bi-eye"></i>What the examiner is testing</div>
          <ul class="examiner-list">
            ${q.examinerLens.testing ? `<li><b>Concept / idea tested:</b> ${escapeHtml(q.examinerLens.testing)}</li>` : ''}
            ${q.examinerLens.contrastOrSimilarity ? `<li><b>Contrast / similarity:</b> ${escapeHtml(q.examinerLens.contrastOrSimilarity)}</li>` : ''}
            ${
              q.examinerLens.mustKeepInMind?.length
                ? `<li><b>Keep in mind at all times (micro-details):</b><ul>${q.examinerLens.mustKeepInMind.map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ul></li>`
                : ''
            }
          </ul></div>`
        : ''
    }

    ${clues.length ? `<div class="callout callout-margin hand rv-margin"><div class="callout-title"><i class="bi bi-pen"></i>Clues decoded</div>
      <ul>${clues.map((c) => `<li><mark class="qclue hl-${{ decisive: 'green', red_flag: 'pink' }[c.weight] || 'yellow'}">${escapeHtml(c.text)}</mark>${c.means ? `: ${escapeHtml(c.means)}` : ''}</li>`).join('')}</ul></div>` : ''}

    <section class="rv-section"><h4>First-principles mechanism</h4><div class="prose" id="rvChain"></div></section>

    ${q.synthesis ? `<div class="callout callout-synthesis hand"><div class="callout-title"><i class="bi bi-journal-text"></i>Bedside synthesis</div><p>${escapeHtml(q.synthesis)}</p></div>` : ''}

    <section class="rv-section"><h4>Why every other option is wrong</h4>
      <div class="distractors">${q.options
        .filter((o) => !o.correct)
        .map(
          (o) => `<div class="distractor ${o.id === a.chosen ? 'picked' : ''}">
            <div class="d-head"><span class="q-letter">${o.id}</span><b>${escapeHtml(o.text)}</b>${o.trap ? `<span class="trap-chip">${TRAP_LABEL[o.trap] || ''}</span>` : ''}${o.id === a.chosen ? '<span class="badge text-bg-danger ms-auto">Your answer</span>' : ''}</div>
            <p>${escapeHtml(o.explanation)}</p>
            ${o.wouldBeRightIf ? `<p class="would"><i class="bi bi-arrow-repeat me-1"></i><b>Would be right if</b> ${escapeHtml(o.wouldBeRightIf)}.</p>` : ''}
            <button type="button" class="btn btn-sm btn-link px-0 flip-case" data-flip="${o.id}"><i class="bi bi-shuffle me-1"></i>Show me the case where ${o.id} is right</button>
          </div>`
        )
        .join('')}</div>
    </section>

    ${q.contrasts?.length ? `<div class="callout callout-differentiation"><div class="callout-title"><i class="bi bi-signpost-split"></i>High-yield contrasts</div>
      <ul>${q.contrasts.map((c) => `<li><b>Versus ${escapeHtml(c.versus)}:</b> ${escapeHtml(c.difference)}</li>`).join('')}</ul></div>` : ''}

    ${q.therapy ? `<section class="rv-section"><h4>Therapy and rationale</h4><p>${escapeHtml(q.therapy)}</p></section>` : ''}

    ${q.highYield ? `<div class="callout callout-highyield"><div class="callout-title"><i class="bi bi-bullseye"></i>${examShort(q.exam || 'step1')} high yield</div><p>${escapeHtml(q.highYield)}</p></div>` : ''}

    ${q.recall?.length ? '<div id="rvRecall"></div>' : ''}

    <div class="rv-foot">
      ${srcChips ? `<div class="chip-row">${srcChips}</div>` : ''}
      <div class="d-flex flex-wrap gap-2">
        ${
          q.flashcard
            ? a.cardAdded
              ? `<span class="small text-success"><i class="bi bi-stack me-1"></i>Flashcard added to your deck</span>`
              : `<button class="btn btn-sm btn-outline-primary" data-rv="card"><i class="bi bi-stack me-1"></i>Add flashcard</button>`
            : ''
        }
        <button class="btn btn-sm btn-outline-primary" data-rv="teach"><i class="bi bi-mortarboard me-1"></i>Teach me ${escapeHtml(q.concept)}</button>
        ${!a.correct && a.chosen ? `<button class="btn btn-sm btn-outline-secondary" data-rv="discuss"><i class="bi bi-chat-left-text me-1"></i>Talk through my mistake</button>` : ''}
      </div>
    </div>`;

  if (q.mechanism) {
    const steps = q.mechanism.split(/\s*(?:→|->|⟶)\s*/).filter(Boolean);
    const chainEl = $('#rvChain', host);
    await renderMessage(chainEl, steps.length > 1 ? '```chain\n' + steps.join('\n') + '\n```' : q.mechanism, { final: true });
    chainEl?.addEventListener('chain:step', (e) => {
      const { step, prev } = e.detail || {};
      if (!step) return;
      composeAndSend(prev ? `Why does "${prev}" lead to "${step}" in ${q.concept}? Explain from first principles.` : `Explain "${step}" in ${q.concept} from first principles.`);
    });
  } else $('#rvChain', host).closest('.rv-section').remove();
  // "Show me the case where B is right": the same patient, with the clues changed so B wins.
  host.querySelectorAll('[data-flip]').forEach((b) =>
    b.addEventListener('click', async () => {
      const o = q.options.find((x) => x.id === b.dataset.flip);
      const right = q.options.find((x) => x.correct);
      if (!o || !right) return;
      const { openExplain } = await import('./explain-sheet.js');
      const { parseFlip, compareHtml } = await import('./flip-case.js');
      openExplain({
        title: `When ${o.id} would be right`,
        text: `${o.id}. ${o.text}`,
        cached: q.flips?.[o.id] || null, // saved: reopens instantly, no credits used
        ask: `Here is a USMLE question. The correct answer is "${right.text}".\n\nQuestion: ${q.stem}\n\nRewrite the vignette as little as possible so that "${o.text}" becomes the correct answer instead. Reply in exactly this format:\n### Changes\n- <exact words from the original stem> → <the new words>\n(one line per change, 1 to 4 changes, copying the original words exactly)\n### Rewritten vignette\n<the full rewritten stem, with every changed clue in **bold**>\n### Why the answer changes\n<from first principles: why each new clue points to "${o.text}" and away from "${right.text}">\n**Discriminator:** <one short line: the single clue that separates the two>`,
        onDone: async (out) => {
          q.flips = { ...(q.flips || {}), [o.id]: out };
          await db.put('questions', q);
        },
        present: async (out, body) => {
          const f = parseFlip(out);
          if (!f.changes.length || !f.rewritten) return; // not in the expected shape: keep the plain answer
          body.innerHTML = compareHtml(q.stem, f, { from: right.text, to: o.text });
          const rest = body.querySelector('.flip-rest');
          if (rest) await renderMessage(rest, f.why + (f.discriminator ? `\n\n**Discriminator:** ${f.discriminator}` : ''), { final: true });
        },
        actions: [
          {
            label: 'Make it a flashcard',
            icon: 'bi-collection',
            run: async (out, btn) => {
              const f = parseFlip(out);
              const { addCards } = await import('./flashcards.js');
              const n = await addCards(
                [{ q: `${right.text} or ${o.text}: which single clue decides it?`, a: f.discriminator || f.changes.map((c) => `${c.from} → ${c.to}`).join('; ') }],
                { concept: q.concept, system: q.system, source: 'question' },
              );
              toast(n ? 'Flashcard added.' : 'That flashcard is already in your deck.', 'success', 2000);
              btn.disabled = true;
            },
          },
        ],
      });
    })
  );
  if (q.recall?.length) {
    const block = q.recall.map((r) => `Q: ${r.q.replace(/\n/g, ' ')}\nA: ${r.a.replace(/\n/g, ' ')}`).join('\n');
    const recallHost = $('#rvRecall', host);
    await renderMessage(recallHost, '```recall\n' + block + '\n```', { final: true });
    recallHost?.querySelector('[data-action="save-cards"]')?.addEventListener('click', async (e) => {
      const deck = e.currentTarget.closest('.fc-deck, .recall-box');
      if (!deck?._cards?.length) return;
      const n = await addCards(deck._cards, { concept: q.concept, system: q.system, source: 'question' });
      markDeckAdded(deck, n);
      toast(`${n} card${n === 1 ? '' : 's'} added to your deck.`, 'success', 2000);
    });
  }

  $$('[data-err]', host).forEach((b) => b.addEventListener('click', () => classifyError(q, a, b.dataset.err, host)));
  $$('[data-pre]', host).forEach((b) => b.addEventListener('click', () => composeAndSend(`Teach me ${b.dataset.pre} from absolute zero.`)));
  $('[data-rv="card"]', host)?.addEventListener('click', async () => {
    await addCards([q.flashcard], { concept: q.concept, system: q.system, source: 'question' });
    a.cardAdded = true;
    await saveBlock();
    renderReveal(host, q, a);
    toast('Flashcard added.', 'success', 2000);
  });
  $('[data-rv="teach"]', host)?.addEventListener('click', () => composeAndSend(`Teach me ${q.concept} from absolute zero.`));
  $('[data-rv="discuss"]', host)?.addEventListener('click', () => {
    const txt = `I answered this practice question wrong. Help me understand my reasoning error.\n\n${q.stem}\n\n${q.options.map((o) => `${o.id}. ${o.text}`).join('\n')}\n\nI chose ${chosen.id} (${chosen.text}) and was ${a.confidence === 'sure' ? 'sure' : a.confidence === 'guess' ? 'guessing' : 'unsure'}. The answer is ${correct.id} (${correct.text}). Explain the mechanism I missed and how to avoid this trap.`;
    composeAndSend(txt);
  });
}

function errorPanel(q, a) {
  const chosen = q.options.find((o) => o.id === a.chosen);
  const current = a.errorType || a.suggestedError;
  const prereqs = q.prerequisites || [];
  return `<section class="error-panel">
    <h4><i class="bi bi-search me-1"></i>What went wrong?</h4>
    <p class="small mb-2">You chose <b>${escapeHtml(chosen.text)}</b>${a.confidence === 'sure' ? ' and were sure' : ''}. ${
      a.errorType ? 'Saved to your learner model.' : 'The suggested reason is highlighted; tap the one that fits best.'
    }</p>
    <div class="err-grid">${Object.entries(ERROR_TYPES)
      .map(([k, v]) => `<button type="button" class="err-btn ${current === k ? (a.errorType ? 'saved' : 'suggested') : ''}" data-err="${k}" title="${escapeHtml(v.hint)}"><b>${v.label}</b><small>${v.hint}</small></button>`)
      .join('')}</div>
    ${
      prereqs.length
        ? `<div class="prereq-row"><span class="small text-body-secondary">This question relies on:</span>${prereqs
            .map((p) => {
              const c = graph.find(p);
              const st = c ? status(records.get(c.id)) : 'unrated';
              return `<button class="concept-chip st-${st}" data-pre="${escapeHtml(c?.name || p)}" title="Teach me this"><i class="bi bi-mortarboard me-1"></i>${escapeHtml(c?.name || p)}</button>`;
            })
            .join('')}</div>`
        : ''
    }
  </section>`;
}

async function classifyError(q, a, type, host) {
  const first = !a.errorType;
  a.errorType = type;
  await saveBlock();
  const atts = await db.byIndex('attempts', 'questionId', q.id);
  const last = atts.sort((x, y) => y.at - x.at)[0];
  if (last) {
    last.errorType = type;
    await db.put('attempts', last);
  }
  if (first) await recordEvidence(q.concept, { kind: 'error', type }, q.system);
  if (a.mistakeId) setReason(a.mistakeId, reasonForError(type), { feedModel: false });
  toast(`Classified as ${ERROR_TYPES[type].label.toLowerCase()}.`, 'success', 2000);
  renderReveal(host, q, a);
}

/* ============================== timer / finish ============================== */
function startTimer() {
  const tick = () => {
    const el = $('#qTimer');
    if (!block || !el || $('#view-questions')?.hidden) return clearInterval(timer);
    if (block.timer === 'up') {
      const s = Math.max(0, Math.round((Date.now() - (block.startedAt || Date.now())) / 1000));
      el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      return;
    }
    if (!block.endsAt) return clearInterval(timer);
    const left = Math.max(0, Math.round((block.endsAt - Date.now()) / 1000));
    el.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    el.classList.toggle('low', left < 60);
    if (left <= 0) {
      clearInterval(timer);
      toast('Time is up.', 'warning');
      finishBlock();
    }
  };
  tick();
  timer = setInterval(tick, 1000);
}

async function finishBlock() {
  clearInterval(timer);
  page().classList.remove('q-usmle');
  generating?.abort();
  for (const id of block.questionIds) {
    const q = bank.get(id);
    const a = (block.answers[id] ||= {});
    // Exam answers can be changed until the end, so they are scored only now.
    if (!a.submitted || block.mode === 'exam') {
      a.submitted = true;
      a.correct = a.chosen === q.answer;
      a.suggestedError = a.correct ? null : a.chosen ? suggestError(q, a) : null;
    }
    if (a.chosen) await commitAttempt(q, a);
  }
  const answered = block.questionIds.length;
  block.score = answered ? block.questionIds.filter((id) => block.answers[id]?.correct).length / answered : 0;
  block.status = 'done';
  block.finishedAt = Date.now();
  block.planned = block.questionIds.length;
  await db.put('blocks', block);
  view = { name: 'results' };
  renderResults();
}

async function saveBlock() {
  if (block) await db.put('blocks', block);
}

/* ============================== results ============================== */
function renderResults() {
  const qs = block.questionIds.map((id) => bank.get(id)).filter(Boolean);
  const correct = qs.filter((q) => block.answers[q.id]?.correct).length;
  const byConcept = new Map();
  for (const q of qs) {
    const e = byConcept.get(q.concept) || { n: 0, ok: 0 };
    e.n++;
    if (block.answers[q.id]?.correct) e.ok++;
    byConcept.set(q.concept, e);
  }
  const missed = qs.filter((q) => !block.answers[q.id]?.correct);
  const unclassified = missed.filter((q) => block.answers[q.id]?.chosen && !block.answers[q.id]?.errorType).length;
  const time = block.finishedAt && block.createdAt ? Math.round((block.finishedAt - block.createdAt) / 60000) : null;

  page().innerHTML = `
    <div class="q-top"><div class="q-top-left"><button class="btn btn-icon" data-r="home" aria-label="Back"><i class="bi bi-arrow-left"></i></button><b>${escapeHtml(block.label)}</b></div></div>
    <div class="result-hero">
      <div class="result-score ${scoreClass(block.score)}">${Math.round(block.score * 100)}%</div>
      <div><b>${correct} of ${qs.length} correct</b><div class="small text-body-secondary">${block.mode === 'exam' ? 'Exam mode' : 'Tutor mode'}${time != null ? ` · ${time} min` : ''}</div>
      ${unclassified ? `<div class="small mt-1"><i class="bi bi-search me-1"></i>${unclassified} miss${unclassified === 1 ? '' : 'es'} still to analyse: open ${unclassified === 1 ? 'it' : 'them'} below.</div>` : ''}</div>
    </div>
    <div id="qSummary"></div>
    <h3 class="section-title">By concept</h3>
    <div class="concept-scores">${[...byConcept.entries()]
      .map(([c, e]) => `<div class="cs-row"><span class="text-truncate">${escapeHtml(c)}</span><span class="cs-bar"><span style="width:${(e.ok / e.n) * 100}%"></span></span><b>${e.ok}/${e.n}</b></div>`)
      .join('')}</div>
    <h3 class="section-title mt-4">Review</h3>
    <div class="block-list">${qs
      .map((q, i) => {
        const a = block.answers[q.id] || {};
        return `<button class="block-row" data-r="open" data-i="${i}">
          <i class="bi ${a.correct ? 'bi-check-circle-fill text-success' : 'bi-x-circle-fill text-danger'}"></i>
          <span class="min-w-0"><b class="d-block text-truncate">${i + 1}. ${escapeHtml(q.concept)}</b><small class="text-body-secondary text-truncate d-block">${escapeHtml(q.stem.slice(0, 110))}…</small></span>
          ${!a.correct && a.chosen ? (a.errorType ? `<span class="badge text-bg-light ms-auto">${ERROR_TYPES[a.errorType].label}</span>` : '<span class="badge text-bg-warning ms-auto">Analyse</span>') : ''}
        </button>`;
      })
      .join('')}</div>
    <div class="d-flex flex-wrap gap-2 mt-3">
      ${missed.length ? `<button class="btn btn-outline-primary" data-r="retry"><i class="bi bi-arrow-repeat me-1"></i>Retry ${missed.length} missed</button>` : ''}
      <button class="btn btn-outline-secondary" data-r="share"><i class="bi bi-share me-1"></i>Share this test</button>
      <button class="btn btn-light" data-r="home">New test</button>
    </div>
    <div id="qReveal" class="mt-3"></div>`;

  // end-of-session summary: what moved, the streak, and a personal-best celebration
  (async () => {
    const [streak, earlier] = await Promise.all([studyStreak(), db.all('blocks')]);
    const best = isPersonalBest(block.score, qs.length, earlier.filter((x) => x.id !== block.id));
    const strong = [...byConcept.entries()].filter(([, e]) => e.ok === e.n).map(([c]) => c);
    const host = $('#qSummary', page());
    if (!host) return;
    host.innerHTML = summaryCard({
      title: best ? `${Math.round(block.score * 100)}%: your best block yet.` : correct === qs.length ? 'A perfect block.' : 'Session complete.',
      lines: [
        `${qs.length} question${qs.length === 1 ? '' : 's'} answered, ${correct} correct.`,
        strong.length ? `Solid on: ${strong.slice(0, 3).map(escapeHtml).join(', ')}${strong.length > 3 ? ` and ${strong.length - 3} more` : ''}.` : '',
        missed.length ? `${missed.length} miss${missed.length === 1 ? '' : 'es'} became flashcards, so they come back at the right time.` : '',
      ].filter(Boolean),
      streak,
      best,
    });
    if (best || (correct === qs.length && qs.length >= 5)) confetti();
  })().catch(() => {});

  $$('[data-r]', page()).forEach((b) =>
    b.addEventListener('click', async () => {
      const r = b.dataset.r;
      if (r === 'home') {
        block = null;
        return renderHome();
      }
      if (r === 'open') {
        const q = qs[Number(b.dataset.i)];
        const host = $('#qReveal');
        host.innerHTML = `<article class="q-card mb-2"><div class="q-meta">Question ${Number(b.dataset.i) + 1}</div><p class="q-stem">${escapeHtml(q.stem)}</p>
          <div class="q-options">${q.options.map((o) => optionHtml(q, o, block.answers[q.id] || {}, true)).join('')}</div></article><div id="rvBody"></div>`;
        await renderReveal($('#rvBody'), q, block.answers[q.id] || {});
        host.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      if (r === 'share') return shareItems('questions', block.label, qs);
      if (r === 'retry') {
        const ids = missed.map((q) => q.id);
        block = { id: uid('blk'), createdAt: Date.now(), label: `Retry: ${block.label}`, source: 'bank', mode: 'tutor', planned: ids.length, questionIds: ids, answers: {}, status: 'active', endsAt: null };
        await beginSession();
      }
    })
  );
}

const scoreClass = (s) => (s == null ? '' : s >= 0.8 ? 'good' : s >= 0.6 ? 'ok' : 'low');

/** Keyboard shortcuts during a session (desktop): A–E choose, X+letter eliminate, Enter submit/next. */
document.addEventListener('keydown', (e) => {
  if (document.body.dataset.view !== 'questions' || view.name !== 'session' || e.target.closest('input, textarea, select, .modal')) return;
  if (e.key === 'Enter' && e.target.closest('button')) return; // the focused button handles it
  const k = e.key.toUpperCase();
  if (/^[A-E]$/.test(k) && !e.ctrlKey && !e.metaKey) {
    $(`[data-opt="${k}"]`)?.click();
  } else if (e.key === 'Enter') {
    ($('[data-q="submit"]:not([disabled])') || $('[data-q="next"]') || $('[data-q="finish"]'))?.click();
  } else if (e.key === 'ArrowRight') $('[data-q="next"]')?.click();
  else if (e.key === 'ArrowLeft') $('[data-q="prev"]')?.click();
});
