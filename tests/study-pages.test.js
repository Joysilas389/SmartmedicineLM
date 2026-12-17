import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyTerms, highlight, studyPages } from '../frontend/js/study-pages.js';
import { validateFile } from '../frontend/js/ingestion.js';

const vignette = 'A 24-year-old woman presents with hematuria after a sore throat. Complement C3 is low. Which of the following is the most likely diagnosis?';

test('study pages: one card per book page, key words of the vignette highlighted', () => {
  assert.ok(keyTerms(vignette).includes('hematuria'));
  assert.ok(!keyTerms(vignette).includes('following'));
  const src = [
    { docId: 'fa', docName: 'First Aid 2025', page: 618, section: 'Nephritic syndrome', snippet: 'Poststreptococcal glomerulonephritis: hematuria 2–4 weeks after group A strep infection; low C3.' },
    { docId: 'fa', docName: 'First Aid 2025', page: 618, snippet: 'duplicate page' },
    { docId: 'fa', docName: 'First Aid 2025', page: 619, snippet: 'IgA nephropathy: hematuria days after URI.' },
    { docName: 'no id', page: 1, snippet: 'skipped' },
  ];
  const pages = studyPages(src, vignette);
  assert.deepEqual(pages.map((p) => p.page), [618, 619]);
  assert.match(pages[0].html, /<mark>hematuria<\/mark>/);
  assert.equal(pages[0].find, 'hematuria');
  assert.equal(highlight('<b>x</b>', []), '&lt;b&gt;x&lt;/b&gt;');
});

test('large review books are accepted (kept on the device)', () => {
  const big = { name: 'First Aid.pdf', type: 'application/pdf', size: 320 * 1024 * 1024 };
  assert.equal(validateFile(big).ok, true);
  assert.match(validateFile({ ...big, size: 1100 * 1024 * 1024 }).error, /1 GB/);
});

test('vignette retrieval: words the library never uses do not block a matching page', async () => {
  const { distinctiveCoverage } = await import('../frontend/js/retrieval-pure.js');
  const df = { interferon: 3, gamma: 9, mycobacterial: 4, lymphocytes: 20, volunteer: 0, checkup: 0, incubated: 0, levothyroxine: 2 };
  const page = new Set(['interferon', 'gamma', 'mycobacterial', 'lymphocytes']);
  const terms = ['volunteer', 'checkup', 'incubated', 'interferon', 'gamma', 'mycobacterial', 'lymphocytes', 'levothyroxine'];
  const cov = distinctiveCoverage(terms, (t) => page.has(t), (t) => df[t] || 0, 3000);
  assert.ok(cov > 0.6, `coverage ${cov}`);
});

test('a pasted vignette is routed to the case breakdown even when it says "review of systems"', async () => {
  const { detectIntent } = await import('../ai/teacher/controller.js');
  const stem = 'A 58-year-old woman comes to the office for a health checkup. She has hypothyroidism. Review of systems is negative. Her white blood cells are incubated with mycobacterial antigens and a large amount of interferon-gamma is detected. Which of the following cell types is most directly responsible? A. B lymphocytes B. Monocytes C. Neutrophils D. T lymphocytes';
  assert.equal(detectIntent(stem), 'vignette');
  assert.equal(detectIntent('Give me a quick review of nephritic syndrome'), 'review');
});

test('a vignette overrides a selected general mode such as Review', async () => {
  const { resolveMode } = await import('../ai/teacher/controller.js');
  const stem = 'A 30-year-old man presents with fever and a new murmur. Blood cultures grow gram-positive cocci. Which of the following is the most likely organism? A. X B. Y C. Z';
  assert.equal(resolveMode({ mode: 'review' }, stem), 'vignette');
  assert.equal(resolveMode({ mode: 'recall' }, stem), 'recall');
});

