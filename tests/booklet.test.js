import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { prepareBooklet } from '../ai/teacher/booklet.js';
import { extractSvg, namespaceSvgIds, isExternalRef, parseRecall, questionHeadings, questionsDone, nextRange, HIGHLIGHT_RE } from '../frontend/js/booklet-pure.js';

const ask = (content, controls) => buildTeachingRequest({ messages: [{ role: 'user', content }], controls: { mode: 'booklet', ...controls } });

test('illustrated notes: one page for whatever the learner sent, with the page structure and no Mermaid/flashcards', () => {
  const r = ask('Bullous impetigo');
  assert.equal(r.mode, 'booklet');
  assert.match(r.system, /Write ONE page \(Question 1\)/);
  assert.match(r.system, /fenced block with the language "svg"/);
  assert.match(r.system, /\[!MARGIN\]/);
  assert.match(r.system, /language "recall"/);
  assert.match(r.system, /desmoglein-1/, 'accuracy checklist included');
  assert.doesNotMatch(r.system, /flowchart TD/, 'no Mermaid instructions');
  assert.doesNotMatch(r.system, /language "flashcards": 6–8 cards/, 'no flashcards block');
  assert.ok(r.maxTokens >= 6000 && r.maxTokens <= 9000);
});

test('booklet batches: range clamped to the batch size and total, titles already written passed on', () => {
  const r = ask('Next', { booklet: { topic: 'Microbiology', total: 10, perBatch: 3, start: 4, end: 9, covered: ['Question 1 · Impetigo'] } });
  assert.equal(r.booklet.end, 6);
  assert.match(r.system, /write questions 4 to 6 only/);
  assert.match(r.system, /- Question 1 · Impetigo/);
  assert.ok(r.maxTokens <= 24000);
  assert.equal(prepareBooklet({ total: 999, perBatch: 9, start: -3 }).total, 150);
  assert.equal(prepareBooklet({ total: 5, perBatch: 9 }).perBatch, 3);
  assert.doesNotMatch(prepareBooklet({ topic: 'x"\n<script>' }).topic, /[<>"\n]/);
});

test('options switch parts off; continue keeps the booklet format', () => {
  const r = ask('Malaria', { booklet: { total: 1, options: { illustrate: false, handwritten: false, spellOut: false, noTables: false, audit: false } } });
  assert.doesNotMatch(r.system, /language "svg"/);
  assert.doesNotMatch(r.system, /\[!MARGIN\]/);
  assert.doesNotMatch(r.system, /NO ABBREVIATIONS/);
  const c = ask('Continue', { booklet: { total: 4, perBatch: 2, start: 3, end: 4 } });
  assert.match(c.system, /joined directly onto its last character/);
  assert.equal(c.mode, 'booklet');
});

test('an image turn in booklet mode falls back to the image teacher', () => {
  const r = buildTeachingRequest({ messages: [{ role: 'user', content: 'what is this', images: [{ mediaType: 'image/png', data: 'iVBORw0KGgo=' }] }], controls: { mode: 'booklet' } });
  assert.notEqual(r.mode, 'booklet');
});

test('svg helpers: extraction, id namespacing, external references', () => {
  const src = '<?xml version="1.0"?>\nHere:\n<svg viewBox="0 0 10 10"><defs><linearGradient id="g1"/></defs><rect fill="url(#g1)"/><use href="#g1"/></svg>\ntrailing';
  const svg = extractSvg(src);
  assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'));
  const ns = namespaceSvgIds(svg, 'p');
  assert.match(ns, /id="p-g1"/);
  assert.match(ns, /url\(#p-g1\)/);
  assert.match(ns, /href="#p-g1"/);
  assert.equal(isExternalRef('url(#p-g1)'), false);
  assert.equal(isExternalRef('url(https://evil.example/x.svg#a)'), true);
  assert.equal(isExternalRef('javascript:alert(1)'), true);
  assert.equal(extractSvg('no drawing here'), '');
});

test('recall, headings, progress and highlights', () => {
  const cards = parseRecall('Q: Why do blisters form?\nA: Exfoliative toxin cleaves desmoglein-1.\nQ: How does it spread?\nA: Contact.\nQ: What happens if the toxin enters blood?\nA: Scalded skin syndrome.');
  assert.equal(cards.length, 3);
  assert.equal(cards[0].a, 'Exfoliative toxin cleaves desmoglein-1.');
  const text = '## Question 3 · Bullous impetigo · Staphylococcus aureus\n...\n## Question 4 · Erysipelas · Streptococcus pyogenes';
  assert.deepEqual(questionHeadings(text).map((h) => h.n), [3, 4]);
  assert.equal(questionHeadings(text)[0].title, 'Question 3 · Bullous impetigo · Staphylococcus aureus');
  assert.equal(questionsDone(['## Question 1 · a\n## Question 2 · b', text]), 4);
  assert.deepEqual(nextRange(10, 4, 3), { start: 5, end: 7 });
  assert.deepEqual(nextRange(10, 9, 3), { start: 10, end: 10 });
  assert.equal(nextRange(10, 10, 3), null);
  assert.deepEqual(HIGHLIGHT_RE.exec('==g:honey-coloured crusts== rest').slice(1, 3), ['g', 'honey-coloured crusts']);
  assert.equal(HIGHLIGHT_RE.exec('==fever== x')[1], undefined);
  assert.equal(HIGHLIGHT_RE.exec('a == b'), null);
});

import { resolveCollisions, clampShift, fitScale, overlaps } from '../frontend/js/svg-layout.js';
import { bookletInstructions as bi2, prepareBooklet as pb2 } from '../ai/teacher/booklet.js';

test('label repair: colliding labels are moved apart, fixed ones stay, everything stays on the canvas', () => {
  const bounds = { x: 0, y: 0, w: 800, h: 560 };
  const items = [
    { x: 100, y: 180, w: 200, h: 26, movable: true },
    { x: 120, y: 190, w: 200, h: 26, movable: true },
    { x: 130, y: 200, w: 180, h: 26, movable: true },
    { x: 110, y: 230, w: 120, h: 30, movable: false },
  ];
  const shifts = resolveCollisions(items, bounds, 3);
  const placed = items.map((it, i) => ({ ...it, y: it.y + shifts[i] }));
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.equal(overlaps(placed[i], placed[j]), false, `${i} and ${j} overlap`);
  assert.equal(shifts[3], 0, 'fixed text is not moved');
  assert.ok(placed.every((p) => p.y >= 0 && p.y + p.h <= 560));
  // at the bottom edge a label moves up instead of off the canvas
  const s2 = resolveCollisions([{ x: 0, y: 520, w: 100, h: 30, movable: false }, { x: 10, y: 525, w: 100, h: 30, movable: true }], bounds, 3);
  assert.ok(s2[1] < 0);
});

test('label repair: clamping and box fitting', () => {
  assert.deepEqual(clampShift({ x: 760, y: 10, w: 120, h: 20 }, { x: 0, y: 0, w: 800, h: 560 }), { dx: -84, dy: 0 });
  assert.equal(fitScale(100, 200), 1);
  assert.ok(Math.abs(fitScale(200, 180) - 164 / 200) < 1e-9);
  assert.equal(fitScale(1000, 100), 0.6);
});

test('drawing rules include the panel layout recipe', () => {
  const t = bi2(pb2({ total: 1 }));
  assert.match(t, /PANELS/);
  assert.match(t, /0\.5 × font-size × number of characters/);
});

test('drawing rules demand real anatomy and forbid metaphor objects', () => {
  const t = bi2(pb2({ total: 1, style: 'sketch' }));
  assert.match(t, /REALISM \(non-negotiable\)/);
  assert.match(t, /no scissors/);
  assert.match(t, /Histology: real tissue architecture/);
  assert.match(t, /Embryology: the correct stage/);
});
