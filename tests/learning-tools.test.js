import { test } from 'node:test';
import assert from 'node:assert/strict';
import { p50, saturation, o2Content, O2_DEFAULTS, pvState, pvLoop, PV_DEFAULTS, edpvr, bloodGas, readGas, hhPH } from '../frontend/js/physio-models.js';
import { PATTERNS, renderStrip, ventricularRate, choicesFor, seeded } from '../frontend/js/ecg-gen.js';
import { splitSentences, parseErrors, matchErrors, gradeSpot } from '../frontend/js/spot-pure.js';
import { parseJsonObject, validatePairs, pairToCard, validateSimState, validateDebrief, validateDialogue, vitalFlag } from '../frontend/js/ai-tasks.js';
import { lessonForDialogue } from '../frontend/js/dialogue-pure.js';
import { buildPairsRequest, buildSimRequest, buildDialogueRequest, TOOL_TASKS } from '../ai/tasks/tools.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { bookletInstructions, prepareBooklet, prepareRepair } from '../ai/teacher/booklet.js';

/* ---------------- physiology ---------------- */
test('oxygen curve: textbook anchor points and the direction of every shift', () => {
  const P = p50(O2_DEFAULTS);
  assert.ok(Math.abs(P - 26.8) < 0.01);
  assert.ok(Math.abs(saturation(100, P) - 0.97) < 0.01, 'about 97% at PO2 100');
  assert.ok(Math.abs(saturation(40, P) - 0.75) < 0.01, 'about 75% at PO2 40');
  assert.ok(Math.abs(o2Content(100) - 20) < 0.5, 'arterial content about 20 mL/dL');
  assert.ok(p50({ ...O2_DEFAULTS, pH: 7.2 }) > P, 'acid shifts right (Bohr)');
  assert.ok(p50({ ...O2_DEFAULTS, temp: 40 }) > P, 'heat shifts right');
  assert.ok(p50({ ...O2_DEFAULTS, bpg: 1.6 }) > P, '2,3-BPG shifts right');
  assert.ok(p50({ ...O2_DEFAULTS, fetal: true }) < P, 'fetal haemoglobin shifts left');
  assert.ok(p50({ ...O2_DEFAULTS, coHb: 0.3 }) < P, 'carbon monoxide shifts left');
  assert.ok(o2Content(100, { ...O2_DEFAULTS, coHb: 0.3 }) < o2Content(100) * 0.75, 'carbon monoxide cuts content');
  assert.ok(o2Content(100, { ...O2_DEFAULTS, hb: 7 }) < 10, 'anaemia cuts content at normal saturation');
});

test('pressure–volume loop: normal values and the classic interventions', () => {
  const n = pvState();
  assert.ok(n.ef > 0.53 && n.ef < 0.62, `EF ${n.ef}`);
  assert.ok(n.edp > 6 && n.edp < 12, `EDP ${n.edp}`);
  assert.ok(n.sv > 60 && n.sv < 75);
  assert.ok(pvState({ edv: 150 }).sv > n.sv, 'Frank–Starling: more preload, more stroke volume');
  assert.ok(pvState({ ea: 3.2 }).sv < n.sv && pvState({ ea: 3.2 }).pes > n.pes, 'afterload: less stroke volume, higher pressure');
  assert.ok(pvState({ ees: 3.8 }).esv < n.esv, 'inotrope empties further');
  assert.ok(pvState({ ees: 0.9, edv: 190 }).ef < 0.4, 'systolic failure: low EF');
  assert.ok(edpvr(110, 0.038) > edpvr(110, 0.028) * 2, 'stiff ventricle: much higher filling pressure at the same volume');
  const loop = pvLoop(PV_DEFAULTS);
  const vs = loop.map((p) => p[0]);
  assert.ok(Math.abs(Math.max(...vs) - n.edv) < 0.5 && Math.abs(Math.min(...vs) - n.esv) < 0.5, 'loop spans EDV to ESV');
});

