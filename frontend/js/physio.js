/*
 * Practice → Physiology lab. SmartMedicineLM writes a clinical scenario and sets the model's
 * parameters before and after the change; you predict what happens, then the app animates
 * the change on the model (physio-models.js) and the explanation follows. The sliders stay
 * for exploring afterwards.
 */
import { escapeHtml, toast } from './ui.js';
import { state } from './state.js';
import { recordEvidence } from './knowledge-store.js';
import { validatePhysioScenario, generateJsonPrefetched, prefetchJson } from './ai-tasks.js';
import { O2_DEFAULTS, p50, saturation, o2Content, PV_DEFAULTS, pvState, pvLoop, edpvr, DISORDERS, bloodGas, readGas } from './physio-models.js';

const NS = 'http://www.w3.org/2000/svg';
let lab = { tab: 'o2', o2: { ...O2_DEFAULTS }, pv: { ...PV_DEFAULTS }, ab: { disorder: 'normal', severity: 0, extraCO2: 0, extraHCO3: 0, hide: false }, sc: { model: 'any', topic: '', item: null, answered: null, busy: false, recent: [] } };

/* ---------- small chart helper ---------- */
function chart(svg, { x: [x0, x1], y: [y0, y1], xLabel, yLabel, xTicks, yTicks }) {
  const W = 560;
  const H = 360;
  const m = { l: 56, r: 16, t: 14, b: 46 };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = '';
  const X = (v) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const add = (tag, attrs, text) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text != null) el.textContent = text;
    svg.appendChild(el);
    return el;
  };
  for (const t of xTicks) {
    add('line', { x1: X(t), x2: X(t), y1: Y(y0), y2: Y(y1), class: 'ch-grid' });
    add('text', { x: X(t), y: H - m.b + 18, 'text-anchor': 'middle', class: 'ch-tick' }, t);
  }
  for (const t of yTicks) {
    add('line', { x1: X(x0), x2: X(x1), y1: Y(t), y2: Y(t), class: 'ch-grid' });
    add('text', { x: m.l - 8, y: Y(t) + 4, 'text-anchor': 'end', class: 'ch-tick' }, t);
  }
  add('line', { x1: X(x0), x2: X(x1), y1: Y(y0), y2: Y(y0), class: 'ch-axis' });
  add('line', { x1: X(x0), x2: X(x0), y1: Y(y0), y2: Y(y1), class: 'ch-axis' });
  add('text', { x: (m.l + W - m.r) / 2, y: H - 8, 'text-anchor': 'middle', class: 'ch-label' }, xLabel);
  add('text', { x: 14, y: (m.t + H - m.b) / 2, 'text-anchor': 'middle', class: 'ch-label', transform: `rotate(-90 14 ${(m.t + H - m.b) / 2})` }, yLabel);
  const path = (pts, cls) => add('path', { d: pts.map(([a, b], i) => `${i ? 'L' : 'M'}${X(a).toFixed(1)} ${Y(b).toFixed(1)}`).join(' '), class: cls });
  return { X, Y, add, path };
}

