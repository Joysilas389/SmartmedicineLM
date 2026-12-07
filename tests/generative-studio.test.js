import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SVG_PURIFY,
  ILLUSTRATION_SPEEDS,
  VALID_ROLES,
  VALID_MODE_TONES,
  normalizeRole,
  normalizeModeTone,
  normalizeSpeed,
  namespaceSvgIds,
  isExternalRef,
} from '../frontend/js/booklet-pure.js';
import {
  parseCssColor,
  blendOver,
  relativeLuminance,
  contrastRatio,
  pickReadableInk,
  ensureReadableColor,
  repairSvgContrast,
} from '../frontend/js/svg-layout.js';
import { CHAT_VISUAL_SVG } from '../ai/teacher/modules.js';
import { bookletStaticInstructions } from '../ai/teacher/booklet.js';
import { buildTeachingRequest, maxTokensFor } from '../ai/teacher/controller.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('SVG_PURIFY allows all 11 safe declarative studio attributes while strictly forbidding XSS vectors', () => {
  const expected = [
    'data-motion', 'data-step', 'data-label', 'data-for',
    'data-mode', 'data-mode-label', 'data-mode-tone',
    'data-role', 'data-legend', 'data-metric', 'data-value',
  ];
  for (const attr of expected) {
    assert.ok(SVG_PURIFY.ADD_ATTR.includes(attr), `SVG_PURIFY.ADD_ATTR missing ${attr}`);
  }
  for (const tag of ['script', 'foreignObject', 'style', 'iframe']) {
    assert.ok(SVG_PURIFY.FORBID_TAGS.includes(tag), `FORBID_TAGS must keep ${tag}`);
  }
  for (const attr of ['style', 'onclick', 'onload', 'onerror', 'href', 'xlink:href']) {
    assert.ok(SVG_PURIFY.FORBID_ATTR.includes(attr), `FORBID_ATTR must keep ${attr}`);
  }
});

test('booklet-pure studio constants and normalizers validate roles, mode tones, and playback speeds', () => {
  assert.deepEqual([...ILLUSTRATION_SPEEDS], [0.25, 0.5, 1, 1.5, 2]);
  assert.deepEqual([...VALID_ROLES], ['moving', 'static']);
  assert.deepEqual([...VALID_MODE_TONES], ['normal', 'pathology', 'drug', 'accent', 'neutral']);

  assert.equal(normalizeRole('Moving'), 'moving');
  assert.equal(normalizeRole('  STATIC '), 'static');
  assert.equal(normalizeRole('floating'), '');
  assert.equal(normalizeRole(''), '');

  assert.equal(normalizeModeTone('Pathology'), 'pathology');
  assert.equal(normalizeModeTone('DRUG'), 'drug');
  assert.equal(normalizeModeTone('unknown-tone'), 'neutral');
  assert.equal(normalizeModeTone(''), 'neutral');

  assert.equal(normalizeSpeed(0.25), 0.25);
  assert.equal(normalizeSpeed('1.5'), 1.5);
  assert.equal(normalizeSpeed(0.42), 0.5);
  assert.equal(normalizeSpeed(1.85), 2);
  assert.equal(normalizeSpeed(-3), 1);
  assert.equal(normalizeSpeed('bad'), 1);
});

test('WCAG 2.1 pure color parser, alpha blender, luminance, and contrast ratio math', () => {
  assert.deepEqual(parseCssColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseCssColor('#1e1b2e'), { r: 30, g: 27, b: 46, a: 1 });
  assert.deepEqual(parseCssColor('rgba(29, 78, 216, 0.5)'), { r: 29, g: 78, b: 216, a: 0.5 });
  assert.deepEqual(parseCssColor('rgb(255 0 0 / 50%)'), { r: 255, g: 0, b: 0, a: 0.5 });
  assert.deepEqual(parseCssColor('crimson'), { r: 220, g: 20, b: 60, a: 1 });
  assert.deepEqual(parseCssColor('transparent'), { r: 0, g: 0, b: 0, a: 0 });
  assert.equal(parseCssColor('none'), null);
  assert.equal(parseCssColor('url(#grad1)'), null);

  assert.equal(relativeLuminance('#000000'), 0);
  assert.ok(Math.abs(relativeLuminance('#ffffff') - 1) < 1e-6);
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 1e-6);
  assert.equal(contrastRatio('#4a3f8f', '#4a3f8f'), 1);

  const blended = blendOver('rgba(29, 78, 216, 0.14)', '#ffffff');
  assert.ok(blended.r > 200 && blended.g > 200 && blended.b > 235);
  assert.equal(pickReadableInk(blended), '#1e1b2e');
  assert.equal(pickReadableInk('#201d2b'), '#ffffff');
  assert.equal(pickReadableInk('#faf9fd'), '#1e1b2e');
});

