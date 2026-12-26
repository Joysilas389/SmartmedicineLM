/*
 * Exam mode: after a tutor session, a timed NBME-style block on the session's questions, either
 * the same questions (shuffled, options relabelled) or new AI-written questions on the same
 * topics. No explanations until the block ends; then score, review and weak topics. Missed
 * studied questions come back soon as recall cards.
 */
import { db } from './store.js';
import { state } from './state.js';
import { escapeHtml, toast } from './ui.js';
import { generateJson } from './ai-tasks.js';
import { parseSolvedQuestion, feedbackFor, readQuiz, writeQuiz, gradeRecall } from './recall-quiz.js';
import { buildBlock, scoreBlock, answerChanges, LAB_VALUES, weakTopics, clock, readNewQuestion, asCheckText } from './exam-pure.js';
import { logMistake, noteAnswer, reasonButtonsHtml } from './mistakes.js';
import { studyChanged } from './study-sync.js';

const HISTORY = 'sm.exams.v1';

function extractOptionLetter(raw) {
  const m = String(raw || '').trim().toUpperCase().match(/^(?:(?:OPTION|ANSWER)\s*[:.)]?\s*)?\(?([A-H])\)?(?:[\s.)]|$)/);
  return m ? m[1] : '';
}

/** The session's studied questions in recall-question shape (disputed answers left out). */
async function sessionQuestions(session) {
  const out = [];
  for (const it of session.items || []) {
    if (!it.aiId) continue;
    const [u, a] = await Promise.all([db.get('messages', it.userId).catch(() => null), db.get('messages', it.aiId).catch(() => null)]);
    if (!u || !a || a.answerCheck?.agree === false) continue;
    const q = parseSolvedQuestion(u.content, a.content);
    if (!q) continue;
    const topic = (a.conceptName || a.content.match(/^##\s+(.+)$/m)?.[1] || '').replace(/[*_`]/g, '').slice(0, 90);
    out.push({ ...q, topic, src: `rq:${a.id}` });
  }
  return out;
}

/** New questions on the same topics, written by the AI a few at a time. */
async function newQuestions(studied, count, onProgress, isCancelled = () => false) {
  const picks = studied.slice(0, count);
  const out = [];
  let done = 0;
  let dropped = 0;
  const exam = state.settings?.exam || 'step1';
  const work = picks.map((q) => async () => {
    if (isCancelled()) return;
    try {
      const res = await generateJson('examq', { concept: q.topic || q.answer.text, original: q.stem, exam });
      if (isCancelled()) return;
      const nq = readNewQuestion(res, q.topic);
      if (nq) {
        // An AI-written question is only used if an independent check, solving it blind, reaches the same answer.
        const check = await generateJson('answercheck', { question: asCheckText(nq), exam }).catch(() => null);
        if (isCancelled()) return;
        if (extractOptionLetter(check?.letter) === nq.answer.id) out.push(nq);
        else dropped++;
      }
    } catch { /* a question that fails is simply left out */ }
    if (!isCancelled()) onProgress(++done, picks.length);
  });
  const pool = Array.from({ length: Math.min(3, work.length) }, async () => {
    while (work.length && !isCancelled()) await work.shift()();
  });
  await Promise.all(pool);
  out.dropped = dropped;
  return out;
}

/* ------------------------------------------------------------------ setup */

export async function openExamSetup(session) {
  const studied = await sessionQuestions(session);
  if (!studied.length) {
    toast('Finish at least one question in a tutor session first. Its lesson needs an answer box and the "Why not the other options" part.', 'info');
    return;
  }
  const max = studied.length;
  const el = overlay(`<div class="ex-setup">
    <h2>Exam mode</h2>
    <p>${max} studied question${max === 1 ? '' : 's'} from this session. Timed at 90 seconds per question, like the real exam. Explanations come at the end.</p>
    <label class="ex-row">Questions <input type="number" class="ex-count" min="1" max="${Math.max(max, 40)}" value="${Math.min(40, max)}"></label>
    <fieldset class="ex-kind"><legend>Which questions?</legend>
      <label><input type="radio" name="exkind" value="same" checked> <b>The same questions you studied</b>, in a new order with shuffled options. Uses no AI.</label>
      <label><input type="radio" name="exkind" value="new"> <b>New questions on the same topics</b>, written by the AI (a new patient and new clues). Tests real understanding; uses AI credits.</label>
    </fieldset>
    <div class="ex-actions"><button type="button" class="ex-btn ghost" data-ex="close">Cancel</button><button type="button" class="ex-btn" data-ex="go">Start timed block</button></div>
    <div class="ex-progress" aria-live="polite"></div>
  </div>`);
  let cancelled = false;
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ex]');
    if (!b) return;
    if (b.dataset.ex === 'close') {
      cancelled = true;
      return el.remove();
    }
    if (b.dataset.ex !== 'go' || b.disabled) return;
    const kind = el.querySelector('input[name="exkind"]:checked').value;
    const count = Math.max(1, Math.round(Number(el.querySelector('.ex-count').value) || 1));
    let pool = studied;
    if (kind === 'new') {
      b.disabled = true;
      const prog = el.querySelector('.ex-progress');
      pool = await newQuestions(
        studied,
        Math.min(count, studied.length),
        (d, n) => (prog.textContent = `Writing new questions… ${d} of ${n}`),
        () => cancelled || !el.isConnected,
      );
      if (cancelled || !el.isConnected) return;
      if (pool.dropped) toast(`${pool.dropped} new question${pool.dropped === 1 ? ' was' : 's were'} left out because a second check did not agree with its answer.`, 'info');
      if (!pool.length) {
        prog.textContent = 'Could not write new questions that passed the answer check. Try the studied questions instead.';
        b.disabled = false;
        return;
      }
    }
    el.remove();
    runExam(buildBlock(pool, { count }), kind);
  });
}

