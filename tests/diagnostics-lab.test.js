import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  HEART_MURMURS,
  BEDSIDE_MANEUVERS,
  applyManeuver,
  LUNG_SOUNDS,
  RADIOLOGY_PLATES,
  renderPhonocardiogramSvg,
  renderBreathWaveSvg,
  stopDiagnosticsLab,
} from '../frontend/js/diagnostics-lab.js';
import { MOTION_SCENES } from '../frontend/js/motion-lab.js';
import { buildDiagnosticsRequest, TOOL_TASKS } from '../ai/tasks/tools.js';
import { validateDiagnosticsCase } from '../frontend/js/ai-tasks.js';

test('HEART_MURMURS (8), BEDSIDE_MANEUVERS (4), and applyManeuver follow USMLE hemodynamics', () => {
  assert.equal(HEART_MURMURS.length, 8);
  assert.equal(BEDSIDE_MANEUVERS.length, 4);

  const expectedMurmurs = [
    'aortic-stenosis',
    'mitral-regurgitation',
    'mitral-valve-prolapse',
    'aortic-regurgitation',
    'mitral-stenosis',
    'hocm',
    'pda',
    'vsd',
  ];
  assert.deepEqual(HEART_MURMURS.map((m) => m.id), expectedMurmurs);
  assert.deepEqual(BEDSIDE_MANEUVERS.map((m) => m.id), ['squatting', 'valsalva', 'handgrip', 'inspiration']);

  for (const m of HEART_MURMURS) {
    assert.ok(m.name && m.shortName && m.timing && m.location && m.plainEnglish && m.cue && m.trap && m.askPrompt, `${m.id} metadata`);
    assert.ok(m.synth && m.synth.bandFreq > 0 && m.synth.baseGain > 0, `${m.id} synth params`);
    for (const mv of BEDSIDE_MANEUVERS) {
      const eff = m.maneuverEffects?.[mv.id];
      assert.ok(eff && ['up', 'down', 'same'].includes(eff.dir) && eff.label && eff.why, `${m.id} maneuver ${mv.id}`);
    }
  }

  // Baseline resting
  const base = applyManeuver('aortic-stenosis', 'baseline');
  assert.equal(base.dir, 'same');
  assert.equal(base.gainScale, 1);
  assert.equal(base.delayShift, 0);

  // HOCM: louder on Valsalva, softer on Squatting & Handgrip
  const hocmVal = applyManeuver('hocm', 'valsalva');
  const hocmSq = applyManeuver('hocm', 'squatting');
  const hocmHg = applyManeuver('hocm', 'handgrip');
  assert.equal(hocmVal.dir, 'up');
  assert.ok(hocmVal.gainScale > 1.2);
  assert.equal(hocmSq.dir, 'down');
  assert.ok(hocmSq.gainScale < 0.8);
  assert.equal(hocmHg.dir, 'down');

  // MVP: Valsalva -> louder & earlier click (negative delayShift); Squatting -> softer & later click (positive delayShift)
  const mvpVal = applyManeuver('mitral-valve-prolapse', 'valsalva');
  const mvpSq = applyManeuver('mitral-valve-prolapse', 'squatting');
  assert.equal(mvpVal.dir, 'up');
  assert.ok(mvpVal.delayShift < 0, 'Valsalva shifts MVP click earlier toward S1');
  assert.equal(mvpSq.dir, 'down');
  assert.ok(mvpSq.delayShift > 0, 'Squatting shifts MVP click later toward S2');

  // Aortic Stenosis: Squatting louder, Valsalva & Handgrip softer
  assert.equal(applyManeuver('aortic-stenosis', 'squatting').dir, 'up');
  assert.equal(applyManeuver('aortic-stenosis', 'valsalva').dir, 'down');
  assert.equal(applyManeuver('aortic-stenosis', 'handgrip').dir, 'down');

  // MR, AR, VSD: Handgrip & Squatting louder, Valsalva softer
  for (const id of ['mitral-regurgitation', 'aortic-regurgitation', 'vsd']) {
    assert.equal(applyManeuver(id, 'handgrip').dir, 'up', `${id} louder on handgrip`);
    assert.equal(applyManeuver(id, 'squatting').dir, 'up', `${id} louder on squatting`);
    assert.equal(applyManeuver(id, 'valsalva').dir, 'down', `${id} softer on valsalva`);
  }

  // MS & PDA
  assert.equal(applyManeuver('mitral-stenosis', 'squatting').dir, 'up');
  assert.equal(applyManeuver('mitral-stenosis', 'valsalva').dir, 'down');
  assert.equal(applyManeuver('pda', 'handgrip').dir, 'up');
  assert.equal(applyManeuver('pda', 'valsalva').dir, 'down');
});

