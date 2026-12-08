/*
 * Rhythm-strip engine (lead II, 10 seconds, 25 mm/s, 10 mm/mV).
 * SmartMedicineLM writes a compact description of the rhythm (atrial activity, AV conduction,
 * the ventricular waveform, ectopy); this engine turns it into beats and samples Gaussian
 * P, Q, R, S, T and U waves at those timings, so what is drawn always matches what is described.
 * Pure (tested in node); ecg.js asks the model and quizzes.
 */

export const STRIP_SECONDS = 10;
export const HZ = 250;

const gauss = (t, c, s, a) => a * Math.exp(-((t - c) ** 2) / (2 * s * s));
const num = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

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
  const w = b.qrs;
  const k = w / 0.08;
  let v = 0;
  if (b.delta) v += gauss(t, b.t0 + 0.02, 0.022, 0.32 * b.scale); // pre-excitation: slurred upstroke
  v += gauss(t, b.t0 + 0.012 * k, 0.007 * k, b.wide ? 0 : -0.08 * b.scale);
  v += gauss(t, b.t0 + 0.038 * k, 0.012 * k, b.r * b.scale);
  v += gauss(t, b.t0 + 0.068 * k, 0.012 * k, b.s * b.scale);
  const tc = b.t0 + b.qt - 0.1;
  if (b.st) {
    const j = b.t0 + w;
    const rise = 1 / (1 + Math.exp(-(t - j) / 0.006));
    const fall = 1 / (1 + Math.exp((t - (tc + 0.03)) / 0.02));
    v += b.st * rise * fall;
  }
  v += gauss(t, tc, b.tWidth, b.tAmp * b.scale);
  if (b.uAmp) v += gauss(t, b.t0 + b.qt + 0.07, 0.035, b.uAmp);
  return v;
}

/**
 * Normalises the model's description. Shape (every field optional):
 * {
 *   atrial:      { kind: sinus | none | fibrillation | flutter, rate, variability (0–0.3), p_amp },
 *   conduction:  { kind: normal | ratio | wenckebach | mobitz2 | complete | irregular,
 *                  pr, ratio (atrial beats per ventricular beat, e.g. 2 or 4), drop_every,
 *                  pr_step, cycle, ventricular_rate },
 *   ventricle:   { qrs, wide, r_amp, s_amp, t_amp, t_width, qt, st, delta, u_amp },
 *   rhythm:      { kind: atrial_driven | vt | vf | torsades | asystole | junctional, rate },
 *   ectopy:      { pvc_every (n: every nth beat is a premature ventricular complex) }
 * }
 */
export function normaliseSpec(raw = {}) {
  const a = raw.atrial || {};
  const c = raw.conduction || {};
  const v = raw.ventricle || {};
  const r = raw.rhythm || {};
  const e = raw.ectopy || {};
  const atrialKinds = ['sinus', 'none', 'fibrillation', 'flutter'];
  const condKinds = ['normal', 'ratio', 'wenckebach', 'mobitz2', 'complete', 'irregular'];
  const rhythmKinds = ['atrial_driven', 'vt', 'vf', 'torsades', 'asystole', 'junctional'];
  return {
    atrial: {
      kind: atrialKinds.includes(a.kind) ? a.kind : 'sinus',
      rate: num(a.rate, 20, 400, a.kind === 'flutter' ? 300 : 75),
      variability: num(a.variability, 0, 0.3, 0),
      pAmp: num(a.p_amp, 0, 0.35, 0.15),
    },
    conduction: {
      kind: condKinds.includes(c.kind) ? c.kind : a.kind === 'fibrillation' ? 'irregular' : 'normal',
      pr: num(c.pr, 0.06, 0.5, 0.16),
      ratio: Math.round(num(c.ratio, 1, 8, 2)),
      dropEvery: Math.round(num(c.drop_every, 2, 8, 3)),
      prStep: num(c.pr_step, 0.02, 0.15, 0.08),
      cycle: Math.round(num(c.cycle, 3, 6, 4)),
      ventricularRate: num(c.ventricular_rate, 15, 220, 45),
    },
    ventricle: {
      qrs: num(v.qrs, 0.06, 0.24, 0.08),
      wide: Boolean(v.wide) || num(v.qrs, 0.06, 0.24, 0.08) >= 0.12,
      r: num(v.r_amp, 0.2, 2.5, 1.1),
      s: num(v.s_amp, -1.5, 0.3, -0.22),
      tAmp: num(v.t_amp, -1, 1.2, 0.3),
      tWidth: num(v.t_width, 0.02, 0.09, 0.045),
      qt: num(v.qt, 0.24, 0.7, 0.38),
      st: num(v.st, -0.4, 0.5, 0),
      delta: Boolean(v.delta),
      uAmp: num(v.u_amp, 0, 0.4, 0),
    },
    rhythm: { kind: rhythmKinds.includes(r.kind) ? r.kind : 'atrial_driven', rate: num(r.rate, 15, 300, 150) },
    ectopy: { pvcEvery: e.pvc_every ? Math.round(num(e.pvc_every, 2, 10, 4)) : 0 },
  };
}

