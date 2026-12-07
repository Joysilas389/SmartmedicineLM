import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHAT_TOPICS, classifyChatTopic, topicIcon } from '../frontend/js/chat-classifier.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { SVG_PURIFY, VALID_MOTIONS, normalizeMotion } from '../frontend/js/booklet-pure.js';

// Minimal DOM stubs for importing browser modules in Node tests.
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

const { MOTION_SCENES, MOTION_SPEEDS } = await import('../frontend/js/motion-lab.js');

test('classifyChatTopic accurately classifies key USMLE questions and respects subjectLocked', () => {
  assert.ok(CHAT_TOPICS.length >= 14);
  assert.equal(
    classifyChatTopic({
      title: 'Help with this question',
      messages: [
        {
          role: 'user',
          content:
            'A research scientist is comparing surface antigens X and Y from 2 different viruses. He obtains antibodies against antigen X, attaches them to assay plates, adds fixed radiolabeled X antigen and increasing concentrations of unlabeled Y antigen, washes unbound antigens, and plots measured radioactivity.',
        },
      ],
    }),
    'Immunology',
  );
  assert.equal(classifyChatTopic({ title: 'DKA and Kussmaul breathing in type 1 diabetes' }), 'Endocrine');
  assert.equal(classifyChatTopic({ title: 'Atrial fibrillation ECG irregularly irregular rhythm' }), 'Cardiovascular');
  assert.equal(classifyChatTopic({ title: 'Glomerular filtration rate ACEi vs NSAID afferent efferent' }), 'Renal');
  assert.equal(classifyChatTopic({ title: 'Michaelis-Menten Km Vmax competitive inhibitor Lineweaver-Burk' }), 'Biochemistry & Genetics');

  // Respect manual user override when subjectLocked is true
  assert.equal(
    classifyChatTopic({
      title: 'Atrial fibrillation ECG',
      existingSubject: 'Pharmacology & Toxicology',
      subjectLocked: true,
    }),
    'Pharmacology & Toxicology',
  );
  assert.ok(topicIcon('Immunology').startsWith('bi-'));
});

test('MOTION_SCENES ships 6 interactive visual scenes with speed regulator and color-coded Moving vs Static legends', () => {
  assert.equal(MOTION_SCENES.length, 6);
  assert.ok(Array.isArray(MOTION_SPEEDS) && MOTION_SPEEDS.length >= 5, 'must ship speed regulator presets');
  assert.deepEqual(MOTION_SPEEDS.map((s) => s.value), [0.25, 0.5, 1, 1.5, 2]);
  const ids = MOTION_SCENES.map((s) => s.id);
  assert.ok(ids.some((id) => /binding|ria|antigen|immuno/i.test(id)), 'must include competitive binding assay scene');
  assert.ok(ids.includes('starling-perfusion'), 'must include capillary blood flow & interstitial space scene');
  assert.ok(ids.includes('ion-drug-cell'), 'must include cellular drug targets & labelled electrolytes scene');
  for (const s of MOTION_SCENES) {
    assert.ok(s.id && s.title && s.discipline && s.plainEnglish && s.usmleTakeaway, `${s.id} required metadata`);
    assert.ok(Array.isArray(s.modes) && s.modes.length >= 2, `${s.id} has interactive modes`);
    assert.ok(Array.isArray(s.steps) && s.steps.length >= 3, `${s.id} has step-by-step animation stages`);
    assert.ok(s.legend && Array.isArray(s.legend.moving) && s.legend.moving.length >= 2, `${s.id} has color-coded moving legend`);
    assert.ok(Array.isArray(s.legend.static) && s.legend.static.length >= 2, `${s.id} has color-coded static legend`);
    for (const item of [...s.legend.moving, ...s.legend.static]) {
      assert.ok(item.label && /^#[0-9a-f]{6}$/i.test(item.color), `${s.id} legend item has label & hex color`);
    }
    assert.equal(typeof s.renderSvg, 'function', `${s.id} renders SVG`);
    for (const m of s.modes) {
      const svg = s.renderSvg({ mode: m.id, step: 0, conc: 50 });
      assert.match(svg, /<svg\b[^>]*viewBox=/i);
      assert.doesNotMatch(svg, /<script|onclick=/i);
    }
  }
  const ionScene = MOTION_SCENES.find((s) => s.id === 'ion-drug-cell');
  const furoSvg = ionScene.renderSvg({ mode: 'furosemide', step: 1 });
  assert.match(furoSvg, /NKCC2/);
  assert.match(furoSvg, /Na⁺/);
  assert.match(furoSvg, /K⁺/);
  assert.match(furoSvg, /Furosemide/i);
  const digSvg = ionScene.renderSvg({ mode: 'digoxin', step: 2 });
  assert.match(digSvg, /Digoxin/i);
  assert.match(digSvg, /Ca²⁺/);

  const css = fs.readFileSync('frontend/css/app.css', 'utf8');
  assert.match(css, /calc\([^)]*\/\s*var\(--mlab-speed,\s*1\)\)/, 'CSS animations must scale dynamically with --mlab-speed');
  assert.match(css, /\.mlab-legend-group\.moving\b/, 'CSS must style moving legend group');
  assert.match(css, /\.mlab-legend-group\.static\b/, 'CSS must style static legend group');
});

