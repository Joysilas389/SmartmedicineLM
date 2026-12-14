/*
 * Practice → Case simulator: a patient who evolves with time and with your orders, in the
 * style of the Step 3 computer-based case simulations. Each turn: write orders, choose how far
 * to advance the clock, see results, vital signs and events; end the case for a debrief.
 * "Talk to the patient" mode starts with only the complaint: the learner takes the history and
 * examines (typed or spoken), commits to a diagnosis, and the debrief scores the history and
 * replays their reasoning. Cases are kept on this device so one can be resumed.
 */
import { db } from './store.js';
import { state } from './state.js';
import { escapeHtml, toast, uid, confirmDialog, skeleton } from './ui.js';
import { recordEvidence } from './knowledge-store.js';
import { generateJson, validateSimState, validateDebrief, validateAsk, vitalFlag } from './ai-tasks.js';
import { say, canSpeak } from './speak.js';

const SETTINGS = [
  ['emergency department', 'Emergency department'],
  ['inpatient ward', 'Inpatient ward'],
  ['outpatient clinic', 'Outpatient clinic'],
  ['intensive care unit', 'Intensive care unit'],
];
const ADVANCE = ['5 minutes', '15 minutes', '30 minutes', '1 hour', '4 hours', '12 hours', '1 day'];
const QUICK = ['IV access', 'Cardiac monitor', 'Pulse oximetry', 'Oxygen', 'Complete blood count', 'Basic metabolic panel', 'ECG', 'Chest radiograph', 'Blood cultures', 'Urinalysis', 'Point-of-care glucose', 'Troponin'];
const KEY = 'sim:current';
const ASK_QUICK = ['When did it start?', 'Describe it for me', 'Anything make it better or worse?', 'Any other symptoms?', 'Past medical history?', 'Medications?', 'Allergies?', 'Smoking, alcohol, drugs?', 'Family history?', 'Examine the heart', 'Examine the lungs', 'Examine the abdomen'];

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
    .map(([k, l, val, u]) => `<div class="sim-vital ${vitalFlag(k, val)}"><span>${l}</span><b>${val != null && val !== '' ? `${escapeHtml(String(val))}${u}` : '—'}</b></div>`)
    .join('')}</div>`;
}

function compactTurn(t) {
  if (t.role === 'user') return t.content;
  if (t.kind === 'reply' && t.reply) return `${t.reply.speaker}: ${t.reply.reply}${t.reply.clock != null ? ` (t=${t.reply.clock}m)` : ''}`;
  if (t.kind === 'start' && t.state) {
    const s = t.state;
    const v = s.vitals || {};
    return `START t=${s.clock}m ${s.location} | ${s.patient} | ${s.presentation}${s.exam ? ` | Exam: ${s.exam}` : ''} | Vitals: HR ${v.hr} BP ${v.bp} RR ${v.rr} T ${v.temp} SpO2 ${v.spo2} (${s.status})`;
  }
  if (t.kind === 'act' && t.state) {
    const s = t.state;
    const v = s.vitals || {};
    const res = s.results?.length ? ` | Results: ${s.results.map((r) => `${r.order}=${r.result}`).join('; ')}` : '';
    return `t=${s.clock}m ${s.location} (${s.status}) | ${s.events || ''}${res} | Vitals: HR ${v.hr} BP ${v.bp} RR ${v.rr} T ${v.temp} SpO2 ${v.spo2}`;
  }
  return t.content;
}

function buildCompactHistory(turns) {
  if (turns.length <= 12) return turns.map((t) => ({ role: t.role, content: compactTurn(t) }));
  // Keep opening case presentation + a brief summary of earlier middle turns + latest 10 turns.
  const first = turns[0];
  const middle = turns.slice(1, -10);
  const recent = turns.slice(-10);
  const summary = middle
    .map((t) => `${t.role === 'user' ? 'Learner' : 'Case'}: ${compactTurn(t).slice(0, 180)}`)
    .join('\n');
  return [
    { role: first.role, content: compactTurn(first) },
    { role: 'user', content: `Earlier turns summary:\n${summary.slice(0, 2400)}` },
    ...recent.map((t) => ({ role: t.role, content: compactTurn(t) })),
  ];
}

async function call(turn, extra = {}) {
  const history = buildCompactHistory(sim.turns);
  return generateJson('sim', { turn, exam: sim.exam, setting: sim.setting, topic: sim.topic, mode: sim.mode, history, ...extra }, { accessCode: state.settings.accessCode });
}

async function start(host, opts) {
  sim = { id: uid('sim'), exam: state.settings.exam || 'step3', setting: opts.setting, topic: opts.topic, mode: opts.mode || 'full', voice: false, turns: [], busy: true };
  renderSim(host);
  try {
    const obj = await call('start');
    const st = validateSimState(obj, 'start');
    if (!st) throw new Error('The case came back incomplete. Try again.');
    const t = { role: 'assistant', state: st, kind: 'start' };
    t.content = compactTurn(t);
    sim.turns.push(t);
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
    const t = { role: 'assistant', state: st, kind: 'act' };
    t.content = compactTurn(t);
    sim.turns.push(t);
    sim.last = { ...sim.last, ...st };
  } catch (err) {
    toast(err.message, 'warning', 5000);
  }
  sim.busy = false;
  sim.pendingOrders = '';
  await save();
  renderSim(host);
}

/** One question to the patient (or an examination request). */
async function ask(host, question) {
  if (sim.busy || !question) return;
  sim.busy = true;
  sim.pendingQuestion = question;
  renderSim(host);
  try {
    const obj = await call('ask', { question });
    const r = validateAsk(obj);
    if (!r) throw new Error('No answer came back. Try asking again.');
    sim.turns.push({ role: 'user', content: `Asks: ${question}`, kind: 'ask', question });
    const t = { role: 'assistant', kind: 'reply', reply: r };
    t.content = compactTurn(t);
    sim.turns.push(t);
    if (r.clock != null) sim.last = { ...sim.last, clock: r.clock };
    sim.pendingQuestion = '';
    if (sim.voice && r.speaker === 'patient') say(r.reply);
  } catch (err) {
    toast(err.message, 'warning', 5000);
  }
  sim.busy = false;
  await save();
  renderSim(host);
}

async function end(host, commit = {}) {
  if (sim.busy) return;
  sim.busy = true;
  sim.committing = false;
  sim.commit = commit;
  renderSim(host);
  try {
    const d = validateDebrief(await call('end', commit));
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
  host.innerHTML = `<p class="small text-body-secondary">A patient who changes over time and with what you say and order. Talk to the patient to take the history and examine them (typing or speaking), write orders, move the clock, then commit to a diagnosis for a debrief that replays your reasoning. Each turn is one short AI request.</p>
    <div class="sim-modes mb-3" role="radiogroup" aria-label="How the case starts">
      <label class="sim-mode"><input type="radio" name="simMode" value="interview" checked><span><b><i class="bi bi-chat-heart me-1"></i>Talk to the patient</b><small>Start with only the complaint. Take the history and examine yourself (Step 2 CK style).</small></span></label>
      <label class="sim-mode"><input type="radio" name="simMode" value="full"><span><b><i class="bi bi-clipboard2-pulse me-1"></i>Full presentation</b><small>History and examination given; go straight to orders (Step 3 CCS style).</small></span></label>
    </div>
    <div class="builder-grid mb-3">
      <div><label class="form-label small" for="simSetting">Where</label><select class="form-select form-select-sm" id="simSetting">${SETTINGS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
      <div class="span-2"><label class="form-label small" for="simTopic">Topic (optional)</label><input class="form-control form-control-sm" id="simTopic" placeholder="e.g. chest pain, diabetic ketoacidosis, or leave blank for a surprise"></div>
    </div>
    <button class="btn btn-primary" id="simStart"><i class="bi bi-play-fill me-1"></i>Start a case</button>`;
  host.querySelector('#simStart').addEventListener('click', () => start(host, { setting: host.querySelector('#simSetting').value, topic: host.querySelector('#simTopic').value.trim(), mode: host.querySelector('input[name="simMode"]:checked')?.value || 'interview' }));
}

function timeline() {
  return sim.turns
    .map((t) => {
      if (t.kind === 'ask') return `<div class="sim-say me"><span>${escapeHtml(t.question)}</span></div>`;
      if (t.kind === 'reply') {
        const r = t.reply;
        const who = { patient: ['bi-person', 'Patient'], exam: ['bi-stethoscope', 'Examination'], nurse: ['bi-chat-dots', 'Nurse'] }[r.speaker];
        return `<div class="sim-say ${r.speaker}"><small><i class="bi ${who[0]} me-1"></i>${who[1]}</small><span>${escapeHtml(r.reply)}</span>${r.speaker === 'patient' && canSpeak() ? `<button type="button" class="btn-icon sim-hear" data-hear="${escapeHtml(r.reply)}" aria-label="Hear the patient"><i class="bi bi-volume-up"></i></button>` : ''}</div>`;
      }
      if (t.role === 'user') return `<div class="sim-orders"><b><i class="bi bi-pencil-square me-1"></i>Your orders</b><div>${escapeHtml(t.orders || '(no new orders)').replace(/\n/g, '<br>')}</div><small>then advance ${escapeHtml(t.advance)}</small></div>`;
      const s = t.state;
      if (t.kind === 'start')
        return `<div class="sim-event sim-start"><div class="sim-time">${clock(s.clock)} · ${escapeHtml(s.location)}</div><b>${escapeHtml(s.patient)}</b><p>${escapeHtml(s.presentation)}</p>${s.exam ? `<p><b>Examination:</b> ${escapeHtml(s.exam)}</p>` : ''}${vitalsHtml(s.vitals)}${s.nurse ? `<div class="sim-nurse"><i class="bi bi-chat-dots me-1"></i>${escapeHtml(s.nurse)}</div>` : ''}</div>`;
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
    ${d.yourDiagnosis ? `<div class="sim-verdict v-${escapeHtml(String(d.yourDiagnosis).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))}"><b>Your diagnosis: ${escapeHtml(d.yourDiagnosis)}</b>${sim.commit?.diagnosis ? ` <span>(“${escapeHtml(sim.commit.diagnosis)}”)</span>` : ''}${d.diagnosisFeedback ? `<p>${escapeHtml(d.diagnosisFeedback)}</p>` : ''}</div>` : ''}
    <p>${escapeHtml(d.outcome)}</p>
    ${list('Good questions', d.historyAsked, 'ok')}${list('Questions you missed', d.historyMissed, 'warn')}
    ${d.reasoning.length ? `<h4 class="sim-h">Your reasoning, replayed</h4><ol class="sim-replay">${d.reasoning.map((r) => `<li class="${/off track/i.test(r.note) ? 'off' : 'on'}"><b>${escapeHtml(r.step)}</b>${r.learned ? `<span>${escapeHtml(r.learned)}</span>` : ''}${r.note ? `<em>${escapeHtml(r.note)}</em>` : ''}</li>`).join('')}</ol>` : ''}
    ${list('Done well', d.good, 'ok')}${list('Missed or late', d.missed, 'warn')}${list('Harmful or unnecessary', d.harmful, 'bad')}
    ${d.ideal.length ? `<h4 class="sim-h">Ideal sequence</h4><ol>${d.ideal.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ol>` : ''}
    ${d.teaching ? `<div class="callout callout-concept"><div class="callout-title"><i class="bi bi-lightbulb"></i>The reasoning</div><p>${escapeHtml(d.teaching)}</p></div>` : ''}
    ${d.highYield ? `<div class="callout callout-highyield"><div class="callout-title"><i class="bi bi-lightning-charge"></i>High yield</div><p>${escapeHtml(d.highYield)}</p></div>` : ''}
    <div class="d-flex flex-wrap gap-2"><button class="btn btn-primary btn-sm" id="simNew"><i class="bi bi-plus-lg me-1"></i>New case</button>
    <a class="btn btn-light btn-sm" href="#/practice?tab=mech&topic=${encodeURIComponent(d.diagnosis)}"><i class="bi bi-zoom-in me-1"></i>See the mechanism</a></div></div>`;
}

function renderSim(host) {
  if (!sim) return startForm(host);
  if (!sim.start) {
    host.innerHTML = skeleton('lines', 'Preparing the patient…');
    return;
  }
  const done = sim.debrief || sim.last?.done;
  host.innerHTML = `<div class="sim-head"><div><b>${escapeHtml(sim.start.title)}</b><div class="small text-body-secondary">${escapeHtml(sim.setting)} · clock ${clock(sim.last?.clock)}</div></div>
      <button class="btn btn-sm btn-link text-danger" id="simQuit">Abandon case</button></div>
    <div class="sim-timeline">${timeline()}</div>
    ${
      sim.debrief
        ? debriefHtml(sim.debrief)
        : sim.committing
        ? `<div class="sim-order-box sim-commit">
      <b><i class="bi bi-flag me-1"></i>Commit before the debrief</b>
      <label class="form-label small mt-2" for="simDx">Your diagnosis</label>
      <input class="form-control form-control-sm" id="simDx" maxlength="200" placeholder="e.g. Inferior ST-elevation myocardial infarction">
      <label class="form-label small mt-2" for="simPlan">Your next step</label>
      <input class="form-control form-control-sm" id="simPlan" maxlength="300" placeholder="e.g. Aspirin, then emergency coronary angiography">
      <div class="d-flex flex-wrap gap-2 mt-2"><button class="btn btn-primary btn-sm" id="simCommit"><i class="bi bi-check2 me-1"></i>Submit and debrief</button>
        <button class="btn btn-light btn-sm" id="simSkip">Debrief without committing</button><button class="btn btn-link btn-sm" id="simBack">Back to the case</button></div></div>`
        : `${
            sim.mode === 'interview'
              ? `<div class="sim-talk">
          <div class="d-flex flex-wrap justify-content-between align-items-center gap-2"><b class="small"><i class="bi bi-chat-heart me-1"></i>Talk to the patient or examine</b>
            ${canSpeak() ? `<label class="form-check form-switch small m-0"><input class="form-check-input" type="checkbox" id="simVoice" ${sim.voice ? 'checked' : ''}> <span>Patient speaks</span></label>` : ''}</div>
          <div class="sim-ask-row"><input class="form-control form-control-sm" id="simAsk" maxlength="300" placeholder="Ask a question, or e.g. “Examine the heart”" value="${escapeHtml(sim.pendingQuestion || '')}" ${sim.busy || done ? 'disabled' : ''}>
            ${speechRecognition() ? `<button type="button" class="btn btn-sm btn-light" id="simMic" aria-label="Speak your question" ${sim.busy || done ? 'disabled' : ''}><i class="bi bi-mic"></i></button>` : ''}
            <button type="button" class="btn btn-sm btn-primary" id="simAskGo" ${sim.busy || done ? 'disabled' : ''}>${sim.busy && sim.pendingQuestion ? '<span class="spinner-border spinner-border-sm"></span>' : 'Ask'}</button></div>
          <div class="sim-quick">${ASK_QUICK.map((q) => `<button type="button" class="btn btn-sm btn-light" data-ask="${escapeHtml(q)}" ${sim.busy || done ? 'disabled' : ''}>${escapeHtml(q)}</button>`).join('')}</div></div>`
              : ''
          }<div class="sim-order-box">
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
  host.querySelector('#simEnd')?.addEventListener('click', () => {
    sim.committing = true; // commit to a diagnosis first: the debrief judges it
    renderSim(host);
    host.querySelector('#simDx')?.focus();
  });
  host.querySelector('#simCommit')?.addEventListener('click', () => {
    const diagnosis = host.querySelector('#simDx').value.trim();
    if (!diagnosis) return toast('Write your diagnosis, or choose "Debrief without committing".', 'warning');
    end(host, { diagnosis, plan: host.querySelector('#simPlan').value.trim() });
  });
  host.querySelector('#simSkip')?.addEventListener('click', () => end(host));
  host.querySelector('#simBack')?.addEventListener('click', () => {
    sim.committing = false;
    renderSim(host);
  });
  const askBox = host.querySelector('#simAsk');
  const send = () => ask(host, askBox.value.trim());
  host.querySelector('#simAskGo')?.addEventListener('click', send);
  askBox?.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), send()));
  host.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => ask(host, b.dataset.ask)));
  host.querySelectorAll('[data-hear]').forEach((b) => b.addEventListener('click', () => say(b.dataset.hear)));
  host.querySelector('#simVoice')?.addEventListener('change', async (e) => {
    sim.voice = e.target.checked;
    await save();
  });
  host.querySelector('#simMic')?.addEventListener('click', (e) => listen(e.currentTarget, askBox, send));
}

function speechRecognition() {
  return typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition || null : null;
}

/** Speak a question: the words appear in the box, and it is asked when you stop talking. */
function listen(btn, box, send) {
  const SR = speechRecognition();
  if (!SR) return;
  const rec = new SR();
  rec.lang = navigator.language || 'en-US';
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  btn.classList.add('listening');
  btn.innerHTML = '<i class="bi bi-mic-fill"></i>';
  rec.onresult = (e) => {
    box.value = [...e.results].map((r) => r[0].transcript).join(' ');
  };
  rec.onerror = () => toast('The microphone did not hear anything. Try again, or type.', 'warning', 3000);
  rec.onend = () => {
    btn.classList.remove('listening');
    btn.innerHTML = '<i class="bi bi-mic"></i>';
    if (box.value.trim()) send();
  };
  rec.start();
}

export async function renderSimulator(host) {
  if (!sim) sim = await load();
  if (sim?.busy) sim.busy = false; // a request interrupted by leaving the page
  renderSim(host);
}