test('acid–base: compensation rules, anion gap, delta ratio and the reading', () => {
  assert.ok(Math.abs(hhPH(24, 40) - 7.4) < 0.01);
  const a = bloodGas({ disorder: 'hagma', severity: 0.5 });
  assert.ok(Math.abs(a.pco2 - (1.5 * a.hco3 + 8)) < 0.01, "Winter's formula");
  assert.ok(a.ph < 7.35 && a.ag > 14);
  assert.ok(Math.abs(a.deltaRatio - 1) < 0.01, 'pure high-gap acidosis: delta ratio 1');
  const mixed = bloodGas({ disorder: 'hagma', severity: 0.6, extraHCO3: 6 });
  assert.ok(mixed.deltaRatio > 2);
  assert.match(readGas(mixed).join(' '), /metabolic alkalosis is also present/);
  const extra = bloodGas({ disorder: 'hagma', severity: 0.5, extraCO2: 8 });
  assert.match(readGas(extra).join(' '), /additional respiratory acidosis/);
  const ra = bloodGas({ disorder: 'racAcute', severity: 0.5 });
  const rc = bloodGas({ disorder: 'racChronic', severity: 0.5 });
  assert.ok(rc.hco3 > ra.hco3 && rc.ph > ra.ph, 'chronic respiratory acidosis is better compensated');
  assert.ok(bloodGas({ disorder: 'metalk', severity: 0.5 }).ph > 7.45);
  assert.ok(bloodGas({ disorder: 'nagma', severity: 0.5 }).ag === 12);
});

/* ---------------- ECG ---------------- */
test('ECG strips: rates, P waves and dropped beats match each pattern', () => {
  const rate = (k) => ventricularRate(renderStrip(k, 3).beats);
  assert.equal(rate('normal'), 75);
  assert.equal(rate('sinusTachy'), 125);
  assert.equal(rate('sinusBrady'), 45);
  assert.equal(rate('avb3'), 40);
  assert.equal(rate('vt'), 170);
  assert.equal(renderStrip('afib', 3).p.length, 0, 'no P waves in atrial fibrillation');
  const m1 = renderStrip('mobitz1', 3);
  assert.ok(m1.p.length > m1.beats.length, 'Wenckebach drops beats');
  const prs = m1.beats.slice(0, 3).map((b, i) => b.t0 - m1.p[i]);
  assert.ok(prs[0] < prs[1] && prs[1] < prs[2], 'PR lengthens');
  const m2 = renderStrip('mobitz2', 3);
  const pr2 = m2.beats.slice(0, 2).map((b, i) => b.t0 - m2.p[i]);
  assert.ok(Math.abs(pr2[0] - pr2[1]) < 1e-9, 'Mobitz II: constant PR');
  // AFib RR is irregular
  const af = renderStrip('afib', 5).beats.map((b) => b.t0);
  const rr = af.slice(1).map((t, i) => t - af[i]);
  assert.ok(Math.max(...rr) - Math.min(...rr) > 0.15);
  // every pattern samples cleanly
  for (const k of Object.keys(PATTERNS)) {
    const s = renderStrip(k, 2).samples;
    assert.ok(s.every(Number.isFinite), k);
  }
  const c = choicesFor('mobitz1', seeded(4));
  assert.equal(new Set(c).size, 5);
  assert.ok(c.includes('mobitz1') && c.includes('mobitz2'), 'the look-alike is offered');
});

/* ---------------- spot the error ---------------- */
test('spot the error: sentences, matching and marking', () => {
  const text = 'Exfoliative toxin cleaves desmoglein-3 in the skin. The split is superficial, e.g. in the granular layer. Fluid fills the gap at 0.5 mm depth. Mucosa is spared.';
  const s = splitSentences(text);
  assert.equal(s.length, 4, JSON.stringify(s));
  const errors = parseErrors('```errors\n[{"wrong":"Exfoliative toxin cleaves desmoglein-3 in the skin.","correct":"It cleaves desmoglein-1.","why":"Skin relies on desmoglein-1.","kind":"fact"},{"wrong":"Mucosa is not spared at all","correct":"Mucosa is spared.","why":"x"}]\n```');
  assert.equal(errors.length, 2);
  const at = matchErrors(s, errors);
  assert.equal(at[0], 0);
  const g = gradeSpot(new Set([0, 2]), at);
  assert.deepEqual(g.found, [0]);
  assert.ok(g.falseFlags.includes(2));
  assert.equal(parseErrors('no json').length, 0);
});

