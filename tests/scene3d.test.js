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

test('normalizeScene3D resolves natural LLM synonyms (capillary, purple/red, efflux/influx) and de-overlaps colliding structures', () => {
  const spec = normalizeScene3D({
    title: 'Glomerular Filtration & Nephrotic Syndrome',
    subject: 'Renal',
    layout: 'capillary',
    structures: [
      { id: 'pod', label: 'Podocytes', kind: 'gate', x: 0, y: 0, color: 'purple' },
      { id: 'gbm', label: 'GBM Charge', kind: 'channel', x: 0, y: 0, color: 'red' },
    ],
    particles: [{ id: 'alb', label: 'Albumin', color: 'yellow', home: 'top' }],
    phases: [
      { name: 'Normal', explain: 'Albumin repelled.', flows: [{ particle: 'alb', through: 'gbm', dir: 'efflux', rate: 1.2 }] },
      { name: 'Nephrotic', explain: 'Effacement leaks albumin.', flows: [{ particle: 'alb', through: 'gbm', dir: 'influx', rate: 1.5 }] },
    ],
  });
  assert.equal(spec.layout, 'vessel');
  assert.equal(spec.structures[0].color, '#8b5cf6');
  assert.equal(spec.structures[1].color, '#ef4444');
  assert.equal(spec.particles[0].color, '#eab308');
  assert.ok(Math.abs(spec.structures[0].x - spec.structures[1].x) >= 1.0, 'colliding structures must be auto-separated');
  assert.equal(spec.phases[0].flows[0].dir, 'up');
  assert.equal(spec.phases[1].flows[0].dir, 'down');
});

test('mountScene3D initializes WebGL meshes, populates teaching cards, and renders a frame cleanly', async () => {
  const { mountScene3D } = await import('../frontend/js/webgl3d.js');
  let drawCalls = 0;
  const mockGl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, DEPTH_TEST: 3, ARRAY_BUFFER: 4, ELEMENT_ARRAY_BUFFER: 5,
    STATIC_DRAW: 6, FLOAT: 7, TRIANGLES: 8, UNSIGNED_SHORT: 9, COLOR_BUFFER_BIT: 10, DEPTH_BUFFER_BIT: 11,
    createShader: () => ({}), shaderSource() {}, compileShader() {}, createProgram: () => ({}),
    attachShader() {}, linkProgram() {}, useProgram() {}, enable() {},
    createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    getAttribLocation: () => 0, getUniformLocation: () => ({}),
    enableVertexAttribArray() {}, vertexAttribPointer() {},
    viewport() {}, clearColor() {}, clear() {}, uniformMatrix4fv() {}, uniform3f() {},
    drawElements() { drawCalls += 1; },
    getExtension: () => ({ loseContext() {} }),
  };
  const mock2d = {
    setTransform() {}, clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, arc() {}, fill() {}, setLineDash() {}, fillText() {}, measureText: () => ({ width: 50 }),
  };
  const nodes = new Map();
  const makeNode = (sel = '') => {
    if (nodes.has(sel)) return nodes.get(sel);
    const n = {
      innerHTML: '', textContent: '', value: '1', hidden: false, width: 340, height: 310,
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {}, removeEventListener() {},
      getBoundingClientRect: () => ({ width: 340, height: 310 }),
      getContext: (kind) => (kind === 'webgl' ? mockGl : mock2d),
      querySelector: (s) => makeNode(s),
      querySelectorAll: () => [],
    };
    if (sel) nodes.set(sel, n);
    return n;
  };
  let rafCb = null;
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origMO = globalThis.MutationObserver;
  const origRAF = globalThis.requestAnimationFrame;
  const origCAF = globalThis.cancelAnimationFrame;
  globalThis.document = { hidden: false, documentElement: { getAttribute: () => 'dark' }, body: { classList: { toggle() {}, remove() {} } }, addEventListener() {}, removeEventListener() {} };
  globalThis.window = { devicePixelRatio: 2, addEventListener() {}, removeEventListener() {} };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    const host = makeNode('host');
    const inst = mountScene3D(host, CURATED_3D_PRESETS[0]);
    assert.ok(inst.spec);
    assert.ok(nodes.get('[data-s3d-title]').textContent.includes('Resting Membrane Potential'));
    assert.ok(nodes.get('[data-s3d-explain]').textContent.length > 40);
    assert.ok(nodes.get('[data-s3d-states]').innerHTML.includes('Voltage-gated'));
    assert.equal(typeof rafCb, 'function');
    rafCb(performance.now() + 16);
    assert.ok(drawCalls > 20, `expected >20 WebGL drawElements calls, got ${drawCalls}`);
    inst.destroy();
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
    globalThis.MutationObserver = origMO;
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCAF;
  }
});

