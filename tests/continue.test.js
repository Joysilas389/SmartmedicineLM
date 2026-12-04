import { test } from 'node:test';
import assert from 'node:assert/strict';
import { continuationBase, stitch } from '../frontend/js/continue-text.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';

test('the cut-off marker is removed and a half-written block is cut back to its fence', () => {
  assert.deepEqual(continuationBase('Intro text that stops mid\n\n[[SM:TRUNCATED]]'), { base: 'Intro text that stops mid', openLang: null });
  const r = continuationBase('## Mechanism\nWords.\n\n```svg\n<svg viewBox="0 0 8 8"><rect\n\n[[SM:TRUNCATED]]');
  assert.equal(r.base, '## Mechanism\nWords.');
  assert.equal(r.openLang, 'svg');
  // a closed block is kept
  assert.equal(continuationBase('a\n```chain\nA\nB\n```\nthen the text stops').base, 'a\n```chain\nA\nB\n```\nthen the text stops');
});

test('stitching joins mid-word and mid-sentence exactly', () => {
  assert.equal(stitch('The toxin cleaves desmo', 'glein-1 in the granular layer.'), 'The toxin cleaves desmoglein-1 in the granular layer.');
  assert.equal(stitch('It splits the skin', ' just under the surface.'), 'It splits the skin just under the surface.');
});

test('a repeated sentence or paragraph is not shown twice', () => {
  const base = 'Paragraph one is complete.\n\nThe blister roof is only the stratum corneum, so it';
  const cont = 'The blister roof is only the stratum corneum, so it ruptures easily.';
  assert.equal(stitch(base, cont), 'Paragraph one is complete.\n\nThe blister roof is only the stratum corneum, so it ruptures easily.');
  assert.equal(stitch('Ends with a sentence. And then a long clause here', 'And then a long clause here that continues.'), 'Ends with a sentence. And then a long clause here that continues.');
});

test('a rewritten block or new heading starts on its own paragraph', () => {
  assert.equal(stitch('## Mechanism\nWords.', '```svg\n<svg/>\n```'), '## Mechanism\nWords.\n\n```svg\n<svg/>\n```');
  assert.equal(stitch('Last line.', '\n### Therapy\nText'), 'Last line.\n\n### Therapy\nText');
  assert.equal(stitch('List:\n- one', '\n- two'), 'List:\n- one\n- two');
});

test('server: continue mode tells the model its reply is joined onto the last character', () => {
  const r = buildTeachingRequest({ messages: [{ role: 'user', content: 'Teach me X' }, { role: 'assistant', content: 'Part one…' }, { role: 'user', content: 'Continue' }], controls: { mode: 'continue' } });
  assert.equal(r.mode, 'continue');
  assert.match(r.system, /joined directly onto its last character/);
  const b = buildTeachingRequest({ messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: '## Question 1 · A' }, { role: 'user', content: 'Continue' }], controls: { mode: 'booklet', booklet: { total: 4, perBatch: 2, start: 1, end: 2 } } });
  assert.match(b.system, /joined directly onto its last character/);
});