/** Builds { p: [P centres], beats: [complexes], base(t) } from a normalised description. */
export function buildRhythm(s, rand = seeded(1)) {
  const V = s.ventricle;
  const beat = (t0, over = {}) => ({ t0, qrs: V.qrs, wide: V.wide, r: V.r, s: V.s, tAmp: V.tAmp, tWidth: V.tWidth, qt: V.qt, st: V.st, delta: V.delta, uAmp: V.uAmp, scale: 1, ...over });
  const end = STRIP_SECONDS - 0.45;
  const p = [];
  const beats = [];
  let base = null;
  const kind = s.rhythm.kind;

  if (kind === 'asystole') return { p: [], beats: [], base: (x) => 0.01 * Math.sin(2 * Math.PI * 0.3 * x) };
  if (kind === 'vf') {
    const ph = [rand() * 6, rand() * 6, rand() * 6, rand() * 6];
    return { p: [], beats: [], base: (x) => 0.32 * Math.sin(2 * Math.PI * 4.7 * x + ph[0]) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.4 * x + ph[1])) + 0.18 * Math.sin(2 * Math.PI * 6.9 * x + ph[2]) + 0.1 * Math.sin(2 * Math.PI * 2.3 * x + ph[3]) };
  }
  if (kind === 'vt' || kind === 'torsades') {
    const rr = 60 / s.rhythm.rate;
    for (let t = 0.15, i = 0; t < end; t += rr, i++) {
      // torsades: amplitude and polarity twist around the baseline
      const twist = kind === 'torsades' ? Math.sin((2 * Math.PI * t) / 2.6) : 1;
      beats.push(beat(t, { qrs: Math.max(V.qrs, 0.14), wide: true, r: kind === 'torsades' ? 1.3 * twist : Math.max(V.r, 1.2), s: kind === 'torsades' ? -0.6 * twist : Math.min(V.s, -0.4), tAmp: kind === 'torsades' ? -0.3 * twist : V.tAmp >= 0 ? -0.4 : V.tAmp, qt: Math.min(V.qt, rr - 0.04) }));
    }
    return { p: [], beats, base: null };
  }
  if (kind === 'junctional') {
    const rr = 60 / s.rhythm.rate;
    for (let t = 0.3; t < end; t += rr) beats.push(beat(t));
    return { p: [], beats, base: null };
  }

  // atrial activity
  const A = s.atrial;
  const C = s.conduction;
  const pr = C.pr;
  if (A.kind === 'fibrillation') {
    const ph = [rand() * 6, rand() * 6, rand() * 6];
    base = (x) => 0.035 * Math.sin(2 * Math.PI * 6.3 * x + ph[0]) + 0.025 * Math.sin(2 * Math.PI * 7.9 * x + ph[1]) + 0.02 * Math.sin(2 * Math.PI * 5.2 * x + ph[2]);
  }
  const atrialTimes = [];
  if (A.kind === 'sinus' || A.kind === 'flutter') {
    const pp = 60 / A.rate;
    // stop early enough that a conducted P still has its QRS on the strip (a lone P would look like block)
    for (let t = A.kind === 'flutter' ? 0.12 : 0.25, i = 0; t < STRIP_SECONDS - 0.05 - (C.kind === 'complete' ? 0 : pr + 0.12); i++) {
      atrialTimes.push(t);
      t += pp * (1 + (A.variability ? A.variability * Math.sin(i * 1.3) : 0));
    }
    if (A.kind === 'flutter') {
      const f = A.rate / 60;
      base = (x) => {
        const ph = (x * f + 0.15) % 1; // negative sawtooth in the inferior leads
        return ph < 0.75 ? 0.08 - (0.24 * ph) / 0.75 : -0.16 + (0.24 * (ph - 0.75)) / 0.25;
      };
    } else p.push(...atrialTimes);
  }

  // conduction to the ventricles
  if (C.kind === 'irregular' || A.kind === 'fibrillation') {
    const mean = 60 / Math.max(30, C.ventricularRate || 90);
    for (let t = 0.25 + rand() * 0.3; t < end; t += mean * (0.55 + rand() * 0.9)) beats.push(beat(t));
  } else if (C.kind === 'complete') {
    const rr = 60 / C.ventricularRate;
    for (let t = 0.55; t < end; t += rr) beats.push(beat(t));
  } else if (A.kind === 'none') {
    const rr = 60 / A.rate;
    for (let t = 0.3; t < end; t += rr) beats.push(beat(t));
  } else {
    atrialTimes.forEach((ta, i) => {
      let conducted = true;
      let thisPr = pr;
      if (C.kind === 'ratio') conducted = i % C.ratio === C.ratio - 1;
      else if (C.kind === 'mobitz2') conducted = i % C.dropEvery !== C.dropEvery - 1;
      else if (C.kind === 'wenckebach') {
        const pos = i % C.cycle;
        conducted = pos !== C.cycle - 1;
        thisPr = pr + C.prStep * pos * (1 - 0.15 * pos);
      }
      const t0 = A.kind === 'flutter' ? ta + 0.12 : ta - 0.05 + thisPr;
      if (conducted && t0 < STRIP_SECONDS - 0.06) beats.push(beat(t0));
    });
  }

  // premature ventricular complexes: the nth beat comes early, wide, with the sinus beat it replaces hidden
  if (s.ectopy.pvcEvery && beats.length > 2) {
    for (let i = s.ectopy.pvcEvery - 1; i < beats.length; i += s.ectopy.pvcEvery) {
      const prev = beats[i - 1];
      const early = prev.t0 + (beats[i].t0 - prev.t0) * 0.55;
      beats[i] = beat(early, { qrs: 0.14, wide: true, r: 1.3, s: -0.5, tAmp: -0.4, delta: false, st: 0 });
      // the hidden sinus P of that cycle is not drawn (it falls inside the PVC)
      const hidden = p.findIndex((x) => x > prev.t0 + 0.2 && x < beats[i].t0 + 0.4);
      if (hidden >= 0) p.splice(hidden, 1);
    }
  }
  return { p, beats, base };
}

