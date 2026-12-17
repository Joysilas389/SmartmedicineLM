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
  looksCutOffMidSentence,
  detectDisjointSideBySideModes,
  formatPastedQuestionDisplay,
} from '../frontend/js/booklet-pure.js';
import {
  parseCssColor,
  blendOver,
  relativeLuminance,
  contrastRatio,
  pickReadableInk,
  ensureReadableColor,
  repairSvgContrast,
  isTextContainerBox,
  parsePathEndpoints,
  pickPointerEnd,
  isMovableCalloutPill,
  unionBoxes,
  marchConeToTarget,
} from '../frontend/js/svg-layout.js';
import { CHAT_VISUAL_SVG } from '../ai/teacher/modules.js';
import { bookletStaticInstructions } from '../ai/teacher/booklet.js';
import { buildTeachingRequest, maxTokensFor, lengthGuide } from '../ai/teacher/controller.js';
import { hasUnclosedJson } from '../api/generate.js';
import { parseJsonObject } from '../frontend/js/ai-tasks.js';
import { extractQuestionObjects } from '../frontend/js/question-parse.js';
import { TOOL_TASKS } from '../ai/tasks/tools.js';
import { buildQuestionRequest } from '../ai/tasks/questions.js';
import { lessonForDialogue } from '../frontend/js/dialogue-pure.js';
import { createAnthropicProvider } from '../ai/providers/anthropic.js';
import { createDeepSeekProvider } from '../ai/providers/deepseek.js';
import { createHuggingFaceProvider } from '../ai/providers/huggingface.js';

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
    'illust:replaced',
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
  assert.match(chatSrc, /addEventListener\(['"]illust:replaced['"]/); // Enhance visual redraws in place and saves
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
  assert.match(chatSrc, /addEventListener\(\s*['"]illust:replaced['"]/);
  assert.match(renderSrc, /el\.closest\(\s*['"]defs,\s*marker,\s*\.svg-pin-layer,\s*\.svg-mode-hidden['"]\s*\)/);
});

test('Mobile responsiveness, silent mid-sentence cutoff recovery, side-by-side panel unhide, panel collision unlock, and pasted choice formatting', () => {
  // 1. Silent mid-sentence cutoff detection (exact real-world TAP1 cutoff + unclosed fences + incomplete booklet)
  const tap1Cut = `## Question 1 · Bare lymphocyte syndrome type I · TAP1\n\n### Clinical vignette\nA 5-year-old girl presents with chronic cough and recurrent sinopulmonary infections.\n\n### First-principles mechanism\nTAP1 transports cytosolic peptides into the endoplasmic reticulum.\n\n- Severe combined immunodeficiency (SCID) — low/absent T and B cell counts: the vignette's normal total B and T cell counts argue against SCID; SCID also presents in infancy with opportunistic and fungal infections, not an otherwise well`;
  assert.equal(looksCutOffMidSentence(tap1Cut, { booklet: true }), true, 'detects mid-sentence booklet cutoff');
  assert.equal(looksCutOffMidSentence(tap1Cut, { booklet: false }), true, 'detects mid-sentence standard cutoff');
  assert.equal(looksCutOffMidSentence(`${'A'.repeat(240)}\n\`\`\`svg\n<svg viewBox="0 0 800 600">`, { booklet: false }), true, 'detects unclosed code fence');
  assert.equal(looksCutOffMidSentence(`${tap1Cut} child.\n\n### Active recall check\n\`\`\`recall\nQ: Why?\nA: Because TAP1 loads MHC I.\n\`\`\``, { booklet: true }), false, 'complete booklet page is not flagged');
  assert.equal(looksCutOffMidSentence('Short answer without period', { booklet: false }), false, 'short replies are never flagged');
  assert.equal(looksCutOffMidSentence(`${'A'.repeat(250)}\n\n*Stopped.*`, { booklet: false }), false, 'user-stopped messages are never flagged');

  // 2. Disjoint side-by-side data-mode panels vs stacked single-stage modes
  assert.equal(
    detectDisjointSideBySideModes([
      { x: 50, y: 100, w: 320, h: 400 },
      { x: 420, y: 100, w: 320, h: 400 },
    ]),
    true,
    'side-by-side panels detected so Panel 2 is never hidden blank',
  );
  assert.equal(
    detectDisjointSideBySideModes([
      { x: 60, y: 100, w: 680, h: 400 },
      { x: 80, y: 100, w: 640, h: 400 },
    ]),
    false,
    'overlapping single-stage modes stay swappable in place',
  );

  // 3. Large panel cards / anatomical compartments must NOT lock free labels out of collision repair
  const bounds = { x: 0, y: 0, w: 800, h: 640 };
  assert.equal(isTextContainerBox({ x: 40, y: 90, w: 330, h: 460 }, bounds, 0), false, 'large panel card is not a text box');
  assert.equal(isTextContainerBox({ x: 80, y: 200, w: 240, h: 120 }, bounds, 2), false, 'compartment enclosing shapes is not a text box');
  assert.equal(isTextContainerBox({ x: 40, y: 500, w: 210, h: 100 }, bounds, 0), true, 'compact text comparison box stays a container');

  // 4. Glued UWorld/NBME multiple-choice formatting (preserves "on B cells")
  const pastedTap1 =
    'Which of the following processes is most likely to be impaired by this mutation?\n    AB cell differentiation into plasma cellsBCytotoxic T cell activation by MHC class I moleculesCDestruction of phagocytized organismsDMHC class II molecule expression on B cellsEMigration and extravasation of neutrophils';
  const formatted = formatPastedQuestionDisplay(pastedTap1);
  assert.match(formatted, /\n\nA\. B cell differentiation into plasma cells\nB\. Cytotoxic T cell activation by MHC class I molecules\nC\. Destruction of phagocytized organisms\nD\. MHC class II molecule expression on B cells\nE\. Migration and extravasation of neutrophils$/);
  assert.equal(formatPastedQuestionDisplay('Explain TAP1 transporter mechanism in MHC class I.'), 'Explain TAP1 transporter mechanism in MHC class I.');

  // 5. Booklet pacing budget + single-stage data-mode art direction + mobile toolbar pill CSS
  const bk = buildTeachingRequest({
    controls: { mode: 'booklet', depth: 'standard', knowledgeMode: 'general', booklet: { total: 1 } },
    messages: [{ role: 'user', content: 'TAP1 deficiency bare lymphocyte syndrome' }],
  });
  assert.match(bk.system, /LENGTH & COMPLETION BUDGET/);
  assert.match(bk.system, /ONE FULL-WIDTH STAGE FOR INTERACTIVE MODES/);
  assert.ok(bk.maxTokens >= 8000 && bk.maxTokens <= 9000, `standard booklet budget ${bk.maxTokens} should be 8000..9000`);

  const css = read('frontend/css/booklet.css');
  assert.match(css, /\.illust-actions\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.illust-tool\s*\{[^}]*height:\s*auto[\s\S]*?white-space:\s*nowrap/);
  assert.match(css, /\.svg-mode-dimmed/);
});

test('Full-app generative & cutoff audit: provider maxOutput caps, JSON budget pacing, silent truncation recovery, and Explain Sheet / Detective hardening', () => {
  // 1. Provider maxOutput ceilings are exposed accurately so api/chat.js & api/generate.js can warn models before cutoff
  assert.equal(createAnthropicProvider({ ANTHROPIC_API_KEY: 'k' }).maxOutput, 16000);
  assert.equal(createDeepSeekProvider({ DEEPSEEK_API_KEY: 'k', DEEPSEEK_MODEL: 'deepseek-chat' }).maxOutput, 8000);
  assert.equal(createDeepSeekProvider({ DEEPSEEK_API_KEY: 'k', DEEPSEEK_MODEL: 'deepseek-reasoner' }).maxOutput, 32000);
  assert.equal(createHuggingFaceProvider({ HF_TOKEN: 'k' }).maxOutput, 4096);

  // 2. hasUnclosedJson detects silent mid-JSON cutoffs without false positives on complete objects
  assert.equal(hasUnclosedJson('{"pairs":[{"a":"Mucor","b":"Aspergillus"}'), true);
  assert.equal(hasUnclosedJson('{"title":"STEMI","note":"unterminated string'), true);
  assert.equal(hasUnclosedJson('{"pairs":[{"a":"Mucor","b":"Aspergillus"}]}'), false);

  // 3. parseJsonObject handles trailing commas, trailing commentary braces, and truncated pairs/lines salvage
  assert.deepEqual(parseJsonObject('{"a":1,"b":[2,3,],}'), { a: 1, b: [2, 3] });
  assert.deepEqual(parseJsonObject('Result: {"ok":true}\nNote: see {reference}'), { ok: true });
  const salvagedPairs = parseJsonObject('{"pairs":[{"a":"Mucor","b":"Aspergillus","a_feature":"non-septate","b_feature":"septate"},{"a":"Candida","b":"Cryptococc');
  assert.equal(salvagedPairs?.pairs?.length, 1);
  assert.equal(salvagedPairs.pairs[0].a, 'Mucor');

  // 4. extractQuestionObjects strips [[SM:TRUNCATED]] sentinels & trailing commas cleanly
  const salvagedQ = extractQuestionObjects('{"questions":[{"stem":"Valid stem over forty characters long for parsing test.","options":[],}, {"stem":"cut off[[SM:TRUNCATED]]');
  assert.equal(salvagedQ.length, 1);

  // 5. All 9 TOOL_TASKS (including detective) + question generator carry explicit JSON output-budget pacing
  const det = TOOL_TASKS.detective({ topic: 'Diabetic ketoacidosis' });
  assert.ok(!det.error && det.maxTokens >= 2400);
  assert.match(det.system, /COMPLETION BUDGET/);
  const qReq = buildQuestionRequest({ topics: [{ name: 'Nephrotic syndrome' }], count: 4 });
  assert.match(qReq.system, /Output budget: ~/);

  // 6. lengthGuide reserves SVG room & paces spoterror; looksCutOffMidSentence catches missing ```errors & dangling bare headings
  assert.match(lengthGuide('standard', 4500, { hasSvg: true }), /reserving room for ONE compact ```svg/);
  assert.match(lengthGuide('spoterror', 4000), /```errors JSON block/);
  const spotBuilt = buildTeachingRequest({ controls: { mode: 'spoterror', budgetBoost: 2 }, messages: [{ role: 'user', content: 'Atrial fibrillation' }] });
  assert.ok(spotBuilt.maxTokens >= 7000, `spoterror budgetBoost should raise maxTokens, got ${spotBuilt.maxTokens}`);
  assert.equal(looksCutOffMidSentence(`${'A'.repeat(240)} Complete sentence.`, { mode: 'spoterror' }), true, 'spoterror without ```errors is flagged');
  assert.equal(looksCutOffMidSentence(`${'A'.repeat(240)} Complete sentence.\n\n### Next section`, { booklet: false }), true, 'dangling bare heading at EOF is flagged');

  // 7. Dialogue strips websources; render.js checks font-family for Caveat; explain-sheet & clue-detective hardened
  assert.doesNotMatch(lessonForDialogue('Fact [W1]\n```websources\n[{"title":"NEJM"}]\n```'), /NEJM|websources/);
  assert.match(read('frontend/js/render.js'), /\/font-family\\s\*=\\s\*\["'\]\[\^"'\]\*caveat\/i\.test\(raw\)/);
  assert.match(read('frontend/js/clue-detective.js'), /generateJson\(\s*'detective'/);
  const xsSrc = read('frontend/js/explain-sheet.js');
  assert.match(xsSrc, /mode:\s*'standard'/);
  assert.match(xsSrc, /dataset\.action === 'continue'/);
  assert.match(xsSrc, /handleDiagramAction/);
  assert.match(read('api/chat.js'), /applyProviderCap/);
  assert.match(read('api/chat.js'), /streamWithContinuation/);
  assert.match(read('api/_continue.js'), /OUTPUT CEILING \(HARD LIMIT\)/);
});

test('Full-app mobile responsiveness & button/badge overflow guards across app.css, booklet.css, landing.css, and nav.css', () => {
  const appCss = read('frontend/css/app.css');
  const bookletCss = read('frontend/css/booklet.css');
  const landingCss = read('frontend/css/landing.css');
  const navCss = read('frontend/css/nav.css');

  // .prose uses break-word (never anywhere) + explicit button/badge protection
  assert.match(appCss, /\.prose\s*\{[^}]*overflow-wrap:\s*break-word;\s*word-break:\s*normal/);
  assert.match(appCss, /\.prose\s+button,\s*\.prose\s+\.btn,/);
  // Bounded composer dropup, wrapping message/viewer/test toolbars, non-fixed pill heights, dark .xs-quote, scrollable .gps-sheet
  assert.match(appCss, /\.composer-menu\s*\{[^}]*max-height:\s*min\(65dvh,\s*480px\);[^}]*overflow-y:\s*auto/);
  assert.match(appCss, /\.msg-actions\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(appCss, /\.viewer-controls\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(appCss, /\.q-top\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(appCss, /\.btn-tool\s*\{[^}]*min-height:\s*34px;\s*height:\s*auto/);
  assert.match(appCss, /\[data-bs-theme="dark"\]\s*\.xs-quote\s*\{/);
  assert.match(appCss, /\.gps-sheet\s*\{[^}]*max-height:\s*75dvh;\s*overflow-y:\s*auto/);
  assert.match(appCss, /\.seg\.practice-tabs\s*\{[^}]*display:\s*flex/);
  // booklet.css: explicit flex on .practice-tabs, wrapped pin/sim bars, zero overflow-wrap:anywhere on chips/legends
  assert.match(bookletCss, /\.practice-tabs\s*\{[^}]*display:\s*flex/);
  assert.match(bookletCss, /\.illust-pin-ctrls\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(bookletCss, /\.sim-head\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.doesNotMatch(bookletCss, /\.illust-metric-chip\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(bookletCss, /\.illust-legend-item\s*\{[^}]*overflow-wrap:\s*anywhere/);
  // landing.css & nav.css polish
  assert.match(landingCss, /\.mon-status\s+span\s*\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(navCss, /\.support-card\s*\{[^}]*flex-wrap:\s*wrap/);
});

test('Medical illustration precision: relative/H/V path endpoints, pointer-end disambiguation, movable callout pills, cone snapping, and 3-column monotonic prompt rules', () => {
  // 1. parsePathEndpoints handles absolute, H/V, relative lowercase, and rejects closed shapes
  const rel = parsePathEndpoints('M 194 220 h 40 l 60 35');
  assert.deepEqual(rel.a, { x: 194, y: 220 });
  assert.deepEqual(rel.b, { x: 294, y: 255 });
  assert.equal(rel.simpleAbsolute, false);

  const absCurve = parsePathEndpoints('M 194 180 Q 250 180 310 210');
  assert.deepEqual(absCurve.a, { x: 194, y: 180 });
  assert.deepEqual(absCurve.b, { x: 310, y: 210 });
  assert.equal(absCurve.simpleAbsolute, true);

  const hv = parsePathEndpoints('M 606 300 H 540 V 260');
  assert.deepEqual(hv.a, { x: 606, y: 300 });
  assert.deepEqual(hv.b, { x: 540, y: 260 });
  assert.equal(hv.simpleAbsolute, false);

  assert.equal(parsePathEndpoints('M 10 10 L 50 10 L 50 50 Z'), null, 'closed shapes are not leaders');

  // 2. pickPointerEnd prioritizes arrowhead markers, then label proximity, then target centroid
  const leader = { a: { x: 194, y: 220 }, b: { x: 320, y: 240 } };
  assert.equal(pickPointerEnd(leader, { hasEndMarker: true, targetCenter: { x: 190, y: 220 } }), 'b');
  assert.equal(pickPointerEnd(leader, { hasStartMarker: true, targetCenter: { x: 320, y: 240 } }), 'a');
  assert.equal(
    pickPointerEnd(leader, { labelBoxes: [{ x: 20, y: 204, w: 174, h: 32 }] }),
    'b',
    'end away from label box is the pointer tip',
  );

  // 3. isMovableCalloutPill separates compact margin callout pills from fixed title/subtitle banners
  const bounds = { x: 0, y: 0, w: 800, h: 640 };
  assert.equal(isMovableCalloutPill({ x: 18, y: 180, w: 174, h: 34 }, bounds, 1), true, 'left margin pill moves with text');
  assert.equal(isMovableCalloutPill({ x: 606, y: 310, w: 170, h: 52 }, bounds, 2), true, 'two-line right margin pill moves with text');
  assert.equal(isMovableCalloutPill({ x: 240, y: 42, w: 320, h: 28 }, bounds, 1), false, 'top title-band subtitle pill stays fixed');
  assert.equal(isMovableCalloutPill({ x: 100, y: 500, w: 360, h: 40 }, bounds, 1), false, 'wide banner stays fixed');
  assert.equal(isMovableCalloutPill({ x: 40, y: 480, w: 200, h: 60 }, bounds, 3), false, 'multi-line comparison card stays fixed');

  // 4. unionBoxes computes geometry-only union accurately
  assert.deepEqual(
    unionBoxes([
      { x: 300, y: 200, w: 40, h: 30 },
      { x: 320, y: 215, w: 50, h: 45 },
    ]),
    { x: 300, y: 200, w: 70, h: 60 },
  );

  // 5. marchConeToTarget snaps slightly off-axis arrows (~12° off) onto small targets
  const smallTarget = (pt) => Math.hypot(pt.x - 130, pt.y - 106) <= 5;
  const snapped = marchConeToTarget({ x: 100, y: 100 }, { x: 1, y: 0 }, smallTarget);
  assert.ok(snapped, 'cone search finds target ~11° off axis');
  assert.ok(smallTarget(snapped), 'snapped point lands on the target');
  assert.equal(marchConeToTarget({ x: 100, y: 100 }, { x: 1, y: 0 }, () => false), null);

  // 6. Prompts enforce 3-column monotonic-Y layout, coordinate-derived pointers, and layered Bézier craft
  assert.match(CHAT_VISUAL_SVG, /ordered top-to-bottom like their targets/);
  assert.match(CHAT_VISUAL_SVG, /ends on its target/);
  const bk = bookletStaticInstructions({ style: 'netter' });
  assert.match(bk, /exact same vertical y-order as their targets/);
  assert.match(bk, /never put the text label inside that id/);
});



