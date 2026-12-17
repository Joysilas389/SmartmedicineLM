/*
 * Calls the structured generation tasks (/api/generate) and validates their JSON.
 * Validators are pure and tested in node; generateJson needs a browser.
 */

import { state } from './state.js';

/**
 * Extracts and parses a JSON object from a model reply (tolerates markdown fences, surrounding
 * commentary with stray braces, trailing commas, and gracefully salvages complete items from
 * truncated `pairs` or `lines` arrays if a response hit the ceiling).
 */
export function parseJsonObject(raw = '') {
  const cleaned = String(raw || '')
    .replace(/\[\[SM:[A-Z]+\]\]/g, '')
    .replace(/```(?:json)?/gi, '')
    .trim();
  const tryParse = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      try {
        // Strip trailing commas before } or ] and control chars inside whitespace
        return JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));
      } catch {
        return null;
      }
    }
  };
  // Scan for balanced top-level {...} candidates
  for (let start = cleaned.indexOf('{'); start >= 0; start = cleaned.indexOf('{', start + 1)) {
    let depth = 0;
    let inStr = false;
    let esc = false;
    let closed = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          closed = true;
          const parsed = tryParse(cleaned.slice(start, i + 1));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
          break;
        }
      }
    }
    // If an outer JSON object was truncated mid-stream, salvage complete items from `pairs`/`lines`
    // rather than advancing into an inner array element and returning an orphaned item.
    if (!closed) {
      const tail = cleaned.slice(start);
      const arrKey = /"(pairs|lines)"\s*:\s*\[/.exec(tail);
      if (arrKey) {
        const lastObjEnd = tail.lastIndexOf('}');
        if (lastObjEnd > arrKey.index) {
          const salvaged = tryParse(`${tail.slice(0, lastObjEnd + 1)}]}`);
          if (salvaged && typeof salvaged === 'object') return salvaged;
        }
      }
    }
  }
  return null;
}

const str = (v, max = 400) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Look-alike pairs → validated pairs and the flashcards made from them. */
export function validatePairs(obj) {
  const pairs = (Array.isArray(obj?.pairs) ? obj.pairs : [])
    .map((p) => ({ a: str(p?.a, 80), b: str(p?.b, 80), pivot: str(p?.pivot, 200), aFeature: str(p?.a_feature, 200), bFeature: str(p?.b_feature, 200), mechanism: str(p?.mechanism, 400), also: str(p?.also, 200) }))
    .filter((p) => p.a && p.b && p.aFeature && p.bFeature && p.a.toLowerCase() !== p.b.toLowerCase());
  const seen = new Set();
  return pairs.filter((p) => {
    const k = [p.a, p.b].map((x) => x.toLowerCase()).sort().join('|');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const pairKey = (p) => `${p.a} vs ${p.b}`;

export function pairToCard(p) {
  return {
    q: `${p.a} or ${p.b}? ${p.pivot ? `Pivot: ${p.pivot}` : 'What single feature tells them apart?'}`,
    a: `${p.a}: ${p.aFeature} · ${p.b}: ${p.bFeature}.${p.mechanism ? ` Why: ${p.mechanism}` : ''}`,
    type: 'Look-alike pair',
  };
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

/** One case-simulator state (start or act turn). */
export function validateSimState(obj, turn = 'act') {
  if (!obj || typeof obj !== 'object') return null;
  const v = obj.vitals || {};
  const state = {
    clock: num(obj.clock) ?? 0,
    location: str(obj.location, 60),
    vitals: { hr: num(v.hr), bp: str(String(v.bp ?? ''), 12), rr: num(v.rr), temp: num(v.temp), spo2: num(v.spo2) },
    status: str(obj.status, 20).toLowerCase(),
    nurse: str(obj.nurse, 300),
  };
  if (turn === 'start') {
    Object.assign(state, { title: str(obj.title, 120) || 'Clinical case', patient: str(obj.patient, 200), presentation: str(obj.presentation, 900), exam: str(obj.exam, 900) });
    if (!state.presentation) return null;
  } else {
    state.events = str(obj.events, 700);
    state.results = (Array.isArray(obj.results) ? obj.results : []).map((r) => ({ order: str(r?.order, 120), result: str(r?.result, 600) })).filter((r) => r.order && r.result).slice(0, 20);
    state.done = obj.done === true;
  }
  return state;
}

const MECH_LEVELS = ['patient', 'organ', 'tissue', 'cell', 'molecule'];
/** A living mechanism map: five zoom levels, each a short causal chain. */
export function validateMech(obj) {
  if (!obj || !Array.isArray(obj.levels)) return null;
  const levels = MECH_LEVELS.map((name) => {
    const l = obj.levels.find((x) => String(x?.level || '').toLowerCase() === name);
    if (!l) return null;
    const steps = (Array.isArray(l.steps) ? l.steps : []).map((s) => ({ label: str(s?.label, 60), what: str(s?.what, 300), why: str(s?.why, 300) })).filter((s) => s.label).slice(0, 6);
    if (!steps.length) return null;
    const links = (Array.isArray(l.links) ? l.links : [])
      .map((k) => ({ from: Math.round(num(k?.from) ?? -1), to: Math.round(num(k?.to) ?? -1), label: str(k?.label, 30) }))
      .filter((k) => k.from >= 0 && k.to >= 0 && k.from < steps.length && k.to < steps.length && k.from !== k.to);
    return { level: name, summary: str(l.summary, 300), steps, links: links.length ? links : steps.slice(1).map((_, i) => ({ from: i, to: i + 1, label: '' })) };
  }).filter(Boolean);
  if (levels.length < 3) return null;
  const d = obj.drug;
  const drug = d && str(d.name, 80) ? { name: str(d.name, 80), level: MECH_LEVELS.includes(d.level) ? d.level : null, step: Math.round(num(d.step) ?? -1), how: str(d.how, 300) } : null;
  return { title: str(obj.title, 120) || 'Mechanism', levels, drug, highYield: (Array.isArray(obj.high_yield) ? obj.high_yield : []).map((x) => str(x, 200)).filter(Boolean).slice(0, 5) };
}

/** A patient's answer, examination findings or a nurse's reply in the case interview. */
export function validateAsk(obj) {
  const reply = str(obj?.reply, 700);
  if (!reply) return null;
  const speaker = ['patient', 'exam', 'nurse'].includes(obj?.speaker) ? obj.speaker : 'patient';
  return { speaker, reply, clock: num(obj?.clock) };
}

export function validateDebrief(obj) {
  if (!obj?.diagnosis) return null;
  const list = (x) => (Array.isArray(x) ? x.map((y) => str(y, 300)).filter(Boolean).slice(0, 12) : []);
  const verdicts = ['correct', 'partly correct', 'incorrect', 'not given'];
  return {
    yourDiagnosis: verdicts.includes(String(obj.your_diagnosis || '').toLowerCase()) ? String(obj.your_diagnosis).toLowerCase() : null,
    diagnosisFeedback: str(obj.diagnosis_feedback, 500),
    historyAsked: list(obj.history_asked),
    historyMissed: list(obj.history_missed),
    reasoning: (Array.isArray(obj.reasoning) ? obj.reasoning : [])
      .map((r) => ({ step: str(r?.step, 200), learned: str(r?.learned, 300), note: str(r?.note, 300) }))
      .filter((r) => r.step)
      .slice(0, 12),
    diagnosis: str(obj.diagnosis, 160),
    outcome: str(obj.outcome, 400),
    score: Math.min(100, Math.max(0, Math.round(num(obj.score) ?? 0))),
    good: list(obj.good),
    missed: list(obj.missed),
    harmful: list(obj.harmful),
    ideal: list(obj.ideal),
    teaching: str(obj.teaching, 1200),
    highYield: str(obj.high_yield, 300),
  };
}

/** Is a vital sign outside the usual adult range? (for colouring the monitor; not clinical advice) */
export function vitalFlag(key, value) {
  if (value == null || value === '') return '';
  if (key === 'bp') {
    const [s] = String(value).split('/').map(Number);
    if (!Number.isFinite(s)) return '';
    return s < 90 ? 'low' : s >= 180 ? 'high' : s >= 140 ? 'warn' : '';
  }
  const v = Number(value);
  const ranges = { hr: [50, 100, 40, 130], rr: [12, 20, 8, 30], temp: [36, 38, 35, 39.5], spo2: [94, 101, 88, 101] };
  const r = ranges[key];
  if (!r) return '';
  if (v < r[2] || v > r[3]) return v < r[0] ? 'low' : 'high';
  if (v < r[0] || v > r[1]) return 'warn';
  return '';
}

export function validateDialogue(obj) {
  const lines = (Array.isArray(obj?.lines) ? obj.lines : [])
    .map((l) => ({ who: String(l?.who).toLowerCase() === 'student' ? 'student' : 'tutor', text: str(l?.text, 700) }))
    .filter((l) => l.text);
  return lines.length >= 4 ? { title: str(obj.title, 120), lines } : null;
}

/* ------------------------------------------------------------------ browser */
/** POSTs a task to /api/generate and returns the model's raw text (for tasks that answer in a fenced block). */
export async function generateText(task, body, { signal, accessCode } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('You are offline. Reconnect and try again.');
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(accessCode ? { 'x-access-code': accessCode } : {}) },
    body: JSON.stringify({ task, ...body }),
    signal,
  });
  if (!res.ok) {
    let msg = `The request failed (${res.status}).`;
    try {
      msg = (await res.json()).error || msg;
    } catch { /* not JSON */ }
    throw new Error(msg);
  }
  const raw = await res.text();
  const warn = raw.match(/⚠️ (.+)$/m);
  if (warn && raw.trim().startsWith('⚠️')) throw new Error(warn[1]);
  return raw;
}

/** POSTs a task to /api/generate and returns the parsed JSON object (throws with a readable message). */
export async function generateJson(task, body, { signal, accessCode } = {}) {
  if (state.settings?.answerMode === 'offline') {
    throw new Error('You are in Save credits (offline) mode. Switch back to AI tutor in Settings to generate new cases.');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You are offline. Reconnect to generate new cases.');
  }
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(accessCode ? { 'x-access-code': accessCode } : {}) },
    body: JSON.stringify({ task, ...body }),
    signal,
  });
  if (!res.ok) {
    let msg = `The request failed (${res.status}).`;
    try {
      msg = (await res.json()).error || msg;
    } catch { /* not JSON */ }
    throw new Error(msg);
  }
  const raw = await res.text();
  const obj = parseJsonObject(raw);
  if (!obj) {
    const warn = raw.match(/⚠️ (.+)$/m);
    const msg = warn
      ? warn[1]
      : /\[\[SM:REFUSED\]\]/.test(raw)
        ? 'The model declined this topic. Try rephrasing it as a clinical study question.'
        : /\[\[SM:(TRUNCATED|EMPTY)\]\]/.test(raw)
          ? 'This one was too long to finish even with extra room. Tap again for a fresh case.'
          : 'The model returned something unreadable. Tap again for a fresh case.';
    throw new Error(msg);
  }
  return obj;
}

/*
 * Prefetch: while a learner reads an explanation, the next case is already being written, so
 * "Next" opens instantly. One waiting case per task; it is used only if the learner asks for
 * the same kind of case (same task, topic and exam), otherwise it is simply dropped.
 */
const prefetched = new Map();
const keyOf = (task, body) => `${task}|${JSON.stringify({ ...body, avoid: undefined })}`;
export function prefetchJson(task, body, opts = {}) {
  const key = keyOf(task, body);
  const p = generateJson(task, body, opts);
  p.catch(() => {}); // a failed prefetch is ignored; the learner's own request will retry
  prefetched.set(task, { key, p, at: Date.now() });
}
/** The prefetched case for this request, if one is waiting (and fresh), else a new request. */
export function generateJsonPrefetched(task, body, opts = {}) {
  const hit = prefetched.get(task);
  prefetched.delete(task);
  if (hit && hit.key === keyOf(task, body) && Date.now() - hit.at < 15 * 60 * 1000) return hit.p.catch(() => generateJson(task, body, opts));
  return generateJson(task, body, opts);
}

const ECG_LABEL_TARGETS = new Set(['p', 'qrs', 't', 'st', 'pr', 'qt', 'rr', 'baseline', 'pvc', 'dropped_p', 'delta', 'u']);

/** An ECG strip question from the model: 5 choices, the correct index, the strip description and the reading. */
export function validateEcgCase(obj) {
  if (!obj || typeof obj !== 'object' || !obj.strip || typeof obj.strip !== 'object') return null;
  const choices = (Array.isArray(obj.choices) ? obj.choices : []).map((c) => str(c, 120)).filter(Boolean).slice(0, 6);
  const correct = Math.round(num(obj.correct) ?? -1);
  if (choices.length < 3 || correct < 0 || correct >= choices.length || new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) return null;
  const strip_labels = (Array.isArray(obj.strip_labels) ? obj.strip_labels : [])
    .filter((l) => l && typeof l === 'object')
    .map((l) => ({
      target: String(l.target || '').toLowerCase().trim(),
      label: str(l.label, 110),
      guided: Boolean(l.guided),
    }))
    .filter((l) => ECG_LABEL_TARGETS.has(l.target) && l.label)
    .slice(0, 8);
  return {
    answer: str(obj.answer, 120) || choices[correct],
    vignette: str(obj.vignette, 600),
    question: str(obj.question, 200) || 'Which of the following best describes this rhythm strip?',
    choices,
    correct,
    strip: obj.strip,
    strip_labels,
    reading: (Array.isArray(obj.reading) ? obj.reading : []).map((r) => str(r, 200)).filter(Boolean).slice(0, 9),
    mechanism: str(obj.mechanism, 1000),
    management: str(obj.management, 500),
    lookalike: str(obj.lookalike, 500),
    foundations: str(obj.foundations, 900),
    walkthrough: (Array.isArray(obj.walkthrough) ? obj.walkthrough : [])
      .filter((w) => w && typeof w === 'object')
      .map((w) => ({ step: str(w.step, 40), how: str(w.how, 320), see: str(w.see, 320), means: str(w.means, 360) }))
      .filter((w) => w.step && (w.see || w.means))
      .slice(0, 9),
    synthesis: str(obj.synthesis, 400),
    recall: (Array.isArray(obj.recall) ? obj.recall : [])
      .filter((r) => r && typeof r === 'object')
      .map((r) => ({ q: str(r.q, 300), a: str(r.a, 400) }))
      .filter((r) => r.q && r.a)
      .slice(0, 3),
  };
}

const PHYSIO_RANGES = {
  o2: { pH: [6.9, 7.7], temp: [34, 42], bpg: [0.3, 2], coHb: [0, 0.5], hb: [5, 18] },
  pv: { edv: [60, 220], ea: [0.8, 4], ees: [0.7, 4.5], stiffness: [0.018, 0.04], hr: [40, 150] },
  ab: { severity: [0, 1], extraCO2: [-12, 15], extraHCO3: [0, 12] },
};
const AB_DISORDERS = ['normal', 'hagma', 'nagma', 'metalk', 'racAcute', 'racChronic', 'ralkAcute', 'ralkChronic'];

/** Parameters clamped to the model's ranges; unknown keys dropped. */
export function cleanPhysioParams(model, raw = {}) {
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(PHYSIO_RANGES[model] || {})) {
    const n = Number(raw?.[k]);
    if (Number.isFinite(n)) out[k] = Math.min(hi, Math.max(lo, n));
  }
  if (model === 'o2' && raw?.fetal != null) out.fetal = raw.fetal === true || raw.fetal === 'true';
  if (model === 'ab') {
    out.disorder = AB_DISORDERS.includes(raw?.disorder) ? raw.disorder : 'normal';
    if (out.disorder !== 'hagma') out.extraHCO3 = 0;
  }
  return out;
}

/** A physiology prediction scenario from the model. */
export function validatePhysioScenario(obj) {
  if (!obj || !PHYSIO_RANGES[obj.model]) return null;
  const choices = (Array.isArray(obj.choices) ? obj.choices : []).map((c) => str(c, 200)).filter(Boolean).slice(0, 5);
  const correct = Math.round(num(obj.correct) ?? -1);
  if (choices.length < 3 || correct < 0 || correct >= choices.length) return null;
  const scenario = cleanPhysioParams(obj.model, obj.scenario);
  if (obj.model === 'ab' ? scenario.disorder === 'normal' && !scenario.extraCO2 : !Object.keys(scenario).length) return null;
  return {
    model: obj.model,
    title: str(obj.title, 100),
    vignette: str(obj.vignette, 800),
    baseline: obj.model === 'ab' ? { disorder: 'normal', severity: 0, extraCO2: 0, extraHCO3: 0 } : cleanPhysioParams(obj.model, obj.baseline),
    scenario,
    question: str(obj.question, 300),
    choices,
    correct,
    explanation: str(obj.explanation, 1200),
    highYield: str(obj.high_yield, 300),
  };
}

const VALID_DIAG_MODALITIES = new Set(['cxr', 'head-ct', 'abdo-xr', 'murmur', 'lung']);
function normalizeDiagnosticModality(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (VALID_DIAG_MODALITIES.has(s)) return s;
  if (/head|brain|ct|hematoma|hemorrhage|sah/.test(s)) return 'head-ct';
  if (/abdo|axr|bowel|kub|volvulus/.test(s)) return 'abdo-xr';
  if (/murmur|heart|cardiac|valv|auscult/.test(s)) return 'murmur';
  if (/lung|pulm|breath|wheeze|crackle|stridor|pleur/.test(s)) return 'lung';
  if (/cxr|chest|x-?ray|radiograph/.test(s)) return 'cxr';
  return '';
}

/** An imaging or auscultation diagnostic case from the model. */
export function validateDiagnosticsCase(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const modality = normalizeDiagnosticModality(obj.modality);
  if (!modality) return null;
  const choices = (Array.isArray(obj.choices) ? obj.choices : []).map((c) => str(c, 160)).filter(Boolean).slice(0, 5);
  const rawCorrect = obj.correct;
  const correct =
    typeof rawCorrect === 'number' && Number.isInteger(rawCorrect)
      ? rawCorrect
      : typeof rawCorrect === 'string' && /^\s*\d+\s*$/.test(rawCorrect)
        ? Number.parseInt(rawCorrect, 10)
        : -1;
  if (choices.length < 3 || choices.length > 5 || correct < 0 || correct >= choices.length) return null;
  if (new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) return null;
  const vignette = str(obj.vignette, 900);
  const findingCue = str(obj.finding_cue ?? obj.findingCue, 600);
  if (!vignette && !findingCue) return null;
  const landmarks = (Array.isArray(obj.landmarks) ? obj.landmarks : [])
    .filter((l) => l && typeof l === 'object')
    .map((l) => ({
      name: str(l.name, 100),
      detail: str(l.detail, 280),
      guided: Boolean(l.guided),
    }))
    .filter((l) => l.name && l.detail)
    .slice(0, 8);
  const maneuvers = (Array.isArray(obj.maneuvers) ? obj.maneuvers : [])
    .filter((m) => m && typeof m === 'object')
    .map((m) => ({
      maneuver: str(m.maneuver, 60),
      effect: str(m.effect, 80),
      why: str(m.why, 260),
    }))
    .filter((m) => m.maneuver && m.effect)
    .slice(0, 6);
  return {
    modality,
    title: str(obj.title, 120) || 'Diagnostic Case',
    answer: str(obj.answer, 140) || choices[correct],
    vignette,
    findingCue,
    question: str(obj.question, 220) || 'Which of the following is the most likely diagnosis?',
    choices,
    correct,
    landmarks,
    maneuvers,
    plainEnglish: str(obj.plain_english ?? obj.plainEnglish, 900),
    mechanism: str(obj.mechanism, 1000),
    lookalike: str(obj.lookalike, 500),
    management: str(obj.management, 500),
    highYield: str(obj.high_yield ?? obj.highYield, 320),
  };
}
