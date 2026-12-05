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
import { renderStrip, ventricularRate, annotateStrip } from './ecg-gen.js';
import { stripSvg, normalBeatSvg } from './ecg-draw.js';
import { generateJsonPrefetched, prefetchJson, validateEcgCase } from './ai-tasks.js';
import { skeleton } from './ui.js';

const TOPICS = ['Surprise me', 'Heart blocks', 'Atrial rhythms', 'Tachycardias', 'Electrolytes and drugs', 'Ischaemia and infarction', 'Cardiac arrest rhythms', 'Pre-excitation and ectopy'];

let session = { focus: 'Surprise me', item: null, seed: 1, answered: null, done: 0, right: 0, recent: [], busy: false, marks: true };

const ecgBody = () => ({ focus: session.focus === 'Surprise me' ? '' : session.focus, exam: state.settings.exam || 'step1', avoid: session.recent });

async function fetchCase(host) {
  session.busy = true;
  session.item = null;
  session.answered = null;
  renderEcgPractice(host);
  try {
    const item = validateEcgCase(await generateJsonPrefetched('ecg', ecgBody(), { accessCode: state.settings.accessCode }));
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
    host.innerHTML = `${head}${session.busy ? skeleton('strip', 'Writing a case and drawing its strip…') : '<div class="empty-block"><i class="bi bi-activity"></i><p class="mb-0">Choose a topic, or tap <b>New strip</b>.</p></div>'}`;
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
    <div class="ecg-wrap">${stripSvg(strip.samples, ann, { animate: shown && session.justAnswered })}</div>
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
  session.justAnswered = false;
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
      session.justAnswered = true;
      session.done++;
      const ok = session.answered === it.correct;
      if (ok) session.right++;
      session.recent = [...session.recent, it.answer].slice(-20);
      recordEvidence('ECG interpretation', { kind: 'question', correct: ok, confidence: 'unsure' }).catch(() => {});
      // while they read the explanation, the next strip is already being written
      prefetchJson('ecg', ecgBody(), { accessCode: state.settings.accessCode });
      renderEcgPractice(host);
    }),
  );
}
