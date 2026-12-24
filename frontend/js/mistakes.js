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

/** Saves why the learner missed it. */
export function setReason(id, reason) {
  if (!REASONS[reason]) return;
  const list = read();
  const e = list.find((x) => x.id === id);
  if (e) {
    e.reason = reason;
    write(list);
  }
}

export function allMistakes() {
  return read();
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
