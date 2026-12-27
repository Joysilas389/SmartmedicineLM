import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SCENE3D_LAYOUTS,
  SCENE3D_KINDS,
  CURATED_3D_PRESETS,
  normalizeScene3D,
  evaluateCurve,
  resolveColorRgb,
  resolveColorHex,
} from '../frontend/js/scene3d-spec.js';
import { TOOL_TASKS, buildScene3DRequest } from '../ai/tasks/tools.js';

test('CURATED_3D_PRESETS ships 12 complete offline USMLE Step 1 3D models across all 12 core disciplines', () => {
  assert.equal(CURATED_3D_PRESETS.length, 12);
  const subjects = CURATED_3D_PRESETS.map((p) => p.subject.toLowerCase()).join(' | ');
  for (const needed of ['neuro', 'immunology', 'renal', 'biochemistry', 'cardiovascular', 'endocrine', 'microbiology', 'pharmacology', 'psychiatry', 'pathology', 'pathophysiology', 'gastroenterology']) {
    assert.ok(subjects.includes(needed), `expected discipline "${needed}" in CURATED_3D_PRESETS`);
  }
  for (const preset of CURATED_3D_PRESETS) {
    assert.ok(SCENE3D_LAYOUTS.includes(preset.layout), `valid layout for ${preset.title}`);
    assert.ok(preset.structures.length >= 3, `structures for ${preset.title}`);
    assert.ok(preset.particles.length >= 2, `particles for ${preset.title}`);
    assert.ok(preset.phases.length >= 4, `phases for ${preset.title}`);
    assert.ok(preset.curve && preset.curve.points.length >= 4, `curve for ${preset.title}`);
    for (const ph of preset.phases) {
      assert.ok(ph.explain.length > 40, `plain-English explain in ${preset.title}`);
      assert.ok(ph.highYield.length > 30, `highYield in ${preset.title}`);
      assert.ok(ph.bottomLine.length > 15, `bottomLine in ${preset.title}`);
    }
  }
});

test('normalizeScene3D clamps coordinates, validates kinds/layouts, resolves colors, and rejects invalid specs', () => {
  assert.equal(normalizeScene3D(null), null);
  assert.equal(normalizeScene3D({ title: 'Empty' }), null);
  const spec = normalizeScene3D({
    title: '  Custom Enzyme Inhibition  ',
    layout: 'UNKNOWN_LAYOUT',
    structures: [{ id: 'enz', label: 'Enzyme', kind: 'enzyme', x: 99, y: -99, z: 5, color: '#ff00aa' }],
    particles: [{ id: 'sub', label: 'Substrate', color: 'emerald', count: 100, home: 'top' }],
    phases: [
      { name: 'Step 1', explain: 'Normal binding.', open: { enz: 2 }, flows: [{ particle: 'sub', through: 'enz', dir: 'down', rate: 5 }] },
      { name: 'Step 2', explain: 'Blocked.', open: { enz: -1 }, inactivated: { enz: 1 } },
    ],
  });
  assert.equal(spec.layout, 'membrane');
  assert.equal(spec.structures[0].x, 2.4);
  assert.equal(spec.structures[0].y, -1.35);
  assert.equal(spec.structures[0].z, 0.85);
  assert.equal(spec.structures[0].color, '#ff00aa');
  assert.equal(spec.particles[0].count, 22);
  assert.equal(spec.phases[0].open.enz, 1);
  assert.equal(spec.phases[1].open.enz, 0);
  assert.equal(spec.phases[0].flows[0].rate, 2.2);
  assert.deepEqual(resolveColorRgb('amber'), [0.96, 0.62, 0.08]);
  assert.equal(resolveColorHex('cyan'), '#06b6d4');
  assert.ok(SCENE3D_KINDS.includes('helix'));
});

test('evaluateCurve interpolates smoothly across physiological points', () => {
  const ap = CURATED_3D_PRESETS[0].curve;
  assert.equal(evaluateCurve(ap, 0), -70);
  assert.equal(evaluateCurve(ap, 0.38), 30);
  assert.equal(evaluateCurve(ap, 0.8), -90);
  assert.equal(evaluateCurve(ap, 1), -70);
  const mid = evaluateCurve(ap, 0.3);
  assert.ok(mid > -55 && mid < 30, `expected upstroke value between -55 and 30, got ${mid}`);
});

test('TOOL_TASKS.scene3d builds a valid JSON-only 3D generation request', () => {
  assert.equal(TOOL_TASKS.scene3d, buildScene3DRequest);
  const err = buildScene3DRequest({});
  assert.ok(err.error);
  const req = buildScene3DRequest({ concept: 'Complement MAC pore', context: 'C5b-9 punches holes in Neisseria.', exam: 'usmle1' });
  assert.match(req.system, /USMLE Step 1/);
  assert.match(req.system, /membrane\|synapse\|vessel\|molecular\|organelle/);
  assert.match(req.messages[0].content, /Complement MAC pore/);
  assert.ok(req.maxTokens >= 1500);
});

test('3D frontend modules have zero inline handlers and are wired into chat.js and motion-lab.js', () => {
  for (const rel of ['../frontend/js/scene3d-spec.js', '../frontend/js/webgl3d.js']) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\bon(click|input|change|keydown)=/i, `${rel} must have zero inline handlers`);
  }
  const chatSrc = fs.readFileSync(new URL('../frontend/js/chat.js', import.meta.url), 'utf8');
  assert.match(chatSrc, /data-action="visualize-3d"/);
  assert.match(chatSrc, /destroyAllScenes3D\(\)/);
  const mlabSrc = fs.readFileSync(new URL('../frontend/js/motion-lab.js', import.meta.url), 'utf8');
  assert.match(mlabSrc, /data-mlab-3d-go/);
  assert.match(mlabSrc, /data-mlab-3d-preset="/);
});
