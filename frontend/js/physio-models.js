/*
 * Physiology lab models (pure, tested). Teaching models: physiologically faithful in direction
 * and approximate in magnitude, using the standard textbook relations named in each function.
 */

/* ------------------------------------------------------------ oxygen–haemoglobin curve */
export const O2_DEFAULTS = { pH: 7.4, temp: 37, bpg: 1, coHb: 0, hb: 15, fetal: false };

/**
 * P50 (mmHg) from the Hill equation's shift factors: Bohr effect (Δlog10 P50 = −0.48 × ΔpH),
 * temperature (Δlog10 P50 = +0.024 × ΔT °C), 2,3-bisphosphoglycerate (relative level; ≈ +0.18
 * log units for a doubling, approximated), fetal haemoglobin (P50 ≈ 19 mmHg) and carbon monoxide
 * (carboxyhaemoglobin raises the affinity of the remaining haem groups: left shift, approximated).
 */
export function p50(o = O2_DEFAULTS) {
  const base = o.fetal ? 19 : 26.8;
  let log = Math.log10(base);
  log += -0.48 * ((o.pH ?? 7.4) - 7.4);
  log += 0.024 * ((o.temp ?? 37) - 37);
  log += 0.6 * Math.log10(Math.max(0.2, o.bpg ?? 1)) * (o.fetal ? 0.3 : 1); // fetal Hb binds 2,3-BPG poorly
  const co = Math.min(0.7, Math.max(0, o.coHb ?? 0));
  return 10 ** log * (1 - 0.55 * co);
}

/** Saturation (0–1) of the haemoglobin that is free to carry oxygen, Hill coefficient 2.7. */
export const saturation = (po2, P50, n = 2.7) => (po2 <= 0 ? 0 : po2 ** n / (po2 ** n + P50 ** n));

/**
 * Oxygen content (mL O2 per dL blood) = 1.34 × Hb × SaO2 × (1 − COHb) + 0.003 × PO2.
 * Carbon monoxide takes haem sites away, so capacity falls while PO2 stays normal.
 */
export function o2Content(po2, o = O2_DEFAULTS) {
  const s = saturation(po2, p50(o));
  const co = Math.min(0.7, Math.max(0, o.coHb ?? 0));
  return 1.34 * (o.hb ?? 15) * s * (1 - co) + 0.003 * po2;
}

/* ------------------------------------------------------------ pressure–volume loop */
export const PV_DEFAULTS = { edv: 120, ees: 2.5, ea: 1.6, stiffness: 0.028, hr: 70 };
const V0 = 10;

/** End-diastolic pressure–volume relation (exponential): P = 0.6 × (e^{k(V − 20)} − 1) mmHg. */
export const edpvr = (v, k = 0.028) => 0.6 * (Math.exp(k * (v - 20)) - 1);

/**
 * Steady-state ventricular–arterial coupling: end-systolic point on the ESPVR P = Ees (V − V0)
 * meets the arterial elastance line P = Ea × SV, so ESV = (Ees·V0 + Ea·EDV) / (Ees + Ea).
 */
export function pvState(o = PV_DEFAULTS) {
  const { edv, ees, ea, stiffness, hr } = { ...PV_DEFAULTS, ...o };
  const esv = (ees * V0 + ea * edv) / (ees + ea);
  const sv = edv - esv;
  const pes = ees * (esv - V0);
  const edp = edpvr(edv, stiffness);
  return { edv, esv, sv, ef: sv / edv, pes, edp, co: (sv * hr) / 1000, dbp: pes * 0.68, sbp: pes * 1.08 };
}

