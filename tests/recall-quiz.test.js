import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSolvedQuestion, fromBankQuestion, gradeRecall, isDue, feedbackFor, STEPS } from '../frontend/js/recall-quiz.js';

const USER = 'A 58-year-old woman comes to the office for a health checkup prior to starting volunteer work at a hospital. She takes levothyroxine. During a laboratory test, her white blood cells are incubated with mycobacterial antigens. A large amount of interferon-gamma is detected. Which of the following cell types is most directly responsible for this finding?\n          AB lymphocytesBMonocytesCNeutrophilsDT lymphocytes';
const LESSON = `## Annotated vignette
text

> [!ANSWER]
> **D. T lymphocytes** — memory Th1 cells release interferon-gamma when they meet TB antigens again.

### First-principles mechanism
steps

### Why not the other options
- **A. B lymphocytes:** they make antibodies, not interferon-gamma; it would be the answer if the test measured antibody titers.
- **B. Monocytes:** they present antigen but do not make much interferon-gamma; would be the answer if the assay measured IL-1.
- **C. Neutrophils:** first responders that kill bacteria; it would be the answer if the stem showed pus.

### High-yield contrasts
x`;

test('a solved vignette becomes a recall question, even with glued pasted options', () => {
  const q = parseSolvedQuestion(USER, LESSON);
  assert.ok(q);
  assert.match(q.stem, /^A 58-year-old woman.*responsible for this finding\?$/);
  assert.deepEqual(q.options.map((o) => `${o.id}:${o.text}:${o.correct}`), ['A:B lymphocytes:false', 'B:Monocytes:false', 'C:Neutrophils:false', 'D:T lymphocytes:true']);
  assert.equal(q.options[0].flip, 'the test measured antibody titers');
  assert.match(q.options[0].why, /make antibodies/);
});

test('no answer callout or too few options → not a recall question', () => {
  assert.equal(parseSolvedQuestion(USER, 'just a lesson'), null);
  assert.equal(parseSolvedQuestion(USER, LESSON.replace(/- \*\*B[\s\S]*?\n- \*\*C[^\n]*/, '')), null);
});

test('schedule: right climbs the intervals, wrong comes back in minutes', () => {
  const now = 1_000_000_000;
  assert.equal(isDue(null, now - STEPS[0] + 1000, now), false);
  assert.equal(isDue(null, now - STEPS[0], now), true);
  let r = gradeRecall(null, true, now);
  assert.equal(r.due - now, STEPS[1]);
  r = gradeRecall(r, true, now);
  assert.equal(r.due - now, STEPS[2]);
  r = gradeRecall(r, false, now);
  assert.equal(r.step, 0);
  assert.ok(r.due - now <= 10 * 60_000);
});

test('feedback: praise for right; solution and when the wrong pick would be right', () => {
  const q = parseSolvedQuestion(USER, LESSON);
  const ok = feedbackFor(q, 'D');
  assert.equal(ok.correct, true);
  assert.match(ok.title, /👍/);
  const no = feedbackFor(q, 'A');
  assert.equal(no.correct, false);
  assert.match(no.lines[0], /The answer is D\. T lymphocytes/);
  assert.ok(no.lines.some((l) => /A would have been right if the test measured antibody titers/.test(l)));
});

test('bank questions and stems', () => {
  const b = fromBankQuestion({ stem: 'A boy has x. What is the cause?', options: [{ id: 'A', text: 'a', explanation: 'no' }, { id: 'B', text: 'b', correct: true, explanation: 'yes' }, { id: 'C', text: 'c' }] });
  assert.equal(b.answer.id, 'B');
});

import fs from 'node:fs';
test('simple analogies, first-timer rule and attempt-by-attempt re-explain are in the prompt', async () => {
  const P = await import('../ai/teacher/pedagogy.js');
  assert.match(P.ANALOGY, /everyday analogy/);
  assert.match(P.ANALOGY, /Never an advanced, technical/);
  assert.match(P.REEXPLAIN, /attempt 2/);
  assert.match(P.REEXPLAIN, /not done until they understand/);
  assert.match(fs.readFileSync(new URL('../ai/teacher/modules.js', import.meta.url), 'utf8'), /meeting this topic for the first time/);
});

test('plain language applies to every section, in every mode', async () => {
  const c = await import('../ai/teacher/controller.js');
  for (const t of ['continue', 'Teach me nephrotic syndrome', 'Compare X vs Y', 'What is the normal potassium?', 'A 58-year-old woman comes to the office. Which of the following is most likely? A. x B. y C. z D. w']) {
    const r = c.buildTeachingRequest({ messages: [{ role: 'user', content: 'Teach me x' }, { role: 'assistant', content: 'y' }, { role: 'user', content: t }] });
    assert.match(r.system, /PLAIN LANGUAGE IN EVERY SECTION/, t);
  }
});

test('no tables: comparisons are written as sentences', async () => {
  const c = await import('../ai/teacher/controller.js');
  for (const t of ['Compare warfarin vs heparin', 'Teach me nephrotic syndrome']) {
    const r = c.buildTeachingRequest({ messages: [{ role: 'user', content: t }] });
    assert.doesNotMatch(r.system, /comparison table|discriminator table|Markdown tables/, t);
  }
});

test('identity: an experienced professor who knows each topic to its core', async () => {
  const c = await import('../ai/teacher/controller.js');
  const r = c.buildTeachingRequest({ messages: [{ role: 'user', content: 'Teach me nephrotic syndrome' }] });
  assert.match(r.system, /medical professor with decades of teaching experience/);
  assert.match(r.system, /make the hardest idea simple without making it wrong/);
});

import { buildAnswerCheckRequest } from '../ai/tasks/tools.js';
test('answer check: sees only the question, commits to one option', () => {
  const q = 'A 58-year-old woman comes to the office for a checkup. Her white blood cells are incubated with mycobacterial antigens and a large amount of interferon-gamma is detected. Which of the following cell types is most directly responsible? AB lymphocytesBMonocytesCNeutrophilsDT lymphocytes';
  const r = buildAnswerCheckRequest({ question: q });
  assert.equal(r.messages.length, 1);
  assert.match(r.system, /Solve it yourself from the question alone/);
  assert.match(r.system, /"letter"/);
  assert.ok(buildAnswerCheckRequest({ question: 'too short' }).error);
});
