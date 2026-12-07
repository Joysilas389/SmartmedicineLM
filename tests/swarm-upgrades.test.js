import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyPinLabels } from '../frontend/js/svg-layout.js';
import { bookletStaticInstructions, BOOKLET_DEFAULTS } from '../ai/teacher/booklet.js';
import { PROMPT_LIBRARY, suggestPrompts, firstPlaceholder } from '../frontend/js/prompt-coach.js';

// Minimal browser globals so UI modules that wire top-level listeners can be imported in Node tests.
if (!globalThis.document) {
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    documentElement: { getAttribute: () => 'light', setAttribute() {}, classList: { add() {}, remove() {}, toggle() {} } },
  };
}
if (!globalThis.window) globalThis.window = globalThis;
if (globalThis.innerWidth == null) globalThis.innerWidth = 1024;
if (globalThis.innerHeight == null) globalThis.innerHeight = 768;
if (!globalThis.addEventListener) globalThis.addEventListener = () => {};
if (!globalThis.removeEventListener) globalThis.removeEventListener = () => {};
if (!globalThis.location) globalThis.location = { protocol: 'https:', hostname: 'smartmedicinelm.vercel.app', origin: 'https://smartmedicinelm.vercel.app', hash: '', href: 'https://smartmedicinelm.vercel.app/' };
if (!globalThis.localStorage) {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
}
if (!globalThis.matchMedia) globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

const { PLATE_STEPS, PLATE_PINS } = await import('../frontend/js/landing.js');
const { DETECTIVE_CASES, STAGE_META } = await import('../frontend/js/clue-detective.js');
const { BLITZ_BANK, BLITZ_SYSTEMS } = await import('../frontend/js/rapid-blitz.js');

test('classifyPinLabels keeps title/headers visible and masks anatomical labels', () => {
  const bounds = { x: 0, y: 0, w: 800, h: 700 };
  const items = [
    { text: 'Glomerular Filtration Mechanism', fontSize: 30, bold: true, hasLeader: false, box: { x: 120, y: 18, w: 400, h: 34 } },
    { text: 'Panel 1: Normal Physiology', fontSize: 20, bold: true, hasLeader: false, box: { x: 30, y: 95, w: 220, h: 24 } },
    { text: 'Afferent arteriole', fontSize: 16, bold: false, hasLeader: true, box: { x: 40, y: 180, w: 120, h: 18 } },
    { text: 'Podocyte foot processes', fontSize: 16, bold: false, hasLeader: true, box: { x: 540, y: 240, w: 160, h: 18 } },
    { text: 'Efferent arteriole', fontSize: 16, bold: false, hasLeader: false, box: { x: 560, y: 310, w: 130, h: 18 } },
    { text: '+', fontSize: 16, bold: false, hasLeader: false, box: { x: 300, y: 200, w: 10, h: 16 } },
  ];
  const masked = classifyPinLabels(items, bounds);
  assert.deepEqual(masked, [false, false, true, true, true, false]);
});

test('booklet illustration prompts include museum-grade shading and pin-dot art direction', () => {
  const sketch = bookletStaticInstructions({ style: 'sketch', options: BOOKLET_DEFAULTS });
  const netter = bookletStaticInstructions({ style: 'netter', options: BOOKLET_DEFAULTS });
  assert.match(sketch, /gradient|shading/i);
  assert.match(netter, /gradient|shading/i);
  assert.match(sketch, /data-for/);
  assert.match(netter, /data-for/);
});

test('PROMPT_LIBRARY templates are well-formed and cover high-yield USMLE workflows', () => {
  assert.ok(PROMPT_LIBRARY.length >= 5);
  const allItems = PROMPT_LIBRARY.flatMap((g) => g.items);
  assert.ok(allItems.length >= 20);
  for (const [label, template] of allItems) {
    assert.ok(typeof label === 'string' && label.length > 2);
    assert.ok(typeof template === 'string' && template.length > 20);
    assert.ok(firstPlaceholder(template), `Expected [placeholder] in "${label}"`);
  }
  const s = suggestPrompts('Heart failure', { exam: 'step2ck' }, 5);
  assert.ok(s.length >= 3);
});

test('landing interactive glomerular mechanism plate has 3 steps and 6 pins', () => {
  assert.equal(PLATE_STEPS.length, 3);
  assert.equal(PLATE_PINS.length, 6);
  for (const st of PLATE_STEPS) {
    assert.ok(st.id && st.pill && st.title && st.summary && Array.isArray(st.metrics) && st.metrics.length === 4);
  }
  for (const p of PLATE_PINS) {
    assert.ok(Number.isInteger(p.n) && p.name && p.short && p.pearl);
  }
});

test('Clinical Detective bank has 12+ valid 5-clue Bayesian USMLE cases', () => {
  assert.equal(STAGE_META.length, 5);
  assert.ok(DETECTIVE_CASES.length >= 12);
  const ids = new Set();
  for (const c of DETECTIVE_CASES) {
    assert.ok(!ids.has(c.id), `duplicate case id ${c.id}`);
    ids.add(c.id);
    assert.equal(c.clues.length, 5, `${c.id} must have 5 clues`);
    assert.ok(c.differentials.length >= 4 && c.differentials.length <= 5, `${c.id} differentials`);
    assert.ok(c.answer >= 0 && c.answer < c.differentials.length, `${c.id} valid answer index`);
    for (const d of c.differentials) {
      assert.ok(d.name && Array.isArray(d.curve) && d.curve.length === 5, `${c.id} differential curve`);
    }
    assert.ok(c.mechanism && c.pearl, `${c.id} mechanism & pearl`);
  }
});

test('Rapid Blitz bank has 45+ valid 4-option high-yield USMLE discriminators', () => {
  assert.ok(BLITZ_SYSTEMS.length >= 6);
  assert.ok(BLITZ_BANK.length >= 45);
  const ids = new Set();
  for (const item of BLITZ_BANK) {
    assert.ok(!ids.has(item.id), `duplicate blitz id ${item.id}`);
    ids.add(item.id);
    assert.ok(item.system && item.prompt && item.why);
    assert.equal(item.choices.length, 4, `${item.id} must have 4 choices`);
    assert.ok(Number.isInteger(item.answer) && item.answer >= 0 && item.answer < 4, `${item.id} valid answer`);
  }
});

test('all new and updated frontend modules have zero inline onclick= handlers and valid Pin Test controls', () => {
  const renderSrc = fs.readFileSync('frontend/js/render.js', 'utf8');
  assert.match(renderSrc, /data-illust="pin-test"/);
  assert.match(renderSrc, /data-illust="download"/);
  assert.match(renderSrc, /classifyPinLabels/);
  const pagesSrc = fs.readFileSync('frontend/js/pages.js', 'utf8');
  assert.match(pagesSrc, /detective/);
  assert.match(pagesSrc, /blitz/);
  for (const f of ['frontend/js/render.js', 'frontend/js/landing.js', 'frontend/js/clue-detective.js', 'frontend/js/rapid-blitz.js', 'frontend/js/pages.js']) {
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /\bonclick\s*=/i, `${f} must not use inline onclick=`);
  }
});