test('pasted vignettes are recognised even with copied special hyphens and spaces', async () => {
  const { resolveMode } = await import('../ai/teacher/controller.js');
  const q = 'A 58\u2011year\u2011old woman comes to the office for a health checkup.\u00a0She takes levothyroxine and feels well. Her white blood cells are incubated with mycobacterial antigens and interferon-gamma is detected. Which of the following cell types is most directly responsible?';
  assert.equal(resolveMode({ mode: 'review' }, q), 'vignette');
});

test('a turn that needs the web goes first to a provider that can search', async () => {
  const { withChain } = await import('../ai/providers/index.js');
  const used = [];
  const mk = (id, web) => ({ id, name: id, supportsWeb: web, async stream(a) { used.push(`${id}:${a.web}`); return new ReadableStream({ start(c) { c.enqueue('x'); c.close(); } }); } });
  const chain = withChain([mk('deepseek', false), mk('anthropic', true)], { onResult: () => {} });
  assert.equal(chain.supportsWeb, true);
  await chain.stream({ web: true, messages: [] });
  assert.deepEqual(used, ['anthropic:true']);
  used.length = 0;
  await chain.stream({ web: false, messages: [] });
  assert.deepEqual(used, ['deepseek:false']);
});

test('First Aid Greek letters are searchable words; every teaching answer names its concept', async () => {
  const { tokenize } = await import('../frontend/js/retrieval.js');
  assert.ok(tokenize('Interferon-γ release assay').includes(tokenize('gamma')[0]));
  const { buildTeachingRequest } = await import('../ai/teacher/controller.js');
  const q = 'A 58-year-old woman comes to the office. Her white blood cells are incubated with mycobacterial antigens and a large amount of interferon-gamma is detected. Which of the following cell types is most directly responsible for this finding?';
  const t = buildTeachingRequest({ messages: [{ role: 'user', content: q }], controls: { mode: 'auto' } });
  assert.equal(t.mode, 'vignette');
  assert.match(JSON.stringify(t), /Knowledge graph block/);
});

test('printed page numbers: PDF page 279 is First Aid page 257', async () => {
  const { inferPageOffset, printedPage } = await import('../frontend/js/page-labels.js');
  const pages = [];
  for (let p = 30; p < 80; p++) pages.push({ page: p, text: `PUBLIC HEALTH SCIENCES SECTION II ${p - 22} Some text with 3 drugs and 10 mg` });
  pages.push({ page: 1, text: 'Cover' });
  const off = inferPageOffset(pages);
  assert.equal(off, 22);
  assert.equal(printedPage({ pageOffset: off }, 279), 257);
  assert.equal(printedPage({}, 12), 12);
  assert.equal(inferPageOffset([{ page: 5, text: 'no numbers here' }]), 0);
});

test('tested here: book quotes parsed, phrase found in messy page text, best sentence chosen', async () => {
  const { findPhrase, bookQuotes, bestSentence } = await import('../frontend/js/tested-notes.js');
  const answer = 'Text.\n> 📖 **Your book, USMLE First Aid Step 1 2026 p. 180:** "Interferon-γ release assay (IGRA) — fewer false positives from BCG" [S1]\nMore.';
  assert.deepEqual(bookQuotes(answer), [{ book: 'USMLE First Aid Step 1 2026', page: 180, phrase: 'Interferon-γ release assay (IGRA) — fewer false positives from BCG' }]);
  const layer = 'TB tests  Interferon-γ   release assay (IGRA) —\nfewer false positives from BCG vaccination.';
  const at = findPhrase(layer, 'Interferon-γ release assay (IGRA) — fewer false positives from BCG');
  assert.ok(at && layer.slice(at.start, at.end).startsWith('Interferon-γ'));
  assert.equal(findPhrase(layer, 'not on this page at all'), null);
  assert.match(bestSentence('Renal stuff here today. IGRA measures interferon-gamma from sensitized T cells. Other.', ['interferon', 'gamma', 'sensitized']), /IGRA measures/);
});

test('a highlighted clue never shows the template word "clue:"', async () => {
  const { parseHighlightContent } = await import('../frontend/js/booklet-pure.js');
  assert.deepEqual(parseHighlightContent('clue:feels well, negative review of systems'), { text: 'feels well, negative review of systems', note: '' });
});