/** Samples a description into millivolts at HZ for STRIP_SECONDS. */
export function renderStrip(rawSpec, seed = 1) {
  const s = normaliseSpec(rawSpec);
  const m = buildRhythm(s, seeded(seed));
  const n = STRIP_SECONDS * HZ;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / HZ;
    let v = m.base ? m.base(t) : 0;
    for (const pc of m.p) if (Math.abs(t - pc) < 0.15) v += gauss(t, pc, 0.025, s.atrial.pAmp);
    for (const b of m.beats) if (t > b.t0 - 0.1 && t < b.t0 + 0.8) v += complex(t, b);
    out[i] = v;
  }
  return { samples: out, beats: m.beats, p: m.p, spec: s };
}

/** Ventricular rate from the beats on the strip (per minute). */
export function ventricularRate(beats) {
  if (beats.length < 2) return 0;
  const rr = (beats.at(-1).t0 - beats[0].t0) / (beats.length - 1);
  return Math.round(60 / rr);
}

/* ------------------------------------------------------------------ annotations */
/*
 * Teaching marks for a drawn strip, computed from the beats the engine actually drew (never
 * from the model's words), so every arrow points at a real wave. Plain language first, the
 * term second. Returns { pointers: [{ t, mv, label }], spans: [{ t1, t2, label }], count }.
 */
