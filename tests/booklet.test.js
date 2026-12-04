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
  assert.match(c.system, /Continue exactly where it stopped/);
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