/* ------------------------------------------------------------------ the block */

function overlay(html) {
  const el = document.createElement('div');
  el.className = 'ex-overlay';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `<div class="ex-card">${html}</div>`;
  document.body.appendChild(el);
  return el;
}

function labsListHtml(filter = '') {
  const q = filter.trim().toLowerCase();
  const rows = q ? LAB_VALUES.filter((l) => l.name.toLowerCase().includes(q) || l.group.toLowerCase().includes(q) || l.range.toLowerCase().includes(q)) : LAB_VALUES;
  if (!rows.length) return '<div class="ex-labs-empty">No matching lab value.</div>';
  let lastGroup = '';
  return rows
    .map((l) => {
      const hdr = l.group !== lastGroup ? `<div class="ex-lab-group">${escapeHtml(l.group)}</div>` : '';
      lastGroup = l.group;
      return `${hdr}<div class="ex-lab-row"><span>${escapeHtml(l.name)}</span><b>${escapeHtml(l.range)}</b></div>`;
    })
    .join('');
}

function runExam(block, kind) {
  let cur = 0;
  let timer = null;
  let labsOpen = false;
  let labsFilter = '';
  const el = overlay('');
  const card = el.querySelector('.ex-card');
  card.classList.add('ex-live');
  const left = () => block.seconds - (Date.now() - block.startedAt) / 1000;
  const crossedOf = (i) => {
    if (!block.crossed) block.crossed = {};
    if (!Array.isArray(block.crossed[i])) block.crossed[i] = [];
    return block.crossed[i];
  };
  const toggleStrike = (id) => {
    const arr = crossedOf(cur);
    const idx = arr.indexOf(id);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(id);
  };

  const draw = () => {
    const q = block.items[cur];
    const picked = block.answers[cur];
    const crossed = new Set(crossedOf(cur));
    card.innerHTML = `<div class="ex-top"><span>Question <b>${cur + 1}</b> of ${block.items.length}</span><span class="ex-clock">${clock(left())}</span>
        <button type="button" class="ex-flag${labsOpen ? ' on' : ''}" data-ex="labs" aria-pressed="${labsOpen}"><i class="bi bi-clipboard2-pulse"></i> Labs</button>
        <button type="button" class="ex-flag${block.flags[cur] ? ' on' : ''}" data-ex="flag" aria-pressed="${Boolean(block.flags[cur])}"><i class="bi bi-flag${block.flags[cur] ? '-fill' : ''}"></i> Flag</button>
        <button type="button" class="ex-end" data-ex="end">End block</button></div>
      <div class="ex-labs"${labsOpen ? '' : ' hidden'}>
        <div class="ex-labs-head"><input type="search" class="ex-labs-search" placeholder="Search normal lab values (e.g. K+, pH, Cr, CSF)…" value="${escapeHtml(labsFilter)}" aria-label="Search normal lab values"><button type="button" class="ex-flag" data-ex="labs" aria-label="Close lab values">✕</button></div>
        <div class="ex-labs-list">${labsListHtml(labsFilter)}</div>
      </div>
      <div class="ex-body"><div class="ex-stem">${escapeHtml(q.stem)}</div>
        <div class="ex-opts">${q.options
          .map(
            (o) => `<div class="ex-opt-row${crossed.has(o.id) ? ' crossed' : ''}">
              <button type="button" class="ex-opt${picked === o.id ? ' sel' : ''}" data-ex="pick" data-id="${o.id}"><b>${o.id}.</b> ${escapeHtml(o.text)}</button>
              <button type="button" class="ex-strike" data-ex="strike" data-id="${o.id}" title="Cross out option (or right-click)" aria-label="Cross out option ${o.id}" aria-pressed="${crossed.has(o.id)}">${crossed.has(o.id) ? '↩' : '✕'}</button>
            </div>`,
          )
          .join('')}</div></div>
      <div class="ex-nav"><button type="button" class="ex-btn ghost" data-ex="prev" ${cur ? '' : 'disabled'}>← Previous</button><button type="button" class="ex-btn ghost" data-ex="map">${Object.keys(block.answers).length}/${block.items.length} answered</button><button type="button" class="ex-btn" data-ex="next">${cur < block.items.length - 1 ? 'Next →' : 'Review & end'}</button></div>
      <div class="ex-map" hidden>${block.items.map((_, i) => `<button type="button" data-ex="go-q" data-i="${i}" class="${i === cur ? 'cur ' : ''}${block.answers[i] ? 'ans ' : ''}${block.flags[i] ? 'flg' : ''}">${i + 1}</button>`).join('')}</div>`;
  };
  const finish = () => {
    clearInterval(timer);
    block.endedAt = Date.now();
    const result = scoreBlock(block);
    saveHistory(block, result, kind);
    // Missed studied questions come back soon as recall cards.
    const quiz = readQuiz();
    const examDate = state.settings?.studyPlan?.examDate || '';
    for (const r of result.rows) {
      const q = block.items[r.i];
      noteAnswer(q.topic, r.correct);
      if (r.correct) continue;
      if (q.src) writeQuiz(q.src, gradeRecall(quiz[q.src], false, Date.now(), { examDate }));
      q.mistakeId = logMistake({ qid: q.src || '', topic: q.topic, stem: q.stem, source: 'exam', picked: r.picked || '', right: r.right });
    }
    showResults(card, block, result, kind, () => el.remove());
  };
  timer = setInterval(() => {
    const c = card.querySelector('.ex-clock');
    if (c) c.textContent = clock(left());
    if (left() <= 0) finish();
  }, 1000);
  draw();
  card.addEventListener('contextmenu', (e) => {
    const opt = e.target.closest('[data-ex="pick"]');
    if (!opt || block.endedAt) return;
    e.preventDefault();
    toggleStrike(opt.dataset.id);
    draw();
  });
  card.addEventListener('input', (e) => {
    if (!e.target.classList.contains('ex-labs-search')) return;
    labsFilter = e.target.value;
    const list = card.querySelector('.ex-labs-list');
    if (list) list.innerHTML = labsListHtml(labsFilter);
  });
  card.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ex]');
    if (!b || block.endedAt) return;
    const a = b.dataset.ex;
    if (a === 'pick') {
      if (!block.firstAnswers) block.firstAnswers = {};
      if (!block.firstAnswers[cur]) block.firstAnswers[cur] = b.dataset.id;
      block.answers[cur] = b.dataset.id;
    } else if (a === 'strike') {
      toggleStrike(b.dataset.id);
    } else if (a === 'labs') {
      labsOpen = !labsOpen;
    } else if (a === 'flag') block.flags[cur] = !block.flags[cur];
    else if (a === 'prev') cur = Math.max(0, cur - 1);
    else if (a === 'next') {
      if (cur < block.items.length - 1) cur++;
      else return armEnd(card.querySelector('[data-ex="end"]'), block);
    } else if (a === 'go-q') cur = Number(b.dataset.i);
    else if (a === 'map') {
      card.querySelector('.ex-map').hidden = !card.querySelector('.ex-map').hidden;
      return;
    } else if (a === 'end') {
      if (b.dataset.armed) return finish();
      return armEnd(b, block);
    }
    draw();
  });
}