const s2 = (x) => `${x.toFixed(2)} s`;
const boxes = (sec) => {
  const b = sec / 0.2;
  return Math.abs(b - Math.round(b)) < 0.15 ? `${Math.round(b)} large box${Math.round(b) === 1 ? '' : 'es'}` : `about ${b.toFixed(1)} large boxes`;
};
export function annotateStrip(r) {
  const { samples, beats, p, spec } = r;
  const at = (t) => samples[Math.max(0, Math.min(samples.length - 1, Math.round(t * HZ)))] || 0;
  const pointers = [];
  const spans = [];
  const kind = spec.rhythm.kind;
  const A = spec.atrial;
  const C = spec.conduction;
  const V = spec.ventricle;
  const rPeak = (b) => b.t0 + 0.038 * (b.qrs / 0.08);
  pointers.push({ t: 0.09, mv: 1, label: 'Calibration: 1 mV = 10 small boxes tall' });

  if (kind === 'asystole') {
    pointers.push({ t: 5, mv: at(5), label: 'Flat line: no electrical activity at all (asystole)' });
    return { pointers, spans, count: 0 };
  }
  if (kind === 'vf') {
    pointers.push({ t: 4.5, mv: at(4.5), label: 'Chaotic wiggles, no real beats: ventricles quiver (VF)' });
    return { pointers, spans, count: 0 };
  }

  const pvc = new Set(beats.filter((b) => b.wide && b.qrs >= 0.14 && !V.wide && kind === 'atrial_driven').map((b) => b.t0));
  const normal = beats.filter((b) => !pvc.has(b.t0));
  const mid = normal[Math.min(1, normal.length - 1)] || beats[0];

  // rhythm: the gaps between beats (measured R peak to R peak)
  if (beats.length >= 3) {
    const gaps = beats.slice(1).map((b, i) => ({ a: beats[i], b, d: b.t0 - beats[i].t0 }));
    const clean = gaps.filter((g) => !pvc.has(g.a.t0) && !pvc.has(g.b.t0));
    const ds = clean.map((g) => g.d);
    const mean = ds.reduce((x, y) => x + y, 0) / (ds.length || 1);
    const spread = ds.length ? (Math.max(...ds) - Math.min(...ds)) / mean : 0;
    const blocked = kind === 'atrial_driven' && ['ratio', 'mobitz2', 'wenckebach'].includes(C.kind) && A.kind === 'sinus';
    const chaotic = kind === 'atrial_driven' && (A.kind === 'fibrillation' || C.kind === 'irregular');
    if (chaotic && spread > 0.15) {
      const lo = clean.reduce((m, g) => (g.d < m.d ? g : m));
      const hi = clean.reduce((m, g) => (g.d > m.d ? g : m));
      spans.push({ t1: rPeak(lo.a), t2: rPeak(lo.b), label: `Short gap ${s2(lo.d)}` });
      spans.push({ t1: rPeak(hi.a), t2: rPeak(hi.b), label: `Long gap ${s2(hi.d)}: no two gaps match = irregularly irregular` });
    } else if (blocked && spread > 0.15) {
      const lo = clean.reduce((m, g) => (g.d < m.d ? g : m));
      const hi = clean.reduce((m, g) => (g.d > m.d ? g : m));
      spans.push({ t1: rPeak(lo.a), t2: rPeak(lo.b), label: `Usual gap ${s2(lo.d)}` });
      spans.push({ t1: rPeak(hi.a), t2: rPeak(hi.b), label: `Pause ${s2(hi.d)}: a beat is missing here` });
    } else if (clean.length) {
      const g = clean[Math.min(1, clean.length - 1)];
      spans.push({ t1: rPeak(g.a), t2: rPeak(g.b), label: `Beat to beat ${s2(g.d)} = ${boxes(g.d)} → 300 ÷ ${(g.d / 0.2).toFixed(1).replace(/\.0$/, '')} ≈ ${Math.round(60 / g.d)}/min` });
    }
  }

  // atrial activity
  if (kind === 'atrial_driven') {
    if (A.kind === 'fibrillation') {
      const gaps = beats.slice(1).map((b, i) => [beats[i], b]);
      const [x, y] = gaps.reduce((m, g) => (g[1].t0 - g[0].t0 > m[1].t0 - m[0].t0 ? g : m), gaps[0] || [beats[0], beats[0]]);
      const t = x.t0 + (y.t0 - x.t0) * 0.62;
      pointers.push({ t, mv: at(t), label: 'No P waves, only a wavy trembling baseline: atria quiver (fibrillation)' });
    } else if (A.kind === 'flutter') {
      const t = (beats[1] ? (beats[0].t0 + beats[1].t0) / 2 : 1.5);
      pointers.push({ t, mv: at(t), label: 'Sawtooth "flutter" waves: atria fire about 300 times a minute' });
    } else if (A.kind === 'sinus' && p.length) {
      // which P waves were followed by a QRS?
      const conducted = (pc) => beats.find((b) => b.t0 > pc && b.t0 - pc < 0.55);
      if (C.kind === 'complete') {
        pointers.push({ t: p[0], mv: at(p[0]), label: 'P waves keep their own steady beat…' });
        const far = p.find((pc) => !conducted(pc)) ?? p[Math.min(3, p.length - 1)];
        pointers.push({ t: far, mv: at(far), label: '…unrelated to the QRS: no signal gets through (complete block)' });
      } else {
        const first = p.find((pc) => conducted(pc));
        if (first != null) {
          const b = conducted(first);
          pointers.push({ t: first, mv: at(first), label: 'P wave: the top chambers (atria) fire' });
          spans.push({ t1: first - 0.05, t2: b.t0, label: `PR ${s2(b.t0 - first + 0.05)}: atria → ventricles delay${b.t0 - first + 0.05 > 0.2 ? ' (long)' : ''}` });
        }
        const dropped = p.find((pc) => !conducted(pc) && pc < beats.at(-1)?.t0);
        if (dropped != null && ['ratio', 'mobitz2', 'wenckebach'].includes(C.kind)) {
          pointers.push({ t: dropped, mv: at(dropped), label: 'A P wave with no QRS after it: that beat was blocked (dropped)' });
        }
      }
    }
  } else if (kind === 'vt' || kind === 'torsades') {
    const b = beats[Math.min(2, beats.length - 1)];
    if (b) pointers.push({ t: rPeak(b), mv: at(rPeak(b)), label: kind === 'vt' ? 'Fast, wide, identical beats starting in the ventricles (VT)' : 'Wide beats twisting up and down around the line (torsades)' });
  } else if (kind === 'junctional') {
    const b = beats[1] || beats[0];
    if (b) pointers.push({ t: b.t0 - 0.12, mv: at(b.t0 - 0.12), label: 'No P wave before the QRS: the beat starts in the AV junction' });
  }

  // the ventricular complex
  if (mid && kind !== 'vt' && kind !== 'torsades') {
    if (V.delta) pointers.push({ t: mid.t0 + 0.02, mv: at(mid.t0 + 0.02), label: 'Delta wave: a slurred start, the impulse sneaks down an extra pathway' });
    spans.push({ t1: mid.t0, t2: mid.t0 + mid.qrs, label: `QRS ${s2(mid.qrs)}: ${mid.qrs >= 0.12 ? 'wide = slow spread through the ventricles' : 'narrow = normal fast wiring'}` });
    spans.push({ t1: mid.t0, t2: mid.t0 + mid.qt, label: `QT ${s2(mid.qt)}` });
    if (Math.abs(V.st) >= 0.08) {
      const t = mid.t0 + mid.qrs + 0.05;
      pointers.push({ t, mv: at(t), label: `ST segment ${V.st > 0 ? 'raised' : 'pushed down'} ${Math.round(Math.abs(V.st) * 10)} mm` });
    }
    if (V.tAmp >= 0.7) {
      const t = mid.t0 + mid.qt - 0.1;
      pointers.push({ t, mv: at(t), label: 'Tall, narrow, peaked T wave' });
    } else if (V.tAmp < -0.1) {
      const t = mid.t0 + mid.qt - 0.1;
      pointers.push({ t, mv: at(t), label: 'Upside-down (inverted) T wave' });
    }
    if (V.uAmp >= 0.1) {
      const t = mid.t0 + mid.qt + 0.07;
      pointers.push({ t, mv: at(t), label: 'U wave after the T' });
    }
  }
  if (pvc.size) {
    const b = beats.find((x) => pvc.has(x.t0));
    pointers.push({ t: rPeak(b), mv: at(rPeak(b)), label: 'Early, wide, odd-shaped beat: it started in the ventricle (PVC)' });
  }
  return { pointers, spans, count: beats.length };
}

