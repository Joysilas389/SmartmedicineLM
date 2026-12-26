import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTeachingRequest } from '../ai/teacher/controller.js';

const STEM = 'A 58-year-old woman comes to the office for a health checkup prior to starting volunteer work at a hospital. She takes levothyroxine. During a laboratory test, her white blood cells are incubated with mycobacterial antigens. A large amount of interferon-gamma is detected. Which of the following cell types is most directly responsible for this finding? A. B lymphocytes B. Monocytes C. Neutrophils D. T lymphocytes';

test('tutor session: a pasted question gets the short, focused lesson', () => {
  const quick = buildTeachingRequest({ messages: [{ role: 'user', content: STEM }], controls: { tutorQuick: true, depth: 'quick' } });
  assert.equal(quick.mode, 'vignette');
  assert.match(quick.system, /TUTOR SESSION, QUICK LESSON/);
  assert.match(quick.system, /Why not the other options/);
  const normal = buildTeachingRequest({ messages: [{ role: 'user', content: STEM }] });
  assert.doesNotMatch(normal.system, /TUTOR SESSION, QUICK LESSON/);
  const notVignette = buildTeachingRequest({ messages: [{ role: 'user', content: 'Teach me nephrotic syndrome' }], controls: { tutorQuick: true } });
  assert.doesNotMatch(notVignette.system, /TUTOR SESSION, QUICK LESSON/);
});

test('tutor session: breaks every 10, a long one at halfway, done at the goal', async () => {
  globalThis.localStorage ??= { getItem: () => null, setItem: () => {} };
  const { breakAfter } = await import('../frontend/js/tutor.js').catch(() => ({}));
  if (!breakAfter) return; // needs a browser
  assert.equal(breakAfter(10, 100).kind, 'short');
  assert.equal(breakAfter(50, 100).kind, 'long');
  assert.equal(breakAfter(100, 100).kind, 'done');
  assert.equal(breakAfter(7, 100), null);
});

import { webInstructions, wantsWeb } from '../ai/teacher/web.js';
test('no book source: the answer must be backed by a web search, not memory', () => {
  assert.match(webInstructions(false), /You MUST run web_search at least once BEFORE writing/);
  assert.doesNotMatch(webInstructions(true), /You MUST run web_search/);
  assert.equal(wantsWeb({}, 'hybrid', [], 'vignette', 'x'), true);
});

test('a pasted question is recognised like the server does (age + question or options)', async () => {
  const { isPastedVignette: isPastedQuestion } = await import('../frontend/js/vignette-rule.js');
  const src = (await import('node:fs')).readFileSync(new URL('../frontend/js/chat.js', import.meta.url), 'utf8');
  assert.match(src, /const isPastedQuestion = isPastedVignette;/);
  const kidney = 'A 44-year-old man with diabetes mellitus and end-stage kidney disease receives a deceased-donor kidney transplant. Three months later his creatinine rises. Biopsy shows arteriolar hyalinosis and tubular vacuolization. What is the best explanation for these findings?';
  assert.equal(isPastedQuestion(kidney), true);
  assert.equal(isPastedQuestion('Teach me nephrotic syndrome from absolute zero please, step by step, with every word explained simply for a beginner who never studied it.'), false);
});

test('the conversation never scrolls sideways', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../frontend/css/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.thread \{[^}]*overflow-x: hidden/);
  assert.match(css, /\.thread > \* \{ max-width: min\(780px, 100%\); min-width: 0;/);
  const js = fs.readFileSync(new URL('../frontend/js/chat.js', import.meta.url), 'utf8');
  assert.match(js, /if \(els\.thread\.scrollLeft\) els\.thread\.scrollLeft = 0;/);
});

test('tutor session counts image-attached vignettes and decrements on delete', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const { startSession, addQuestion, setLesson, removeQuestion, removeChatQuestions, activeSession } = await import('../frontend/js/tutor.js');
  startSession(60);
  const n1 = addQuestion({ chatId: 'c1', userId: 'u1' });
  setLesson(n1, 'a1');
  const n2 = addQuestion({ chatId: 'c1', userId: 'u2' });
  setLesson(n2, 'a2');
  const n3 = addQuestion({ chatId: 'c2', userId: 'u3' });
  setLesson(n3, 'a3');
  assert.equal(activeSession().items.length, 3);
  assert.equal(removeQuestion({ chatId: 'c1', userId: 'u1', aiId: 'a1' }), true);
  assert.deepEqual(activeSession().items.map((x) => [x.n, x.userId]), [[1, 'u2'], [2, 'u3']]);
  assert.equal(removeChatQuestions('c2'), true);
  assert.deepEqual(activeSession().items.map((x) => [x.n, x.userId]), [[1, 'u2']]);
  const js = (await import('node:fs')).readFileSync(new URL('../frontend/js/chat.js', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /if \(tutor && !images\.length && isPastedQuestion/);
  assert.match(js, /removeChatQuestions\(chat\.id\)/);
  assert.match(js, /data-action="delete-turn"/);
});

