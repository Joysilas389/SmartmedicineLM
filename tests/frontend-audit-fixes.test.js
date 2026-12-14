import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8');

test('sync.js flushOnHide does not advance cursor without applying remote changes', () => {
  const src = read('frontend/js/sync.js');
  const fn = src.slice(src.indexOf('async function flushOnHide()'), src.indexOf('export function startAutoSync()'));
  assert.ok(fn.includes('await db.ackOutbox(sent)'), 'still acks sent outbox items');
  assert.ok(!fn.includes("setMeta('cursor'"), 'must not advance pull cursor without applying r.changes');
});

test('app.css keeps Exam Day (.q-usmle) readable in dark/night themes and adds dark overrides for streak-chip & flip marks', () => {
  const css = read('frontend/css/app.css');
  assert.match(css, /\.q-usmle\s*\{[^}]*--sm-ink:\s*#111[^}]*--sm-panel:\s*#f5f7fa/);
  assert.match(css, /\[data-bs-theme="dark"\]\s*\.streak-chip\.lit\s*\{/);
  assert.match(css, /\[data-bs-theme="dark"\]\s*mark\.flip-old/);
  assert.match(css, /\[data-bs-theme="dark"\]\s*mark\.flip-new/);
  assert.ok(!css.includes('[data-theme="dark"]'), 'must use [data-bs-theme="dark"], never [data-theme="dark"]');
});

test('notebook.js whereOf resolves both doc and pdf targets', () => {
  const src = read('frontend/js/notebook.js');
  assert.match(src, /if\s*\(\s*kind === 'doc' \|\| kind === 'pdf'\s*\)/);
});

test('settings.js registers setHaptics listener outside setTheme change handler', () => {
  const src = read('frontend/js/settings.js');
  const themeIdx = src.indexOf("on('setTheme'");
  const themeEnd = src.indexOf('});', themeIdx);
  const hapticsIdx = src.indexOf("on('setHaptics'");
  assert.ok(themeIdx > 0 && hapticsIdx > themeEnd, 'setHaptics must be registered after setTheme block closes');
});

test('motion-lab.js guards opts.scene with isNewMount and initializes motionPaused once from prefersReducedMotion', () => {
  const src = read('frontend/js/motion-lab.js');
  assert.match(src, /motionPaused:\s*prefersReducedMotion\(\)/);
  assert.ok(!src.includes('labState.motionPaused || prefersReducedMotion()'), 'Resume motion must not be blocked by re-ORing prefersReducedMotion');
  assert.match(src, /const isNewMount = activeHost !== host;\s*if\s*\(isNewMount && opts\.scene/);
});

test('questions.js wires chain:step, recall save-cards, and stops timer when hidden', () => {
  const src = read('frontend/js/questions.js');
  assert.match(src, /chainEl\?\.addEventListener\('chain:step'/);
  assert.match(src, /recallHost\?\.querySelector\('\[data-action="save-cards"\]'\)\?\.addEventListener\('click'/);
  assert.match(src, /if\s*\(!block \|\| !el \|\| \$\('#view-questions'\)\?\.hidden\)\s*return clearInterval\(timer\)/);
});

test('ecg.js wires recall save-cards, updates axis slider in place, and guards AI fetch with academy.ai.busy', () => {
  const src = read('frontend/js/ecg.js');
  assert.match(src, /recallHost\.querySelector\('\[data-action="save-cards"\]'\)\?\.addEventListener\('click'/);
  const sliderBlock = src.slice(src.indexOf('#ecgaAxisSlider'), src.indexOf("[data-terr]"));
  assert.ok(!sliderBlock.includes('renderEcgPractice(host)'), 'axis slider must update in place without full re-render');
  assert.ok(sliderBlock.includes('.ecga-axis-wheel-slot') && sliderBlock.includes('renderAxisInfoCol'));
  assert.match(src, /const go = \(\) => \{\s*if \(academy\.ai\.busy\) return;/);
});

test('app.js escapes banner errors and scopes sync:applied .q-card check to visible views', () => {
  const src = read('frontend/js/app.js');
  assert.match(src, /escapeHtml\(String\(err\.message \|\| err\)\.slice\(0, 80\)\)/);
  assert.match(src, /!document\.querySelector\('\.view:not\(\[hidden\]\) \.q-card'\)/);
});

test('viewer.js fixes swipe dt calculation and guards missing image blob', () => {
  const src = read('frontend/js/viewer.js');
  assert.match(src, /const dt = Date\.now\(\) - touch\.t;\s*touch = null;/);
  assert.ok(!src.includes('Date.now() - t.t'), 'must not read undefined t.t on Touch object');
  assert.match(src, /if \(!rec\?\.blob\) throw new Error/);
});

test('library.js catches missing local image errors with toast', () => {
  const src = read('frontend/js/library.js');
  const askIdx = src.indexOf("else if (act === 'ask')");
  const block = src.slice(askIdx, askIdx + 450);
  assert.ok(block.includes('try {') && block.includes('imageFromLibrary(doc)') && block.includes('catch (err)'));
});

test('pages.js escapes task subtitles and prevents calculation double-submit', () => {
  const src = read('frontend/js/pages.js');
  assert.match(src, /<div class="small text-body-secondary">\$\{escapeHtml\(sub\)\}<\/div>/);
  assert.match(src, /const check = async \(\) => \{\s*if \(\$\('#calcCheck'\)\?\.disabled\) return;/);
});

test('sim.js escapes vital values and sanitizes diagnosis verdict class token', () => {
  const src = read('frontend/js/sim.js');
  assert.match(src, /escapeHtml\(String\(val\)\)/);
  assert.match(src, /v-\$\{escapeHtml\(String\(d\.yourDiagnosis\)\.toLowerCase\(\)\.replace\(\/\[\^a-z0-9\]\+\/g, '-'\)/);
});

test('render.js resets _web/_spotErrors per render and deduplicates buildSpot listeners', () => {
  const src = read('frontend/js/render.js');
  assert.match(src, /el\._web = null;\s*el\._spotErrors = null;/);
  assert.match(src, /if \(root\._spotClick\) root\.removeEventListener\('click', root\._spotClick\)/);
  assert.match(src, /if \(root\._spotKey\) root\.removeEventListener\('keydown', root\._spotKey\)/);
});

test('chat.js guards save-cards, streaming actions, image slot count, and activeSpeakBtn', () => {
  const src = read('frontend/js/chat.js');
  assert.match(src, /if \(msg\) \{\s*msg\.cardsAdded = true;/);
  assert.match(src, /act\.dataset\.action === 'section'\) \{\s*if \(state\.streaming\) return;/);
  assert.match(src, /act\.dataset\.action === 'reexplain'\) \{\s*if \(state\.streaming\) return;/);
  assert.match(src, /act\.dataset\.action === 'verify'\) \{\s*if \(state\.streaming\) return;/);
  assert.match(src, /act\.dataset\.action === 'retry' && lastRequest\) \{\s*if \(state\.streaming\) return;/);
  assert.match(src, /const slots = Math\.max\(0, 4 - composer\.images\.length\);/);
  assert.match(src, /if \(images\.length > slots\) toast/);
  assert.match(src, /let activeSpeakBtn = null;/);
});

test('flashcards.js cancels speech on endReview and disables grade buttons on click', () => {
  const src = read('frontend/js/flashcards.js');
  assert.match(src, /#endReview'\)\.addEventListener\('click', \(\) => \{\s*if \('speechSynthesis' in window\) speechSynthesis\.cancel\(\);/);
  assert.match(src, /gradeBtns\.forEach\(\(btn\) => \(btn\.disabled = true\)\)/);
});

test('clue-detective.js and rapid-blitz.js pass haptics setting to buzz()', () => {
  for (const file of ['frontend/js/clue-detective.js', 'frontend/js/rapid-blitz.js']) {
    const src = read(file);
    const calls = [...src.matchAll(/\bbuzz\(([^)]+)\)/g)].map((m) => m[1]);
    assert.ok(calls.length > 0, `${file} should have buzz calls`);
    for (const args of calls) {
      assert.ok(args.includes('state.settings.haptics !== false'), `${file}: buzz(${args}) must respect haptics setting`);
    }
  }
});

test('booklet.js removes and restores night class during printPages', () => {
  const src = read('frontend/js/booklet.js');
  assert.match(src, /const hadNight = html\.classList\.contains\('night'\);/);
  assert.match(src, /html\.classList\.remove\('night'\);/);
  assert.match(src, /if \(hadNight\) html\.classList\.add\('night'\);/);
});

test('modified frontend modules contain zero inline onclick or oninput handlers', () => {
  const files = [
    'frontend/js/sync.js',
    'frontend/js/notebook.js',
    'frontend/js/settings.js',
    'frontend/js/motion-lab.js',
    'frontend/js/questions.js',
    'frontend/js/ecg.js',
    'frontend/js/app.js',
    'frontend/js/viewer.js',
    'frontend/js/library.js',
    'frontend/js/pages.js',
    'frontend/js/sim.js',
    'frontend/js/render.js',
    'frontend/js/chat.js',
    'frontend/js/flashcards.js',
    'frontend/js/clue-detective.js',
    'frontend/js/rapid-blitz.js',
    'frontend/js/booklet.js',
  ];
  for (const f of files) {
    const src = read(f);
    assert.ok(!/\bon(?:click|input)\s*=/i.test(src), `${f} must not contain inline onclick=/oninput= handlers`);
  }
});

test('every frontend/js module links cleanly with zero missing named exports', async () => {
  const dir = path.resolve('frontend/js');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const broken = [];
  for (const f of files) {
    try {
      await import(path.join(dir, f));
    } catch (err) {
      if (err instanceof SyntaxError || err?.code === 'ERR_MODULE_NOT_FOUND') {
        broken.push(`${f}: ${err.message}`);
      }
    }
  }
  assert.deepEqual(broken, [], `Broken frontend ES module imports:\n${broken.join('\n')}`);
});

