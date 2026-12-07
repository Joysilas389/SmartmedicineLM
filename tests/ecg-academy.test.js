import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ECG_TIERS,
  ECG_CHAPTERS,
  ECG_WAVEFORMS,
  ECG_TERRITORIES,
  axisFromAngle,
  allTopics,
  stripTopics,
} from '../frontend/js/ecg-curriculum.js';
import { renderStrip, annotateStrip } from '../frontend/js/ecg-gen.js';
import { stripSvg } from '../frontend/js/ecg-draw.js';
import { buildEcgRequest } from '../ai/tasks/tools.js';

test('ECG_CHAPTERS covers all 21 ECGBook chapters across 4 tiers with >= 150 unique topics', () => {
  assert.equal(ECG_CHAPTERS.length, 21, 'Must have all 21 chapters');
  const nums = ECG_CHAPTERS.map((c) => c.num);
  assert.deepEqual(nums, Array.from({ length: 21 }, (_, i) => i + 1));

  const tiers = new Set(ECG_CHAPTERS.map((c) => c.tier));
  for (const t of ['foundations', 'rhythms', 'pathology', 'advanced']) {
    assert.ok(tiers.has(t), `Missing tier: ${t}`);
  }
  assert.ok(ECG_TIERS.length >= 6);

  const topics = allTopics();
  assert.ok(topics.length >= 150, `Expected >= 150 topics, got ${topics.length}`);

  const ids = new Set();
  for (const t of topics) {
    assert.ok(t.id && typeof t.id === 'string', 'Every topic needs string id');
    assert.ok(!ids.has(t.id), `Duplicate topic id: ${t.id}`);
    ids.add(t.id);
    assert.ok(t.title && t.title.length >= 3, `Missing title on ${t.id}`);
    assert.equal(typeof t.hy, 'boolean', `hy must be boolean on ${t.id}`);
    assert.ok(t.plain && t.plain.length >= 20, `Missing plain-English intuition on ${t.id}`);
    assert.ok(t.cue && t.cue.length >= 15, `Missing micro-detail cue on ${t.id}`);
  }
});

test('every offline strip preset (30+) renders cleanly through renderStrip + annotateStrip + stripSvg', () => {
  const strips = stripTopics();
  assert.ok(strips.length >= 30, `Expected >= 30 strip presets, got ${strips.length}`);

  for (const t of strips) {
    const rendered = renderStrip(t.strip, 3);
    assert.ok(rendered.samples.length > 0, `No samples for ${t.id}`);
    assert.ok(rendered.samples.every(Number.isFinite), `Non-finite sample in ${t.id}`);
    const ann = annotateStrip(rendered);
    assert.ok(Array.isArray(ann.pointers) && Array.isArray(ann.spans), `Invalid annotations for ${t.id}`);
    const svg = stripSvg(rendered.samples, ann);
    assert.match(svg, /^<svg\b[\s\S]*<\/svg>$/, `Invalid SVG for ${t.id}`);
    const cleanSvg = stripSvg(rendered.samples, null);
    assert.match(cleanSvg, /^<svg\b[\s\S]*<\/svg>$/, `Invalid unlabeled SVG for ${t.id}`);
  }
});

test('ECG_WAVEFORMS includes all core & special USMLE waveforms with caliper metadata', () => {
  const expected = ['p', 'pr', 'pr-seg', 'q', 'qrs', 'j-point', 'st', 't', 'qt', 'u', 'delta', 'osborn', 'epsilon'];
  const ids = ECG_WAVEFORMS.map((w) => w.id);
  for (const id of expected) {
    assert.ok(ids.includes(id), `Missing waveform: ${id}`);
  }
  for (const w of ECG_WAVEFORMS) {
    assert.ok(Array.isArray(w.range) && w.range.length === 2 && w.range[1] > w.range[0], `Invalid range on ${w.id}`);
    assert.ok(w.plain && w.boxes && w.normal && w.physiology && w.abnormal, `Incomplete fields on ${w.id}`);
  }
});

