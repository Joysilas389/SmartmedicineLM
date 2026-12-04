/*
 * Synthetic rhythm strips (lead II, 10 seconds, 25 mm/s, 10 mm/mV) for reading practice.
 * Each beat is built from Gaussian P, Q, R, S, T and U waves placed at the timings of the
 * pattern (PR, QRS width, QT), so intervals measured on the strip match the teaching values.
 * Pure (tested in node); ecg.js draws and quizzes.
 */

export const STRIP_SECONDS = 10;
export const HZ = 250;

const gauss = (t, c, s, a) => a * Math.exp(-((t - c) ** 2) / (2 * s * s));

/** A seeded random generator, so a strip can be redrawn identically. */
export function seeded(seed = 1) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}

/* One ventricular complex starting at t0 (QRS onset). */
function complex(t, b) {
  const w = b.qrs ?? 0.08;
  const k = w / 0.08;
  let v = 0;
  if (b.delta) v += gauss(t, b.t0 + 0.02, 0.022, 0.32); // pre-excitation: slurred upstroke
  v += gauss(t, b.t0 + 0.012 * k, 0.007 * k, b.wide ? 0 : -0.08);
  v += gauss(t, b.t0 + 0.038 * k, 0.012 * k, b.r ?? 1.1);
  v += gauss(t, b.t0 + 0.068 * k, 0.012 * k, b.s ?? -0.22);
  const qt = b.qt ?? 0.38;
  const tc = b.t0 + qt - 0.1;
  if (b.st) {
    // ST elevation: a raised plateau from the J point merging into the T wave
    const j = b.t0 + w;
    const rise = 1 / (1 + Math.exp(-(t - j) / 0.006));
    const fall = 1 / (1 + Math.exp((t - (tc + 0.03)) / 0.02));
    v += b.st * rise * fall;
  }
  v += gauss(t, tc, b.tWidth ?? 0.045, b.tAmp ?? 0.3);
  if (b.uAmp) v += gauss(t, b.t0 + qt + 0.07, 0.035, b.uAmp);
  return v;
}

/**
 * The patterns. Each make(rand) returns { p: [P-wave centre times], beats: [{t0, …}], base(t) }.
 * read: the systematic reading; why: the mechanism; key: the exam point.
 */
