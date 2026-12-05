/*
 * A bedside-monitor panel for the home page: ECG (II), pleth (SpO₂) and respiration traces
 * drawn in sweep mode, like a real monitor, with vitals that tick each beat.
 * Drawn on a canvas at the device's real pixel ratio, so lines stay razor sharp on any phone.
 * Pauses when off screen or in a background tab; a still frame for reduced motion.
 */
import { ecgAt, respAt, createRhythm } from './monitor-pure.js';

const CH = [
  { key: 'ecg', label: 'II', color: '#39e58c', unit: 'HR', top: 0.05, h: 0.38, gain: 0.82 },
  { key: 'pleth', label: 'Pleth', color: '#5cc8ff', unit: 'SpO₂', top: 0.5, h: 0.22, gain: 0.85 },
  { key: 'resp', label: 'Resp', color: '#ffd166', unit: 'RR', top: 0.77, h: 0.17, gain: 0.85 },
];

export function mountMonitor(host) {
  host.innerHTML = `<div class="mon" role="img" aria-label="Animated patient monitor showing a normal heart rhythm, oxygen saturation and breathing">
    <div class="mon-status" aria-live="polite"><span class="ms-nsr"><i class="bi bi-heart-pulse"></i> Normal sinus rhythm</span><span class="ms-af"><i class="bi bi-activity"></i> Atrial fibrillation · irregularly irregular</span></div>
    <div class="mon-screen"><canvas></canvas></div>
    <div class="mon-vitals" aria-hidden="true">
      <div class="v ecg"><small>HR</small><b data-v="hr">72</b><i>bpm</i></div>
      <div class="v pleth"><small>SpO₂</small><b data-v="spo2">98</b><i>%</i></div>
      <div class="v resp"><small>RR</small><b data-v="rr">15</b><i>/min</i></div>
      <div class="v bp"><small>NIBP</small><b data-v="bp">118/76</b><i>mmHg</i></div>
    </div></div>`;
  const canvas = host.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let w = 0;
  let h = 0;
  let dpr = 1;
  let x = 0; // sweep head in css px
  let last = null;
  let t0 = performance.now();
  let raf = 0;
  let visible = true;
  let lastBeat = -1;
  const speed = 110; // css px per second (≈ 25 mm/s on a phone)
  const prev = {};

  function size() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(3, window.devicePixelRatio || 1);
    w = Math.max(1, Math.round(r.width));
    h = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawGrid(0, w);
    x = 0;
    for (const c of CH) prev[c.key] = null;
    if (still) drawStatic();
  }

  // The grid is a CSS background behind a transparent canvas, so erasing never smears it.
  function drawGrid(x0, x1) {
    ctx.clearRect(x0, 0, x1 - x0, h);
    if (x0 <= 40) {
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.font = '600 10px system-ui, sans-serif';
      for (const c of CH) ctx.fillText(c.label, 6, c.top * h + 11);
      ctx.restore();
    }
  }

  const rhythm = createRhythm();
  const value = (key, t) => {
    if (key === 'ecg') return rhythm.sample(t).ecg;
    if (key === 'pleth') return rhythm.sample(t).pleth;
    return respAt(t);
  };
  const yFor = (c, v) => {
    const base = c.key === 'ecg' ? c.top * h + c.h * h * 0.72 : c.top * h + c.h * h;
    const range = c.key === 'ecg' ? c.h * h * 0.95 : c.h * h * 0.9;
    return base - v * range * c.gain;
  };

  function segment(xa, xb, ta, tb) {
    // erase just ahead of the head, then draw the new stretch for each channel
    const gap = 16;
    drawGrid(xb, Math.min(w, xb + gap));
    const steps = Math.max(1, Math.ceil((xb - xa) * 2));
    for (const c of CH) {
      ctx.save();
      ctx.strokeStyle = c.color;
      ctx.lineWidth = c.key === 'ecg' ? 2 : 1.7;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.shadowColor = c.color;
      ctx.shadowBlur = 6;
      ctx.beginPath();
      let p = prev[c.key];
      for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const px = xa + (xb - xa) * f;
        const py = yFor(c, value(c.key, ta + (tb - ta) * f));
        if (!p) ctx.moveTo(px, py);
        else if (i === 0) ctx.moveTo(p[0], p[1]);
        ctx.lineTo(px, py);
        p = [px, py];
      }
      ctx.stroke();
      ctx.restore();
      prev[c.key] = p;
    }
  }

  function vitals(t) {
    const b = rhythm.sample(t);
    if (b.beat === lastBeat) return;
    lastBeat = b.beat;
    const set = (k, v) => {
      const el = host.querySelector(`[data-v="${k}"]`);
      if (el && el.textContent !== String(v)) el.textContent = v;
    };
    set('hr', b.hr);
    host.querySelector('.mon')?.classList.toggle('af', b.af);
    set('spo2', 97 + ((b.beat >> 3) % 3 === 0 ? 2 : 1));
    if (b.beat % 6 === 0) set('rr', 14 + (b.beat % 3));
    host.querySelector('.v.ecg')?.classList.remove('blip');
    void host.offsetWidth;
    host.querySelector('.v.ecg')?.classList.add('blip');
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!visible) {
      last = null;
      return;
    }
    if (last == null) last = now;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = (now - t0) / 1000;
    let xb = x + dt * speed;
    if (xb >= w) {
      segment(x, w, t - dt, t - dt * ((xb - w) / (xb - x)));
      for (const c of CH) prev[c.key] = null;
      x = 0;
      xb = xb - w;
      drawGrid(0, 16);
    }
    segment(x, xb, t - dt, t);
    x = xb;
    vitals(t);
  }

  function drawStatic() {
    ctx.clearRect(0, 0, w, h);
    drawGrid(0, w);
    for (const c of CH) prev[c.key] = null;
    const span = w / speed;
    segment(0, w - 1, 0.4, 0.4 + span);
  }

  const ro = new ResizeObserver(() => size());
  ro.observe(canvas);
  size();
  if (!still) {
    const io = new IntersectionObserver((es) => (visible = es.some((e) => e.isIntersecting) && !document.hidden), { threshold: 0.05 });
    io.observe(host);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) visible = false;
      else visible = true;
    });
    t0 = performance.now();
    raf = requestAnimationFrame(frame);
  }
  const stop = () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
  };
  // the page can steer the rhythm: a target heart rate, and atrial fibrillation on or off
  stop.setRate = (r) => rhythm.setRate(r);
  stop.setAF = (on) => rhythm.setAF(on);
  return stop;
}

