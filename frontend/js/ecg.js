/*
 * Practice → ECG strips: an unknown lead II rhythm strip on standard paper; pick the
 * interpretation, then see the systematic reading and the mechanism. No AI, works offline.
 */
import { escapeHtml } from './ui.js';
import { recordEvidence } from './knowledge-store.js';
import { PATTERNS, renderStrip, choicesFor, STRIP_SECONDS, HZ } from './ecg-gen.js';

const MM = 4; // drawing units per millimetre
const SEC_MM = 25; // paper speed
const MV_MM = 10; // gain
const H_MM = 32; // strip height
let session = { key: null, seed: 1, choices: [], answered: null, done: 0, right: 0, focus: 'all' };

const GROUPS = {
  all: ['All rhythms', Object.keys(PATTERNS)],
  blocks: ['Heart blocks', ['avb1', 'mobitz1', 'mobitz2', 'avb3', 'normal']],
  atrial: ['Atrial rhythms', ['afib', 'flutter', 'sinusTachy', 'sinusBrady', 'normal']],
  electrolytes: ['Electrolytes and QT', ['hyperK', 'hypoK', 'longQT', 'normal']],
  ventricular: ['Ventricular and pre-excitation', ['vt', 'pvc', 'wpw', 'stemi']],
};

/** The strip as SVG: millimetre grid, 5-mm boxes, and the trace. */
export function stripSvg(samples) {
  const W = STRIP_SECONDS * SEC_MM * MM;
  const H = H_MM * MM;
  const base = H * 0.62;
  let grid = '';
  for (let x = 0; x <= STRIP_SECONDS * SEC_MM; x++) grid += `<line x1="${x * MM}" y1="0" x2="${x * MM}" y2="${H}" class="${x % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  for (let y = 0; y <= H_MM; y++) grid += `<line x1="0" y1="${y * MM}" x2="${W}" y2="${y * MM}" class="${y % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  const step = 2; // every second sample is plenty at this scale
  let d = '';
  for (let i = 0; i < samples.length; i += step) {
    const x = (i / HZ) * SEC_MM * MM;
    const y = base - samples[i] * MV_MM * MM;
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  // 1 mV calibration pulse at the start
  const cal = `<path d="M2 ${base} h6 v${-MV_MM * MM} h${5 * MM} v${MV_MM * MM} h6" class="eg-cal"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="ecg-svg" role="img" aria-label="Lead II rhythm strip, 10 seconds">${grid}${cal}<path d="${d}" class="eg-trace"/><text x="${W - 8}" y="16" text-anchor="end" class="eg-lead">II · 25 mm/s · 10 mm/mV</text></svg>`;
}

function newStrip() {
  const pool = GROUPS[session.focus][1];
  let key;
  do key = pool[Math.floor(Math.random() * pool.length)];
  while (pool.length > 1 && key === session.key);
  session.key = key;
  session.seed = 1 + Math.floor(Math.random() * 1e6);
  session.choices = choicesFor(key);
  session.answered = null;
}

export function renderEcgPractice(host) {
  if (!session.key) newStrip();
  const pat = PATTERNS[session.key];
  const { samples } = renderStrip(session.key, session.seed);
  const a = session.answered;
  host.innerHTML = `<div class="d-flex flex-wrap gap-2 align-items-end mb-2">
      <div><label class="form-label small" for="ecgFocus">Practise</label>
        <select class="form-select form-select-sm" id="ecgFocus">${Object.entries(GROUPS).map(([k, [l]]) => `<option value="${k}" ${session.focus === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="small text-body-secondary ms-auto">${session.done ? `${session.right}/${session.done} right this session` : 'Read it systematically: rate, rhythm, P waves, PR, QRS, QT, ST and T.'}</div></div>
    <div class="ecg-wrap">${stripSvg(samples)}</div>
    <div class="small text-body-secondary mt-1">One small box = 0.04 s and 0.1 mV; one large box = 0.20 s and 0.5 mV. Rate ≈ 300 ÷ large boxes between beats.</div>
    <div class="ecg-choices mt-3" role="radiogroup" aria-label="Interpretation">${session.choices
      .map((k) => {
        let cls = '';
        if (a) cls = k === session.key ? 'correct' : k === a ? 'wrong' : 'dim';
        return `<button type="button" class="ecg-choice ${cls}" data-ecg="${k}" ${a ? 'disabled' : ''}>${escapeHtml(PATTERNS[k].name)}</button>`;
      })
      .join('')}</div>
    <div id="ecgResult">${
      a
        ? `<div class="verdict ${a === session.key ? 'ok' : 'bad'} mt-3"><i class="bi ${a === session.key ? 'bi-check-circle-fill' : 'bi-x-circle-fill'}"></i><div><b>${a === session.key ? 'Correct' : 'Not quite'}: ${escapeHtml(pat.name)}</b>${a !== session.key ? `<div class="small">You chose ${escapeHtml(PATTERNS[a].name)}.</div>` : ''}</div></div>
        <h3 class="section-title mt-3">Systematic reading</h3><ol class="ecg-read">${pat.read.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ol>
        <div class="callout callout-concept"><div class="callout-title"><i class="bi bi-lightbulb"></i>Mechanism</div><p>${escapeHtml(pat.why)}</p></div>
        <div class="callout callout-highyield"><div class="callout-title"><i class="bi bi-lightning-charge"></i>High yield</div><p>${escapeHtml(pat.key)}</p></div>
        ${a !== session.key ? `<div class="callout callout-differentiation"><div class="callout-title"><i class="bi bi-signpost-split"></i>What ${escapeHtml(PATTERNS[a].name)} would look like instead</div><p>${escapeHtml(PATTERNS[a].read.slice(1, 4).join('; '))}.</p></div>` : ''}
        <button class="btn btn-primary btn-sm mt-1" id="ecgNext"><i class="bi bi-arrow-right me-1"></i>Next strip</button>`
        : ''
    }</div>`;
  host.querySelector('#ecgFocus').addEventListener('change', (e) => {
    session.focus = e.target.value;
    newStrip();
    renderEcgPractice(host);
  });
  host.querySelectorAll('[data-ecg]').forEach((b) =>
    b.addEventListener('click', () => {
      session.answered = b.dataset.ecg;
      session.done++;
      const ok = session.answered === session.key;
      if (ok) session.right++;
      recordEvidence('ECG interpretation', { kind: 'question', correct: ok, confidence: 'unsure' }).catch(() => {});
      renderEcgPractice(host);
    }),
  );
  host.querySelector('#ecgNext')?.addEventListener('click', () => {
    newStrip();
    renderEcgPractice(host);
  });
}
