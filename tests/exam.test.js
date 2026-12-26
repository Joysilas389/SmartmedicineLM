import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildBlock, scoreBlock, answerChanges, LAB_VALUES, weakTopics, clock, relabel, readNewQuestion, SECONDS_PER_QUESTION } from '../frontend/js/exam-pure.js';
import { gradeRecall } from '../frontend/js/recall-quiz.js';
import { buildExamQuestionRequest } from '../ai/tasks/tools.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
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

test('UWorld Exam polish, exam-date recall compression, phone Pin-test occlusion, and BOTTOMLINE one-liner', () => {
  // Answer-change tracker (Right->Wrong, Wrong->Right, Wrong->Wrong)
  const b = buildBlock([q('A'), q('B'), q('C')], { count: 3, seed: 42 });
  const r0 = b.items[0].answer.id;
  const w0 = b.items[0].options.find((o) => !o.correct).id;
  const r1 = b.items[1].answer.id;
  const w1 = b.items[1].options.find((o) => !o.correct).id;
  const [w2a, w2b] = b.items[2].options.filter((o) => !o.correct).map((o) => o.id);
  b.firstAnswers = { 0: r0, 1: w1, 2: w2a };
  b.answers = { 0: w0, 1: r1, 2: w2b };
  const ch = answerChanges(b);
  assert.deepEqual(ch, { rightToWrong: 1, wrongToRight: 1, wrongToWrong: 1, totalChanged: 3 });

  // Searchable LAB_VALUES includes core NBME/CRE panels
  assert.ok(LAB_VALUES.length >= 25);
  assert.ok(LAB_VALUES.some((l) => /Potassium/i.test(l.name)));
  assert.ok(LAB_VALUES.some((l) => /Arterial pH/i.test(l.name)));
  assert.ok(LAB_VALUES.some((l) => /CSF Glucose/i.test(l.name)));

  // Exam-date compression caps recall interval so cards resurface before exam day
  const now = new Date('2026-12-26T00:00:00').getTime();
  const normalDue = gradeRecall({ step: 3, right: 3, wrong: 0 }, true, now);
  const compressedDue = gradeRecall({ step: 3, right: 3, wrong: 0 }, true, now, { examDate: '2027-01-05' });
  assert.ok(compressedDue.due < normalDue.due, 'upcoming examDate should compress long recall intervals');
  assert.ok(compressedDue.due < new Date('2027-01-05T00:00:00').getTime(), 'compressed due date must fall before exam day');

  // BOTTOMLINE callout wired in prompts, renderer, and styles; phone Pin-test wired for .sm-legend
  assert.match(read('ai/teacher/modules.js'), /\[!BOTTOMLINE\]/);
  assert.match(read('ai/teacher/pedagogy.js'), /\[!BOTTOMLINE\]/);
  assert.match(read('frontend/js/render.js'), /BOTTOMLINE:\s*\{/);
  assert.match(read('frontend/js/render.js'), /\.sm-legend li/);
  assert.match(read('frontend/js/pages.js'), /todaySetExamDate/);
  assert.match(read('frontend/css/app.css'), /\.callout-bottomline/);
});

test('Takeaway card extractor & pull-based Prove-it / Share-card wiring', async () => {
  const { extractTakeawayData } = await import('../frontend/js/takeaway-card.js');
  const md = `## Peripheral T-Cell Tolerance (Abatacept)
\`\`\`chain
CTLA4-Ig binds CD80/86 :: outcompetes CD28
Signal 2 blocked :: signal 1 alone
Autoreactive T cell → anergy
↓ IL-2 and ↓ CRP
\`\`\`
> [!BOTTOMLINE]
> Blocking CD28–CD80/86 with **CTLA4-Ig** leaves signal 1 alone, causing peripheral T-cell **anergy** and falling IL-2.`;
  const d = extractTakeawayData(md, 'Fallback');
  assert.equal(d.title, 'Peripheral T-Cell Tolerance (Abatacept)');
  assert.match(d.bottomLine, /CTLA4-Ig.*anergy/);
  assert.equal(d.chain.length, 4);
  assert.equal(d.chain[0], 'CTLA4-Ig binds CD80/86');

  const chatSrc = read('frontend/js/chat.js');
  assert.match(chatSrc, /data-action="prove-it"/);
  assert.match(chatSrc, /data-action="share-card"/);
  assert.match(chatSrc, /shareTakeawayCard/);
});