const slider = (key, label, min, max, step, value, fmt) =>
  `<label class="lab-slider"><span>${label} <b data-out="${key}">${fmt(value)}</b></span>
    <input type="range" class="form-range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
const stat = (label, value, hint = '') => `<div class="lab-stat"><span>${label}</span><b>${value}</b>${hint ? `<small>${hint}</small>` : ''}</div>`;

/* ---------- oxygen–haemoglobin dissociation curve ---------- */
const o2Fmt = { pH: (v) => Number(v).toFixed(2), temp: (v) => `${Number(v).toFixed(1)} °C`, bpg: (v) => `${Number(v).toFixed(1)}×`, coHb: (v) => `${Math.round(v * 100)}%`, hb: (v) => `${Number(v).toFixed(1)} g/dL` };

function renderO2(body) {
  const o = lab.o2;
  body.innerHTML = `<div class="lab-grid"><div class="lab-chart"><svg id="o2Chart" role="img" aria-label="Oxygen–haemoglobin dissociation curve"></svg></div>
    <div class="lab-controls">
      ${slider('pH', 'Blood pH', 6.9, 7.7, 0.01, o.pH, o2Fmt.pH)}
      ${slider('temp', 'Temperature', 34, 42, 0.1, o.temp, o2Fmt.temp)}
      ${slider('bpg', '2,3-bisphosphoglycerate', 0.3, 2, 0.1, o.bpg, o2Fmt.bpg)}
      ${slider('coHb', 'Carboxyhaemoglobin', 0, 0.5, 0.01, o.coHb, o2Fmt.coHb)}
      ${slider('hb', 'Haemoglobin', 5, 18, 0.5, o.hb, o2Fmt.hb)}
      <label class="form-check form-switch small"><input class="form-check-input" type="checkbox" data-k="fetal" ${o.fetal ? 'checked' : ''}> Fetal haemoglobin</label>
    </div></div>
    <div class="lab-stats" id="o2Stats"></div><div class="lab-explain" id="o2Explain"></div>`;
  const draw = () => {
    const P = p50(o);
    const P0 = p50(O2_DEFAULTS);
    const c = chart(body.querySelector('#o2Chart'), { x: [0, 120], y: [0, 100], xLabel: 'Partial pressure of oxygen (mmHg)', yLabel: 'Haemoglobin saturation (%)', xTicks: [0, 20, 40, 60, 80, 100, 120], yTicks: [0, 25, 50, 75, 100] });
    const curve = (p) => Array.from({ length: 121 }, (_, i) => [i, 100 * saturation(i, p)]);
    c.path(curve(P0), 'ch-ref');
    c.path(curve(P), 'ch-main');
    c.add('line', { x1: c.X(P), x2: c.X(P), y1: c.Y(0), y2: c.Y(50), class: 'ch-guide' });
    c.add('circle', { cx: c.X(P), cy: c.Y(50), r: 5, class: 'ch-dot' });
    c.add('text', { x: c.X(P) + 8, y: c.Y(50) + 18, class: 'ch-note' }, `P50 ${P.toFixed(1)}`);
    for (const [po2, label] of [[40, 'tissue'], [100, 'lung']]) {
      const s = 100 * saturation(po2, P);
      c.add('circle', { cx: c.X(po2), cy: c.Y(s), r: 4, class: 'ch-dot2' });
      c.add('text', { x: c.X(po2), y: c.Y(s) - 10, 'text-anchor': 'middle', class: 'ch-note' }, `${label} ${s.toFixed(0)}%`);
    }
    const ca = o2Content(100, o);
    const cv = o2Content(40, o);
    body.querySelector('#o2Stats').innerHTML =
      stat('P50', `${P.toFixed(1)} mmHg`, 'normal 26.8') +
      stat('Arterial saturation', `${(100 * saturation(100, P) * (1 - o.coHb)).toFixed(0)}%`, o.coHb ? 'of all haemoglobin; pulse oximetry reads falsely normal' : 'at PO2 100') +
      stat('Arterial O2 content', `${ca.toFixed(1)} mL/dL`, 'normal about 20') +
      stat('Unloaded to tissue', `${(ca - cv).toFixed(1)} mL/dL`, 'from PO2 100 to 40');
    const shift = P - P0;
    const notes = [];
    if (Math.abs(shift) >= 0.5) notes.push(`<b>Curve shifted ${shift > 0 ? 'right' : 'left'} by ${Math.abs(shift).toFixed(1)} mmHg:</b> haemoglobin ${shift > 0 ? 'holds oxygen less tightly, so more is released at tissue PO2' : 'holds oxygen more tightly, so less is released to tissues'}.`);
    if (o.pH < 7.38) notes.push('Acid (H⁺) binds haemoglobin and stabilises its tense (deoxygenated) form: the Bohr effect, which helps working, acidic muscle get oxygen.');
    if (o.pH > 7.42) notes.push('Alkalosis stabilises the relaxed (oxygenated) form: oxygen is unloaded less readily.');
    if (o.temp > 37.5) notes.push('Heat weakens the haem–oxygen bond: right shift.');
    if (o.temp < 36.5) notes.push('Cold strengthens the bond: left shift.');
    if (o.bpg > 1.1) notes.push('2,3-bisphosphoglycerate binds between the beta chains of deoxyhaemoglobin and stabilises the tense form: right shift (chronic hypoxia, anaemia, altitude).');
    if (o.bpg < 0.9) notes.push('Less 2,3-bisphosphoglycerate (stored blood) leaves haemoglobin in the high-affinity form: left shift.');
    if (o.fetal) notes.push('Fetal haemoglobin (alpha2 gamma2) binds 2,3-bisphosphoglycerate poorly, so it has a higher affinity and pulls oxygen across the placenta from maternal blood.');
    if (o.coHb > 0) notes.push('Carbon monoxide occupies haem sites (capacity falls although PO2 and the oximeter look normal) and makes the remaining sites hold oxygen tighter (left shift), so tissue delivery collapses.');
    if (o.hb < 12) notes.push('Anaemia lowers oxygen content although saturation and PO2 are normal: the curve shape is unchanged, the amount carried is not.');
    body.querySelector('#o2Explain').innerHTML = notes.length ? notes.map((n) => `<p>${n}</p>`).join('') : '<p>Normal adult haemoglobin: about 97% saturated in the lungs and about 75% in mixed venous blood; the steep middle part of the curve lets tissues take a lot of oxygen for a small fall in PO2.</p>';
  };
  wire(body, o, o2Fmt, draw);
  draw();
}

/* ---------- pressure–volume loop ---------- */
const pvFmt = { edv: (v) => `${Math.round(v)} mL`, ea: (v) => Number(v).toFixed(1), ees: (v) => Number(v).toFixed(1), stiffness: (v) => (v <= 0.022 ? 'compliant (dilated)' : v <= 0.025 ? 'compliant' : v <= 0.031 ? 'normal' : v <= 0.035 ? 'stiff' : 'very stiff'), hr: (v) => `${Math.round(v)}/min` };

function renderPV(body) {
  const o = lab.pv;
  body.innerHTML = `<div class="lab-grid"><div class="lab-chart"><svg id="pvChart" role="img" aria-label="Left ventricular pressure–volume loop"></svg></div>
    <div class="lab-controls">
      ${slider('edv', 'Preload: end-diastolic volume', 60, 220, 1, o.edv, pvFmt.edv)}
      ${slider('ea', 'Afterload: arterial elastance', 0.8, 4, 0.1, o.ea, pvFmt.ea)}
      ${slider('ees', 'Contractility: end-systolic elastance', 0.7, 4.5, 0.1, o.ees, pvFmt.ees)}
      ${slider('stiffness', 'Ventricular stiffness', 0.018, 0.04, 0.001, o.stiffness, pvFmt.stiffness)}
      ${slider('hr', 'Heart rate', 40, 150, 1, o.hr, pvFmt.hr)}
    </div></div>
    <div class="lab-stats" id="pvStats"></div><div class="lab-explain" id="pvExplain"></div>`;
  const draw = () => {
    const s = pvState(o);
    const n = pvState(PV_DEFAULTS);
    const c = chart(body.querySelector('#pvChart'), { x: [0, 250], y: [0, 200], xLabel: 'Left ventricular volume (mL)', yLabel: 'Left ventricular pressure (mmHg)', xTicks: [0, 50, 100, 150, 200, 250], yTicks: [0, 50, 100, 150, 200] });
    c.path(pvLoop(PV_DEFAULTS), 'ch-ref');
    const vEnd = Math.min(250, 10 + 200 / o.ees);
    c.path([[10, 0], [vEnd, o.ees * (vEnd - 10)]], 'ch-guide');
    const lv = 10 + 0.8 * (vEnd - 10);
    c.add('text', { x: c.X(lv) - 8, y: c.Y(o.ees * (lv - 10)) - 8, 'text-anchor': 'end', class: 'ch-note' }, 'end-systolic line');
    c.path(Array.from({ length: 60 }, (_, i) => [10 + i * 4, Math.min(200, edpvr(10 + i * 4, o.stiffness))]), 'ch-guide');
    c.path([[s.edv, 0], [s.esv, s.pes]], 'ch-ea');
    const loop = c.path(pvLoop(o), 'ch-main ch-fill');
    loop.setAttribute('d', loop.getAttribute('d') + ' Z');
    c.add('circle', { cx: c.X(s.esv), cy: c.Y(s.pes), r: 4.5, class: 'ch-dot' });
    c.add('circle', { cx: c.X(s.edv), cy: c.Y(s.edp), r: 4.5, class: 'ch-dot2' });
    body.querySelector('#pvStats').innerHTML =
      stat('Stroke volume', `${s.sv.toFixed(0)} mL`, `normal ${n.sv.toFixed(0)}`) +
      stat('Ejection fraction', `${(s.ef * 100).toFixed(0)}%`, 'normal 55–70%') +
      stat('Cardiac output', `${s.co.toFixed(1)} L/min`, 'stroke volume × rate') +
      stat('Blood pressure', `${s.sbp.toFixed(0)}/${s.dbp.toFixed(0)}`, 'approximate') +
      stat('End-diastolic pressure', `${s.edp.toFixed(0)} mmHg`, s.edp > 18 ? 'raised: pulmonary congestion' : 'normal under 12');
    const d = [];
    if (o.edv > PV_DEFAULTS.edv + 10) d.push('<b>More preload</b> widens the loop to the right: a stretched ventricle ejects more (Frank–Starling), but the filling pressure climbs the steep end of the diastolic curve.');
    if (o.edv < PV_DEFAULTS.edv - 10) d.push('<b>Less preload</b> narrows the loop: less stretch, less stroke volume; the heart rate rises to defend cardiac output.');
    if (o.ea > PV_DEFAULTS.ea + 0.3) d.push('<b>Higher afterload</b> makes the ventricle generate more pressure and stop ejecting at a larger volume: the loop gets taller and narrower, stroke volume falls.');
    if (o.ea < PV_DEFAULTS.ea - 0.3) d.push('<b>Lower afterload</b> lets the ventricle empty further at lower pressure: wider, lower loop and larger stroke volume.');
    if (o.ees > PV_DEFAULTS.ees + 0.3) d.push('<b>More contractility</b> steepens the end-systolic line: the ventricle empties to a smaller volume, raising stroke volume and ejection fraction.');
    if (o.ees < PV_DEFAULTS.ees - 0.3) d.push('<b>Less contractility</b> flattens the end-systolic line: it ejects less, so end-systolic and end-diastolic volumes grow (dilated failing heart).');
    if (o.stiffness < 0.023) d.push('<b>A dilated, remodelled ventricle</b> is more compliant at large volumes, so it holds a big end-diastolic volume at a moderately raised filling pressure.');
    if (o.stiffness > 0.032) d.push('<b>A stiff ventricle</b> steepens the diastolic curve: the same filling volume needs a much higher pressure, which backs up into the lungs although the ejection fraction is preserved.');
    body.querySelector('#pvExplain').innerHTML = d.length ? d.map((x) => `<p>${x}</p>`).join('') : '<p>Read the loop counter-clockwise from the bottom right: filling ends (end-diastole) → isovolumic contraction (straight up) → ejection (across the top, leftwards) → isovolumic relaxation (straight down) → filling (along the bottom). Width is stroke volume; the grey loop is normal.</p>';
  };
  wire(body, o, pvFmt, draw);
  draw();
}

/* ---------- acid–base ---------- */
function renderAB(body) {
  const a = lab.ab;
  // while a scenario question is open, the controls (which name the disorder) stay hidden
  const locked = lab.sc.item?.model === 'ab' && lab.sc.answered == null;
  body.innerHTML = `<div class="lab-grid"><div ${locked ? 'hidden' : ''}>
      <label class="form-label small" for="abDisorder">Primary disorder</label>
      <select class="form-select form-select-sm mb-2" id="abDisorder">${Object.entries(DISORDERS).map(([k, l]) => `<option value="${k}" ${a.disorder === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${slider('severity', 'Severity', 0, 1, 0.05, a.severity, (v) => `${Math.round(v * 100)}%`)}
      ${slider('extraCO2', 'Breathing off the expected compensation (PaCO2)', -12, 15, 1, a.extraCO2, (v) => `${v > 0 ? '+' : ''}${v} mmHg`)}
      ${a.disorder === 'hagma' ? slider('extraHCO3', 'Hidden metabolic alkalosis (vomiting, diuretics)', 0, 12, 1, a.extraHCO3, (v) => `+${v} mEq/L`) : ''}
      <label class="form-check form-switch small mt-1"><input class="form-check-input" type="checkbox" data-k="hide" ${a.hide ? 'checked' : ''}> Hide the answer: I'll read the gas myself</label>
    </div>
    <div><div class="ab-gas" id="abGas"></div><div class="ab-scale" id="abScale"></div></div></div>
    <div class="lab-explain" id="abRead"></div>`;
  const draw = () => {
    const g = bloodGas(a);
    body.querySelector('#abGas').innerHTML = [
      ['pH', g.ph.toFixed(2), '7.35–7.45'],
      ['PaCO2', `${g.pco2.toFixed(0)} mmHg`, '35–45'],
      ['HCO3', `${g.hco3.toFixed(0)} mEq/L`, '22–26'],
      ['Na', `${g.na}`, '135–145'],
      ['Cl', `${g.cl.toFixed(0)}`, '98–106'],
      ['Anion gap', `${g.ag.toFixed(0)}`, '8–12 (≈12 here)'],
    ]
      .map(([k, v, r]) => `<div><span>${k}</span><b>${v}</b><small>${r}</small></div>`)
      .join('');
    const pct = Math.min(100, Math.max(0, ((g.ph - 6.9) / 0.9) * 100));
    body.querySelector('#abScale').innerHTML = `<div class="ab-bar"><span class="ab-normal"></span><i style="left:${pct}%"></i></div><div class="ab-ticks"><span>6.9</span><span>7.35</span><span>7.45</span><span>7.8</span></div>`;
    const steps = readGas(g);
    body.querySelector('#abRead').innerHTML = locked
      ? ''
      : a.hide
      ? `<button type="button" class="btn btn-sm btn-primary" id="abReveal">Show the systematic reading</button>`
      : `<ol class="ab-steps">${steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol><p class="small text-body-secondary mb-0">Set: ${escapeHtml(DISORDERS[a.disorder])}${a.extraCO2 ? `, with breathing ${a.extraCO2 > 0 ? 'too little (extra respiratory acidosis)' : 'too much (extra respiratory alkalosis)'}` : ''}${a.extraHCO3 ? ', plus a hidden metabolic alkalosis' : ''}.</p>`;
    body.querySelector('#abReveal')?.addEventListener('click', () => {
      a.hide = false;
      body.querySelector('[data-k="hide"]').checked = false;
      draw();
    });
  };
  body.querySelector('#abDisorder').addEventListener('change', (e) => {
    a.disorder = e.target.value;
    if (a.disorder !== 'hagma') a.extraHCO3 = 0;
    renderAB(body);
  });
  wire(body, a, { severity: (v) => `${Math.round(v * 100)}%`, extraCO2: (v) => `${v > 0 ? '+' : ''}${v} mmHg`, extraHCO3: (v) => `+${v} mEq/L` }, draw);
  draw();
}

/* ---------- shared wiring ---------- */
function wire(body, o, fmt, draw) {
  body.querySelectorAll('[data-k]').forEach((inp) =>
    inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
      o[inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : Number(inp.value);
      const out = body.querySelector(`[data-out="${inp.dataset.k}"]`);
      if (out && fmt[inp.dataset.k]) out.textContent = fmt[inp.dataset.k](o[inp.dataset.k]);
      draw();
    }),
  );
}

