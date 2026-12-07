import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderStrip, annotateStrip, annotateGuidedStrip, annotateWithAiLabels } from '../frontend/js/ecg-gen.js';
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

test('the ECG case teaches from zero: foundations, walkthrough, synthesis, recall, and AI strip_labels', () => {
  const sys = TOOL_TASKS.ecg({ focus: 'AF' }).system;
  for (const k of ['NEVER read an ECG', 'plain everyday words before medical terms', '"strip_labels"', '"foundations"', '"walkthrough"', '"how"', '"see"', '"means"', '"synthesis"', '"recall"']) assert.ok(sys.includes(k), k);
  const c = validateEcgCase({
    strip: { ventricle: { st: 0.25, t_amp: 0.8 } },
    choices: ['Inferior STEMI', 'Pericarditis', 'Hyperkalemia'],
    correct: 0,
    strip_labels: [
      { target: 'st', label: 'ST elevated +2.5 mm', guided: true },
      { target: 't', label: 'Hyperacute T wave (early STEMI)', guided: false },
      { target: 'invalid_target', label: 'should be filtered', guided: true },
    ],
    foundations: 'Your heart has wiring.',
    walkthrough: [{ step: 'Rate', how: 'count', see: '17 spikes', means: 'fast' }, { nope: 1 }],
    synthesis: 'x + y = STEMI!',
    recall: [{ q: 'Why?', a: 'Because.' }],
  });
  assert.equal(c.walkthrough.length, 1);
  assert.equal(c.foundations, 'Your heart has wiring.');
  assert.equal(c.recall.length, 1);
  assert.equal(c.strip_labels.length, 2, 'keeps valid wave anchors and drops unknown targets');

  const r = renderStrip(c.strip, 3);
  const guided = annotateWithAiLabels(r, c.strip_labels, { mode: 'guided' });
  assert.ok(guided.pointers.some((p) => p.label === 'ST elevated +2.5 mm'), 'guided mode shows non-spoiler AI observation');
  assert.ok(!guided.pointers.some((p) => /early STEMI/.test(p.label)), 'guided mode hides diagnostic spoiler');
  assert.ok(guided.spans.length >= 2, 'guided mode includes exact interval measurements');

  const full = annotateWithAiLabels(r, c.strip_labels, { mode: 'full' });
  assert.ok(full.pointers.some((p) => p.label === 'Hyperacute T wave (early STEMI)'), 'full mode snaps diagnostic AI label onto drawn T wave');
  assert.equal(annotateWithAiLabels(r, c.strip_labels, { mode: 'off' }), null, 'off mode yields raw exam strip');
  assert.ok(annotateGuidedStrip(r, []).pointers.length >= 3, 'guided fallback still labels real waves even without AI labels');
});

test('mobile responsiveness: Practice cards & Clinical Detective stepper never truncate labels with ellipsis', () => {
  const css = fs.readFileSync('frontend/css/app.css', 'utf8');
  const cdBlock = css.slice(css.indexOf('.cd-step-lbl'), css.indexOf('.cd-step small'));
  assert.doesNotMatch(cdBlock, /text-overflow:\s*ellipsis/, 'Clinical Detective stage labels must wrap cleanly, never truncate');
  const mlabBlock = css.slice(css.indexOf('.mlab-scene-meta b'), css.indexOf('.mlab-intuition-card'));
  assert.doesNotMatch(mlabBlock, /text-overflow:\s*ellipsis/, 'Visual Lab scene cards must show complete text on mobile');
  assert.match(css, /\.ecga-label-bar\b/, 'ECG Academy must style the AI Strip Labels mode bar');
});