test('ECG_TERRITORIES covers all 6 coronary walls with elevation, reciprocal, and extra leads', () => {
  const expected = ['anterior', 'inferior', 'lateral', 'posterior', 'rv', 'lmca'];
  const map = new Map(ECG_TERRITORIES.map((t) => [t.id, t]));
  for (const id of expected) {
    const terr = map.get(id);
    assert.ok(terr, `Missing territory: ${id}`);
    assert.ok(terr.artery && terr.plain && terr.cue && terr.complications && terr.pearl, `Incomplete territory ${id}`);
  }
  assert.deepEqual(map.get('anterior').elevationLeads, ['V1', 'V2', 'V3', 'V4']);
  assert.deepEqual(map.get('inferior').elevationLeads, ['II', 'III', 'aVF']);
  assert.ok(map.get('inferior').reciprocalLeads.includes('aVL'));
  assert.deepEqual(map.get('posterior').reciprocalLeads, ['V1', 'V2', 'V3']);
  assert.ok(map.get('posterior').extraLeads.includes('V7'));
  assert.ok(map.get('rv').extraLeads.includes('V4R'));
  assert.ok(map.get('lmca').elevationLeads.includes('aVR'));
});

test('axisFromAngle computes exact cardiac axis quadrants and Lead I / II / aVF polarities', () => {
  // Normal (+60°)
  const norm = axisFromAngle(60);
  assert.equal(norm.zone, 'normal');
  assert.equal(norm.leads.I.polarity, '+');
  assert.equal(norm.leads.II.polarity, '+');
  assert.equal(norm.leads.aVF.polarity, '+');

  // Physiologic left-normal (-15°): I(+), aVF(-), II(+) -> still Normal!
  const leftNorm = axisFromAngle(-15);
  assert.equal(leftNorm.zone, 'normal');
  assert.equal(leftNorm.leads.I.polarity, '+');
  assert.equal(leftNorm.leads.II.polarity, '+');
  assert.equal(leftNorm.leads.aVF.polarity, '−');

  // Boundary checks
  assert.equal(axisFromAngle(-30).zone, 'normal');
  assert.equal(axisFromAngle(90).zone, 'normal');
  assert.equal(axisFromAngle(-31).zone, 'lad');
  assert.equal(axisFromAngle(91).zone, 'rad');

  // LAD (-45°): I(+), II(-), aVF(-)
  const lad = axisFromAngle(-45);
  assert.equal(lad.zone, 'lad');
  assert.equal(lad.leads.I.polarity, '+');
  assert.equal(lad.leads.II.polarity, '−');
  assert.equal(lad.leads.aVF.polarity, '−');

  // RAD (+120°): I(-), II(+), aVF(+)
  const rad = axisFromAngle(120);
  assert.equal(rad.zone, 'rad');
  assert.equal(rad.leads.I.polarity, '−');
  assert.equal(rad.leads.II.polarity, '+');
  assert.equal(rad.leads.aVF.polarity, '+');

  // Extreme / Northwest (-135°): I(-), II(-), aVF(-), aVR(+)
  const ext = axisFromAngle(-135);
  assert.equal(ext.zone, 'extreme');
  assert.equal(ext.leads.I.polarity, '−');
  assert.equal(ext.leads.II.polarity, '−');
  assert.equal(ext.leads.aVF.polarity, '−');
  assert.equal(ext.leads.aVR.polarity, '+');

  // Wrap-around normalization
  assert.equal(axisFromAngle(420).angle, 60);
  assert.equal(axisFromAngle(-240).angle, 120);
});

test('zero inline onclick/oninput handlers in ecg.js and ecg-curriculum.js, and exports preserved', () => {
  const ecgSrc = fs.readFileSync('frontend/js/ecg.js', 'utf8');
  const curSrc = fs.readFileSync('frontend/js/ecg-curriculum.js', 'utf8');
  assert.doesNotMatch(ecgSrc, /\bonclick=/i, 'No inline onclick= in ecg.js');
  assert.doesNotMatch(ecgSrc, /\boninput=/i, 'No inline oninput= in ecg.js');
  assert.doesNotMatch(curSrc, /\bonclick=/i, 'No inline onclick= in ecg-curriculum.js');
  assert.match(ecgSrc, /export function renderEcgPractice\s*\(/, 'renderEcgPractice export must remain intact');
});

test('AI ECG prompt emphasizes plain-English-first intuition and exact small-box counts', () => {
  const req = buildEcgRequest({ focus: 'Wellens syndrome', exam: 'step1' });
  assert.match(req.system, /small boxes × 0\.04 s/);
  assert.match(req.system, /plain-English intuition/i);
  assert.match(req.system, /1 small box = 0\.04 s/);
});