function renderLabTab(body) {
  if (lab.tab === 'o2') renderO2(body);
  else if (lab.tab === 'pv') renderPV(body);
  else renderAB(body);
}

/* ---------- SmartMedicineLM scenarios ---------- */
const MODEL_LABEL = { any: 'Any model', o2: 'Oxygen curve', pv: 'Pressure–volume loop', ab: 'Acid–base' };
const DEFAULTS = { o2: O2_DEFAULTS, pv: PV_DEFAULTS, ab: { disorder: 'normal', severity: 0, extraCO2: 0, extraHCO3: 0 } };

const physioBody = () => ({ model: lab.sc.model === 'any' ? '' : lab.sc.model, topic: lab.sc.topic, exam: state.settings.exam || 'step1', avoid: lab.sc.recent });

async function fetchScenario(host) {
  const sc = lab.sc;
  sc.busy = true;
  sc.item = null;
  sc.answered = null;
  renderPhysioLab(host);
  try {
    const obj = await generateJsonPrefetched('physio', physioBody(), { accessCode: state.settings.accessCode });
    const item = validatePhysioScenario(obj);
    if (!item) throw new Error('The scenario came back incomplete. Try again.');
    sc.item = item;
    lab.tab = item.model;
    // before answering: the model shows the starting state (acid–base shows the gas to interpret, reading hidden)
    lab[item.model] = item.model === 'ab' ? { ...DEFAULTS.ab, ...item.scenario, hide: true } : { ...DEFAULTS[item.model], ...item.baseline };
  } catch (err) {
    toast(err.message, 'warning', 5000);
  }
  sc.busy = false;
  renderPhysioLab(host);
}