/** Points of the loop, counter-clockwise from end-diastole: [ [V, P], … ]. */
export function pvLoop(o = PV_DEFAULTS) {
  const s = pvState(o);
  const k = { ...PV_DEFAULTS, ...o }.stiffness;
  const pts = [];
  const opening = Math.max(s.edp + 2, s.dbp); // aortic valve opens at diastolic aortic pressure
  // isovolumic contraction
  for (let i = 0; i <= 8; i++) pts.push([s.edv, s.edp + ((opening - s.edp) * i) / 8]);
  // ejection: pressure rises to peak, then falls to the end-systolic point
  for (let i = 1; i <= 24; i++) {
    const f = i / 24;
    const v = s.edv - s.sv * f;
    const p = opening + (s.pes - opening) * f + (s.sbp - s.pes) * 1.6 * Math.sin(Math.PI * f) * (1 - 0.35 * f);
    pts.push([v, p]);
  }
  // isovolumic relaxation to the filling pressure at ESV
  const fillStart = Math.max(1, edpvr(s.esv, k));
  for (let i = 1; i <= 8; i++) pts.push([s.esv, s.pes + ((fillStart - s.pes) * i) / 8]);
  // filling along the EDPVR
  for (let i = 1; i <= 16; i++) {
    const v = s.esv + ((s.edv - s.esv) * i) / 16;
    pts.push([v, Math.max(fillStart * (1 - i / 16), edpvr(v, k))]);
  }
  return pts;
}

/* ------------------------------------------------------------ acid–base */
export const DISORDERS = {
  normal: 'Normal',
  hagma: 'Metabolic acidosis, high anion gap',
  nagma: 'Metabolic acidosis, normal anion gap',
  metalk: 'Metabolic alkalosis',
  racAcute: 'Respiratory acidosis, acute',
  racChronic: 'Respiratory acidosis, chronic',
  ralkAcute: 'Respiratory alkalosis, acute',
  ralkChronic: 'Respiratory alkalosis, chronic',
};

/** pH by Henderson–Hasselbalch: 6.1 + log10(HCO3⁻ / (0.03 × PaCO2)). */
export const hhPH = (hco3, pco2) => 6.1 + Math.log10(hco3 / (0.03 * pco2));

/**
 * Builds a blood gas from a primary disorder of a given severity (0–1), with the expected
 * compensation (Winter's formula, metabolic alkalosis 0.7, respiratory 1/3.5 and 2/5 per 10 mmHg),
 * optionally pushed off by a second disorder: respiratory (extraCO2, mmHg) or a hidden
 * metabolic alkalosis on top of a high-gap acidosis (extraHCO3, mEq/L).
 */
export function bloodGas({ disorder = 'normal', severity = 0.5, extraCO2 = 0, extraHCO3 = 0 } = {}) {
  const s = Math.min(1, Math.max(0, severity));
  const na = 140;
  let hco3 = 24;
  let pco2 = 40;
  let ag = 12;
  let expected = null;
  switch (disorder) {
    case 'hagma':
    case 'nagma': {
      hco3 = 24 - 16 * s;
      if (disorder === 'hagma') ag = 12 + (24 - hco3); // gap rises one for one as unmeasured acid is buffered
      hco3 += extraHCO3; // a hidden metabolic alkalosis adds bicarbonate without touching the gap
      const winters = 1.5 * hco3 + 8; // breathing compensates for the bicarbonate that is actually there
      expected = { label: "Winter's formula", value: winters, range: [winters - 2, winters + 2], unit: 'mmHg PaCO2' };
      pco2 = winters;
      break;
    }
    case 'metalk': {
      hco3 = 24 + 18 * s;
      const e = 40 + 0.7 * (hco3 - 24);
      expected = { label: 'PaCO2 ≈ 40 + 0.7 × ΔHCO3', value: e, range: [e - 2, e + 2], unit: 'mmHg PaCO2' };
      pco2 = e;
      break;
    }
    case 'racAcute':
    case 'racChronic': {
      pco2 = 40 + 40 * s;
      const per = disorder === 'racAcute' ? 1 : 3.5;
      const e = 24 + (per * (pco2 - 40)) / 10;
      expected = { label: `HCO3 rises ${per} per 10 mmHg (${disorder === 'racAcute' ? 'acute' : 'chronic'})`, value: e, range: [e - 2, e + 2], unit: 'mEq/L HCO3' };
      hco3 = e;
      break;
    }
    case 'ralkAcute':
    case 'ralkChronic': {
      pco2 = 40 - 20 * s;
      const per = disorder === 'ralkAcute' ? 2 : 5;
      const e = 24 - (per * (40 - pco2)) / 10;
      expected = { label: `HCO3 falls ${per} per 10 mmHg (${disorder === 'ralkAcute' ? 'acute' : 'chronic'})`, value: e, range: [e - 2, e + 2], unit: 'mEq/L HCO3' };
      hco3 = e;
      break;
    }
    default:
      break;
  }
  pco2 = Math.max(10, pco2 + extraCO2);
  const cl = na - ag - hco3;
  const ph = hhPH(hco3, pco2);
  const deltaRatio = disorder === 'hagma' && 24 - hco3 > 0.5 ? (ag - 12) / (24 - hco3) : null;
  return { disorder, ph, pco2, hco3, na, cl, ag, expected, deltaRatio };
}