export const PATTERNS = {
  normal: {
    name: 'Normal sinus rhythm',
    make: () => sinus({ hr: 75, pr: 0.16 }),
    read: ['Rate about 75 per minute', 'Regular', 'Upright P before every QRS', 'PR 0.16 s (normal 0.12–0.20)', 'QRS 0.08 s, narrow', 'QT 0.38 s, normal', 'No ST or T abnormality'],
    why: 'The sinoatrial node fires at 60–100 per minute; each impulse crosses the atria (P wave), is delayed in the atrioventricular node (PR segment) and spreads rapidly through the His–Purkinje system (narrow QRS).',
    key: 'The baseline every other strip is compared with.',
  },
  sinusTachy: {
    name: 'Sinus tachycardia',
    make: () => sinus({ hr: 125, pr: 0.14, qt: 0.3 }),
    read: ['Rate about 125 per minute', 'Regular', 'Normal P before every QRS', 'PR 0.14 s', 'QRS narrow', 'QT shortened with the rate'],
    why: 'Sympathetic drive and reduced vagal tone speed sinoatrial depolarisation (steeper phase 4); the pathway of conduction is normal, so every complex looks normal, just closer together.',
    key: 'Treat the cause (fever, pain, hypovolaemia, anaemia, hyperthyroidism, pulmonary embolism), not the rate.',
  },
  sinusBrady: {
    name: 'Sinus bradycardia',
    make: () => sinus({ hr: 45, pr: 0.17, qt: 0.44 }),
    read: ['Rate about 45 per minute', 'Regular', 'Normal P before every QRS', 'PR 0.17 s', 'QRS narrow', 'QT 0.44 s (normal for this slow rate)'],
    why: 'Vagal tone, beta-blockade, hypothyroidism or sinus node disease slow phase 4 depolarisation of the sinoatrial node; conduction below it is normal.',
    key: 'Common and benign in athletes; inferior myocardial infarction and drugs are classic causes.',
  },
  afib: {
    name: 'Atrial fibrillation',
    make: (rand) => {
      const beats = [];
      let t = 0.25 + rand() * 0.3;
      while (t < STRIP_SECONDS - 0.4) {
        beats.push({ t0: t, qt: 0.34 });
        t += 0.42 + rand() * 0.62;
      }
      const ph = [rand() * 6, rand() * 6, rand() * 6];
      return { p: [], beats, base: (x) => 0.035 * Math.sin(2 * Math.PI * 6.3 * x + ph[0]) + 0.025 * Math.sin(2 * Math.PI * 7.9 * x + ph[1]) + 0.02 * Math.sin(2 * Math.PI * 5.2 * x + ph[2]) };
    },
    read: ['Rate variable, about 90 per minute on average', 'Irregularly irregular', 'No P waves: a fine, chaotic fibrillatory baseline', 'No measurable PR', 'QRS narrow', 'T waves normal'],
    why: 'Multiple re-entrant wavelets (often triggered from the pulmonary veins) depolarise the atria at 350–600 per minute with no organised P wave; the atrioventricular node lets impulses through at random, so the ventricular rhythm is irregularly irregular.',
    key: 'Stroke risk from left atrial appendage thrombus: assess anticoagulation (CHA2DS2-VASc score) as well as rate or rhythm control.',
  },
  flutter: {
    name: 'Atrial flutter with 4:1 block',
    make: () => {
      const beats = [];
      for (let t = 0.3; t < STRIP_SECONDS - 0.4; t += 0.8) beats.push({ t0: t, qt: 0.34 });
      return {
        p: [],
        beats,
        base: (x) => {
          const f = (x * 5 + 0.15) % 1; // 300 per minute, negative sawtooth in the inferior leads
          return f < 0.75 ? 0.08 - (0.24 * f) / 0.75 : -0.16 + (0.24 * (f - 0.75)) / 0.25;
        },
      };
    },
    read: ['Ventricular rate about 75 per minute (atrial 300)', 'Regular', 'Sawtooth flutter waves, 4 for each QRS', 'No true PR', 'QRS narrow', 'T waves partly hidden by flutter waves'],
    why: 'A single macro-re-entrant circuit around the tricuspid annulus (through the cavotricuspid isthmus) depolarises the atria about 300 times a minute; the atrioventricular node conducts every second, third or fourth wave.',
    key: 'A regular narrow tachycardia at exactly 150 per minute is flutter with 2:1 block until proven otherwise; isthmus ablation is curative.',
  },
  avb1: {
    name: 'First-degree atrioventricular block',
    make: () => sinus({ hr: 70, pr: 0.3 }),
    read: ['Rate about 70 per minute', 'Regular', 'P before every QRS', 'PR 0.30 s, constant and prolonged (over 0.20)', 'QRS narrow', 'No dropped beats'],
    why: 'Conduction through the atrioventricular node is slowed but every impulse gets through, so the PR interval is long and fixed.',
    key: 'Usually benign; causes include high vagal tone, beta-blockers, calcium channel blockers, digoxin and Lyme carditis.',
  },
  mobitz1: {
    name: 'Second-degree atrioventricular block, Mobitz type I (Wenckebach)',
    make: () => {
      const p = [];
      const beats = [];
      const prs = [0.16, 0.26, 0.33, null];
      let i = 0;
      for (let t = 0.35; t < STRIP_SECONDS - 0.3; t += 0.8, i++) {
        p.push(t);
        const pr = prs[i % 4];
        if (pr != null) beats.push({ t0: t - 0.05 + pr, qt: 0.36 });
      }
      return { p, beats };
    },
    read: ['Atrial rate 75; ventricular rate slower and grouped', 'Regularly irregular (grouped beating)', 'P waves regular, every fourth not followed by a QRS', 'PR lengthens progressively (0.16 → 0.26 → 0.33 s) until a beat drops', 'QRS narrow', 'RR shortens before the pause'],
    why: 'Each impulse arrives at the atrioventricular node while it is less recovered from the last, so conduction slows a little more each beat until one impulse finds it refractory and is blocked; the pause lets the node recover and the cycle restarts.',
    key: 'Block at the node: usually benign, often vagal or drug related, rarely needs pacing.',
  },
  mobitz2: {
    name: 'Second-degree atrioventricular block, Mobitz type II',
    make: () => {
      const p = [];
      const beats = [];
      let i = 0;
      for (let t = 0.35; t < STRIP_SECONDS - 0.3; t += 0.75, i++) {
        p.push(t);
        if (i % 3 !== 2) beats.push({ t0: t - 0.05 + 0.18, qrs: 0.12, wide: true, qt: 0.4 });
      }
      return { p, beats };
    },
    read: ['Atrial rate 80; ventricular rate slower', 'Irregular because of dropped beats', 'P waves regular; every third P not conducted', 'PR constant at 0.18 s in conducted beats', 'QRS wide (0.12 s): disease below the node', 'No PR lengthening before the drop'],
    why: 'The block lies below the atrioventricular node, in the His bundle or bundle branches: conduction is all-or-nothing, so the PR stays fixed and beats drop without warning.',
    key: 'Can progress suddenly to complete heart block: needs a permanent pacemaker.',
  },
  avb3: {
    name: 'Third-degree (complete) atrioventricular block',
    make: () => {
      const p = [];
      for (let t = 0.2; t < STRIP_SECONDS - 0.1; t += 0.7) p.push(t);
      const beats = [];
      for (let t = 0.55; t < STRIP_SECONDS - 0.5; t += 1.5) beats.push({ t0: t, qrs: 0.14, wide: true, r: 1.0, s: -0.4, qt: 0.46, tAmp: -0.25 });
      return { p, beats };
    },
    read: ['Atrial rate about 86, ventricular rate 40', 'Both regular but unrelated to each other', 'P waves march through the QRS complexes', 'PR varies at random: no relationship', 'QRS wide: a ventricular escape rhythm', 'Some P waves hidden in QRS or T'],
    why: 'No atrial impulse reaches the ventricles; a subsidiary pacemaker below the block takes over (junctional 40–60 per minute with narrow QRS, ventricular 20–40 with wide QRS), so atria and ventricles beat independently: atrioventricular dissociation.',
    key: 'Cannon a waves in the jugular venous pulse; needs pacing (transcutaneous first if unstable).',
  },
  hyperK: {
    name: 'Hyperkalaemia',
    make: () => sinus({ hr: 70, pr: 0.2, pAmp: 0.05, qrs: 0.12, wide: true, tAmp: 0.85, tWidth: 0.028, qt: 0.36 }),
    read: ['Rate about 70 per minute', 'Regular', 'Small, flattened P waves', 'PR at the upper limit', 'QRS widened (0.12 s)', 'Tall, narrow, peaked T waves'],
    why: 'High extracellular potassium partially depolarises the resting membrane, which inactivates sodium channels (slower conduction: wide QRS, flat P) and speeds potassium efflux during repolarisation (faster, steeper repolarisation: peaked T).',
    key: 'Give intravenous calcium first to stabilise the myocardium, then shift potassium into cells (insulin with glucose, salbutamol) and remove it.',
  },
  hypoK: {
    name: 'Hypokalaemia',
    make: () => sinus({ hr: 75, pr: 0.17, tAmp: 0.08, uAmp: 0.17, qt: 0.36 }),
    read: ['Rate about 75 per minute', 'Regular', 'P waves normal or slightly tall', 'PR normal', 'QRS narrow', 'Flattened T waves with prominent U waves; apparent long QT (really QU)'],
    why: 'Low extracellular potassium reduces the repolarising potassium current, so repolarisation is delayed and dispersed: flat T, prominent U, long QU interval, with a risk of torsades de pointes.',
    key: 'Correct magnesium too, or potassium will not stay up.',
  },
  wpw: {
    name: 'Wolff–Parkinson–White pattern',
    make: () => sinus({ hr: 75, pr: 0.1, qrs: 0.12, delta: true, qt: 0.4 }),
    read: ['Rate about 75 per minute', 'Regular', 'Normal P waves', 'Short PR (0.10 s, under 0.12)', 'Slurred upstroke of the QRS (delta wave) and QRS widened to 0.12 s', 'Secondary ST–T changes may appear'],
    why: 'An accessory pathway (bundle of Kent) bypasses the atrioventricular node, so part of the ventricle is activated early and slowly through muscle (delta wave, short PR), fused with normal activation through the node.',
    key: 'Atrial fibrillation with pre-excitation: avoid atrioventricular nodal blockers (adenosine, verapamil, digoxin, beta-blockers); use procainamide or cardioversion.',
  },
  stemi: {
    name: 'ST elevation (inferior myocardial infarction, lead II)',
    make: () => sinus({ hr: 85, pr: 0.16, st: 0.25, tAmp: 0.45, qt: 0.38 }),
    read: ['Rate about 85 per minute', 'Regular', 'Normal P waves', 'PR normal', 'QRS narrow', 'ST segment elevated about 2.5 mm, convex, merging into a tall T'],
    why: 'Transmural ischaemia makes the injured myocardium partly depolarised at rest, so a current of injury flows between injured and healthy tissue; in the leads facing the injured wall it appears as ST elevation. Leads II, III and aVF face the inferior wall (usually the right coronary artery).',
    key: 'Inferior infarction: check right-sided leads for right ventricular involvement before giving nitrates; reperfusion is the treatment.',
  },
  vt: {
    name: 'Monomorphic ventricular tachycardia',
    make: () => {
      const beats = [];
      for (let t = 0.15; t < STRIP_SECONDS - 0.3; t += 0.353) beats.push({ t0: t, qrs: 0.16, wide: true, r: 1.35, s: -0.5, qt: 0.32, tAmp: -0.45 });
      return { p: [], beats };
    },
    read: ['Rate about 170 per minute', 'Regular', 'No visible P waves', 'No PR', 'Wide QRS (0.16 s), all the same shape', 'T waves opposite in direction to the QRS'],
    why: 'A re-entrant circuit (usually around scar from an old infarction) or a focus within the ventricle drives depolarisation cell to cell through muscle rather than the fast His–Purkinje system, so the QRS is wide.',
    key: 'A wide regular tachycardia is ventricular tachycardia until proven otherwise: pulseless → defibrillate; unstable with a pulse → synchronised cardioversion; stable → amiodarone or procainamide.',
  },
  pvc: {
    name: 'Premature ventricular complexes',
    make: () => {
      const beats = [];
      const p = [];
      let i = 0;
      for (let t = 0.3; t < STRIP_SECONDS - 0.4; t += 0.8, i++) {
        if (i % 4 === 3) {
          beats.push({ t0: t - 0.45, qrs: 0.14, wide: true, r: 1.3, s: -0.5, qt: 0.42, tAmp: -0.4 });
          continue; // the sinus P falls hidden; the next beat comes on time (compensatory pause)
        }
        p.push(t);
        beats.push({ t0: t - 0.05 + 0.16, qt: 0.38 });
      }
      return { p, beats };
    },
    read: ['Underlying rate about 75 per minute', 'Regular sinus rhythm interrupted by early beats', 'Early beats have no preceding P', 'PR normal in sinus beats', 'Early beats wide and bizarre (0.14 s) with opposite T', 'Full compensatory pause after each early beat'],
    why: 'An ectopic ventricular focus fires before the next sinus beat and spreads through muscle (wide QRS); the sinus node is not reset, so the next sinus beat arrives on schedule after a compensatory pause.',
    key: 'Common and usually benign; frequent beats with structural heart disease warrant investigation.',
  },
  longQT: {
    name: 'Long QT interval',
    make: () => sinus({ hr: 65, pr: 0.16, qt: 0.56, tWidth: 0.06, tAmp: 0.25 }),
    read: ['Rate about 65 per minute', 'Regular', 'Normal P waves', 'PR normal', 'QRS narrow', 'QT 0.56 s; corrected QT (Bazett) about 0.58 s, prolonged'],
    why: 'Delayed ventricular repolarisation (fewer working potassium channels, or extra late sodium current) lengthens the action potential plateau; early afterdepolarisations can trigger torsades de pointes.',
    key: 'Causes: congenital channelopathies, hypokalaemia, hypomagnesaemia, hypocalcaemia, and drugs (macrolides, fluoroquinolones, antipsychotics, ondansetron, methadone, class Ia and III antiarrhythmics). Torsades: intravenous magnesium.',
  },
};

