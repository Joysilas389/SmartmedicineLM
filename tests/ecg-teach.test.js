import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderStrip, annotateStrip } from '../frontend/js/ecg-gen.js';
import { TOOL_TASKS } from '../ai/tasks/tools.js';
import { validateEcgCase } from '../frontend/js/ai-tasks.js';

const ann = (spec, seed = 3) => {
  const r = renderStrip(spec, seed);
  return { r, a: annotateStrip(r) };
};
const insideQrs = (r, t) => r.beats.some((b) => t > b.t0 - 0.02 && t < b.t0 + b.qrs + 0.02);

test('atrial fibrillation: arrow on the trembling baseline, short and long gaps measured', () => {
  const { r, a } = ann({ atrial: { kind: 'fibrillation' }, conduction: { ventricular_rate: 110 } });
  const af = a.pointers.find((p) => /No P waves/.test(p.label));
  assert.ok(af && !insideQrs(r, af.t), 'the arrow points at baseline, not at a beat');
  const gaps = a.spans.filter((s) => /gap/.test(s.label));
  assert.equal(gaps.length, 2);
  assert.ok(gaps[0].t2 - gaps[0].t1 < gaps[1].t2 - gaps[1].t1);
  assert.match(gaps[1].label, /irregularly irregular/);
});

test('normal sinus: P wave arrow, PR/QRS/QT brackets and the rate from the gap', () => {
  const { r, a } = ann({});
  const pw = a.pointers.find((p) => /P wave/.test(p.label));
  assert.ok(r.p.includes(pw.t));
  assert.ok(a.spans.some((s) => /^PR 0\.16 s/.test(s.label)));
  assert.ok(a.spans.some((s) => /^QRS 0\.08 s: narrow/.test(s.label)));
  assert.ok(a.spans.some((s) => /4 large boxes → 300 ÷ 4 ≈ 75\/min/.test(s.label)));
});

test('blocks: a dropped beat is a pause, not "irregular"; complete block says P waves march alone', () => {
  const { r, a } = ann({ conduction: { kind: 'mobitz2', drop_every: 3 } });
  const drop = a.pointers.find((p) => /no QRS after it/.test(p.label));
  assert.ok(drop && !r.beats.some((b) => b.t0 > drop.t && b.t0 - drop.t < 0.55));
  assert.ok(a.spans.some((s) => /Pause/.test(s.label)));
  assert.ok(!a.spans.some((s) => /irregular/.test(s.label)));
  const chb = ann({ conduction: { kind: 'complete', ventricular_rate: 40 } }).a;
  assert.ok(chb.pointers.some((p) => /complete block/.test(p.label)));
});

test('PVCs, VT, ST change and wide QRS get their own plain-language labels', () => {
  const pvc = ann({ ectopy: { pvc_every: 3 } }).a;
  assert.ok(pvc.pointers.some((p) => /Early, wide/.test(p.label)));
  assert.ok(pvc.spans.some((s) => /75\/min/.test(s.label)), 'the rate is measured between normal beats');
  assert.ok(ann({ rhythm: { kind: 'vt', rate: 180 } }).a.pointers.some((p) => /\(VT\)/.test(p.label)));
  assert.ok(ann({ ventricle: { st: 0.25 } }).a.pointers.some((p) => /ST segment raised 3 mm/.test(p.label)));
  assert.ok(ann({ ventricle: { qrs: 0.14 } }).a.spans.some((s) => /wide = slow spread/.test(s.label)));
});

test('the ECG case teaches from zero: foundations, walkthrough, synthesis and recall', () => {
  const sys = TOOL_TASKS.ecg({ focus: 'AF' }).system;
  for (const k of ['NEVER read an ECG', 'plain everyday words before medical terms', '"foundations"', '"walkthrough"', '"how"', '"see"', '"means"', '"synthesis"', '"recall"']) assert.ok(sys.includes(k), k);
  const c = validateEcgCase({
    strip: {}, choices: ['A', 'B', 'C'], correct: 0,
    foundations: 'Your heart has wiring.',
    walkthrough: [{ step: 'Rate', how: 'count', see: '17 spikes', means: 'fast' }, { nope: 1 }],
    synthesis: 'x + y = AF!', recall: [{ q: 'Why?', a: 'Because.' }],
  });
  assert.equal(c.walkthrough.length, 1);
  assert.equal(c.foundations, 'Your heart has wiring.');
  assert.equal(c.recall.length, 1);
});
