/*
 * Mistake log: every question the learner misses (a recall card, an exam question) or asks to
 * have re-explained is kept across days with WHY it was missed (did not know it, misread the
 * question, fell for a trap). Weak topics over weeks come from it, and recall cards on those
 * topics come back first. Kept on the device.
 */

import { studyChanged } from './study-sync.js';

const KEY = 'sm.mistakes.v1';
const MAX = 1500;

export const REASONS = {
  gap: 'Did not know it',
  misread: 'Misread the question',
  trap: 'Fell for a trap',
};

/*
 * One picture of the learner: the three quick reasons are the plain-language face of the learner
 * model's error types (Progress page), and question-bank error types fold back into them.
 */
export const REASON_ERROR = { gap: 'knowledge_gap', misread: 'misread_clue', trap: 'distractor_trap' };
const ERROR_REASON = {
  knowledge_gap: 'gap', mechanism_gap: 'gap', recall_failure: 'gap', recognition_failure: 'gap',
  misread_clue: 'misread', calculation_error: 'misread',
  distractor_trap: 'trap', differential_confusion: 'trap',
};
export const reasonForError = (type) => ERROR_REASON[type] || '';

/** Feeds one answer or one reason into the learner model (Progress, weak concepts, test builder). */
async function feed(topic, event) {
  if (!topic || typeof indexedDB === 'undefined') return;
  try {
    const { recordEvidence } = await import('./knowledge-store.js');
    await recordEvidence(topic, event);
  } catch { /* the learner model is optional here; the mistake log still has it */ }
}

/** A recall card or exam answer, right or wrong, counts as applying the concept. */
export function noteAnswer(topic, correct) {
  return feed(topic, { kind: 'question', correct: Boolean(correct), confidence: 'unsure' });
}

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
}
function write(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
    studyChanged();
  } catch { /* storage full: the newest entry is lost, nothing else breaks */ }
}

/** Records a miss → its entry id. */
export function logMistake({ qid = '', topic = '', stem = '', source = 'recall', picked = '', right = '' }) {
  const list = read();
  const id = `mk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  list.unshift({ id, qid, topic: String(topic).slice(0, 90), stem: String(stem).slice(0, 160), source, picked, right, reason: '', at: Date.now() });
  write(list);
  return id;
}

/** Saves why the learner missed it (and tells the learner model, unless the caller already did). */
export function setReason(id, reason, { feedModel = true } = {}) {
  if (!REASONS[reason]) return;
  const list = read();
  const e = list.find((x) => x.id === id);
  if (e) {
    const first = !e.reason;
    e.reason = reason;
    write(list);
    if (first && feedModel) feed(e.topic, { kind: 'error', type: REASON_ERROR[reason] });
  }
}

/**
 * Weak topics over the last `days`: misses per topic (recent misses count more), with the most
 * common reason → [{ topic, misses, reason, last }].
 */
export function weakTopicsOverTime(list = read(), { days = 30, now = Date.now() } = {}) {
  const since = now - days * 86_400_000;
  const by = new Map();
  for (const e of list) {
    if (!e.topic || e.at < since) continue;
    const t = by.get(e.topic) || { topic: e.topic, misses: 0, score: 0, reasons: {}, last: 0 };
    t.misses++;
    t.score += 1 + (e.at > now - 7 * 86_400_000 ? 1 : 0);
    if (e.reason) t.reasons[e.reason] = (t.reasons[e.reason] || 0) + 1;
    t.last = Math.max(t.last, e.at);
    by.set(e.topic, t);
  }
  return [...by.values()]
    .sort((a, b) => b.score - a.score || b.last - a.last)
    .map(({ topic, misses, reasons, last }) => ({ topic, misses, last, reason: Object.entries(reasons).sort((a, b) => b[1] - a[1])[0]?.[0] || '' }));
}

/** How the learner misses questions overall → { gap, misread, trap, unknown }. */
export function reasonMix(list = read()) {
  const mix = { gap: 0, misread: 0, trap: 0, unknown: 0 };
  for (const e of list) mix[e.reason || 'unknown']++;
  return mix;
}

/** The three "why did you miss it?" buttons for a logged miss. */
export function reasonButtonsHtml(id) {
  return `<div class="mk-why" data-mk="${id}"><span>Why did you miss it?</span>${Object.entries(REASONS)
    .map(([k, label]) => `<button type="button" data-mk-reason="${k}">${label}</button>`)
    .join('')}</div>`;
}

/** Handles a tap on a reason button anywhere on the page. */
export function wireReasonButtons(root = document) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mk-reason]');
    if (!b) return;
    const box = b.closest('[data-mk]');
    setReason(box.dataset.mk, b.dataset.mkReason);
    box.innerHTML = `<span>Noted: ${REASONS[b.dataset.mkReason]}. It goes into your mistake log.</span>`;
  });
}