/** A sinus rhythm with the given intervals (every P conducted). */
function sinus({ hr, pr = 0.16, qrs, wide, delta, tAmp, tWidth, uAmp, st, qt, pAmp }) {
  const rr = 60 / hr;
  const p = [];
  const beats = [];
  for (let t = 0.25; t < STRIP_SECONDS - 0.45; t += rr) {
    p.push(t);
    beats.push({ t0: t - 0.05 + pr, qrs, wide, delta, tAmp, tWidth, uAmp, st, qt });
  }
  return { p, beats, pAmp };
}

/** Samples a pattern into millivolts at HZ for STRIP_SECONDS. */
export function renderStrip(key, seed = 1) {
  const pat = PATTERNS[key];
  const rand = seeded(seed);
  const m = pat.make(rand);
  const n = STRIP_SECONDS * HZ;
  const out = new Float32Array(n);
  const pAmp = m.pAmp ?? 0.15;
  for (let i = 0; i < n; i++) {
    const t = i / HZ;
    let v = m.base ? m.base(t) : 0;
    for (const pc of m.p) if (Math.abs(t - pc) < 0.15) v += gauss(t, pc, 0.025, pAmp);
    for (const b of m.beats) if (t > b.t0 - 0.1 && t < b.t0 + 0.8) v += complex(t, b);
    out[i] = v;
  }
  return { samples: out, beats: m.beats, p: m.p };
}

