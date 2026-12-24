import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
const { logMistake, setReason, weakTopicsOverTime, reasonMix } = await import('../frontend/js/mistakes.js');
const { buildTeachingRequest } = await import('../ai/teacher/controller.js');
const { asCheckText } = await import('../frontend/js/exam-pure.js');

test('mistake log: misses across days, reasons, weak topics with recent misses first', () => {
  const now = Date.now();
  const a = logMistake({ topic: 'IGRA', source: 'recall' });
  setReason(a, 'trap');
  logMistake({ topic: 'IGRA', source: 'exam' });
  const c = logMistake({ topic: 'Nephrotic syndrome', source: 'exam' });
  setReason(c, 'gap');
  const weak = weakTopicsOverTime(undefined, { now });
  assert.equal(weak[0].topic, 'IGRA');
  assert.equal(weak[0].misses, 2);
  assert.equal(weak[0].reason, 'trap');
  const mix = reasonMix();
  assert.equal(mix.trap, 1);
  assert.equal(mix.gap, 1);
  assert.equal(mix.unknown, 1);
  assert.deepEqual(weakTopicsOverTime(undefined, { now: now + 40 * 86_400_000 }), []);
});

test('Guide me: one step at a time, never the answer up front', () => {
  const r = buildTeachingRequest({ messages: [{ role: 'user', content: 'A 58-year-old woman has a positive test. Which of the following cells? A. B cells B. T cells' }, { role: 'assistant', content: 'lesson' }, { role: 'user', content: 'Guide me through this question step by step. Ask me one question at a time.' }] });
  assert.equal(r.mode, 'guide');
  assert.match(r.system, /Each reply covers ONE step only/);
  assert.match(r.system, /Never reveal the answer/);
});

test('an AI-written exam question is checked blind as plain text with lettered options', () => {
  const t = asCheckText({ stem: 'Stem?', options: [{ id: 'A', text: 'x' }, { id: 'B', text: 'y' }] });
  assert.equal(t, 'Stem?\nA. x\nB. y');
});

test('mistake reasons and learner-model error types map onto each other', async () => {
  const { REASON_ERROR, reasonForError } = await import('../frontend/js/mistakes.js');
  const { ERROR_TYPES } = await import('../frontend/js/learner-model.js');
  for (const t of Object.values(REASON_ERROR)) assert.ok(ERROR_TYPES[t], t);
  for (const t of Object.keys(ERROR_TYPES)) assert.ok(reasonForError(t), t);
});

test('browser and server use the very same pasted-question rule', async () => {
  const { isPastedVignette } = await import('../ai/teacher/controller.js');
  const shared = await import('../frontend/js/vignette-rule.js');
  assert.equal(isPastedVignette, shared.isPastedVignette);
});