test('renderPhonocardiogramSvg outputs safe animated SVG and reflects maneuver shifts', () => {
  for (const m of HEART_MURMURS) {
    const svg = renderPhonocardiogramSvg({ murmur: m, maneuverId: 'valsalva', speed: 0.5, playing: true });
    assert.match(svg, /<svg\b[^>]*viewBox="0 0 680 185"/);
    assert.match(svg, /S1/);
    assert.match(svg, /S2/);
    assert.match(svg, /--dlab-speed:0\.5/);
    assert.doesNotMatch(svg, /<script|onclick=|oninput=/i);
  }
  const mvp = HEART_MURMURS.find((m) => m.id === 'mitral-valve-prolapse');
  const svgVal = renderPhonocardiogramSvg({ murmur: mvp, maneuverId: 'valsalva', speed: 1, playing: false });
  const svgSq = renderPhonocardiogramSvg({ murmur: mvp, maneuverId: 'squatting', speed: 1, playing: false });
  assert.notEqual(svgVal, svgSq, 'MVP phonocardiogram must visually update between Valsalva and Squatting');
});

test('LUNG_SOUNDS (5) and renderBreathWaveSvg produce valid safe waveforms', () => {
  assert.equal(LUNG_SOUNDS.length, 5);
  assert.deepEqual(
    LUNG_SOUNDS.map((l) => l.id),
    ['normal-vesicular', 'wheeze', 'fine-crackles', 'stridor', 'pleural-rub'],
  );
  for (const l of LUNG_SOUNDS) {
    assert.ok(l.name && l.phase && l.quality && l.plainEnglish && l.mechanism && Array.isArray(l.classicCauses) && l.classicCauses.length >= 1 && l.trap, `${l.id} metadata`);
    const svg = renderBreathWaveSvg({ lung: l, speed: 0.5, playing: true });
    assert.match(svg, /<svg\b[^>]*viewBox="0 0 680 185"/);
    assert.match(svg, /INSPIRATION/);
    assert.match(svg, /EXPIRATION/);
    assert.match(svg, /--dlab-speed:0\.5/);
    assert.doesNotMatch(svg, /<script|onclick=|oninput=/i);
  }
});

test('RADIOLOGY_PLATES (8) cover CXR, Head CT, and Abdominal X-Ray with interactive Pin Test SVGs', () => {
  assert.equal(RADIOLOGY_PLATES.length, 8);
  const modalities = new Set(RADIOLOGY_PLATES.map((p) => p.modality));
  assert.ok(modalities.has('CXR'), 'includes CXR plates');
  assert.ok(modalities.has('Head CT'), 'includes Head CT plates');
  assert.ok(modalities.has('Abdominal X-Ray'), 'includes Abdominal X-Ray plates');

  for (const plate of RADIOLOGY_PLATES) {
    assert.ok(plate.id && plate.title && plate.clinicalCue && plate.plainEnglish && plate.findingSummary && plate.lookalike, `${plate.id} metadata`);
    assert.ok(Array.isArray(plate.landmarks) && plate.landmarks.length >= 4 && plate.landmarks.length <= 5, `${plate.id} has 4–5 landmarks`);
    assert.equal(typeof plate.renderSvg, 'function');

    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const normalSvg = plate.renderSvg({ pinTest: false, activePin: 1 });
    assert.match(normalSvg, /<svg\b[^>]*viewBox="0 0 640 420"/);
    assert.doesNotMatch(normalSvg, /<script|onclick=|oninput=/i);
    for (const lm of plate.landmarks) {
      assert.ok(normalSvg.includes(`data-dlab-pin="${lm.n}"`), `${plate.id} includes pin ${lm.n}`);
      assert.ok(normalSvg.includes(esc(lm.label)), `${plate.id} shows label "${lm.label}" when Pin Test is off`);
    }

    const maskedSvg = plate.renderSvg({ pinTest: true, revealedSet: new Set([1]), activePin: 2 });
    assert.match(maskedSvg, /<svg\b[^>]*viewBox="0 0 640 420"/);
    assert.doesNotMatch(maskedSvg, /<script|onclick=|oninput=/i);
    assert.ok(maskedSvg.includes(esc(plate.landmarks[0].label)), `${plate.id} reveals pin #1 when in revealedSet`);
    assert.ok(maskedSvg.includes('Pin #2 (tap to reveal)'), `${plate.id} masks unrevealed pin #2 in Pin Test mode`);
  }
});