/** Step-by-step reading of a gas, the way the app teaches it. */
export function readGas(g) {
  const steps = [];
  const acidaemia = g.ph < 7.35;
  const alkalaemia = g.ph > 7.45;
  steps.push(`pH ${g.ph.toFixed(2)}: ${acidaemia ? 'acidaemia' : alkalaemia ? 'alkalaemia' : 'within 7.35–7.45'}.`);
  let primary = 'none';
  if (acidaemia) primary = g.hco3 < 22 ? 'metabolic acidosis' : 'respiratory acidosis';
  else if (alkalaemia) primary = g.hco3 > 26 ? 'metabolic alkalosis' : 'respiratory alkalosis';
  else if (g.hco3 < 22 && g.pco2 < 35) primary = 'compensated or mixed: metabolic acidosis with respiratory alkalosis';
  else if (g.hco3 > 26 && g.pco2 > 45) primary = 'compensated or mixed: metabolic alkalosis with respiratory acidosis';
  steps.push(`Primary process: ${primary} (PaCO2 ${g.pco2.toFixed(0)} mmHg, HCO3 ${g.hco3.toFixed(0)} mEq/L).`);
  if (g.expected) {
    const actual = /PaCO2/.test(g.expected.unit) ? g.pco2 : g.hco3;
    const [lo, hi] = g.expected.range;
    const verdict =
      actual < lo - 0.01
        ? /PaCO2/.test(g.expected.unit)
          ? 'lower than expected: an additional respiratory alkalosis'
          : 'lower than expected: an additional metabolic acidosis'
        : actual > hi + 0.01
        ? /PaCO2/.test(g.expected.unit)
          ? 'higher than expected: an additional respiratory acidosis'
          : 'higher than expected: an additional metabolic alkalosis'
        : 'as expected: appropriate compensation';
    steps.push(`Compensation (${g.expected.label}): expected ${lo.toFixed(0)}–${hi.toFixed(0)}, actual ${actual.toFixed(0)}, ${verdict}.`);
  }
  steps.push(`Anion gap = Na − (Cl + HCO3) = ${g.na} − (${g.cl.toFixed(0)} + ${g.hco3.toFixed(0)}) = ${g.ag.toFixed(0)}${g.ag > 14 ? ': raised' : ': normal'}.`);
  if (g.deltaRatio != null)
    steps.push(
      `Delta ratio = ΔAG / ΔHCO3 = ${g.deltaRatio.toFixed(1)}: ${g.deltaRatio < 0.8 ? 'a normal-gap acidosis is also present' : g.deltaRatio > 2 ? 'a metabolic alkalosis is also present' : 'a pure high-gap acidosis'}.`,
    );
  return steps;
}