/**
 * Resolves a semantic wave/interval target ('p', 'qrs', 't', 'st', 'pr', 'qt', 'rr', 'baseline',
 * 'pvc', 'dropped_p', 'delta', 'u') onto the EXACT mathematical coordinates the waveform engine drew.
 */
function resolveEcgAnchor(r, target) {
  const { samples, beats, p, spec } = r;
  const at = (t) => samples[Math.max(0, Math.min(samples.length - 1, Math.round(t * HZ)))] || 0;
  const rPeak = (b) => b.t0 + 0.038 * (b.qrs / 0.08);
  const pvcSet = new Set(beats.filter((b) => b.wide && b.qrs >= 0.14 && !spec.ventricle.wide && spec.rhythm.kind === 'atrial_driven').map((b) => b.t0));
  const normal = beats.filter((b) => !pvcSet.has(b.t0));
  const mid = normal[Math.min(1, normal.length - 1)] || beats[0];
  const conducted = (pc) => beats.find((b) => b.t0 > pc && b.t0 - pc < 0.55);

  if (target === 'p' && p.length) {
    const firstP = p.find((pc) => conducted(pc)) ?? p[0];
    return { kind: 'pointer', t: firstP, mv: at(firstP) };
  }
  if (target === 'dropped_p' && p.length) {
    const dropped = p.find((pc) => !conducted(pc) && pc < (beats.at(-1)?.t0 ?? 9.5)) ?? p[Math.min(2, p.length - 1)];
    return { kind: 'pointer', t: dropped, mv: at(dropped) };
  }
  if (target === 'baseline') {
    if (beats.length >= 2) {
      const gaps = beats.slice(1).map((b, i) => [beats[i], b]);
      const [x, y] = gaps.reduce((m, g) => (g[1].t0 - g[0].t0 > m[1].t0 - m[0].t0 ? g : m), gaps[0]);
      const t = x.t0 + (y.t0 - x.t0) * 0.62;
      return { kind: 'pointer', t, mv: at(t) };
    }
    return { kind: 'pointer', t: 4.5, mv: at(4.5) };
  }
  if (target === 'pvc' && pvcSet.size) {
    const b = beats.find((x) => pvcSet.has(x.t0));
    if (b) return { kind: 'pointer', t: rPeak(b), mv: at(rPeak(b)) };
  }
  if (target === 'qrs' && mid) {
    const t = rPeak(mid);
    return { kind: 'pointer', t, mv: at(t) };
  }
  if (target === 'delta' && mid) {
    const t = mid.t0 + 0.02;
    return { kind: 'pointer', t, mv: at(t) };
  }
  if (target === 'st' && mid) {
    const t = mid.t0 + mid.qrs + 0.05;
    return { kind: 'pointer', t, mv: at(t) };
  }
  if (target === 't' && mid) {
    const t = Math.min(STRIP_SECONDS - 0.1, mid.t0 + mid.qt - 0.1);
    return { kind: 'pointer', t, mv: at(t) };
  }
  if (target === 'u' && mid) {
    const t = Math.min(STRIP_SECONDS - 0.1, mid.t0 + mid.qt + 0.07);
    return { kind: 'pointer', t, mv: at(t) };
  }
  if (target === 'pr' && p.length) {
    const firstP = p.find((pc) => conducted(pc));
    const b = firstP != null ? conducted(firstP) : null;
    if (firstP != null && b) return { kind: 'span', t1: firstP - 0.05, t2: b.t0 };
  }
  if (target === 'qt' && mid) {
    return { kind: 'span', t1: mid.t0, t2: mid.t0 + mid.qt };
  }
  if (target === 'rr' && beats.length >= 2) {
    const i = Math.min(1, beats.length - 2);
    return { kind: 'span', t1: rPeak(beats[i]), t2: rPeak(beats[i + 1]) };
  }
  return null;
}

