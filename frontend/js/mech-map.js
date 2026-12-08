/*
 * Practice → Mechanism map: one disease, drug or process as a causal chain at five zoom levels
 * (patient → organ → tissue → cell → molecule). Zoom with the level rail, pinch or swipe;
 * tap a step for what happens and "why?", which zooms one level deeper to the cause.
 * Maps are kept on this device.
 */
import { state } from './state.js';
import { db } from './store.js';
import { generateJson, validateMech } from './ai-tasks.js';
import { escapeHtml, toast } from './ui.js';

const KEY = 'mech:last';
const ICON = { patient: 'bi-person', organ: 'bi-heart-pulse', tissue: 'bi-grid-3x3', cell: 'bi-circle', molecule: 'bi-hexagon' };
const SUGGEST = ['Myasthenia gravis', 'Diabetic ketoacidosis', 'Heart failure with reduced ejection fraction', 'Graves disease', 'Sickle cell crisis', 'Warfarin'];
let map = null;
let at = 0;
let pick = -1;
let busy = false;

async function build(host, topic) {
  if (busy || !topic) return;
  busy = true;
  paint(host, topic);
  try {
    const m = validateMech(await generateJson('mech', { topic, exam: state.settings.exam }, { accessCode: state.settings.accessCode }));
    if (!m) throw new Error('That map came back incomplete. Try again.');
    map = { ...m, topic };
    at = 0;
    pick = -1;
    await db.put('meta', { id: KEY, value: map }).catch(() => {});
  } catch (err) {
    toast(err.message, 'warning', 5000);
  }
  busy = false;
  paint(host);
}

function zoom(host, to, keepPick = -1) {
  if (!map || to < 0 || to >= map.levels.length || to === at) return;
  const dir = to > at ? 'in' : 'out';
  at = to;
  pick = keepPick;
  paint(host);
  const stage = host.querySelector('.mech-stage');
  stage?.classList.add(`zoom-${dir}`);
}

function chain(lv) {
  const drug = map.drug && map.drug.level === lv.level ? map.drug : null;
  return lv.steps
    .map((s, i) => {
      const out = lv.links.filter((k) => k.from === i);
      return `<button type="button" class="mech-step ${pick === i ? 'on' : ''} ${drug?.step === i ? 'drug' : ''}" data-step="${i}" style="--d:${i * 90}ms"><b>${escapeHtml(s.label)}</b>${drug?.step === i ? `<small><i class="bi bi-capsule"></i> ${escapeHtml(drug.name)}</small>` : ''}</button>${
        out.length ? `<div class="mech-arrow" style="--d:${i * 90 + 45}ms"><i class="bi bi-arrow-down"></i>${out.map((k) => (k.label && k.to !== i + 1 ? `<span>→ ${escapeHtml(lv.steps[k.to].label)}: ${escapeHtml(k.label)}</span>` : k.label ? `<span>${escapeHtml(k.label)}</span>` : '')).join('')}</div>` : ''
      }`;
    })
    .join('');
}

