/*
 * Worked calculations. SmartMedicineLM writes the clinical case and chooses the values; the
 * formula here computes the answer and the worked solution, so the arithmetic is never the
 * model's. Each calculation declares its inputs (with allowed ranges), and solve(values)
 * returns the question, answer, tolerance and steps. make(rand) draws random values instead:
 * used only when no AI model can be reached. Pure functions (tested in node).
 */

const round = (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d;
const pick = (rand, lo, hi, d = 0) => round(lo + rand() * (hi - lo), d);

export const CALCS = {
  aniongap: {
    title: 'Anion gap',
    topic: 'Anion gap',
    inputs: [
      { key: 'na', label: 'Serum sodium', unit: 'mEq/L', min: 128, max: 146 },
      { key: 'cl', label: 'Serum chloride', unit: 'mEq/L', min: 92, max: 110 },
      { key: 'hco3', label: 'Serum bicarbonate', unit: 'mEq/L', min: 8, max: 28 },
    ],
    solve({ na, cl, hco3 }) {
      const ag = na - (cl + hco3);
      return {
        data: `Na⁺ ${na} mEq/L, Cl⁻ ${cl} mEq/L, HCO₃⁻ ${hco3} mEq/L.`,
        question: 'What is the anion gap (mEq/L)?',
        answer: ag,
        tolerance: 0.5,
        unit: 'mEq/L',
        steps: [
          'Anion gap = Na⁺ − (Cl⁻ + HCO₃⁻): the measured cation minus the measured anions.',
          `= ${na} − (${cl} + ${hco3}) = ${na} − ${cl + hco3} = ${ag}`,
          ag > 12 ? `${ag} is raised (normal about 8–12): unmeasured anions such as lactate, ketoacids, toxins or uremic acids are present.` : `${ag} is within the usual 8–12 range${hco3 < 22 ? ', so a low bicarbonate here points to a normal-gap (hyperchloremic) acidosis, e.g. diarrhea or renal tubular acidosis' : ''}.`,
        ],
      };
    },
  },
  winters: {
    title: "Winter's formula (expected PaCO₂)",
    topic: 'Acid-base disorders',
    inputs: [
      { key: 'hco3', label: 'Serum bicarbonate (metabolic acidosis)', unit: 'mEq/L', min: 8, max: 20 },
      { key: 'paco2', label: 'Measured arterial PaCO2', unit: 'mm Hg', min: 16, max: 46 },
    ],
    random(rand) {
      const hco3 = pick(rand, 8, 20);
      const expected = 1.5 * hco3 + 8;
      return { hco3, paco2: pick(rand, expected - 8, expected + 8) };
    },
    solve({ hco3, paco2 }) {
      const expected = 1.5 * hco3 + 8;
      const verdict = paco2 > expected + 2 ? 'higher than expected: a coexisting respiratory acidosis' : paco2 < expected - 2 ? 'lower than expected: a coexisting respiratory alkalosis' : 'within the expected range: appropriate respiratory compensation';
      return {
        data: `Metabolic acidosis with HCO₃⁻ ${hco3} mEq/L (measured PaCO₂ ${paco2} mm Hg).`,
        question: 'What PaCO₂ (mm Hg) do you expect with full respiratory compensation?',
        answer: round(expected, 1),
        tolerance: 2,
        unit: 'mm Hg',
        steps: [
          "Winter's formula: expected PaCO₂ = 1.5 × HCO₃⁻ + 8 (± 2).",
          `= 1.5 × ${hco3} + 8 = ${round(1.5 * hco3, 1)} + 8 = ${round(expected, 1)} (range ${round(expected - 2, 1)}–${round(expected + 2, 1)})`,
          `The measured PaCO₂ of ${paco2} is ${verdict}.`,
        ],
      };
    },
  },
  aagradient: {
    title: 'A–a gradient',
    topic: 'Gas exchange',
    inputs: [
      { key: 'age', label: 'Age', unit: 'years', min: 20, max: 80 },
      { key: 'paco2', label: 'Arterial PaCO2 on room air at sea level', unit: 'mm Hg', min: 30, max: 55 },
      { key: 'pao2', label: 'Arterial PaO2 on room air at sea level', unit: 'mm Hg', min: 55, max: 95 },
    ],
    solve({ age, paco2, pao2 }) {
      const PAO2 = 0.21 * (760 - 47) - paco2 / 0.8;
      const grad = PAO2 - pao2;
      const normal = age / 4 + 4;
      return {
        data: `A ${age}-year-old at sea level on room air: PaO₂ ${pao2} mm Hg, PaCO₂ ${paco2} mm Hg.`,
        question: 'What is the A–a gradient (mm Hg)?',
        answer: round(grad, 0),
        tolerance: 3,
        unit: 'mm Hg',
        steps: [
          'Alveolar O₂: PAO₂ = FiO₂ × (Patm − PH₂O) − PaCO₂ / 0.8.',
          `= 0.21 × (760 − 47) − ${paco2} / 0.8 = ${round(0.21 * 713, 1)} − ${round(paco2 / 0.8, 1)} = ${round(PAO2, 1)}`,
          `A–a gradient = PAO₂ − PaO₂ = ${round(PAO2, 1)} − ${pao2} = ${round(grad, 0)}`,
          `Expected for age ≈ age/4 + 4 = ${round(normal, 0)}. ${grad > normal + 5 ? 'Raised: the problem is in gas exchange (V/Q mismatch, shunt or diffusion).' : 'Normal: hypoxemia, if present, comes from hypoventilation or low inspired oxygen.'}`,
        ],
      };
    },
  },
  calcium: {
    title: 'Albumin-corrected calcium',
    topic: 'Calcium and PTH regulation',
    inputs: [
      { key: 'ca', label: 'Total serum calcium', unit: 'mg/dL', min: 6.8, max: 9.6, d: 1 },
      { key: 'alb', label: 'Serum albumin', unit: 'g/dL', min: 1.6, max: 4.0, d: 1 },
    ],
    solve({ ca, alb }) {
      const corrected = ca + 0.8 * (4 - alb);
      return {
        data: `Total calcium ${ca} mg/dL, albumin ${alb} g/dL.`,
        question: 'What is the corrected calcium (mg/dL)?',
        answer: round(corrected, 1),
        tolerance: 0.15,
        unit: 'mg/dL',
        steps: [
          'Corrected Ca = measured Ca + 0.8 × (4 − albumin): each 1 g/dL fall in albumin lowers total calcium by about 0.8 mg/dL without changing the ionised fraction.',
          `= ${ca} + 0.8 × (4 − ${alb}) = ${ca} + ${round(0.8 * (4 - alb), 2)} = ${round(corrected, 1)}`,
          corrected < 8.5 ? 'Still low: true hypocalcemia (confirm with ionised calcium).' : 'Normal once corrected: the low total calcium was mostly low albumin.',
        ],
      };
    },
  },
  osmolality: {
    title: 'Serum osmolality and osmolal gap',
    topic: 'Diffusion and osmosis',
    inputs: [
      { key: 'na', label: 'Serum sodium', unit: 'mEq/L', min: 128, max: 148 },
      { key: 'glucose', label: 'Serum glucose', unit: 'mg/dL', min: 80, max: 600 },
      { key: 'bun', label: 'Blood urea nitrogen', unit: 'mg/dL', min: 8, max: 60 },
    ],
    solve({ na, glucose, bun }) {
      const calc = 2 * na + glucose / 18 + bun / 2.8;
      return {
        data: `Na⁺ ${na} mEq/L, glucose ${glucose} mg/dL, BUN ${bun} mg/dL.`,
        question: 'What is the calculated serum osmolality (mOsm/kg)?',
        answer: round(calc, 0),
        tolerance: 2,
        unit: 'mOsm/kg',
        steps: [
          'Calculated osmolality = 2 × Na⁺ + glucose / 18 + BUN / 2.8 (sodium counts twice for its accompanying anions).',
          `= 2 × ${na} + ${glucose} / 18 + ${bun} / 2.8 = ${2 * na} + ${round(glucose / 18, 1)} + ${round(bun / 2.8, 1)} = ${round(calc, 0)}`,
          'If measured osmolality exceeds this by more than about 10, an unmeasured osmole (such as methanol or ethylene glycol) is present.',
        ],
      };
    },
  },
  clearance: {
    title: 'Creatinine clearance',
    topic: 'Glomerular filtration',
    inputs: [
      { key: 'ucr', label: 'Urine creatinine', unit: 'mg/dL', min: 40, max: 160 },
      { key: 'pcr', label: 'Plasma creatinine', unit: 'mg/dL', min: 0.8, max: 3, d: 1 },
      { key: 'v', label: 'Urine flow rate', unit: 'mL/min', min: 0.6, max: 1.4, d: 1 },
    ],
    random(rand) {
      return { ucr: pick(rand, 40, 160), pcr: pick(rand, 0.8, 3, 1), v: pick(rand, 0.6, 1.4, 1) };
    },
    solve({ ucr, pcr, v }) {
      const c = (ucr * v) / pcr;
      return {
        data: `Urine creatinine ${ucr} mg/dL, urine flow ${v} mL/min, plasma creatinine ${pcr} mg/dL.`,
        question: 'What is the creatinine clearance (mL/min)?',
        answer: round(c, 0),
        tolerance: 2,
        unit: 'mL/min',
        steps: [
          'Clearance = (U × V) / P: the volume of plasma completely cleared of creatinine per minute, which approximates GFR.',
          `= (${ucr} × ${v}) / ${pcr} = ${round(ucr * v, 1)} / ${pcr} = ${round(c, 0)}`,
          'Creatinine is slightly secreted, so this overestimates true GFR a little.',
        ],
      };
    },
  },
  twobytwo: {
    title: 'Sensitivity, specificity and predictive values',
    topic: 'Sensitivity and specificity',
    inputs: [
      { key: 'tp', label: 'True positives', unit: 'patients', min: 40, max: 95 },
      { key: 'fn', label: 'False negatives', unit: 'patients', min: 3, max: 30 },
      { key: 'fp', label: 'False positives', unit: 'patients', min: 5, max: 60 },
      { key: 'tn', label: 'True negatives', unit: 'patients', min: 100, max: 400 },
    ],
    note: 'Describe a diagnostic accuracy study of a real test against a reference standard; set "which" to one of sensitivity, specificity, PPV, NPV (the value the learner will be asked for).',
    random(rand) {
      return { tp: pick(rand, 40, 95), fn: pick(rand, 3, 30), fp: pick(rand, 5, 60), tn: pick(rand, 100, 400), which: ['sensitivity', 'specificity', 'PPV', 'NPV'][Math.floor(rand() * 4)] };
    },
    solve({ tp, fn, fp, tn, which = 'sensitivity' }) {
      if (!['sensitivity', 'specificity', 'PPV', 'NPV'].includes(which)) which = 'sensitivity';
      const vals = { sensitivity: tp / (tp + fn), specificity: tn / (tn + fp), PPV: tp / (tp + fp), NPV: tn / (tn + fn) };
      const formula = { sensitivity: 'TP / (TP + FN)', specificity: 'TN / (TN + FP)', PPV: 'TP / (TP + FP)', NPV: 'TN / (TN + FN)' }[which];
      const nums = { sensitivity: [tp, tp + fn], specificity: [tn, tn + fp], PPV: [tp, tp + fp], NPV: [tn, tn + fn] }[which];
      return {
        data: `2 × 2 table: true positives ${tp}, false negatives ${fn}, false positives ${fp}, true negatives ${tn}.`,
        question: `What is the ${which} (%)?`,
        answer: round(vals[which] * 100, 1),
        tolerance: 0.6,
        unit: '%',
        steps: [
          `${which} = ${formula}.`,
          `= ${nums[0]} / ${nums[1]} = ${round(vals[which] * 100, 1)}%`,
          which === 'sensitivity' || which === 'specificity'
            ? 'Sensitivity and specificity are properties of the test and do not change with prevalence.'
            : 'Predictive values depend on prevalence: the rarer the disease, the lower the PPV and the higher the NPV.',
        ],
      };
    },
  },
  nnt: {
    title: 'Number needed to treat',
    topic: 'Risk measures',
    inputs: [
      { key: 'control', label: 'Event rate in the control group', unit: '%', min: 10, max: 40 },
      { key: 'treated', label: 'Event rate in the treated group (lower than control)', unit: '%', min: 2, max: 38 },
    ],
    random(rand) {
      const control = pick(rand, 10, 40);
      return { control, treated: pick(rand, 2, control - 2) };
    },
    fix(v) {
      if (v.treated >= v.control) v.treated = Math.max(2, v.control - 2);
      return v;
    },
    solve({ control, treated }) {
      const arr = (control - treated) / 100;
      return {
        data: `Events occurred in ${control}% of the control group and ${treated}% of the treated group.`,
        question: 'What is the number needed to treat (round up to a whole patient)?',
        answer: Math.ceil(1 / arr),
        tolerance: 0,
        unit: 'patients',
        steps: [
          'Absolute risk reduction (ARR) = control event rate − treated event rate.',
          `ARR = ${control}% − ${treated}% = ${control - treated}% = ${round(arr, 3)}`,
          `NNT = 1 / ARR = 1 / ${round(arr, 3)} = ${round(1 / arr, 2)}, rounded up to ${Math.ceil(1 / arr)}.`,
          `Relative risk = ${treated}/${control} = ${round(treated / control, 2)}; relative risk reduction = ${round((1 - treated / control) * 100, 0)}%. The NNT is the number that means something to a patient.`,
        ],
      };
    },
  },
};

/** Random values inside each input's range (or the calculation's own random(), where values depend on each other). */
export function randomValues(key, rand = Math.random) {
  const c = CALCS[key];
  if (c.random) return c.random(rand);
  return Object.fromEntries(c.inputs.map((i) => [i.key, pick(rand, i.min, i.max, i.d || 0)]));
}

/**
 * Values from the model, made safe: every input present, a finite number, inside its range,
 * rounded to its precision, and the calculation's own constraints applied.
 */
export function cleanValues(key, raw = {}) {
  const c = CALCS[key];
  const out = {};
  for (const i of c.inputs) {
    const n = Number(raw[i.key]);
    if (!Number.isFinite(n)) return null;
    out[i.key] = round(Math.min(i.max, Math.max(i.min, n)), i.d || 0);
  }
  if (typeof raw.which === 'string') out.which = raw.which.trim();
  return c.fix ? c.fix(out) : out;
}

/** A problem from values (the model's or random): the formula computes answer and steps. */
export function problemFrom(key, values, vignette = '') {
  const c = CALCS[key];
  const r = c.solve(values);
  return { key, title: c.title, topic: c.topic, vignette, values, ...r, prompt: `${r.data} ${r.question}` };
}

export function makeProblem(key, rand = Math.random) {
  return problemFrom(key, randomValues(key, rand));
}

/** Checks a typed answer against the problem, allowing the stated tolerance. */
export function checkAnswer(problem, input) {
  const m = String(input).replace(',', '.').match(/-?\d+(\.\d+)?|-?\.\d+/);
  if (!m) return { valid: false }; // no number typed at all
  const v = Number(m[0]);
  if (!Number.isFinite(v)) return { valid: false };
  return { valid: true, correct: Math.abs(v - problem.answer) <= problem.tolerance + 1e-9, value: v };
}

// Each calculation can still make a random problem directly (used by tests and offline).
for (const [key, c] of Object.entries(CALCS)) c.make = (rand = Math.random) => problemFrom(key, randomValues(key, rand));
