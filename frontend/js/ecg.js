/*
 * Practice → ECG strips. SmartMedicineLM writes each case: the patient, the rhythm description,
 * the answer choices, the systematic reading and the mechanism. The app draws the 10-second
 * lead II strip from that description on standard paper (ecg-gen.js), so the drawing always
 * matches the case, then marks the answer.
 */
import { escapeHtml, toast, $ } from './ui.js';
import { renderMessage } from './render.js';
import { state } from './state.js';
import { recordEvidence } from './knowledge-store.js';
import { renderStrip, ventricularRate, annotateStrip, STRIP_SECONDS, HZ } from './ecg-gen.js';
import { generateJson, validateEcgCase } from './ai-tasks.js';

const MM = 4; // drawing units per millimetre
const SEC_MM = 25; // paper speed
const MV_MM = 10; // gain
const H_MM = 32; // strip height
const TOPICS = ['Surprise me', 'Heart blocks', 'Atrial rhythms', 'Tachycardias', 'Electrolytes and drugs', 'Ischaemia and infarction', 'Cardiac arrest rhythms', 'Pre-excitation and ectopy'];

let session = { focus: 'Surprise me', item: null, seed: 1, answered: null, done: 0, right: 0, recent: [], busy: false, marks: true };

const PX_S = SEC_MM * MM; // drawing units per second
const textW = (t, size) => t.length * size * 0.52 + 6;

/** Greedy rows: each label takes the first row where it does not touch another. */
function stack(items, gap = 10) {
  const rows = [];
  for (const it of items) {
    let r = rows.findIndex((row) => row.every((o) => it.x2 + gap < o.x1 || it.x1 > o.x2 + gap));
    if (r < 0) r = rows.push([]) - 1;
    rows[r].push(it);
    it.row = r;
  }
  return rows.length;
}

/**
 * The strip as SVG: millimetre grid, 5-mm boxes, a 1 mV calibration pulse and the trace.
 * With `ann` (from annotateStrip), labelled arrows point at real waves from a band above the
 * paper, and measurement brackets (gaps, PR, QRS, QT) sit in a band below it.
 */
export function stripSvg(samples, ann = null) {
  const W = STRIP_SECONDS * SEC_MM * MM;
  const H = H_MM * MM;
  const FS = 13;
  const ptrs = (ann?.pointers || []).map((p) => {
    const x = p.t * PX_S;
    const w = textW(p.label, FS);
    const x1 = Math.min(Math.max(4, x - w / 2), W - 4 - w);
    return { ...p, x, x1, x2: x1 + w, w };
  });
  const spans = (ann?.spans || []).map((sp) => {
    const a = sp.t1 * PX_S;
    const b = sp.t2 * PX_S;
    const w = textW(sp.label, FS - 1);
    const cx = (a + b) / 2;
    const x1 = Math.min(Math.max(4, Math.min(a, cx - w / 2)), W - 4 - Math.max(b - a, w));
    return { ...sp, a, b, x1, x2: Math.max(b, x1 + w), w, lx: Math.min(Math.max(cx, 4 + w / 2), W - 4 - w / 2) };
  });
  const topRows = stack([...ptrs].sort((p, q) => p.x - q.x));
  const botRows = stack([...spans].sort((p, q) => p.a - q.a), 14);
  const TOP = ann ? 14 + topRows * 22 + 16 : 0;
  const BOT = ann ? 10 + botRows * 30 : 0;
  const base = TOP + H * 0.6;
  const yOf = (mv) => Math.max(TOP + 2, Math.min(TOP + H - 2, base - mv * MV_MM * MM));

  let grid = '';
  for (let x = 0; x <= STRIP_SECONDS * SEC_MM; x++) grid += `<line x1="${x * MM}" y1="${TOP}" x2="${x * MM}" y2="${TOP + H}" class="${x % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  for (let y = 0; y <= H_MM; y++) grid += `<line x1="0" y1="${TOP + y * MM}" x2="${W}" y2="${TOP + y * MM}" class="${y % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  let d = '';
  for (let i = 0; i < samples.length; i += 2) {
    const x = (i / HZ) * PX_S;
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${yOf(samples[i]).toFixed(1)}`;
  }
  const cal = `<path d="M2 ${base} h6 v${-MV_MM * MM} h${5 * MM} v${MV_MM * MM} h6" class="eg-cal"/>`;

  let marks = '';
  if (ann) {
    marks += `<defs><marker id="egArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="eg-ah"/></marker></defs>`;
    for (const p of ptrs) {
      const ly = 14 + p.row * 22;
      const ty = yOf(p.mv);
      marks += `<line x1="${p.x.toFixed(1)}" y1="${ly + 5}" x2="${p.x.toFixed(1)}" y2="${(ty - 5).toFixed(1)}" class="eg-lead-line" marker-end="url(#egArrow)"/>`;
      marks += `<circle cx="${p.x.toFixed(1)}" cy="${ty.toFixed(1)}" r="5" class="eg-ring"/>`;
    }
    for (const p of ptrs) marks += `<text x="${(p.x1 + p.w / 2).toFixed(1)}" y="${14 + p.row * 22}" text-anchor="middle" class="eg-ann">${escapeHtml(p.label)}</text>`;
    for (const sp of spans) {
      const y = TOP + H + 12 + sp.row * 30;
      marks += `<line x1="${sp.a.toFixed(1)}" y1="${TOP + H * 0.15}" x2="${sp.a.toFixed(1)}" y2="${y}" class="eg-guide"/><line x1="${sp.b.toFixed(1)}" y1="${TOP + H * 0.15}" x2="${sp.b.toFixed(1)}" y2="${y}" class="eg-guide"/>`;
      marks += `<path d="M${sp.a.toFixed(1)} ${y - 5} v10 M${sp.a.toFixed(1)} ${y} H${sp.b.toFixed(1)} M${sp.b.toFixed(1)} ${y - 5} v10" class="eg-span"/>`;
      marks += `<text x="${sp.lx.toFixed(1)}" y="${y + 15}" text-anchor="middle" class="eg-ann eg-ann-span">${escapeHtml(sp.label)}</text>`;
    }
  }
  return `<svg viewBox="0 0 ${W} ${TOP + H + BOT}" class="ecg-svg${ann ? ' annotated' : ''}" role="img" aria-label="Lead II rhythm strip, 10 seconds${ann ? ', with teaching labels' : ''}"><rect x="0" y="${TOP}" width="${W}" height="${H}" class="eg-paper"/>${grid}${cal}<path d="${d}" class="eg-trace"/><text x="${W - 8}" y="${TOP + 16}" text-anchor="end" class="eg-lead">II · 25 mm/s · 10 mm/mV</text>${marks}</svg>`;
}

