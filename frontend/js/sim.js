/*
 * Practice → Case simulator: a patient who evolves with time and with your orders, in the
 * style of the Step 3 computer-based case simulations. Each turn: write orders, choose how far
 * to advance the clock, see results, vital signs and events; end the case for a debrief.
 * Cases are kept on this device so one can be resumed.
 */
import { db } from './store.js';
import { state } from './state.js';
import { escapeHtml, toast, uid, confirmDialog } from './ui.js';
import { recordEvidence } from './knowledge-store.js';
import { generateJson, validateSimState, validateDebrief, vitalFlag } from './ai-tasks.js';

const SETTINGS = [
  ['emergency department', 'Emergency department'],
  ['inpatient ward', 'Inpatient ward'],
  ['outpatient clinic', 'Outpatient clinic'],
  ['intensive care unit', 'Intensive care unit'],
];
const ADVANCE = ['5 minutes', '15 minutes', '30 minutes', '1 hour', '4 hours', '12 hours', '1 day'];
const QUICK = ['IV access', 'Cardiac monitor', 'Pulse oximetry', 'Oxygen', 'Complete blood count', 'Basic metabolic panel', 'ECG', 'Chest radiograph', 'Blood cultures', 'Urinalysis', 'Point-of-care glucose', 'Troponin'];
const KEY = 'sim:current';

let sim = null; // { id, exam, setting, topic, turns: [{ role, content, state? }], start, last, debrief, busy }

async function save() {
  if (sim) await db.put('meta', { id: KEY, value: sim }).catch(() => {}); // on this device only
}
async function load() {
  try {
    return (await db.get('meta', KEY))?.value || null;
  } catch {
    return null;
  }
}
async function clear() {
  sim = null;
  await db.del('meta', KEY).catch(() => {});
}

const clock = (min) => {
  const m = Math.round(min || 0);
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
  return `day ${Math.floor(m / 1440) + 1}, ${Math.floor((m % 1440) / 60)} h`;
};

function vitalsHtml(v = {}) {
  const items = [
    ['hr', 'Heart rate', v.hr, '/min'],
    ['bp', 'Blood pressure', v.bp, ''],
    ['rr', 'Respiratory rate', v.rr, '/min'],
    ['temp', 'Temperature', v.temp, ' °C'],
    ['spo2', 'Oxygen saturation', v.spo2, '%'],
  ];
  return `<div class="sim-vitals">${items
    .map(([k, l, val, u]) => `<div class="sim-vital ${vitalFlag(k, val)}"><span>${l}</span><b>${val ?? '—'}${val != null && val !== '' ? u : ''}</b></div>`)
    .join('')}</div>`;
}

async function call(turn, extra = {}) {
  const history = sim.turns.map((t) => ({ role: t.role, content: t.content }));
  return generateJson('sim', { turn, exam: sim.exam, setting: sim.setting, topic: sim.topic, history, ...extra }, { accessCode: state.settings.accessCode });
}

async function start(host, opts) {
  sim = { id: uid('sim'), exam: state.settings.exam || 'step3', setting: opts.setting, topic: opts.topic, turns: [], busy: true };
  renderSim(host);
  try {
    const obj = await call('start');
    const st = validateSimState(obj, 'start');
    if (!st) throw new Error('The case came back incomplete. Try again.');
    sim.turns.push({ role: 'assistant', content: JSON.stringify(obj), state: st, kind: 'start' });
    sim.start = st;
    sim.last = st;
  } catch (err) {
    toast(err.message, 'warning', 5000);
    sim = null;
  }
  if (sim) sim.busy = false;
  await save();
  renderSim(host);
}

async function act(host, orders, advance) {
  if (sim.busy) return;
  sim.busy = true;
  sim.pendingOrders = orders;
  renderSim(host);
  try {
    const obj = await call('act', { orders, advance });
    const st = validateSimState(obj, 'act');
    if (!st) throw new Error('That turn came back incomplete. Try again.');
    sim.turns.push({ role: 'user', content: `Orders: ${orders || '(none)'}\nAdvance: ${advance}`, orders, advance });
    sim.turns.push({ role: 'assistant', content: JSON.stringify(obj), state: st, kind: 'act' });
    sim.last = { ...sim.last, ...st };
  } catch (err) {
    toast(err.message, 'warning', 5000);
  }
  sim.busy = false;
  sim.pendingOrders = '';
  await save();
  renderSim(host);
}