/** Ventricular rate from the beats on the strip (per minute). */
export function ventricularRate(beats) {
  if (beats.length < 2) return 0;
  const rr = (beats.at(-1).t0 - beats[0].t0) / (beats.length - 1);
  return Math.round(60 / rr);
}

/** Answer choices: the right one plus distractors, the classic look-alikes first. */
const LOOKALIKES = {
  afib: ['flutter', 'pvc', 'normal'],
  flutter: ['afib', 'sinusTachy', 'normal'],
  mobitz1: ['mobitz2', 'avb1', 'avb3'],
  mobitz2: ['mobitz1', 'avb3', 'avb1'],
  avb3: ['mobitz2', 'sinusBrady', 'mobitz1'],
  avb1: ['normal', 'mobitz1', 'wpw'],
  hyperK: ['stemi', 'hypoK', 'normal'],
  hypoK: ['longQT', 'hyperK', 'normal'],
  longQT: ['hypoK', 'normal', 'sinusBrady'],
  wpw: ['avb1', 'normal', 'pvc'],
  vt: ['sinusTachy', 'afib', 'pvc'],
  pvc: ['afib', 'vt', 'mobitz1'],
  stemi: ['hyperK', 'normal', 'longQT'],
  sinusTachy: ['flutter', 'normal', 'afib'],
  sinusBrady: ['avb3', 'normal', 'avb1'],
  normal: ['avb1', 'sinusBrady', 'wpw'],
};

export function choicesFor(key, rand = Math.random, n = 5) {
  const pool = [...(LOOKALIKES[key] || [])];
  const rest = Object.keys(PATTERNS).filter((k) => k !== key && !pool.includes(k));
  while (pool.length < n - 1 && rest.length) pool.push(rest.splice(Math.floor(rand() * rest.length), 1)[0]);
  const list = [key, ...pool.slice(0, n - 1)];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