/**
 * One normal heartbeat, enlarged and labelled in plain words: the reference picture a
 * beginner compares the strip against (P = atria fire, QRS = ventricles fire, T = reset).
 */
export function normalBeatSvg() {
  const r = renderStrip({}, 1);
  const b = r.beats[1];
  const t0 = b.t0 - 0.3;
  const t1 = b.t0 + 0.5;
  const W = 560;
  const H = 320;
  const px = W / (t1 - t0);
  const base = 196;
  const mm = 9; // drawing units per mm vertically here
  const X = (t) => (t - t0) * px;
  const Y = (mv) => base - mv * 10 * mm;
  let d = '';
  for (let i = Math.round(t0 * HZ); i <= Math.round(t1 * HZ); i++) d += `${d ? 'L' : 'M'}${X(i / HZ).toFixed(1)} ${Y(r.samples[i]).toFixed(1)}`;
  const pT = r.p.find((x) => x < b.t0 && x > b.t0 - 0.4);
  const tT = b.t0 + b.qt - 0.1;
  const lab = (x, y, ty, text, sub) =>
    `<line x1="${x}" y1="${y + 18}" x2="${x}" y2="${ty - 6}" class="eg-lead-line" marker-end="url(#nbArrow)"/><text x="${x}" y="${y}" text-anchor="middle" class="nb-t">${text}</text><text x="${x}" y="${y + 14}" text-anchor="middle" class="nb-s">${sub}</text>`;
  const span = (a, z, y, text) => `<path d="M${a} ${y - 5} v10 M${a} ${y} H${z} M${z} ${y - 5} v10" class="eg-span"/><text x="${(a + z) / 2}" y="${y + 16}" text-anchor="middle" class="nb-s">${text}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="nb-svg" role="img" aria-label="One normal heartbeat, labelled">
    <defs><marker id="nbArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="eg-ah"/></marker></defs>
    <rect x="0" y="40" width="${W}" height="196" class="eg-paper"/>
    <path d="${d}" class="eg-trace"/>
    ${lab(X(b.t0 + 0.038), 14, Y(1.1) + 2, 'QRS', 'the main pumping chambers (ventricles) fire')}
    ${lab(X(pT), 74, Y(0.15), 'P wave', 'top chambers (atria) fire')}
    ${lab(X(tT), 74, Y(0.3), 'T wave', 'ventricles reset')}
    ${span(X(pT - 0.05), X(b.t0), 256, 'PR: pause in the AV node')}
    ${span(X(b.t0), X(b.t0 + b.qt), 256, 'QT: fire and reset')}
    ${span(X(b.t0), X(b.t0 + b.qrs), 290, 'QRS width')}
  </svg>`;
}