/**
 * Non-spoiler Guided Study labels for learners reading a strip BEFORE answering:
 * marks exact paper calibration, wave landmarks (P, QRS, T, ST), and measured box/second
 * intervals, plus any AI-authored `guided: true` cues snapped to real wave peaks.
 */
export function annotateGuidedStrip(r, aiLabels = []) {
  const { samples, beats, p, spec } = r;
  const at = (t) => samples[Math.max(0, Math.min(samples.length - 1, Math.round(t * HZ)))] || 0;
  const rPeak = (b) => b.t0 + 0.038 * (b.qrs / 0.08);
  const pointers = [{ t: 0.09, mv: 1, label: 'Calibration: 1 mV = 10 small boxes' }];
  const spans = [];

  const pvcSet = new Set(beats.filter((b) => b.wide && b.qrs >= 0.14 && !spec.ventricle.wide && spec.rhythm.kind === 'atrial_driven').map((b) => b.t0));
  const normal = beats.filter((b) => !pvcSet.has(b.t0));
  const mid = normal[Math.min(1, normal.length - 1)] || beats[0];
  const conducted = (pc) => beats.find((b) => b.t0 > pc && b.t0 - pc < 0.55);

  const guidedAi = (Array.isArray(aiLabels) ? aiLabels : []).filter((l) => l && l.guided && l.label);
  const coveredTargets = new Set();

  for (const item of guidedAi) {
    const anchor = resolveEcgAnchor(r, item.target);
    if (!anchor) continue;
    coveredTargets.add(item.target);
    if (anchor.kind === 'span') spans.push({ t1: anchor.t1, t2: anchor.t2, label: item.label });
    else pointers.push({ t: anchor.t, mv: anchor.mv, label: item.label });
  }

  // Fill in core objective wave/interval landmarks so every strip is clearly guided even if AI omitted one
  if (beats.length >= 2 && !coveredTargets.has('rr')) {
    const gaps = beats.slice(1).map((b, i) => ({ a: beats[i], b, d: b.t0 - beats[i].t0 }));
    const clean = gaps.filter((g) => !pvcSet.has(g.a.t0) && !pvcSet.has(g.b.t0));
    const g = clean[Math.min(1, clean.length - 1)] || gaps[0];
    if (g) spans.push({ t1: rPeak(g.a), t2: rPeak(g.b), label: `R–R = ${s2(g.d)} (${boxes(g.d)})` });
  }
  if (!coveredTargets.has('p') && !coveredTargets.has('baseline')) {
    const firstP = p.find((pc) => conducted(pc)) ?? p[0];
    if (firstP != null) {
      pointers.push({ t: firstP, mv: at(firstP), label: 'P wave (atrial wave)' });
      const b = conducted(firstP);
      if (b && !coveredTargets.has('pr')) {
        const prVal = b.t0 - firstP + 0.05;
        spans.push({ t1: firstP - 0.05, t2: b.t0, label: `PR = ${s2(prVal)} (${(prVal / 0.04).toFixed(1).replace(/\.0$/, '')} sm boxes)` });
      }
    } else if (beats.length >= 2) {
      const a = resolveEcgAnchor(r, 'baseline');
      if (a) pointers.push({ t: a.t, mv: a.mv, label: 'Inspect baseline for P waves' });
    } else {
      pointers.push({ t: 4.5, mv: at(4.5), label: 'Inspect baseline & waves' });
    }
  }
  if (mid) {
    if (!coveredTargets.has('qrs')) {
      pointers.push({ t: rPeak(mid), mv: at(rPeak(mid)), label: `QRS spike (${s2(mid.qrs)})` });
      spans.push({ t1: mid.t0, t2: mid.t0 + mid.qrs, label: `QRS = ${s2(mid.qrs)} (${(mid.qrs / 0.04).toFixed(1).replace(/\.0$/, '')} sm boxes)` });
    }
    if (!coveredTargets.has('t') && spec.rhythm.kind !== 'vt' && spec.rhythm.kind !== 'torsades') {
      const tT = Math.min(STRIP_SECONDS - 0.1, mid.t0 + mid.qt - 0.1);
      pointers.push({ t: tT, mv: at(tT), label: 'T wave' });
    }
    if (!coveredTargets.has('st') && Math.abs(spec.ventricle.st) >= 0.08) {
      const stT = mid.t0 + mid.qrs + 0.05;
      pointers.push({ t: stT, mv: at(stT), label: `ST segment (${spec.ventricle.st > 0 ? '+' : '−'}${Math.round(Math.abs(spec.ventricle.st) * 10)} mm)` });
    }
    if (!coveredTargets.has('qt') && spec.rhythm.kind !== 'vt' && spec.rhythm.kind !== 'torsades') {
      spans.push({ t1: mid.t0, t2: mid.t0 + mid.qt, label: `QT = ${s2(mid.qt)}` });
    }
  }
  return { pointers, spans, count: beats.length, guided: true };
}