async function end(host) {
  if (sim.busy) return;
  sim.busy = true;
  renderSim(host);
  try {
    const d = validateDebrief(await call('end'));
    if (!d) throw new Error('The debrief came back incomplete. Try again.');
    sim.debrief = d;
    recordEvidence(d.diagnosis, { kind: 'question', correct: d.score >= 70, confidence: 'unsure' }).catch(() => {});
  } catch (err) {
    toast(err.message, 'warning', 5000);
  }
  sim.busy = false;
  await save();
  renderSim(host);
}

function startForm(host) {
  host.innerHTML = `<p class="small text-body-secondary">A patient who changes over time and with what you order, like the Step 3 computer-based case simulations. Write orders the way you would on the ward, choose how far to move the clock, and end the case for a debrief. Each turn is one short AI request.</p>
    <div class="builder-grid mb-3">
      <div><label class="form-label small" for="simSetting">Where</label><select class="form-select form-select-sm" id="simSetting">${SETTINGS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
      <div class="span-2"><label class="form-label small" for="simTopic">Topic (optional)</label><input class="form-control form-control-sm" id="simTopic" placeholder="e.g. chest pain, diabetic ketoacidosis, or leave blank for a surprise"></div>
    </div>
    <button class="btn btn-primary" id="simStart"><i class="bi bi-play-fill me-1"></i>Start a case</button>`;
  host.querySelector('#simStart').addEventListener('click', () => start(host, { setting: host.querySelector('#simSetting').value, topic: host.querySelector('#simTopic').value.trim() }));
}

function timeline() {
  return sim.turns
    .map((t) => {
      if (t.role === 'user') return `<div class="sim-orders"><b><i class="bi bi-pencil-square me-1"></i>Your orders</b><div>${escapeHtml(t.orders || '(no new orders)').replace(/\n/g, '<br>')}</div><small>then advance ${escapeHtml(t.advance)}</small></div>`;
      const s = t.state;
      if (t.kind === 'start')
        return `<div class="sim-event sim-start"><div class="sim-time">${clock(s.clock)} · ${escapeHtml(s.location)}</div><b>${escapeHtml(s.patient)}</b><p>${escapeHtml(s.presentation)}</p><p><b>Examination:</b> ${escapeHtml(s.exam)}</p>${vitalsHtml(s.vitals)}${s.nurse ? `<div class="sim-nurse"><i class="bi bi-chat-dots me-1"></i>${escapeHtml(s.nurse)}</div>` : ''}</div>`;
      return `<div class="sim-event status-${escapeHtml(s.status)}"><div class="sim-time">${clock(s.clock)} · ${escapeHtml(s.location)}${s.status ? ` · ${escapeHtml(s.status)}` : ''}</div>
        ${s.events ? `<p>${escapeHtml(s.events)}</p>` : ''}
        ${s.results.length ? `<ul class="sim-results">${s.results.map((r) => `<li><b>${escapeHtml(r.order)}:</b> ${escapeHtml(r.result)}</li>`).join('')}</ul>` : ''}
        ${vitalsHtml(s.vitals)}${s.nurse ? `<div class="sim-nurse"><i class="bi bi-chat-dots me-1"></i>${escapeHtml(s.nurse)}</div>` : ''}</div>`;
    })
    .join('');
}

