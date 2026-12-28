import { test } from 'node:test';
import assert from 'node:assert/strict';
import { p50, saturation, o2Content, O2_DEFAULTS, pvState, pvLoop, PV_DEFAULTS, edpvr, bloodGas, readGas, hhPH } from '../frontend/js/physio-models.js';
import { renderStrip, ventricularRate, normaliseSpec } from '../frontend/js/ecg-gen.js';
import { CALCS, cleanValues, problemFrom, checkAnswer } from '../frontend/js/calc.js';
import { splitSentences, parseErrors, matchErrors, gradeSpot } from '../frontend/js/spot-pure.js';
import { parseJsonObject, validatePairs, pairToCard, validateSimState, validateDebrief, validateAsk, validateMech, validateDialogue, vitalFlag, validateEcgCase, validatePhysioScenario, cleanPhysioParams } from '../frontend/js/ai-tasks.js';
import { lessonForDialogue } from '../frontend/js/dialogue-pure.js';
import { buildPairsRequest, buildSimRequest, buildDialogueRequest, buildEcgRequest, buildPhysioRequest, buildCalcRequest, buildMechRequest, TOOL_TASKS } from '../ai/tasks/tools.js';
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

/* ---------------- ECG (drawn from the model's description) ---------------- */
test('ECG engine: rates, P waves and conduction follow the description', () => {
  const strip = (spec) => renderStrip(spec, 3);
  const rate = (spec) => ventricularRate(strip(spec).beats);
  assert.equal(rate({}), 75, 'default: normal sinus rhythm');
  assert.equal(rate({ atrial: { rate: 125 } }), 125);
  assert.equal(rate({ atrial: { kind: 'flutter', rate: 300 }, conduction: { kind: 'ratio', ratio: 2 } }), 150, 'flutter with 2:1 block');
  assert.equal(rate({ atrial: { rate: 86 }, conduction: { kind: 'complete', ventricular_rate: 40 } }), 40, 'complete block: escape rate');
  assert.equal(rate({ rhythm: { kind: 'vt', rate: 170 } }), 170);
  assert.equal(strip({ atrial: { kind: 'fibrillation' }, conduction: { ventricular_rate: 140 } }).p.length, 0, 'no P waves in fibrillation');
  const af = strip({ atrial: { kind: 'fibrillation' }, conduction: { ventricular_rate: 110 } }).beats.map((b) => b.t0);
  const rr = af.slice(1).map((t, i) => t - af[i]);
  assert.ok(Math.max(...rr) - Math.min(...rr) > 0.15, 'irregularly irregular');
  const w = strip({ conduction: { kind: 'wenckebach', pr: 0.16, pr_step: 0.08, cycle: 4 } });
  const prs = w.beats.slice(0, 3).map((b, i) => b.t0 - w.p[i]);
  assert.ok(prs[0] < prs[1] && prs[1] < prs[2] && w.p.length > w.beats.length, 'Wenckebach: PR lengthens, then a beat drops');
  const m2 = strip({ conduction: { kind: 'mobitz2', pr: 0.18, drop_every: 3 } });
  assert.ok(Math.abs(m2.beats[0].t0 - m2.p[0] - (m2.beats[1].t0 - m2.p[1])) < 1e-9 && m2.p.length > m2.beats.length, 'Mobitz II: fixed PR, dropped beats');
  const big = strip({ ectopy: { pvc_every: 2 } });
  assert.ok(big.beats.filter((b) => b.wide).length >= 5, 'bigeminy: every second beat is a wide premature complex');
  const n = strip({});
  assert.equal(n.p.length, n.beats.length, 'every sinus P has its QRS, even at the end of the strip');
  for (const spec of [{ rhythm: { kind: 'vf' } }, { rhythm: { kind: 'torsades', rate: 220 } }, { rhythm: { kind: 'asystole' } }, { rhythm: { kind: 'junctional', rate: 50 } }, { ventricle: { st: 0.25 } }, { ventricle: { delta: true, qrs: 0.12 }, conduction: { pr: 0.1 } }])
    assert.ok(strip(spec).samples.every(Number.isFinite), JSON.stringify(spec));
  // unsafe or silly values are clamped, unknown kinds fall back
  const s = normaliseSpec({ atrial: { kind: 'banana', rate: 9999 }, ventricle: { qrs: 5 }, conduction: { ratio: 99 } });
  assert.equal(s.atrial.kind, 'sinus');
  assert.equal(s.atrial.rate, 400);
  assert.equal(s.ventricle.qrs, 0.24);
  assert.equal(s.conduction.ratio, 8);
});