test('buildDiagnosticsRequest (TOOL_TASKS.diagnostics) and validateDiagnosticsCase enforce schema & hygiene', () => {
  assert.equal(TOOL_TASKS.diagnostics, buildDiagnosticsRequest);

  for (const modality of ['any', 'cxr', 'head-ct', 'abdo-xr', 'murmur', 'lung']) {
    const req = buildDiagnosticsRequest({ modality, focus: 'Mitral stenosis', exam: 'step2', avoid: ['Aortic stenosis'] });
    assert.equal(req.maxTokens, 4500);
    assert.equal(req.temperature, 0.75);
    assert.match(req.system, /Output ONLY valid JSON/);
    assert.match(req.system, /"landmarks"/);
    assert.match(req.system, /"maneuvers"/);
    assert.match(req.messages[0].content, /Mitral stenosis/);
    assert.match(req.messages[0].content, /Aortic stenosis/);
  }

  const valid = validateDiagnosticsCase({
    modality: 'murmur',
    title: 'Exertional Syncope in a Young Athlete',
    answer: 'Hypertrophic obstructive cardiomyopathy',
    vignette: 'A 19-year-old basketball player collapses during practice.',
    finding_cue: 'Harsh crescendo-decrescendo systolic murmur at the LLSB that increases with Valsalva.',
    question: 'Which of the following is the most likely diagnosis?',
    choices: ['HOCM', 'Aortic stenosis', 'Mitral regurgitation', 'VSD'],
    correct: 0,
    landmarks: Array.from({ length: 12 }, (_, i) => ({ name: `L${i}`, detail: `D${i}`, guided: i < 2 })),
    maneuvers: Array.from({ length: 9 }, (_, i) => ({ maneuver: `M${i}`, effect: 'Louder', why: `W${i}` })),
    plain_english: 'Thick wall narrows outflow when the heart has less blood.',
    mechanism: 'Asymmetric septal hypertrophy causes systolic anterior motion.',
    lookalike: 'Aortic stenosis radiates to carotids and softens with Valsalva.',
    management: 'Beta-blocker therapy and avoid dehydration.',
    high_yield: 'Valsalva increases HOCM and MVP murmurs.',
  });
  assert.ok(valid);
  assert.equal(valid.modality, 'murmur');
  assert.equal(valid.landmarks.length, 8, 'landmarks capped at 8');
  assert.equal(valid.maneuvers.length, 6, 'maneuvers capped at 6');
  assert.equal(valid.correct, 0);

  // Alias normalization
  assert.equal(
    validateDiagnosticsCase({
      modality: 'Chest X-Ray',
      vignette: 'Dyspnea and tracheal deviation.',
      choices: ['Tension pneumothorax', 'Pneumonia', 'CHF'],
      correct: 0,
    })?.modality,
    'cxr',
  );

  // Reject invalid payloads
  assert.equal(validateDiagnosticsCase(null), null);
  assert.equal(validateDiagnosticsCase({ modality: 'unknown-xyz', vignette: 'v', choices: ['a', 'b', 'c'], correct: 0 }), null);
  assert.equal(validateDiagnosticsCase({ modality: 'cxr', vignette: 'v', choices: ['a', 'b'], correct: 0 }), null, '<3 choices');
  assert.equal(validateDiagnosticsCase({ modality: 'cxr', vignette: 'v', choices: ['A', 'a', 'B'], correct: 0 }), null, 'case-insensitive duplicate choices');
  assert.equal(validateDiagnosticsCase({ modality: 'cxr', vignette: 'v', choices: ['a', 'b', 'c'], correct: 3 }), null, 'correct out of bounds');
  assert.equal(validateDiagnosticsCase({ modality: 'cxr', choices: ['a', 'b', 'c'], correct: 0 }), null, 'missing vignette and finding_cue');
});

