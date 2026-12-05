/*
 * Waveforms for the home page's patient monitor and the review carousel's pulse line.
 * Pure functions of time or phase, so they are testable and resolution independent: the
 * canvas samples them at the screen's real pixel density, which keeps every line sharp.
 */
const g = (x, mu, amp, w) => amp * Math.exp(-((x - mu) ** 2) / (2 * w * w));

/** One PQRST complex, phase 0..1 of a beat → millivolts (baseline 0, R ≈ 1). */
export function ecgAt(phase) {
  const p = ((phase % 1) + 1) % 1;
  return g(p, 0.16, 0.11, 0.022) + g(p, 0.305, -0.13, 0.009) + g(p, 0.33, 1.0, 0.011) + g(p, 0.355, -0.27, 0.01) + g(p, 0.57, 0.29, 0.042);
}

/** Pulse-oximeter pleth: systolic upstroke after the R wave, then the dicrotic notch. 0..~1. */
export function plethAt(phase) {
  const p = ((phase % 1) + 1) % 1;
  return g(p, 0.47, 1, 0.075) + g(p, 0.66, 0.32, 0.05) + 0.04;
}

/** Breathing (capnography-like, smoothed), t in seconds. */
export const respAt = (t, rate = 15) => 0.5 - 0.5 * Math.cos((2 * Math.PI * rate * t) / 60);

/** Heart rate wanders gently between beats (sinus arrhythmia), deterministic for a beat index. */
export function rateFor(beat, base = 72) {
  return base + Math.round(3 * Math.sin(beat * 0.9) + 2 * Math.sin(beat * 0.37));
}

/** Beat timeline: given a start time and beat index, where does each beat begin? */
export function beatClock(t, base = 72) {
  // integrate RR intervals; the pattern repeats every 10 minutes so the work per call stays small
  t = ((t % 600) + 600) % 600;
  let start = 0;
  let beat = 0;
  for (; beat < 100000; beat++) {
    const rr = 60 / rateFor(beat, base);
    if (start + rr > t) return { beat, phase: (t - start) / rr, rr };
    start += rr;
  }
  return { beat, phase: 0, rr: 60 / base };
}

/*
 * Review carousel: cards sit on a shallow 3D arc. offset = card index − current (can be
 * fractional while dragging). Returns CSS transform pieces and visibility.
 */
export function cardPose(offset, { spread = 30, radius = 520 } = {}) {
  const o = Math.max(-3, Math.min(3, offset));
  const a = (o * spread * Math.PI) / 180;
  const abs = Math.abs(o);
  return {
    x: Math.round(Math.sin(a) * radius),
    z: Math.round((Math.cos(a) - 1) * radius),
    rotateY: -o * spread,
    scale: +(1 - 0.1 * Math.min(abs, 2.5)).toFixed(3),
    opacity: +Math.max(0, 1 - 0.38 * abs).toFixed(3),
    hidden: abs > 2.6,
    z_index: 100 - Math.round(abs * 10),
  };
}

/** Wrap an index into 0..n-1, and the shortest signed offset between two indices on a ring. */
export const wrap = (i, n) => ((i % n) + n) % n;
export function ringOffset(i, current, n) {
  let d = wrap(i - current, n);
  if (d > n / 2) d -= n;
  return d;
}

/*
 * A live rhythm for the home-page monitor that can change while it runs: the heart rate
 * eases toward a target (the page speeds it up as you scroll), and it can slip into atrial
 * fibrillation (no P waves, a trembling baseline, irregularly irregular beats) and back.
 * Beats are scheduled forward one at a time, so a change never makes the trace jump.
 */
export function createRhythm({ seed = 7, base = 72 } = {}) {
  let x = seed >>> 0 || 1;
  const rand = () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
  let target = base;
  let rate = base;
  let af = false;
  const beats = [{ start: 0, rr: 60 / base, af: false, n: 0 }];
  let cursor = 0;
  const next = () => {
    const last = beats[beats.length - 1];
    rate += (target - rate) * 0.35; // ease toward the target over a few beats
    const n = last.n + 1;
    const rr = af ? (60 / Math.max(rate, 70)) * (0.7 + rand() * 0.75) : 60 / (rate + 3 * Math.sin(n * 0.9) + 2 * Math.sin(n * 0.37));
    beats.push({ start: last.start + last.rr, rr, af, n });
    if (beats.length > 400) {
      beats.splice(0, 200);
      cursor = Math.max(0, cursor - 200);
    }
  };
  const beatAt = (t) => {
    while (beats[beats.length - 1].start + beats[beats.length - 1].rr <= t) next();
    if (beats[cursor].start > t) cursor = 0;
    while (cursor < beats.length - 1 && beats[cursor].start + beats[cursor].rr <= t) cursor++;
    return beats[cursor];
  };
  return {
    setRate(r) {
      target = Math.max(40, Math.min(160, r));
    },
    setAF(on) {
      af = Boolean(on);
    },
    get af() {
      return af;
    },
    sample(t) {
      const b = beatAt(t);
      const phase = (t - b.start) / b.rr;
      // in AF the P wave is gone and the baseline trembles (fibrillatory waves)
      const ecg = b.af ? ecgAt(phase) - g(phase, 0.16, 0.11, 0.022) + 0.035 * Math.sin(2 * Math.PI * 6.3 * t) + 0.025 * Math.sin(2 * Math.PI * 8.1 * t + 1.3) : ecgAt(phase);
      const pleth = plethAt(phase) * (b.af ? 0.55 + 0.45 * Math.min(1.4, b.rr / 0.8) : 1);
      return { ecg, pleth, beat: b.n, hr: Math.round(60 / b.rr), af: b.af };
    },
  };
}