test('ECG cases from the model are validated', () => {
  const ok = validateEcgCase({ answer: 'Atrial flutter 2:1', vignette: 'v', question: 'q', choices: ['Atrial flutter with 2:1 block', 'Sinus tachycardia', 'Atrial fibrillation', 'AVNRT', 'Ventricular tachycardia'], correct: 0, strip: { atrial: { kind: 'flutter' } }, reading: ['Rate 150'] });
  assert.equal(ok.correct, 0);
  assert.equal(validateEcgCase({ choices: ['a', 'b', 'c'], correct: 5, strip: {} }), null, 'correct index out of range');
  assert.equal(validateEcgCase({ choices: ['a', 'a', 'b'], correct: 0, strip: {} }), null, 'duplicate choices');
  assert.equal(validateEcgCase({ choices: ['a', 'b', 'c'], correct: 0 }), null, 'no strip');
  const r = buildEcgRequest({ focus: 'heart blocks', avoid: ['Mobitz I'] });
  assert.match(r.messages[0].content, /heart blocks/);
  assert.match(r.system, /"conduction"/);
});

/* ---------------- physiology scenarios ---------------- */
test('physiology scenarios: parameters clamped, answer-safe, and the request lists the models', () => {
  const sc = validatePhysioScenario({ model: 'pv', title: 'Haemorrhage', baseline: { edv: 120 }, scenario: { edv: 40, hr: 300, nonsense: 1 }, question: 'q', choices: ['a', 'b', 'c', 'd'], correct: 2, explanation: 'e' });
  assert.deepEqual(sc.scenario, { edv: 60, hr: 150 });
  assert.equal(validatePhysioScenario({ model: 'xx', choices: ['a', 'b', 'c'], correct: 0 }), null);
  assert.equal(validatePhysioScenario({ model: 'o2', scenario: {}, choices: ['a', 'b', 'c'], correct: 0 }), null, 'a scenario must change something');
  assert.equal(cleanPhysioParams('ab', { disorder: 'racChronic', extraHCO3: 6 }).extraHCO3, 0, 'hidden alkalosis only with a high-gap acidosis');
  const ab = validatePhysioScenario({ model: 'ab', scenario: { disorder: 'hagma', severity: 0.6 }, choices: ['a', 'b', 'c', 'd'], correct: 1 });
  assert.equal(ab.baseline.disorder, 'normal');
  assert.match(buildPhysioRequest({}).system, /"o2"[\s\S]*"pv"[\s\S]*"ab"/);
  assert.doesNotMatch(buildPhysioRequest({ model: 'pv' }).system, /oxygen–haemoglobin/);
});

