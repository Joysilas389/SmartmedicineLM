/*
 * Practice → ECG strips. SmartMedicineLM writes each case: the patient, the rhythm description,
 * the answer choices, the systematic reading and the mechanism. The app draws the 10-second
 * lead II strip from that description on standard paper (ecg-gen.js), so the drawing always
 * matches the case, then marks the answer.
 */
import { escapeHtml, toast } from './ui.js';
import { state } from './state.js';
import { recordEvidence } from './knowledge-store.js';
import { renderStrip, ventricularRate, STRIP_SECONDS, HZ } from './ecg-gen.js';
import { generateJson, validateEcgCase } from './ai-tasks.js';

const MM = 4; // drawing units per millimetre
const SEC_MM = 25; // paper speed
const MV_MM = 10; // gain
const H_MM = 32; // strip height
const TOPICS = ['Surprise me', 'Heart blocks', 'Atrial rhythms', 'Tachycardias', 'Electrolytes and drugs', 'Ischaemia and infarction', 'Cardiac arrest rhythms', 'Pre-excitation and ectopy'];

let session = { focus: 'Surprise me', item: null, seed: 1, answered: null, done: 0, right: 0, recent: [], busy: false };

/** The strip as SVG: millimetre grid, 5-mm boxes, a 1 mV calibration pulse and the trace. */
export function stripSvg(samples) {
  const W = STRIP_SECONDS * SEC_MM * MM;
  const H = H_MM * MM;
  const base = H * 0.6;
  let grid = '';
  for (let x = 0; x <= STRIP_SECONDS * SEC_MM; x++) grid += `<line x1="${x * MM}" y1="0" x2="${x * MM}" y2="${H}" class="${x % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  for (let y = 0; y <= H_MM; y++) grid += `<line x1="0" y1="${y * MM}" x2="${W}" y2="${y * MM}" class="${y % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  let d = '';
  for (let i = 0; i < samples.length; i += 2) {
    const x = (i / HZ) * SEC_MM * MM;
    const y = Math.max(2, Math.min(H - 2, base - samples[i] * MV_MM * MM));
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  const cal = `<path d="M2 ${base} h6 v${-MV_MM * MM} h${5 * MM} v${MV_MM * MM} h6" class="eg-cal"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="ecg-svg" role="img" aria-label="Lead II rhythm strip, 10 seconds">${grid}${cal}<path d="${d}" class="eg-trace"/><text x="${W - 8}" y="16" text-anchor="end" class="eg-lead">II · 25 mm/s · 10 mm/mV</text></svg>`;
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
  host.innerHTML = `${head}
    ${it.vignette ? `<p class="q-stem">${escapeHtml(it.vignette)}</p>` : ''}
    <div class="ecg-wrap">${stripSvg(strip.samples)}</div>
    <div class="small text-body-secondary mt-1">One small box = 0.04 s and 0.1 mV; one large box = 0.20 s and 0.5 mV. Rate ≈ 300 ÷ large boxes between beats, or the QRS complexes on this 10-second strip × 6.</div>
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
        ${it.reading.length ? `<h3 class="section-title mt-3">Systematic reading</h3><ol class="ecg-read">${it.reading.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ol>${rate ? `<p class="small text-body-secondary">Measured on the drawn strip: ventricular rate about ${rate} per minute.</p>` : ''}` : ''}
        ${it.mechanism ? `<div class="callout callout-concept"><div class="callout-title"><i class="bi bi-lightbulb"></i>Mechanism</div><p>${escapeHtml(it.mechanism)}</p></div>` : ''}
        ${it.lookalike ? `<div class="callout callout-differentiation"><div class="callout-title"><i class="bi bi-signpost-split"></i>The look-alike</div><p>${escapeHtml(it.lookalike)}</p></div>` : ''}
        ${it.management ? `<div class="callout callout-highyield"><div class="callout-title"><i class="bi bi-lightning-charge"></i>What to do</div><p>${escapeHtml(it.management)}</p></div>` : ''}
        <button class="btn btn-primary btn-sm mt-1" id="ecgNext"><i class="bi bi-arrow-right me-1"></i>Next strip</button>`
        : ''
    }</div>`;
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