function paint(host, loading) {
  if (!map || loading) {
    host.innerHTML = `<p class="small text-body-secondary">Pick a disease, drug or process. SmartMedicineLM lays out how it works at five levels: patient, organ, tissue, cell and molecule. Tap any step to see what happens there and why, and zoom down to its cause.</p>
      <div class="sim-ask-row mb-2"><input class="form-control" id="mechTopic" maxlength="160" placeholder="e.g. Myasthenia gravis" value="${escapeHtml(loading || map?.topic || '')}" ${busy ? 'disabled' : ''}>
      <button class="btn btn-primary" id="mechGo" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner-border spinner-border-sm"></span> Mapping' : '<i class="bi bi-zoom-in me-1"></i>Map it'}</button></div>
      <div class="sim-quick">${SUGGEST.map((s) => `<button type="button" class="btn btn-sm btn-light" data-mech="${escapeHtml(s)}" ${busy ? 'disabled' : ''}>${escapeHtml(s)}</button>`).join('')}</div>`;
    const go = () => build(host, host.querySelector('#mechTopic').value.trim());
    host.querySelector('#mechGo')?.addEventListener('click', go);
    host.querySelector('#mechTopic')?.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    host.querySelectorAll('[data-mech]').forEach((b) => b.addEventListener('click', () => build(host, b.dataset.mech)));
    return;
  }
  const lv = map.levels[at];
  const s = pick >= 0 ? lv.steps[pick] : null;
  const deeper = at < map.levels.length - 1;
  host.innerHTML = `<div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2"><div class="min-w-0"><h3 class="h5 m-0">${escapeHtml(map.title)}</h3><small class="text-body-secondary">Tap a step · pinch or use the rail to zoom</small></div>
      <button class="btn btn-sm btn-light flex-shrink-0" id="mechNew"><i class="bi bi-plus-lg me-1"></i>New map</button></div>
    <div class="mech">
      <div class="mech-rail" role="tablist" aria-label="Zoom level">${map.levels.map((l, i) => `<button type="button" role="tab" aria-selected="${i === at}" class="${i === at ? 'on' : ''} ${i < at ? 'past' : ''}" data-lv="${i}"><i class="bi ${ICON[l.level]}"></i><span>${l.level}</span></button>`).join('')}</div>
      <div class="mech-stage">
        <div class="mech-level"><i class="bi ${ICON[lv.level]}"></i> ${lv.level} level</div>
        ${lv.summary ? `<p class="mech-sum">${escapeHtml(lv.summary)}</p>` : ''}
        <div class="mech-chain">${chain(lv)}</div>
        ${s ? `<div class="mech-why"><b>${escapeHtml(s.label)}</b><p>${escapeHtml(s.what)}</p>${s.why ? `<p class="why"><i class="bi bi-question-circle me-1"></i><b>Why?</b> ${escapeHtml(s.why)}</p>` : ''}
          <div class="d-flex flex-wrap gap-2">${deeper ? `<button class="btn btn-sm btn-primary" id="mechDeeper"><i class="bi bi-zoom-in me-1"></i>Zoom to the ${map.levels[at + 1].level}</button>` : ''}${at > 0 ? `<button class="btn btn-sm btn-light" id="mechUp"><i class="bi bi-zoom-out me-1"></i>Back to the ${map.levels[at - 1].level}</button>` : ''}</div></div>` : ''}
      </div>
    </div>
    ${map.drug ? `<div class="note-box small mt-3"><i class="bi bi-capsule me-1"></i><b>${escapeHtml(map.drug.name)}</b>${map.drug.level ? ` acts at the ${map.drug.level} level` : ''}: ${escapeHtml(map.drug.how)}</div>` : ''}
    ${map.highYield.length ? `<h4 class="sim-h mt-3">High yield</h4><ul class="small">${map.highYield.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>` : ''}`;
  host.querySelector('#mechNew').addEventListener('click', () => { map = null; paint(host); });
  host.querySelectorAll('[data-lv]').forEach((b) => b.addEventListener('click', () => zoom(host, +b.dataset.lv)));
  host.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => { pick = pick === +b.dataset.step ? -1 : +b.dataset.step; paint(host); host.querySelector('.mech-why')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }));
  host.querySelector('#mechDeeper')?.addEventListener('click', () => zoom(host, at + 1));
  host.querySelector('#mechUp')?.addEventListener('click', () => zoom(host, at - 1));
  const stage = host.querySelector('.mech-stage');
  let pinch = 0;
  stage.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(host, at + (e.deltaY < 0 ? 1 : -1)); } }, { passive: false });
  stage.addEventListener('touchstart', (e) => { if (e.touches.length === 2) pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); }, { passive: true });
  stage.addEventListener('touchmove', (e) => {
    if (e.touches.length !== 2 || !pinch) return;
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    if (Math.abs(d - pinch) > 60) { const to = at + (d > pinch ? 1 : -1); pinch = 0; zoom(host, to); }
  }, { passive: true });
}

/** Opens the map; `topic` (e.g. from a case debrief) builds a fresh map straight away. */
export async function renderMechMap(host, topic) {
  if (!map) map = (await db.get('meta', KEY).catch(() => null))?.value || null;
  if (topic && topic !== map?.topic) return build(host, topic);
  paint(host);
}