/* ---------------- calculation cases ---------------- */
test('calculation cases: the model chooses values, the formula computes the answer', () => {
  const v = cleanValues('aniongap', { na: '138', cl: 100, hco3: 12 });
  const p = problemFrom('aniongap', v, 'A 24-year-old with type 1 diabetes…');
  assert.equal(p.answer, 26);
  assert.ok(checkAnswer(p, '26').correct);
  assert.equal(p.vignette.startsWith('A 24-year-old'), true);
  assert.equal(cleanValues('aniongap', { na: 138, cl: 100 }), null, 'a missing value is rejected');
  assert.equal(cleanValues('calcium', { ca: 99, alb: 0 }).ca, 9.6, 'clamped to the allowed range');
  assert.ok(cleanValues('nnt', { control: 20, treated: 30 }).treated < 20, 'treated rate kept below control');
  assert.equal(problemFrom('twobytwo', cleanValues('twobytwo', { tp: 90, fn: 10, fp: 20, tn: 180, which: 'specificity' })).answer, 90);
  for (const key of Object.keys(CALCS)) assert.ok(CALCS[key].inputs.length >= 2, `${key} declares its inputs`);
  const r = buildCalcRequest({ title: 'Anion gap', inputs: CALCS.aniongap.inputs });
  assert.match(r.system, /must NOT compute or state the answer/);
  assert.match(r.messages[0].content, /na: Serum sodium, mEq\/L, 128–146/);
  assert.ok(buildCalcRequest({ title: 'x', inputs: [] }).error);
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
  assert.deepEqual(Object.keys(TOOL_TASKS).sort(), ['answercheck', 'bookcards', 'bookpick', 'calc', 'cardwhy', 'detective', 'diagnostics', 'dialogue', 'ecg', 'examq', 'mech', 'pairs', 'physio', 'scene3d', 'sim', 'visual']);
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

/* ---- donations: only real Paystack links ---- */
import { donateUrl } from '../api/_donate.js';
test('donate link accepts only Paystack payment pages', () => {
  assert.equal(donateUrl({}), null, 'no link → no button');
  assert.equal(donateUrl({ PAYSTACK_DONATE_URL: 'https://paystack.com/pay/smartmedicinelm' }), 'https://paystack.com/pay/smartmedicinelm');
  assert.equal(donateUrl({ PAYSTACK_DONATE_URL: ' https://paystack.shop/smartmedicinelm ' }), 'https://paystack.shop/smartmedicinelm');
  assert.equal(donateUrl({ PAYSTACK_DONATE_URL: 'http://paystack.com/pay/x' }), null, 'https only');
  assert.equal(donateUrl({ PAYSTACK_DONATE_URL: 'https://paystack.com.evil.example/pay/x' }), null);
  assert.equal(donateUrl({ PAYSTACK_DONATE_URL: 'https://example.com/pay/x' }), null);
  assert.equal(donateUrl({ PAYSTACK_DONATE_URL: 'not a url' }), null);
});

test('case simulator: talk to the patient (ask turn, interview start, committed diagnosis)', () => {
  const h = [{ role: 'assistant', content: '{"title":"Chest pain"}' }];
  const ask = buildSimRequest({ turn: 'ask', mode: 'interview', question: 'When did the pain start?', history: h });
  assert.ok(!ask.error);
  assert.match(ask.messages.at(-1).content, /When did the pain start\?/);
  assert.equal(ask.maxTokens, 1500);
  assert.ok(buildSimRequest({ turn: 'ask', question: '  ', history: h }).error, 'an empty question is refused');
  const start = buildSimRequest({ turn: 'start', mode: 'interview' });
  assert.match(start.messages.at(-1).content, /own words/);
  assert.doesNotMatch(buildSimRequest({ turn: 'start', mode: 'full' }).messages.at(-1).content, /own words/);
  const end = buildSimRequest({ turn: 'end', diagnosis: 'Inferior STEMI', plan: 'Cath lab', history: h });
  assert.match(end.messages.at(-1).content, /Inferior STEMI/);
  assert.match(end.messages.at(-1).content, /history_missed/);

  assert.deepEqual(validateAsk({ speaker: 'patient', reply: 'About two hours ago.', clock: 3 }), { speaker: 'patient', reply: 'About two hours ago.', clock: 3 });
  assert.equal(validateAsk({ speaker: 'robot', reply: 'Hi' }).speaker, 'patient');
  assert.equal(validateAsk({ reply: '' }), null);

  const d = validateDebrief({ diagnosis: 'STEMI', your_diagnosis: 'Partly Correct', history_asked: ['Onset'], history_missed: ['Radiation'], reasoning: [{ step: 'Asked onset', learned: '2 h', note: 'on track' }, { learned: 'no step' }] });
  assert.equal(d.yourDiagnosis, 'partly correct');
  assert.deepEqual(d.historyMissed, ['Radiation']);
  assert.equal(d.reasoning.length, 1);
  assert.equal(validateDebrief({ diagnosis: 'X', your_diagnosis: 'maybe' }).yourDiagnosis, null);
});

test('living mechanism map: request and validation', () => {
  assert.ok(buildMechRequest({}).error);
  const r = buildMechRequest({ topic: 'Myasthenia gravis' });
  assert.match(r.messages[0].content, /Myasthenia gravis/);
  assert.equal(TOOL_TASKS.mech, buildMechRequest);
  const lv = (level, n) => ({ level, summary: 's', steps: Array.from({ length: n }, (_, i) => ({ label: `${level} ${i}`, what: 'w', why: 'y' })), links: [{ from: 0, to: 9 }] });
  const m = validateMech({ title: 'MG', levels: [lv('molecule', 2), lv('patient', 3), lv('organ', 2), lv('cell', 2)], drug: { name: 'Pyridostigmine', level: 'molecule', step: 0, how: 'h' } });
  assert.deepEqual(m.levels.map((l) => l.level), ['patient', 'organ', 'cell', 'molecule'], 'ordered patient → molecule');
  assert.deepEqual(m.levels[0].links, [{ from: 0, to: 1, label: '' }, { from: 1, to: 2, label: '' }], 'bad links replaced by a simple chain');
  assert.equal(m.drug.name, 'Pyridostigmine');
  assert.equal(validateMech({ levels: [lv('patient', 2), lv('organ', 2)] }), null, 'too few levels');
});