test('spot the error: server mode is lean and asks for the hidden errors block', () => {
  const r = buildTeachingRequest({ messages: [{ role: 'user', content: 'Nephrotic syndrome' }], controls: { mode: 'spoterror' } });
  assert.equal(r.mode, 'spoterror');
  assert.match(r.system, /exactly 3 planted errors/);
  assert.match(r.system, /```errors/);
  assert.doesNotMatch(r.system, /flowchart TD/);
});

/* ---------------- repair booklet ---------------- */
test('repair booklet: missed questions are sanitised and each page targets the trap', () => {
  const rep = prepareRepair([{ concept: 'Impetigo', stem: 'A child <script>x</script> with bullae', chosen: 'Streptococcus pyogenes', correct: 'Staphylococcus aureus', error: 'Differential confusion' }, { bad: 1 }]);
  assert.equal(rep.length, 1);
  assert.doesNotMatch(rep[0].stem, /[<>]/);
  const b = prepareBooklet({ total: 1, start: 1, end: 1, repair: rep });
  const t = bookletInstructions(b);
  assert.match(t, /REPAIR BOOKLET/);
  assert.match(t, /Why <the option they chose> was tempting/);
  assert.match(t, /Learner chose: Streptococcus pyogenes/);
});

test('step-through and story-map rules are in the drawing instructions', () => {
  const t = bookletInstructions(prepareBooklet({ total: 4, perBatch: 2, start: 1, end: 2, topic: 'micro' }));
  assert.match(t, /data-step="1"/);
  assert.match(t, /\[!BRIDGE\]/);
});

/* ---------------- generation tasks ---------------- */
test('generation tasks: input validation and budgets', () => {
  assert.ok(buildPairsRequest({}).error);
  const p = buildPairsRequest({ topic: 'fungal infections', count: 50, avoid: ['A vs B'] });
  assert.match(p.messages[0].content, /Write 8 look-alike pairs/);
  assert.match(p.messages[0].content, /- A vs B/);
  assert.ok(buildSimRequest({ turn: 'act' }).error, 'acting needs a started case');
  const s = buildSimRequest({ turn: 'start', setting: 'nowhere', topic: 'chest pain' });
  assert.match(s.messages[0].content, /emergency department/);
  assert.match(s.messages[0].content, /chest pain/);
  const a = buildSimRequest({ turn: 'act', history: [{ role: 'assistant', content: '{"clock":0}' }], orders: 'ECG', advance: '15 minutes' });
  assert.equal(a.messages.length, 2);
  assert.match(a.messages[1].content, /ECG/);
  assert.ok(buildDialogueRequest({ text: 'short' }).error);
  assert.ok(buildDialogueRequest({ text: 'x'.repeat(400) }).maxTokens > 1000);
  assert.deepEqual(Object.keys(TOOL_TASKS).sort(), ['dialogue', 'pairs', 'sim']);
});

test('generation results: parsing and validation', () => {
  assert.deepEqual(parseJsonObject('Here: ```json\n{"a":1}\n```'), { a: 1 });
  assert.equal(parseJsonObject('nothing'), null);
  const pairs = validatePairs({ pairs: [{ a: 'Mucor', b: 'Aspergillus', pivot: 'hyphae', a_feature: 'broad non-septate, right angles', b_feature: 'septate, acute angles' }, { a: 'Mucor', b: 'Aspergillus', a_feature: 'x', b_feature: 'y' }, { a: 'X', b: 'X', a_feature: 'x', b_feature: 'y' }] });
  assert.equal(pairs.length, 1, 'duplicates and self-pairs dropped');
  assert.match(pairToCard(pairs[0]).q, /^Mucor or Aspergillus\?/);
  assert.equal(pairToCard(pairs[0]).type, 'Look-alike pair');
  const st = validateSimState({ title: 'Chest pain', presentation: 'A man with pain', vitals: { hr: '128', bp: '84/50' } }, 'start');
  assert.equal(st.vitals.hr, 128);
  assert.equal(validateSimState({ title: 'x' }, 'start'), null);
  assert.equal(vitalFlag('bp', '84/50'), 'low');
  assert.equal(vitalFlag('hr', 128), 'warn');
  assert.equal(vitalFlag('spo2', 85), 'low');
  assert.equal(vitalFlag('temp', 37), '');
  assert.equal(validateDebrief({ diagnosis: 'PE', score: 140 }).score, 100);
  assert.equal(validateDialogue({ lines: [{ who: 'tutor', text: 'a' }] }), null);
  assert.equal(validateDialogue({ lines: Array.from({ length: 6 }, (_, i) => ({ who: i % 2 ? 'student' : 'TUTOR', text: 't' })) }).lines[0].who, 'tutor');
});

test('dialogue source text drops drawings and machine blocks', () => {
  const t = lessonForDialogue('## A\nText ==clue== [S1].\n```svg\n<svg/>\n```\n> [!MEMORY]\n> Fact\n```errors\n[]\n```');
  assert.doesNotMatch(t, /svg|errors|\[S1\]|==|\[!MEMORY\]/);
  assert.match(t, /clue/);
});