test('normal chat includes motion SVG visual guidance, microvascular realism, and cellular drug-target/electrolyte flux rules for teaching modes', () => {
  const learn = buildTeachingRequest({ messages: [{ role: 'user', content: 'Teach me how furosemide blocks NKCC2 and shifts electrolytes across the cell membrane.' }], controls: { mode: 'learn', exam: 'step1' } });
  const concise = buildTeachingRequest({ messages: [{ role: 'user', content: 'Quick summary of DKA' }], controls: { mode: 'concise', exam: 'step1' } });
  const recall = buildTeachingRequest({ messages: [{ role: 'user', content: 'Quiz me on heart failure' }], controls: { mode: 'recall', exam: 'step1' } });

  assert.match(learn.systemStatic, /data-motion/);
  assert.match(learn.systemStatic, /```svg/);
  assert.match(learn.systemStatic, /interstitial space/i);
  assert.match(learn.systemStatic, /red blood cells/i);
  assert.match(learn.systemStatic, /phospholipid bilayer/i);
  assert.match(learn.systemStatic, /electrolyte/i);
  assert.match(learn.systemStatic, /HIGH-CONTRAST LEGIBILITY/i);
  assert.match(learn.systemDynamic, /phospholipid bilayer/i);
  assert.doesNotMatch(concise.systemStatic, /data-motion/);
  assert.doesNotMatch(recall.systemStatic, /data-motion/);
});

test('all --mlab-* CSS variables used in Visual Lab SVGs are defined for both light and dark themes (zero black fallback cards)', () => {
  const css = fs.readFileSync('frontend/css/app.css', 'utf8');
  const mlabJs = fs.readFileSync('frontend/js/motion-lab.js', 'utf8');
  const bookletPrompt = fs.readFileSync('ai/teacher/booklet.js', 'utf8');
  const darkSplit = css.split('[data-bs-theme="dark"]');
  assert.ok(darkSplit.length >= 2, 'app.css must define dark theme overrides');

  const usedVars = new Set([...mlabJs.matchAll(/var\(\s*(--mlab-[a-z0-9-]+)\s*\)/g)].map((m) => m[1]));
  assert.ok(usedVars.size >= 10, 'motion-lab.js should use theme-aware --mlab-* tokens');
  for (const token of usedVars) {
    assert.ok(css.includes(`${token}:`), `${token} must be defined in frontend/css/app.css so SVGs never fall back to black`);
  }
  assert.match(bookletPrompt, /HIGH-CONTRAST LEGIBILITY/i);
});

test('SVG_PURIFY allows data-motion/step/label/for while forbidding dangerous tags', () => {
  assert.ok(Array.isArray(VALID_MOTIONS) && VALID_MOTIONS.includes('flow') && VALID_MOTIONS.includes('bounce'));
  assert.equal(normalizeMotion('flow'), 'flow');
  assert.equal(normalizeMotion('evil-js'), '');
  assert.ok(SVG_PURIFY.FORBID_TAGS.includes('script'));
  assert.ok(SVG_PURIFY.FORBID_TAGS.includes('foreignObject'));
});

test('landing page has theme toggle, 4-slide multi-exam demo, unobstructed pin dots, and zero mobile SVG min-width cropping', () => {
  const js = fs.readFileSync('frontend/js/landing.js', 'utf8');
  const css = fs.readFileSync('frontend/css/landing.css', 'utf8');
  assert.match(js, /id="ldThemeToggle"/);
  assert.match(js, /DEMO_SLIDES/);
  assert.match(js, /Step 2 CK/);
  assert.match(js, /Step 3/);
  assert.doesNotMatch(css, /\.plate-svg\s*\{\s*min-width:\s*640px/);
  assert.doesNotMatch(js, /\bonclick\s*=/i);
});