async function fetchCase(host) {
  session.busy = true;
  session.item = null;
  session.answered = null;
  renderEcgPractice(host);
  try {
    const focus = session.focus === 'Surprise me' ? '' : session.focus;
    const item = validateEcgCase(await generateJson('ecg', { focus, exam: state.settings.exam || 'step1', avoid: session.recent }, { accessCode: state.settings.accessCode }));
    if (!item) throw new Error('The strip came back incomplete. Try again.');
    session.item = item;
    session.seed = 1 + Math.floor(Math.random() * 1e6);
  } catch (err) {
    toast(err.message, 'warning', 5000);
  }
  session.busy = false;
  renderEcgPractice(host);
}

export function renderEcgPractice(host) {
  const it = session.item;
  const a = session.answered;
  const head = `<p class="small text-body-secondary">SmartMedicineLM writes a new case each time and the app draws its strip on standard ECG paper. Read it systematically (rate, rhythm, P waves, PR, QRS, QT, ST and T), then choose.</p>
    <div class="ecg-topics">${TOPICS.map((t) => `<button type="button" class="btn btn-sm ${session.focus === t ? 'btn-primary' : 'btn-outline-secondary'}" data-topic="${escapeHtml(t)}" ${session.busy ? 'disabled' : ''}>${escapeHtml(t)}</button>`).join('')}</div>
    <div class="input-group input-group-sm my-2"><input class="form-control" id="ecgFocus" placeholder="Or type any rhythm or topic, e.g. torsades, digoxin toxicity" value="${TOPICS.includes(session.focus) ? '' : escapeHtml(session.focus)}">
      <button class="btn btn-primary" id="ecgGo" ${session.busy ? 'disabled' : ''}>${session.busy ? '<span class="spinner-border spinner-border-sm me-1"></span>Writing…' : '<i class="bi bi-stars me-1"></i>New strip'}</button></div>
    ${session.done ? `<div class="small text-body-secondary mb-2">${session.right}/${session.done} right this session</div>` : ''}`;
  if (!it) {
    host.innerHTML = `${head}${session.busy ? '<p class="small text-body-secondary"><span class="spinner-border spinner-border-sm me-2"></span>Writing a case and drawing its strip…</p>' : '<div class="empty-block"><i class="bi bi-activity"></i><p class="mb-0">Choose a topic, or tap <b>New strip</b>.</p></div>'}`;
    wire(host);
    return;
  }
  const strip = renderStrip(it.strip, session.seed);
  const rate = ventricularRate(strip.beats);
  const shown = a != null && session.marks;
  const ann = shown ? annotateStrip(strip) : null;
  const primer = `<details class="ecg-primer"${a != null ? ' open' : ''}><summary><i class="bi bi-mortarboard me-1"></i>${a != null ? 'Start with the basics' : 'New to ECGs? How to read a strip'}</summary>
      ${a != null && it.foundations ? `<p>${escapeHtml(it.foundations)}</p>` : ''}
      <p class="small mb-1">Every normal heartbeat draws the same three bumps. Compare the strip with this one:</p>
      <div class="nb-wrap">${normalBeatSvg()}</div>
      <ol class="small mb-0">
        <li><b>Rate:</b> count the tall QRS spikes on the whole 10-second strip and multiply by 6.</li>
        <li><b>Rhythm:</b> are the gaps between spikes the same every time?</li>
        <li><b>P waves:</b> is there one small bump before every spike? (That means the atria fire first, as normal.)</li>
        <li><b>Widths:</b> PR should be 3–5 small boxes (0.12–0.20 s); QRS under 3 small boxes (0.12 s).</li>
      </ol></details>`;
  const steps = it.walkthrough?.length
    ? `<h3 class="section-title mt-3">Read this strip step by step</h3><div class="ecg-steps">${it.walkthrough
        .map(
          (w, i) => `<div class="ecg-step"><div class="ecg-step-n">${i + 1}</div><div><div class="fw-semibold">${escapeHtml(w.step)}</div>
          ${w.how ? `<div class="small"><span class="ecg-k">How to check:</span> ${escapeHtml(w.how)}</div>` : ''}
          ${w.see ? `<div class="small"><span class="ecg-k">On this strip:</span> ${escapeHtml(w.see)}</div>` : ''}
          ${w.means ? `<div class="small"><span class="ecg-k">What it means:</span> ${escapeHtml(w.means)}</div>` : ''}</div></div>`,
        )
        .join('')}</div>`
    : it.reading.length
      ? `<h3 class="section-title mt-3">Systematic reading</h3><ol class="ecg-read">${it.reading.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ol>`
      : '';
  host.innerHTML = `${head}
    ${it.vignette ? `<p class="q-stem">${escapeHtml(it.vignette)}</p>` : ''}
    <div class="ecg-wrap">${stripSvg(strip.samples, ann)}</div>
    <div class="small text-body-secondary mt-1">${
      shown
        ? `<span class="d-md-none"><i class="bi bi-arrows"></i> Swipe along the strip to see every label. </span>Arrows point at the waves that give the answer away; brackets underneath show the measurements.${strip.beats.length ? ` Count the spikes: ${strip.beats.length} in 10 seconds × 6 ≈ ${strip.beats.length * 6} per minute${rate ? ` (measured beat to beat: about ${rate})` : ''}.` : ''} <button type="button" class="btn btn-link btn-sm p-0 align-baseline" id="ecgMarks">Hide labels</button>`
        : `One small box = 0.04 s and 0.1 mV; one large box = 0.20 s and 0.5 mV. Rate ≈ 300 ÷ large boxes between beats, or the QRS complexes on this 10-second strip × 6.${a != null ? ' <button type="button" class="btn btn-link btn-sm p-0 align-baseline" id="ecgMarks">Show labels on the strip</button>' : ''}`
    }</div>
    ${a == null ? primer : ''}
    <p class="fw-semibold mt-3 mb-2">${escapeHtml(it.question)}</p>
    <div class="ecg-choices" role="radiogroup" aria-label="Interpretation">${it.choices
      .map((c, i) => {
        let cls = '';
        if (a != null) cls = i === it.correct ? 'correct' : i === a ? 'wrong' : 'dim';
        return `<button type="button" class="ecg-choice ${cls}" data-ecg="${i}" ${a != null ? 'disabled' : ''}>${escapeHtml(c)}</button>`;
      })
      .join('')}</div>
    <div id="ecgResult">${
      a != null
        ? `<div class="verdict ${a === it.correct ? 'ok' : 'bad'} mt-3"><i class="bi ${a === it.correct ? 'bi-check-circle-fill' : 'bi-x-circle-fill'}"></i><div><b>${a === it.correct ? 'Correct' : 'Not quite'}: ${escapeHtml(it.choices[it.correct])}</b>${a !== it.correct ? `<div class="small">You chose ${escapeHtml(it.choices[a])}.</div>` : ''}</div></div>
        ${primer}
        ${steps}
        ${it.mechanism ? `<div class="callout callout-concept"><div class="callout-title"><i class="bi bi-lightbulb"></i>Why it looks like this</div><p>${escapeHtml(it.mechanism)}</p></div>` : ''}
        ${it.lookalike ? `<div class="callout callout-differentiation"><div class="callout-title"><i class="bi bi-signpost-split"></i>The look-alike</div><p>${escapeHtml(it.lookalike)}</p></div>` : ''}
        ${it.management ? `<div class="callout callout-highyield"><div class="callout-title"><i class="bi bi-lightning-charge"></i>What to do</div><p>${escapeHtml(it.management)}</p></div>` : ''}
        ${it.synthesis ? `<div class="callout callout-synthesis hand"><div class="callout-title"><i class="bi bi-journal-text"></i>Bedside synthesis</div><p>${escapeHtml(it.synthesis)}</p></div>` : ''}
        ${it.recall?.length ? '<div id="ecgRecall"></div>' : ''}
        <button class="btn btn-primary btn-sm mt-1" id="ecgNext"><i class="bi bi-arrow-right me-1"></i>Next strip</button>`
        : ''
    }</div>`;
  if (a != null && it.recall?.length) {
    const block = it.recall.map((r) => `Q: ${r.q.replace(/\n/g, ' ')}\nA: ${r.a.replace(/\n/g, ' ')}`).join('\n');
    renderMessage($('#ecgRecall', host), '```recall\n' + block + '\n```', { final: true }).catch(() => {});
  }
  wire(host);
}

function wire(host) {
  host.querySelectorAll('[data-topic]').forEach((b) =>
    b.addEventListener('click', () => {
      session.focus = b.dataset.topic;
      fetchCase(host);
    }),
  );
  const go = () => {
    const typed = host.querySelector('#ecgFocus').value.trim();
    if (typed) session.focus = typed;
    fetchCase(host);
  };
  host.querySelector('#ecgGo')?.addEventListener('click', go);
  host.querySelector('#ecgFocus')?.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  host.querySelector('#ecgNext')?.addEventListener('click', () => fetchCase(host));
  host.querySelector('#ecgMarks')?.addEventListener('click', () => {
    session.marks = !session.marks;
    renderEcgPractice(host);
  });
  host.querySelectorAll('[data-ecg]').forEach((b) =>
    b.addEventListener('click', () => {
      const it = session.item;
      session.answered = Number(b.dataset.ecg);
      session.done++;
      const ok = session.answered === it.correct;
      if (ok) session.right++;
      session.recent = [...session.recent, it.answer].slice(-20);
      recordEvidence('ECG interpretation', { kind: 'question', correct: ok, confidence: 'unsure' }).catch(() => {});
      renderEcgPractice(host);
    }),
  );
}