/**
 * Unified strip annotator supporting three learning modes:
 * - 'off': raw unlabeled strip (null)
 * - 'guided': non-spoiler objective wave/interval markers + AI guided cues (default while reading!)
 * - 'full': full diagnostic teaching labels from AI snapped onto exact drawn waves + deterministic fallback
 */
export function annotateWithAiLabels(r, aiLabels = [], { mode = 'full' } = {}) {
  if (mode === 'off') return null;
  if (mode === 'guided') return annotateGuidedStrip(r, aiLabels);

  const base = annotateStrip(r);
  const cleanAi = (Array.isArray(aiLabels) ? aiLabels : []).filter((l) => l && l.label);
  if (!cleanAi.length) return base;

  // Replace or add matching wave pointers/spans with the AI's case-specific teaching labels
  // while preserving Calibration and exact mathematical coordinates.
  const pointers = [...base.pointers];
  const spans = [...base.spans];

  for (const item of cleanAi) {
    let anchor = resolveEcgAnchor(r, item.target);
    if (!anchor && item.target === 'p' && (r.spec?.atrial?.kind === 'flutter' || r.spec?.atrial?.kind === 'fibrillation')) {
      anchor = resolveEcgAnchor(r, 'baseline');
    }
    if (!anchor) continue;
    if (anchor.kind === 'span') {
      const nearIdx = spans.findIndex((s) => (s._target && s._target === item.target) || (Math.abs(s.t1 - anchor.t1) < 0.08 && Math.abs(s.t2 - anchor.t2) < 0.08));
      if (nearIdx >= 0) spans[nearIdx] = { ...spans[nearIdx], label: item.label, _target: item.target };
      else spans.push({ t1: anchor.t1, t2: anchor.t2, label: item.label, _target: item.target });
    } else {
      const nearIdx = pointers.findIndex((p, idx) => idx > 0 && ((p._target && p._target === item.target) || (!p._target && Math.abs(p.t - anchor.t) < 0.06)));
      if (nearIdx >= 0) pointers[nearIdx] = { ...pointers[nearIdx], label: item.label, _target: item.target };
      else pointers.push({ t: anchor.t, mv: anchor.mv, label: item.label, _target: item.target });
    }
  }
  return { pointers, spans, count: base.count, aiEnhanced: true };
}