test('ensureReadableColor self-heals dark-on-dark and light/yellow-on-light while passing high-contrast through untouched', () => {
  const darkOnDark = ensureReadableColor('#1e1b2e', '#201d2b');
  assert.equal(darkOnDark.changed, true);
  assert.equal(darkOnDark.fill, '#ffffff');
  assert.ok(darkOnDark.ratioBefore < 4.5);
  assert.ok(darkOnDark.ratioAfter >= 4.5);

  const lightOnLight = ensureReadableColor('#f5f3ff', '#ffffff');
  assert.equal(lightOnLight.changed, true);
  assert.equal(lightOnLight.fill, '#1e1b2e');
  assert.ok(lightOnLight.ratioAfter >= 4.5);

  const yellowOnLight = ensureReadableColor('#facc15', '#ffffff');
  assert.equal(yellowOnLight.changed, true);
  assert.equal(yellowOnLight.fill, '#1e1b2e');
  assert.ok(yellowOnLight.ratioAfter >= 4.5);

  // Alpha-blended light card tint behind pale white text must heal to dark ink
  const blendedBg = blendOver('rgba(109, 40, 217, 0.12)', '#faf9fd');
  const whiteOnTint = ensureReadableColor('#ffffff', blendedBg);
  assert.equal(whiteOnTint.changed, true);
  assert.equal(whiteOnTint.fill, '#1e1b2e');
  assert.ok(whiteOnTint.ratioAfter >= 4.5);

  // Valid high-contrast pairs pass through untouched
  const validDark = ensureReadableColor('#1e1b2e', '#faf9fd');
  assert.equal(validDark.changed, false);
  assert.equal(validDark.fill, '#1e1b2e');

  const validLight = ensureReadableColor('#ffffff', '#1d4ed8');
  assert.equal(validLight.changed, false);
  assert.equal(validLight.fill, '#ffffff');

  // repairSvgContrast gracefully no-ops without DOM / disconnected element
  assert.equal(repairSvgContrast(null), 0);
  assert.equal(repairSvgContrast({ isConnected: false }), 0);
});

test('CHAT_VISUAL_SVG and bookletStaticInstructions enforce Master Editorial grammar, multi-state modes, and realism rules', () => {
  for (const re of [
    /Master Editorial/i,
    /data-mode/,
    /data-mode-label/,
    /data-mode-tone/,
    /data-metric/,
    /data-value/,
    /data-role/,
    /data-legend/,
    /HIGH-CONTRAST LEGIBILITY/i,
    /interstitial space/i,
    /red blood cells/i,
    /phospholipid bilayer/i,
    /electrolyte/i,
  ]) {
    assert.match(CHAT_VISUAL_SVG, re, `CHAT_VISUAL_SVG missing ${re}`);
  }

  const bk = bookletStaticInstructions({ style: 'netter' });
  for (const re of [
    /Master Editorial/i,
    /data-mode/,
    /data-role/,
    /data-legend/,
    /HIGH-CONTRAST LEGIBILITY/i,
    /interstitial space/i,
    /phospholipid bilayer/i,
    /REALISM \(non-negotiable\)/,
    /NO references inside the drawing/,
    /Text never crosses a shape's outline/,
  ]) {
    assert.match(bk, re, `bookletStaticInstructions missing ${re}`);
  }
});

test('controller prompt caching, visual prompt gating, and token budget invariants hold', () => {
  const learn = buildTeachingRequest({
    controls: { mode: 'learn', depth: 'standard', knowledgeMode: 'general' },
    messages: [{ role: 'user', content: 'Teach me loop diuretics from first principles' }],
  });
  assert.match(learn.systemStatic, /data-mode/);
  assert.match(learn.systemStatic, /data-role/);
  assert.ok(learn.system.startsWith(learn.systemStatic), 'systemStatic must precede systemDynamic');

  const concise = buildTeachingRequest({
    controls: { mode: 'concise', depth: 'quick', knowledgeMode: 'general' },
    messages: [{ role: 'user', content: 'What is furosemide?' }],
  });
  assert.doesNotMatch(concise.systemStatic, /data-motion/);
  assert.doesNotMatch(concise.systemStatic, /data-mode/);

  const recall = buildTeachingRequest({
    controls: { mode: 'recall', depth: 'standard', knowledgeMode: 'general' },
    messages: [{ role: 'user', content: 'Quiz me on renal physiology' }],
  });
  assert.doesNotMatch(recall.systemStatic, /data-motion/);

  // Generous visual budgets + strict preserved invariants
  assert.equal(maxTokensFor('standard', 'standard', 1), 4500);
  assert.equal(maxTokensFor('standard', 'deep', 1), 6000);
  assert.equal(maxTokensFor('standard', 'deep', 2.5), 15000);
  assert.equal(maxTokensFor('standard', 'comprehensive', 1), 10000);
  assert.equal(maxTokensFor('compare', 'standard', 1), 4500);
  assert.equal(maxTokensFor('vignette', 'standard', 1), 6000);
  assert.equal(maxTokensFor('learn', 'standard', 1), 9000);

  const booklet = buildTeachingRequest({
    controls: { mode: 'booklet', depth: 'standard', knowledgeMode: 'general', booklet: { total: 1 } },
    messages: [{ role: 'user', content: 'Nephron physiology' }],
  });
  assert.ok(booklet.maxTokens >= 6000 && booklet.maxTokens <= 9000, `Expected 6000..9000, got ${booklet.maxTokens}`);
  assert.ok(booklet.system.startsWith(booklet.systemStatic));
});