test('motion-lab.js ships 8 scenes including nephron-diuretics & cardiac-cycle + top Generative Studio bar', () => {
  assert.equal(MOTION_SCENES.length, 8);
  const nephron = MOTION_SCENES.find((s) => s.id === 'nephron-diuretics');
  const cardiac = MOTION_SCENES.find((s) => s.id === 'cardiac-cycle');
  assert.ok(nephron, 'includes nephron-diuretics scene');
  assert.ok(cardiac, 'includes cardiac-cycle scene');
  assert.equal(nephron.modes.length, 5);
  assert.equal(nephron.steps.length, 4);
  assert.equal(cardiac.modes.length, 4);
  assert.equal(cardiac.steps.length, 5);

  for (const sc of [nephron, cardiac]) {
    for (const item of [...sc.legend.moving, ...sc.legend.static]) {
      assert.ok(item.label && /^#[0-9a-f]{6}$/i.test(item.color), `${sc.id} legend uses strict 6-digit hex`);
    }
    for (const m of sc.modes) {
      for (let step = 0; step < sc.steps.length; step++) {
        const svg = sc.renderSvg({ mode: m.id, step, paused: false });
        assert.match(svg, /<svg\b[^>]*viewBox="0 0 800 440"/);
        assert.doesNotMatch(svg, /<script|onclick=|oninput=/i);
      }
    }
  }

  const loopSvg = nephron.renderSvg({ mode: 'loop', step: 3 });
  assert.match(loopSvg, /NKCC2/);
  assert.match(loopSvg, /NCC/);
  assert.match(loopSvg, /ENaC/);
  const asSvg = cardiac.renderSvg({ mode: 'aortic-stenosis', step: 2 });
  assert.match(asSvg, /Wiggers/);
  assert.match(asSvg, /S1/);
  assert.match(asSvg, /S2/);

  const css = fs.readFileSync('frontend/css/app.css', 'utf8');
  const mlabSrc = fs.readFileSync('frontend/js/motion-lab.js', 'utf8');
  const usedVars = new Set([...mlabSrc.matchAll(/var\(\s*(--mlab-[a-z0-9-]+)\s*\)/g)].map((m) => m[1]));
  for (const token of usedVars) {
    assert.ok(css.includes(`${token}:`), `${token} must already be defined in frontend/css/app.css`);
  }
  assert.match(mlabSrc, /mlab-gen-studio/);
  assert.match(mlabSrc, /data-mlab-gen-topic/);
  assert.match(mlabSrc, /data-mlab-gen-go/);
  assert.match(mlabSrc, /data-mlab-gen-chip/);
});

test('stopDiagnosticsLab is Node-safe and neither diagnostics-lab.js nor motion-lab.js uses inline handlers', () => {
  assert.doesNotThrow(() => stopDiagnosticsLab());
  assert.doesNotThrow(() => stopDiagnosticsLab());

  for (const file of ['frontend/js/diagnostics-lab.js', 'frontend/js/motion-lab.js']) {
    const src = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(src, /\bonclick\s*=/i, `${file} must have zero inline onclick=`);
    assert.doesNotMatch(src, /\boninput\s*=/i, `${file} must have zero inline oninput=`);
  }
});

test('Wave 3 regression guards: strict correct index, null request body, non-finite speed, NaN step, and valid SVG XML', () => {
  // validateDiagnosticsCase rejects non-integer / coerced correct indices
  for (const badCorrect of [1.5, null, '', true, false, [], '1.5', 'abc']) {
    assert.equal(
      validateDiagnosticsCase({ modality: 'cxr', vignette: 'Test vignette', choices: ['A', 'B', 'C'], correct: badCorrect }),
      null,
      `should reject non-integer correct=${JSON.stringify(badCorrect)}`,
    );
  }
  const strZero = validateDiagnosticsCase({ modality: 'cxr', vignette: 'Test vignette', choices: ['A', 'B', 'C'], correct: '0' });
  assert.equal(strZero?.correct, 0);

  // buildDiagnosticsRequest handles null/undefined body safely
  const req = buildDiagnosticsRequest(null);
  assert.ok(req && typeof req.system === 'string' && Array.isArray(req.messages));

  // Non-finite playback speeds never leak Infinity or 0.00s into SVG CSS
  const phonoInf = renderPhonocardiogramSvg({ murmur: HEART_MURMURS[0], speed: Infinity, playing: true });
  const breathInf = renderBreathWaveSvg({ lung: LUNG_SOUNDS[0], speed: Infinity, playing: true });
  assert.doesNotMatch(phonoInf, /0\.00s|NaNs|Infinity/);
  assert.doesNotMatch(breathInf, /0\.00s|NaNs|Infinity/);

  // cardiac-cycle handles NaN step without crashing, and cardiac-tamponade escapes <10
  const cardiac = MOTION_SCENES.find((s) => s.id === 'cardiac-cycle');
  const tamp = MOTION_SCENES.find((s) => s.id === 'cardiac-tamponade');
  const nanSvg = cardiac.renderSvg({ mode: 'normal', step: Number.NaN });
  assert.match(nanSvg, /<svg\b/);
  const tampSvg = tamp.renderSvg({ mode: 'normal', step: 0 });
  assert.ok(!tampSvg.includes('(Normal <10)'), 'raw <10 must be XML-escaped');
  assert.ok(tampSvg.includes('(Normal &lt;10)'));
});