test('mountScene3D falls back cleanly to Canvas-2D when WebGL program linking fails', async () => {
  const { mountScene3D } = await import('../frontend/js/webgl3d.js');
  let rectCalls = 0;
  const mock2d = {
    setTransform() {}, clearRect() {}, fillRect() { rectCalls += 1; }, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, arc() {}, fill() {}, fillText() {}, setLineDash() {}, rect() {}, ellipse() {},
    measureText: (s) => ({ width: String(s || '').length * 6 }),
  };
  const brokenGl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, LINK_STATUS: 35714,
    createShader: () => ({}), shaderSource() {}, compileShader() {},
    createProgram: () => ({}), attachShader() {}, linkProgram() {},
    getProgramParameter: () => false,
  };
  const nodes = new Map();
  const makeNode = (sel = '') => {
    if (nodes.has(sel)) return nodes.get(sel);
    const n = {
      innerHTML: '', textContent: '', value: '1', hidden: false, width: 340, height: 310,
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      addEventListener() {}, removeEventListener() {},
      getBoundingClientRect: () => ({ width: 340, height: 310 }),
      getContext: (kind) => (kind === 'webgl' ? brokenGl : mock2d),
      querySelector: (s) => makeNode(s),
      querySelectorAll: () => [],
    };
    if (sel) nodes.set(sel, n);
    return n;
  };
  let rafCb = null;
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origMO = globalThis.MutationObserver;
  const origRAF = globalThis.requestAnimationFrame;
  const origCAF = globalThis.cancelAnimationFrame;
  globalThis.document = { hidden: false, documentElement: { getAttribute: () => 'light' }, body: { classList: { toggle() {}, remove() {} } }, addEventListener() {}, removeEventListener() {} };
  globalThis.window = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
  globalThis.MutationObserver = class { observe() {} disconnect() {} };
  globalThis.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };
  globalThis.cancelAnimationFrame = () => {};
  try {
    const inst = mountScene3D(makeNode('host'), CURATED_3D_PRESETS[0]);
    rafCb(performance.now() + 16);
    assert.ok(rectCalls > 0, 'Canvas-2D fallback should render when shader link fails');
    inst.destroy();
  } finally {
    globalThis.document = origDoc;
    globalThis.window = origWin;
    globalThis.MutationObserver = origMO;
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCAF;
  }
});

test('webgl3d, motion-lab, chat, and CSS include self-diagnosis hardening', () => {
  const glJs = fs.readFileSync(new URL('../frontend/js/webgl3d.js', import.meta.url), 'utf8');
  const mlabJs = fs.readFileSync(new URL('../frontend/js/motion-lab.js', import.meta.url), 'utf8');
  const chatJs = fs.readFileSync(new URL('../frontend/js/chat.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../frontend/css/app.css', import.meta.url), 'utf8');
  assert.match(glJs, /max\(abs\(uScale\), vec3\(0\.001\)\)/);
  assert.match(glJs, /webglcontextlost/);
  assert.match(glJs, /activePointers/);
  assert.match(glJs, /data-s3d-zoom-in/);
  assert.match(glJs, /Escape/);
  assert.match(glJs, /cw <= 0\.05/);
  assert.match(mlabJs, /let generating3d = false/);
  assert.match(chatJs, /generatingScenes3D/);
  assert.match(css, /\.mlab-3d-studio \.mlab-gen-chips/);
  assert.match(css, /body\.s3d-fs-open/);
});



