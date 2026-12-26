/*
 * Study progress that lives in localStorage (recall-card schedule, mistake log, tutor sessions,
 * exam history) travels between the learner's devices as one "study" record in their account.
 * Two devices that both changed it are MERGED (never one overwriting the other): recall records
 * keep the most recent review, mistakes and exams are united, sessions keep every question.
 */

export const STUDY_KEYS = { recall: 'sm.recallq.v1', mistakes: 'sm.mistakes.v1', tutor: 'sm.tutor.v1', exams: 'sm.exams.v1' };

const parse = (raw, fallback) => {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

/** Reads this device's study progress. */
export function readStudy(ls = globalThis.localStorage) {
  return {
    recall: parse(ls?.getItem(STUDY_KEYS.recall), {}),
    mistakes: parse(ls?.getItem(STUDY_KEYS.mistakes), []),
    tutor: parse(ls?.getItem(STUDY_KEYS.tutor), {}),
    exams: parse(ls?.getItem(STUDY_KEYS.exams), []),
  };
}

export function writeStudy(study, ls = globalThis.localStorage) {
  try {
    ls.setItem(STUDY_KEYS.recall, JSON.stringify(study.recall || {}));
    ls.setItem(STUDY_KEYS.mistakes, JSON.stringify(study.mistakes || []));
    ls.setItem(STUDY_KEYS.tutor, JSON.stringify(study.tutor || {}));
    ls.setItem(STUDY_KEYS.exams, JSON.stringify(study.exams || []));
  } catch { /* storage full: keep what we have */ }
}

/** Recall cards: per question, the record with the most recent review wins. */
function mergeRecall(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, r] of Object.entries(b)) {
    const mine = out[k];
    if (!mine || (r?.last || 0) > (mine?.last || 0)) out[k] = r;
  }
  return out;
}

/** Mistakes: every miss from both devices once; a reason given on either device is kept. */
function mergeMistakes(a = [], b = []) {
  const by = new Map();
  for (const e of [...a, ...b]) {
    if (!e?.id) continue;
    const prev = by.get(e.id);
    if (!prev) {
      by.set(e.id, e);
      continue;
    }
    const out = { ...prev, ...e };
    const reason = e.reason || prev.reason;
    if (reason) out.reason = reason;
    else delete out.reason;
    by.set(e.id, out);
  }
  return [...by.values()].sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, 1500);
}

/** One session's questions from both devices, numbered once each (the linked lesson wins). */
function mergeSession(a, b) {
  const items = new Map();
  for (const it of [...(a.items || []), ...(b.items || [])]) {
    const prev = items.get(it.n);
    items.set(it.n, prev && prev.aiId ? prev : it);
  }
  const out = { ...a, ...b, goal: Math.max(a.goal || 0, b.goal || 0), items: [...items.values()].sort((x, y) => x.n - y.n) };
  const endedAt = a.endedAt || b.endedAt;
  if (endedAt) out.endedAt = endedAt;
  else delete out.endedAt;
  return out;
}

function mergeTutor(a = {}, b = {}) {
  const hist = new Map();
  for (const s of [...(a.history || []), ...(b.history || [])]) if (s?.id) hist.set(s.id, hist.has(s.id) ? mergeSession(hist.get(s.id), s) : s);
  let active = null;
  for (const s of [a.active, b.active].filter(Boolean)) {
    if (hist.has(s.id)) {
      hist.set(s.id, mergeSession(hist.get(s.id), s)); // ended on the other device
      continue;
    }
    if (!active) active = s;
    else if (active.id === s.id) active = mergeSession(active, s);
    else if ((s.startedAt || 0) > (active.startedAt || 0)) {
      hist.set(active.id, { ...active, endedAt: active.endedAt || s.startedAt }); // the newer session replaces it
      active = s;
    } else {
      hist.set(s.id, { ...s, endedAt: s.endedAt || active.startedAt });
    }
  }
  const history = [...hist.values()].sort((x, y) => (y.startedAt || 0) - (x.startedAt || 0)).slice(0, 30);
  return { active, history };
}

function mergeExams(a = [], b = []) {
  const by = new Map();
  for (const e of [...a, ...b]) if (e?.at) by.set(`${e.at}:${e.kind}`, e);
  return [...by.values()].sort((x, y) => y.at - x.at).slice(0, 50);
}

/** Merges two devices' study progress. */
export function mergeStudy(a = {}, b = {}) {
  return {
    recall: mergeRecall(a.recall, b.recall),
    mistakes: mergeMistakes(a.mistakes, b.mistakes),
    tutor: mergeTutor(a.tutor, b.tutor),
    exams: mergeExams(a.exams, b.exams),
  };
}

/** Tells the sync that study progress changed on this device. */
export function studyChanged() {
  try {
    document.dispatchEvent(new CustomEvent('study:changed'));
  } catch { /* not in a browser */ }
}

/** The same JSON for the same content, whatever order the keys were added in. */
export function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** Does `local` hold progress that `remote` lacks? (then the merged copy must be sent back) */
export function addsToRemote(local, remote) {
  return stableJson(mergeStudy(local, remote)) !== stableJson(mergeStudy({}, remote));
}

/** Removes this device's study progress (signing out, or another account signing in). */
export function clearStudy(ls = globalThis.localStorage) {
  try {
    for (const k of Object.values(STUDY_KEYS)) ls.removeItem(k);
  } catch { /* storage blocked */ }
}

/** This device's own name for its copy of the progress (each device keeps its own copy). */
export function deviceStudyId(ls = globalThis.localStorage) {
  try {
    let id = ls.getItem('sm.device.v1');
    if (!id) {
      id = `dev_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      ls.setItem('sm.device.v1', id);
    }
    return id;
  } catch {
    return 'dev_unknown';
  }
}
