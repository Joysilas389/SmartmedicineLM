/*
 * Exam mode logic (no DOM): build a timed block from a tutor session's questions, shuffle,
 * score, and summarise. Questions use the recall-question shape:
 *   { stem, options: [{ id, text, correct, why, flip }], answer: { id, text, why }, topic?, src? }
 */

export const SECONDS_PER_QUESTION = 90;

/** A seeded shuffle (Fisher–Yates with a small LCG), so a block can be rebuilt the same way. */
export function shuffle(list, seed = Date.now()) {
  const a = [...list];
  let x = seed % 2147483647 || 1;
  const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Shuffles a question's options and relabels them A, B, C… so the learner cannot answer by
 * remembering the letter; the explanations move with their options.
 */
export function relabel(q, seed) {
  const opts = shuffle(q.options, seed).map((o, i) => ({ ...o, id: 'ABCDEFGH'[i] }));
  const right = opts.find((o) => o.correct);
  return { ...q, options: opts, answer: { ...q.answer, id: right.id, text: right.text } };
}

/** The block: up to `count` questions in random order, options shuffled, with its time limit. */
export function buildBlock(questions, { count = 40, seed = Date.now() } = {}) {
  const picked = shuffle(questions, seed).slice(0, Math.max(1, count));
  const items = picked.map((q, i) => relabel(q, seed + i * 7919));
  return { items, answers: {}, flags: {}, startedAt: Date.now(), seconds: items.length * SECONDS_PER_QUESTION };
}

/** Score and per-question results. */
export function scoreBlock(block) {
  const rows = block.items.map((q, i) => {
    const picked = block.answers[i] || null;
    const right = q.options.find((o) => o.correct);
    return { i, picked, right: right.id, correct: picked === right.id, flagged: Boolean(block.flags[i]), topic: q.topic || '' };
  });
  const correct = rows.filter((r) => r.correct).length;
  const answered = rows.filter((r) => r.picked).length;
  return { rows, correct, answered, total: rows.length, percent: rows.length ? Math.round((correct / rows.length) * 100) : 0 };
}

/** Topics missed, most-missed first. */
export function weakTopics(result) {
  const miss = new Map();
  for (const r of result.rows) if (!r.correct && r.topic) miss.set(r.topic, (miss.get(r.topic) || 0) + 1);
  return [...miss].sort((a, b) => b[1] - a[1]).map(([t, n]) => ({ topic: t, missed: n }));
}

/** "1:05:00" or "4:30" */
export function clock(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** Validates an AI-written new question → recall-question shape, or null. */
export function readNewQuestion(obj, topic = '') {
  if (!obj || typeof obj.stem !== 'string' || obj.stem.split(/\s+/).length < 25 || !Array.isArray(obj.options)) return null;
  const opts = obj.options.slice(0, 8).map((o, i) => ({ id: 'ABCDEFGH'[i], text: String(o?.text || '').slice(0, 200), correct: Boolean(o?.correct), why: String(o?.why || '').slice(0, 400), flip: String(o?.flip || '').slice(0, 200) }));
  if (opts.length < 4 || opts.filter((o) => o.correct).length !== 1 || opts.some((o) => !o.text)) return null;
  const right = opts.find((o) => o.correct);
  return { stem: obj.stem.trim(), options: opts, answer: { id: right.id, text: right.text, why: right.why }, topic, fresh: true };
}

/** A question as plain text for the independent answer check (options labelled). */
export function asCheckText(q) {
  return `${q.stem}\n${q.options.map((o) => `${o.id}. ${o.text}`).join('\n')}`;
}
