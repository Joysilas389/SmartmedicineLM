import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHAT_TOPICS, classifyChatTopic, topicIcon } from '../frontend/js/chat-classifier.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { SVG_PURIFY, VALID_MOTIONS, normalizeMotion } from '../frontend/js/booklet-pure.js';
import { contrastRatio } from '../frontend/js/svg-layout.js';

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

test('MOTION_SCENES ships 8 interactive visual scenes with speed regulator, Moving vs Static legends, and live generative studio bar', () => {
  assert.equal(MOTION_SCENES.length, 8);
  assert.ok(Array.isArray(MOTION_SPEEDS) && MOTION_SPEEDS.length >= 5, 'must ship speed regulator presets');
  assert.deepEqual(MOTION_SPEEDS.map((s) => s.value), [0.25, 0.5, 1, 1.5, 2]);
  const ids = MOTION_SCENES.map((s) => s.id);
  assert.ok(ids.some((id) => /binding|ria|antigen|immuno/i.test(id)), 'must include competitive binding assay scene');
  assert.ok(ids.includes('starling-perfusion'), 'must include capillary blood flow & interstitial space scene');
  assert.ok(ids.includes('ion-drug-cell'), 'must include cellular drug targets & labelled electrolytes scene');
  assert.ok(ids.includes('nephron-diuretics'), 'must include nephron diuretics & segment transporters scene');
  assert.ok(ids.includes('cardiac-cycle'), 'must include cardiac cycle / Wiggers + valves scene');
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

  const nephronScene = MOTION_SCENES.find((s) => s.id === 'nephron-diuretics');
  assert.ok(nephronScene.modes.length >= 4, 'nephron-diuretics has diuretic modes');
  assert.match(nephronScene.renderSvg({ mode: nephronScene.modes[0].id, step: 0 }), /<svg\b[^>]*viewBox=/i);

  const cardiacScene = MOTION_SCENES.find((s) => s.id === 'cardiac-cycle');
  assert.ok(cardiacScene.modes.length >= 3, 'cardiac-cycle has hemodynamic modes');
  assert.match(cardiacScene.renderSvg({ mode: cardiacScene.modes[0].id, step: 0 }), /<svg\b[^>]*viewBox=/i);

  const mlabJs = fs.readFileSync('frontend/js/motion-lab.js', 'utf8');
  assert.match(mlabJs, /class="mlab-gen-studio"/, 'motion-lab.js must include the top Live Generative Studio hero bar');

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

test('CSS custom properties (--sm-*, --mlab-*, --bk-*) have zero undefined references across app.css, booklet.css, and motion-lab.js', () => {
  const appCss = fs.readFileSync('frontend/css/app.css', 'utf8');
  const bookletCss = fs.readFileSync('frontend/css/booklet.css', 'utf8');
  const mlabJs = fs.readFileSync('frontend/js/motion-lab.js', 'utf8');

  const defined = new Set([
    ...[...appCss.matchAll(/(--(?:sm|mlab|bk)-[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    ...[...bookletCss.matchAll(/(--(?:sm|mlab|bk)-[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
  ]);

  for (const [label, src] of [
    ['frontend/css/app.css', appCss],
    ['frontend/css/booklet.css', bookletCss],
    ['frontend/js/motion-lab.js', mlabJs],
  ]) {
    const used = new Set([...src.matchAll(/var\(\s*(--(?:sm|mlab|bk)-[a-z0-9-]+)/g)].map((m) => m[1]));
    const missing = [...used].filter((tok) => !defined.has(tok));
    assert.deepEqual(missing, [], `${label} references undefined CSS tokens: ${missing.join(', ')}`);
  }
});

test('Light + [data-bs-theme="dark"] styles and mobile full-text wrapping cover Live Studio, Diagnostics Lab, and Error-DNA with zero [data-theme="dark"] typos', () => {
  const appCss = fs.readFileSync('frontend/css/app.css', 'utf8');
  const bookletCss = fs.readFileSync('frontend/css/booklet.css', 'utf8');

  assert.doesNotMatch(appCss, /\[data-theme=/i, 'app.css must use [data-bs-theme="dark"], never [data-theme="dark"]');
  assert.doesNotMatch(bookletCss, /\[data-theme=/i, 'booklet.css must use [data-bs-theme="dark"], never [data-theme="dark"]');

  for (const sel of ['.illust-mode-bar', '.illust-speed-bar', '.illust-legend-card', '.dlab-', '.edna-', '.mlab-gen-studio']) {
    assert.ok(appCss.includes(sel), `app.css must define light-mode rules for ${sel}`);
    assert.match(
      appCss,
      new RegExp(`\\[data-bs-theme="dark"\\][^\\n]*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
      `app.css must define [data-bs-theme="dark"] overrides for ${sel}`,
    );
  }

  // Mobile wrapping rules under @media (max-width: 640px)
  const mobileMatch = appCss.match(/@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\n\}/g) || [];
  const mobileCss = mobileMatch.join('\n');
  assert.ok(mobileCss.length > 0, 'app.css must define @media (max-width: 640px)');
  assert.match(mobileCss, /\.illust-mode-bar\s*\*/);
  assert.match(mobileCss, /\.illust-speed-bar\s*\*/);
  assert.match(mobileCss, /\.illust-legend-card\s*\*/);
  assert.match(mobileCss, /\.dlab-subtab/);
  assert.match(mobileCss, /\.mlab-gen-chip/);
  assert.match(mobileCss, /\.edna-rx-btn/);
  assert.match(mobileCss, /\.kn-card\s+\.text-truncate/);
  assert.match(mobileCss, /\.cs-row\s+\.text-truncate/);
  assert.match(mobileCss, /white-space:\s*normal/);
  assert.match(mobileCss, /text-overflow:\s*clip/);

  // Reduced-motion rules
  assert.match(appCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.dlab-sweep-cursor[\s\S]*?\.illust-swatch-moving/);
});

test('pages.js wires Diagnostics Lab tab + teardown and Today Error-DNA Coach, and all modified/new frontend modules have zero inline handlers', () => {
  const pagesSrc = fs.readFileSync('frontend/js/pages.js', 'utf8');
  assert.match(pagesSrc, /['"]diagnostics['"]/);
  assert.match(pagesSrc, /stopDiagnosticsLab\s*\(\s*\)/);
  assert.match(pagesSrc, /renderDiagnosticsLab\s*\(/);
  assert.match(pagesSrc, /from\s+['"]\.\/error-dna\.js['"]/);
  assert.match(pagesSrc, /analyzeErrorDna\s*\(/);
  assert.match(pagesSrc, /renderErrorDnaCard\s*\(/);
  assert.match(pagesSrc, /wireErrorDnaCard\s*\(/);

  const auditedModules = [
    'frontend/js/booklet-pure.js',
    'frontend/js/svg-layout.js',
    'frontend/js/render.js',
    'frontend/js/chat.js',
    'frontend/js/ai-tasks.js',
    'frontend/js/diagnostics-lab.js',
    'frontend/js/motion-lab.js',
    'frontend/js/error-dna.js',
    'frontend/js/pages.js',
    'frontend/js/progress.js',
    'frontend/js/notebook.js',
  ];
  for (const file of auditedModules) {
    const src = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /\bonclick\s*=/i, `${file} must not contain inline onclick=`);
    assert.doesNotMatch(src, /\boninput\s*=/i, `${file} must not contain inline oninput=`);
  }
});

test('Light-mode semantic badge tokens strictly pass WCAG AA (>= 4.5:1) and dark-mode choice states preserve correct/wrong colors', () => {
  const appCss = fs.readFileSync('frontend/css/app.css', 'utf8');
  const getToken = (name) => {
    const m = appCss.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    return m ? m[1] : null;
  };
  const smGreen = getToken('--sm-green');
  const smGreenSoft = getToken('--sm-green-soft');
  const mlabEosin = getToken('--mlab-eosin');
  const mlabEosinBg = getToken('--mlab-eosin-bg');
  assert.ok(smGreen && smGreenSoft && mlabEosin && mlabEosinBg);
  assert.ok(contrastRatio(smGreen, smGreenSoft) >= 4.5, `--sm-green (${smGreen}) on --sm-green-soft (${smGreenSoft}) must be >= 4.5:1`);
  assert.ok(contrastRatio(mlabEosin, mlabEosinBg) >= 4.5, `--mlab-eosin (${mlabEosin}) on --mlab-eosin-bg (${mlabEosinBg}) must be >= 4.5:1`);
  assert.match(appCss, /\[data-bs-theme="dark"\]\s*\.dlab-choice-btn:not\(\.is-correct\):not\(\.is-wrong\)/);
});