function debriefHtml(d) {
  const list = (title, items, cls) => (items.length ? `<h4 class="sim-h ${cls}">${title}</h4><ul>${items.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>` : '');
  return `<div class="sim-debrief"><div class="d-flex justify-content-between flex-wrap gap-2"><h3 class="section-title mb-0">Debrief: ${escapeHtml(d.diagnosis)}</h3><span class="sim-score">${d.score}/100</span></div>
    <p>${escapeHtml(d.outcome)}</p>
    ${list('Done well', d.good, 'ok')}${list('Missed or late', d.missed, 'warn')}${list('Harmful or unnecessary', d.harmful, 'bad')}
    ${d.ideal.length ? `<h4 class="sim-h">Ideal sequence</h4><ol>${d.ideal.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ol>` : ''}
    ${d.teaching ? `<div class="callout callout-concept"><div class="callout-title"><i class="bi bi-lightbulb"></i>The reasoning</div><p>${escapeHtml(d.teaching)}</p></div>` : ''}
    ${d.highYield ? `<div class="callout callout-highyield"><div class="callout-title"><i class="bi bi-lightning-charge"></i>High yield</div><p>${escapeHtml(d.highYield)}</p></div>` : ''}
    <button class="btn btn-primary btn-sm" id="simNew"><i class="bi bi-plus-lg me-1"></i>New case</button></div>`;
}

function renderSim(host) {
  if (!sim) return startForm(host);
  if (!sim.start) {
    host.innerHTML = `<p class="small text-body-secondary"><span class="spinner-border spinner-border-sm me-2"></span>Preparing the patient…</p>`;
    return;
  }
  const done = sim.debrief || sim.last?.done;
  host.innerHTML = `<div class="sim-head"><div><b>${escapeHtml(sim.start.title)}</b><div class="small text-body-secondary">${escapeHtml(sim.setting)} · clock ${clock(sim.last?.clock)}</div></div>
      <button class="btn btn-sm btn-link text-danger" id="simQuit">Abandon case</button></div>
    <div class="sim-timeline">${timeline()}</div>
    ${
      sim.debrief
        ? debriefHtml(sim.debrief)
        : `<div class="sim-order-box">
      ${sim.last?.done ? '<div class="note-box small mb-2">The case has reached its end. Ask for the debrief.</div>' : ''}
      <label class="form-label small" for="simOrders">Orders (one per line: tests, treatments, consults, disposition)</label>
      <textarea class="form-control" id="simOrders" rows="3" placeholder="e.g. Two large-bore IV lines\nNormal saline 1 litre bolus\nECG" ${sim.busy || done ? 'disabled' : ''}>${escapeHtml(sim.pendingOrders || '')}</textarea>
      <div class="sim-quick">${QUICK.map((q) => `<button type="button" class="btn btn-sm btn-light" data-quick="${escapeHtml(q)}" ${sim.busy || done ? 'disabled' : ''}>+ ${escapeHtml(q)}</button>`).join('')}</div>
      <div class="d-flex flex-wrap gap-2 align-items-center mt-2">
        <label class="small">Then advance <select class="form-select form-select-sm d-inline-block w-auto" id="simAdvance" ${sim.busy || done ? 'disabled' : ''}>${ADVANCE.map((a) => `<option ${a === '15 minutes' ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
        <button class="btn btn-primary btn-sm" id="simGo" ${sim.busy || done ? 'disabled' : ''}>${sim.busy ? '<span class="spinner-border spinner-border-sm me-1"></span>Working…' : '<i class="bi bi-send me-1"></i>Sign orders'}</button>
        <button class="btn btn-outline-secondary btn-sm ms-auto" id="simEnd" ${sim.busy ? 'disabled' : ''}><i class="bi bi-flag me-1"></i>End case and debrief</button>
      </div></div>`
    }`;
  const tl = host.querySelector('.sim-timeline');
  tl.lastElementChild?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  host.querySelector('#simQuit')?.addEventListener('click', async () => {
    if (!sim.debrief && !(await confirmDialog('Abandon this case?', 'The case and its timeline will be removed.', 'Abandon'))) return;
    await clear();
    renderSim(host);
  });
  host.querySelector('#simNew')?.addEventListener('click', async () => {
    await clear();
    renderSim(host);
  });
  host.querySelectorAll('[data-quick]').forEach((b) =>
    b.addEventListener('click', () => {
      const ta = host.querySelector('#simOrders');
      ta.value = `${ta.value.trim() ? `${ta.value.trim()}\n` : ''}${b.dataset.quick}`;
      ta.focus();
    }),
  );
  host.querySelector('#simGo')?.addEventListener('click', () => act(host, host.querySelector('#simOrders').value.trim(), host.querySelector('#simAdvance').value));
  host.querySelector('#simEnd')?.addEventListener('click', () => end(host));
}

export async function renderSimulator(host) {
  if (!sim) sim = await load();
  if (sim?.busy) sim.busy = false; // a request interrupted by leaving the page
  renderSim(host);
}
