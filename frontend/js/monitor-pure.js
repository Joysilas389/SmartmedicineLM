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