/** First tap on End: say what is left; a second tap ends the block. */
function armEnd(btn, block) {
  if (!btn) return;
  const open = block.items.length - Object.keys(block.answers).length;
  btn.dataset.armed = '1';
  btn.classList.add('armed');
  btn.textContent = open ? `${open} unanswered · tap again to end` : 'Tap again to end and score';
}

/* ------------------------------------------------------------------ results + review */

function showResults(card, block, result, kind, close) {
  const used = Math.round((block.endedAt - block.startedAt) / 1000);
  const weak = weakTopics(result);
  const changes = answerChanges(block);
  const changeHint = changes.totalChanged
    ? `<div class="ex-changes"><b>Answer changes:</b> <span class="ex-ch-rw">Right → Wrong: ${changes.rightToWrong}</span> · <span class="ex-ch-wr">Wrong → Right: ${changes.wrongToRight}</span> · <span>Wrong → Wrong: ${changes.wrongToWrong}</span>${
        changes.rightToWrong > changes.wrongToRight ? ' — <em>You changed more right answers to wrong; trust your first instinct unless a specific clue disproves it.</em>' : ''
      }</div>`
    : '';
  card.classList.remove('ex-live');
  card.innerHTML = `<div class="ex-results">
    <h2>Your score: ${result.percent}%</h2>
    <p><b>${result.correct}</b> of ${result.total} correct · ${result.answered} answered · time ${clock(used)} (about ${Math.round(used / Math.max(1, result.total))} s per question)</p>
    ${changeHint}
    ${weak.length ? `<p class="ex-weak"><b>Topics to review:</b> ${weak.map((w) => `${escapeHtml(w.topic)}${w.missed > 1 ? ` (${w.missed})` : ''}`).join(' · ')}</p>` : '<p class="ex-good">👍 No topic missed. Well done.</p>'}
    ${kind === 'same' && result.correct < result.total ? '<p class="ex-note">The questions you missed will come back soon as recall cards.</p>' : ''}
    <ol class="ex-rows">${result.rows.map((r) => `<li><button type="button" data-ex="review" data-i="${r.i}"><span class="${r.correct ? 'ok' : 'no'}">${r.correct ? '✓' : '✗'}</span> Q${r.i + 1} ${escapeHtml(block.items[r.i].topic || '')}${r.flagged ? ' <i class="bi bi-flag-fill"></i>' : ''}${r.picked ? '' : ' <em>(not answered)</em>'}</button></li>`).join('')}</ol>
    <div class="ex-actions"><button type="button" class="ex-btn" data-ex="done">Close</button></div></div>`;
  card.onclick = (e) => {
    const b = e.target.closest('[data-ex]');
    if (!b) return;
    if (b.dataset.ex === 'done') return close();
    if (b.dataset.ex === 'review') reviewOne(card, block, Number(b.dataset.i), () => showResults(card, block, result, kind, close));
  };
}