test('render.js, chat.js, and booklet.css implement Live Generative Visual Studio controls cleanly with zero inline handlers', () => {
  const renderSrc = read('frontend/js/render.js');
  const chatSrc = read('frontend/js/chat.js');
  const cssSrc = read('frontend/css/booklet.css');

  for (const needle of [
    'data-illust-mode',
    'data-illust-speed',
    '--illust-speed',
    'data-illust="spotlight-moving"',
    'data-illust="enhance"',
    'illust:enhance',
    'svg-mode-hidden',
    'illust-mode-bar',
    'illust-telemetry',
    'illust-speed-bar',
    'illust-legend-card',
    'repairSvgContrast',
  ]) {
    assert.ok(renderSrc.includes(needle), `render.js missing ${needle}`);
  }
  assert.doesNotMatch(renderSrc, /\bon(?:click|input|change)\s*=/i, 'render.js must have zero inline handlers');
  assert.doesNotMatch(chatSrc, /\bon(?:click|input|change)\s*=/i, 'chat.js must have zero inline handlers');
  assert.match(chatSrc, /addEventListener\(['"]illust:enhance['"]/);
  assert.match(chatSrc, /composeAndSend\(/);

  // Motion speed scaling + dark mode selector hygiene + WCAG dark solid accent ink
  assert.match(cssSrc, /calc\(1\.3s\s*\/\s*var\(--illust-speed,\s*1\)\)/);
  assert.match(cssSrc, /calc\(2\.4s\s*\/\s*var\(--illust-speed,\s*1\)\)/);
  assert.match(cssSrc, /\[data-bs-theme="dark"\]\s*\.illust-mode-btn\.active[\s\S]*?color:\s*#16141f/);
  assert.match(cssSrc, /\[data-bs-theme="dark"\]\s*\.illust-speed-btn\.active[\s\S]*?color:\s*#16141f/);
  assert.match(cssSrc, /\[data-bs-theme="dark"\]\s*\.illust-spotlight-btn\.active[\s\S]*?color:\s*#16141f/);
  assert.doesNotMatch(cssSrc, /\[data-theme="dark"\]/, 'booklet.css must never use [data-theme="dark"]');
  assert.match(cssSrc, /@media\s*\(max-width:\s*640px\)/);
  assert.match(cssSrc, /text-overflow:\s*clip/);
});

test('Wave 3 regression guards: transparent/mid-gray WCAG contrast, namespaceSvgIds/isExternalRef, booklet caps, and global enhance wiring', () => {
  // Transparent color yields 1:1 contrast, never false-high contrast
  assert.equal(contrastRatio('transparent', '#ffffff'), 1);

  // Every mid-gray surface from #777777..#848484 gets >= 4.5:1 ink
  for (const mid of ['#777777', '#7b7b7b', '#7f7f7f', '#848484']) {
    const ink = pickReadableInk(mid);
    assert.ok(contrastRatio(ink, mid) >= 4.5, `pickReadableInk(${mid}) -> ${ink} must be >= 4.5:1`);
    const repaired = ensureReadableColor(mid, mid, { minRatio: 4.5 });
    assert.ok(repaired.changed && repaired.ratioAfter >= 4.5 && contrastRatio(repaired.fill, mid) >= 4.5, `ensureReadableColor(${mid}) -> ${repaired.fill} must be >= 4.5:1`);
  }

  // namespaceSvgIds handles null safely & case-insensitive URL(#id); isExternalRef allows quoted local #ids
  assert.equal(namespaceSvgIds(null, 'p1'), '');
  assert.match(namespaceSvgIds('<defs><linearGradient id="g1"/></defs><rect fill="URL(#g1)"/>', 'p1'), /URL\(#p1-g1\)/i);
  assert.equal(isExternalRef("url('#localGrad')"), false);
  assert.equal(isExternalRef('url(" #localGrad ")'), false);
  assert.equal(isExternalRef('url(https://evil.example/x.svg#a)'), true);

  // Single-page booklet maxTokens never exceeds 9000 across all depths
  for (const depth of ['quick', 'standard', 'deep', 'comprehensive']) {
    const req = buildTeachingRequest({
      controls: { mode: 'booklet', depth, knowledgeMode: 'general', booklet: { total: 1 } },
      messages: [{ role: 'user', content: 'Cardiac cycle physiology' }],
    });
    assert.ok(req.maxTokens <= 9000, `single-page booklet depth=${depth} maxTokens=${req.maxTokens} must be <= 9000`);
  }

  // Global illust:enhance listener in chat.js and .svg-mode-hidden leader filter in render.js
  const chatSrc = read('frontend/js/chat.js');
  const renderSrc = read('frontend/js/render.js');
  assert.match(chatSrc, /document\.addEventListener\(\s*['"]illust:enhance['"]/);
  assert.match(renderSrc, /el\.closest\(\s*['"]defs,\s*marker,\s*\.svg-pin-layer,\s*\.svg-mode-hidden['"]\s*\)/);
});