/** A thin pulse line for the review carousel: a beat is triggered on demand (each slide change). */
export function mountPulseLine(canvas) {
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let w = 0;
  let h = 0;
  let dpr = 1;
  const beats = [];
  let raf = 0;
  let visible = true;
  const window_s = 3.2; // seconds visible across the line
  const beatLen = 0.75;

  function size() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(3, window.devicePixelRatio || 1);
    w = Math.max(1, Math.round(r.width));
    h = Math.max(1, Math.round(r.height));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (still) draw(performance.now() / 1000);
  }
  function v(t) {
    let s = 0;
    for (const b of beats) {
      const p = (t - b) / beatLen;
      if (p >= 0 && p < 1) s += ecgAt(p * 0.8 + 0.08);
    }
    return s;
  }
  function draw(now) {
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(194,69,111,0)');
    grad.addColorStop(0.55, 'rgba(194,69,111,0.55)');
    grad.addColorStop(0.92, 'rgba(194,69,111,1)');
    grad.addColorStop(1, 'rgba(194,69,111,0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const mid = h * 0.68;
    const steps = Math.ceil(w * 1.5);
    for (let i = 0; i <= steps; i++) {
      const px = (i / steps) * w;
      const t = now - window_s * (1 - (i / steps) * 0.92);
      const py = mid - v(t) * h * 0.55;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    // the write head
    const hx = w * 0.92;
    const hy = mid - v(now - window_s * 0.0736) * h * 0.55;
    ctx.fillStyle = '#c2456f';
    ctx.beginPath();
    ctx.arc(hx, hy, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(194,69,111,0.18)';
    ctx.beginPath();
    ctx.arc(hx, hy, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  function frame() {
    raf = requestAnimationFrame(frame);
    if (!visible) return;
    const now = performance.now() / 1000;
    while (beats.length && beats[0] < now - window_s - 1) beats.shift();
    draw(now);
  }
  const ro = new ResizeObserver(size);
  ro.observe(canvas);
  size();
  if (!still) {
    new IntersectionObserver((es) => (visible = es.some((e) => e.isIntersecting))).observe(canvas);
    raf = requestAnimationFrame(frame);
  }
  return {
    beat() {
      beats.push(performance.now() / 1000);
    },
    stop() {
      cancelAnimationFrame(raf);
      ro.disconnect();
    },
  };
}