import { clueKindFromNote, cleanNote } from '../frontend/js/booklet-pure.js';
test('clue colour comes from the note when the model gave no prefix', () => {
  assert.equal(clueKindFromNote('daily pill → levothyroxine → incidental history, no bearing on the immune test'), 'pink');
  assert.equal(clueKindFromNote('big spike → IFN-γ from Th1 → decisive pivot'), 'green');
  assert.equal(clueKindFromNote('feels fine → asymptomatic → latent infection'), 'yellow');
  assert.equal(cleanNote('**levothyroxine replacement** → x'), 'levothyroxine replacement → x');
});

import { bestSentence as bestS } from '../frontend/js/tested-notes.js';
test('concept sentence is found through Greek letters, not figure labels', () => {
  const page = 'Vertebrae (Pott disease) Spleen Adrenal gland. PPD ⊕ if current/past infection. Interferon-γ release assay (IGRA) has fewer false positives from BCG vaccination.';
  assert.match(bestS(page, ['Interferon-gamma', 'release', 'assay', 'positive']), /^Interferon-γ release assay/);
});

import { topSentences, readBookPick } from '../frontend/js/tested-notes.js';
import { buildBookPickRequest } from '../ai/tasks/tools.js';
test('book check: candidates, strict reply validation, request shape', () => {
  const page = 'Vertebrae (Pott disease) Spleen Adrenal gland. PPD ⊕ if current/past infection (or BCG vaccination). Interferon-γ release assay (IGRA) has fewer false positives from BCG vaccination.';
  const s = topSentences(page, ['interferon-gamma', 'release', 'assay'], 3);
  assert.match(s[0], /^Interferon-γ release assay/);
  const pages = [{ label: '138', sentences: s }];
  assert.deepEqual(readBookPick({ page: 0, sentence: 0, why: 'IGRA measures IFN-γ from T cells' }, pages).sentence, 0);
  assert.equal(readBookPick({ page: 3, sentence: 0 }, pages), null);
  assert.equal(readBookPick({ page: null, sentence: null }, pages), null);
  const r = buildBookPickRequest({ stem: 'A 58-year-old woman…', concept: 'IGRA', pages });
  assert.equal(r.maxTokens, 160);
  assert.match(r.messages[0].content, /\[0\.0\] Interferon-γ release assay/);
  assert.ok(buildBookPickRequest({ stem: 'x', concept: 'y', pages: [] }).error);
});

import { webInstructions } from '../ai/teacher/web.js';
test('mechanism teaches from zero and web evidence is put in plain words', async () => {
  const P = await import('../ai/teacher/pedagogy.js');
  const all = Object.values(P).filter((v) => typeof v === 'string').join('\n') + (typeof P.VIGNETTE_BREAKDOWN === 'function' ? P.VIGNETTE_BREAKDOWN({}) : '');
  const src = (await import('node:fs')).readFileSync(new URL('../ai/teacher/pedagogy.js', import.meta.url), 'utf8');
  assert.match(src, /Assume the learner has NEVER studied this topic/);
  assert.match(src, /only after its plain meaning/);
  assert.match(webInstructions(false), /own plain words/);
  assert.ok(all.length > 0);
});

import { HIGHLIGHT_RE } from '../frontend/js/booklet-pure.js';
test('clue tags: tolerant prefixes, and a note naming the pivot wins over yellow', () => {
  assert.equal(HIGHLIGHT_RE.exec('==G: son did fine | same vaccine, younger → decisive==')[1], 'G');
  assert.equal(HIGHLIGHT_RE.exec('==green:son | x==')[1], 'green');
  assert.equal(clueKindFromNote('son got the same vaccine but stayed well → isolates age as the only difference'), 'green');
  assert.equal(clueKindFromNote('fever and cough → classic flu picture, does not explain why the vaccine failed'), 'pink');
});