function reviewOne(card, block, i, back) {
  const q = block.items[i];
  const picked = block.answers[i];
  const fb = feedbackFor(q, picked || '__none__');
  card.innerHTML = `<div class="ex-review"><div class="ex-top"><span>Review · Question ${i + 1}</span><button type="button" class="ex-btn ghost" data-ex="back">← Results</button></div>
    <div class="ex-stem">${escapeHtml(q.stem)}</div>
    <div class="ex-opts">${q.options.map((o) => `<div class="ex-opt ${o.correct ? 'right' : o.id === picked ? 'wrong' : 'dim'}"><b>${o.id}.</b> ${escapeHtml(o.text)}${o.correct ? ' ✓' : o.id === picked ? ' ✗' : ''}</div>`).join('')}</div>
    <div class="rq-fb ${fb.correct ? 'rq-good' : 'rq-miss'}"><div class="rq-fb-title">${escapeHtml(picked ? fb.title : 'Not answered.')}</div>${fb.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}${!fb.correct && q.mistakeId ? reasonButtonsHtml(q.mistakeId) : ''}</div></div>`;
  card.onclick = (e) => {
    if (e.target.closest('[data-ex="back"]')) back();
  };
}

function saveHistory(block, result, kind) {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY) || '[]');
    list.unshift({ at: block.startedAt, kind, total: result.total, correct: result.correct, seconds: Math.round((block.endedAt - block.startedAt) / 1000) });
    localStorage.setItem(HISTORY, JSON.stringify(list.slice(0, 50)));
    studyChanged();
  } catch { /* history is a convenience */ }
}