/** Moves the model from baseline to the scenario over about a second, so the change is visible. */
function animateTo(host, model, target) {
  const from = { ...lab[model] };
  const to = { ...from, ...target };
  const keys = Object.keys(to).filter((k) => typeof to[k] === 'number' && typeof from[k] === 'number' && from[k] !== to[k]);
  const steps = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 16;
  let i = 0;
  const tick = () => {
    i++;
    const f = i / steps;
    const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2; // ease in-out
    const now = { ...from };
    for (const k of keys) now[k] = from[k] + (to[k] - from[k]) * e;
    if (i >= steps) Object.assign(now, to);
    lab[model] = now;
    renderLabTab(host.querySelector('#labBody'));
    if (i < steps) setTimeout(tick, 70);
  };
  tick();
}

function scenarioHtml() {
  const sc = lab.sc;
  const it = sc.item;
  const controls = `<div class="d-flex flex-wrap gap-2 align-items-end">
      <div><label class="form-label small" for="scModel">Model</label><select class="form-select form-select-sm" id="scModel">${Object.entries(MODEL_LABEL).map(([k, l]) => `<option value="${k}" ${sc.model === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="flex-grow-1"><label class="form-label small" for="scTopic">Topic (optional)</label><input class="form-control form-control-sm" id="scTopic" placeholder="e.g. haemorrhage, aortic stenosis, diabetic ketoacidosis" value="${escapeHtml(sc.topic)}"></div>
      <button class="btn btn-primary btn-sm" id="scGo" ${sc.busy ? 'disabled' : ''}>${sc.busy ? '<span class="spinner-border spinner-border-sm me-1"></span>Writing…' : '<i class="bi bi-stars me-1"></i>New scenario'}</button></div>`;
  if (!it) return `<div class="lab-scenario">${controls}<p class="small text-body-secondary mt-2 mb-0">${sc.busy ? 'Writing a patient scenario and setting the model…' : 'SmartMedicineLM writes a patient scenario and sets the model; you predict the change, then watch it happen.'}</p></div>`;
  const a = sc.answered;
  return `<div class="lab-scenario">${controls}
    <h3 class="section-title mt-3 mb-1">${escapeHtml(it.title || 'Scenario')}</h3>
    <p class="q-stem">${escapeHtml(it.vignette)}</p>
    <p class="fw-semibold mb-2">${escapeHtml(it.question)}</p>
    <div class="ecg-choices">${it.choices
      .map((c, i) => `<button type="button" class="ecg-choice ${a == null ? '' : i === it.correct ? 'correct' : i === a ? 'wrong' : 'dim'}" data-sc="${i}" ${a != null ? 'disabled' : ''}>${escapeHtml(c)}</button>`)
      .join('')}</div>
    ${
      a != null
        ? `<div class="verdict ${a === it.correct ? 'ok' : 'bad'} mt-3"><i class="bi ${a === it.correct ? 'bi-check-circle-fill' : 'bi-x-circle-fill'}"></i><div><b>${a === it.correct ? 'Correct' : 'Not quite'}</b>: ${escapeHtml(it.choices[it.correct])}</div></div>
          <div class="callout callout-concept"><div class="callout-title"><i class="bi bi-lightbulb"></i>Why</div><p>${escapeHtml(it.explanation)}</p></div>
          ${it.highYield ? `<div class="callout callout-highyield"><div class="callout-title"><i class="bi bi-lightning-charge"></i>High yield</div><p>${escapeHtml(it.highYield)}</p></div>` : ''}
          <p class="small text-body-secondary mb-0">${it.model === 'ab' ? 'The gas below is the one computed for this scenario, with its systematic reading.' : 'The model below has moved to the scenario (the grey trace is normal). Move the sliders to explore further.'}</p>`
        : `<p class="small text-body-secondary mt-2 mb-0">${it.model === 'ab' ? 'Interpret the gas below, then choose.' : 'The model below shows the starting state. Predict, then watch it change.'}</p>`
    }</div>`;
}

export function renderPhysioLab(host) {
  host.innerHTML = `${scenarioHtml()}
    <div class="seg mb-3" role="tablist">
      <button type="button" class="seg-btn ${lab.tab === 'o2' ? 'active' : ''}" data-lab="o2">Oxygen curve</button>
      <button type="button" class="seg-btn ${lab.tab === 'pv' ? 'active' : ''}" data-lab="pv">Pressure–volume loop</button>
      <button type="button" class="seg-btn ${lab.tab === 'ab' ? 'active' : ''}" data-lab="ab">Acid–base</button>
    </div><div id="labBody"></div>
    <p class="small text-body-secondary mt-2">Teaching models: faithful in direction, approximate in size.</p>`;
  host.querySelectorAll('[data-lab]').forEach((b) =>
    b.addEventListener('click', () => {
      lab.tab = b.dataset.lab;
      renderPhysioLab(host);
    }),
  );
  host.querySelector('#scModel').addEventListener('change', (e) => (lab.sc.model = e.target.value));
  host.querySelector('#scTopic').addEventListener('input', (e) => (lab.sc.topic = e.target.value));
  host.querySelector('#scGo').addEventListener('click', () => fetchScenario(host));
  host.querySelectorAll('[data-sc]').forEach((b) =>
    b.addEventListener('click', () => {
      const it = lab.sc.item;
      lab.sc.answered = Number(b.dataset.sc);
      lab.sc.recent = [...lab.sc.recent, it.title].slice(-15);
      prefetchJson('physio', physioBody(), { accessCode: state.settings.accessCode }); // next scenario, ready when they are
      recordEvidence(it.title || 'Physiology', { kind: 'question', correct: lab.sc.answered === it.correct, confidence: 'unsure' }).catch(() => {});
      lab.tab = it.model;
      if (it.model === 'ab') {
        lab.ab.hide = false;
        renderPhysioLab(host);
      } else {
        renderPhysioLab(host);
        animateTo(host, it.model, it.scenario);
      }
    }),
  );
  renderLabTab(host.querySelector('#labBody'));
}
