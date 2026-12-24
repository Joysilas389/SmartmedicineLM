import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBlock, scoreBlock, weakTopics, clock, relabel, readNewQuestion, SECONDS_PER_QUESTION } from '../frontend/js/exam-pure.js';
import { buildExamQuestionRequest } from '../ai/tasks/tools.js';

const q = (topic, right = 'D') => ({ stem: 'stem', topic, options: ['A', 'B', 'C', 'D'].map((id) => ({ id, text: `opt ${id}`, correct: id === right, why: `why ${id}`, flip: '' })), answer: { id: right, text: `opt ${right}`, why: '' } });

test('relabel shuffles options but keeps the right answer and its explanation', () => {
  const r = relabel(q('IGRA'), 12345);
  const right = r.options.find((o) => o.correct);
  assert.equal(right.text, 'opt D');
  assert.equal(right.why, 'why D');
  assert.equal(r.answer.id, right.id);
  assert.deepEqual(r.options.map((o) => o.id), ['A', 'B', 'C', 'D']);
});

test('block: count, time limit at 90 s per question, scoring and weak topics', () => {
  const b = buildBlock([q('IGRA'), q('Nephrotic'), q('Warfarin')], { count: 2, seed: 7 });
  assert.equal(b.items.length, 2);
  assert.equal(b.seconds, 2 * SECONDS_PER_QUESTION);
  b.answers[0] = b.items[0].answer.id;
  b.answers[1] = b.items[1].options.find((o) => !o.correct).id;
  const s = scoreBlock(b);
  assert.equal(s.correct, 1);
  assert.equal(s.percent, 50);
  assert.equal(weakTopics(s)[0].topic, b.items[1].topic);
  assert.equal(clock(3600), '1:00:00');
  assert.equal(clock(95), '1:35');
});

test('new AI question is validated (one correct, at least 4 options, real stem)', () => {
  const stem = 'A 34-year-old man has a positive interferon-gamma release assay before starting work as a nurse. He received BCG as a child. His chest x-ray is normal and he has no symptoms. Which cell releases the measured substance?';
  const ok = readNewQuestion({ stem, options: [{ text: 'CD4 T cells', correct: true, why: 'Th1' }, { text: 'B cells' }, { text: 'Neutrophils' }, { text: 'NK cells' }, { text: 'Mast cells' }] }, 'IGRA');
  assert.equal(ok.answer.id, 'A');
  assert.equal(readNewQuestion({ stem, options: [{ text: 'x', correct: true }, { text: 'y', correct: true }, { text: 'z' }, { text: 'w' }] }), null);
  assert.equal(readNewQuestion({ stem: 'too short', options: [] }), null);
  assert.ok(buildExamQuestionRequest({ concept: 'IGRA', original: stem }).messages[0].content.includes('do not copy'));
  assert.ok(buildExamQuestionRequest({}).error);
});
