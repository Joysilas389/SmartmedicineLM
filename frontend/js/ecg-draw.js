/*
 * Drawing for ECG strips (shared by Practice → ECG strips and the home page): the strip on
 * standard paper with optional teaching marks, and the labelled normal beat. Light on
 * purpose (no AI or storage imports), so the home page can use it without the practice code.
 */
import { escapeHtml } from './ui.js';
import { renderStrip, STRIP_SECONDS, HZ } from './ecg-gen.js';

const MM = 4; // drawing units per millimetre
const SEC_MM = 25; // paper speed
const MV_MM = 10; // gain
const H_MM = 32; // strip height
const PX_S = SEC_MM * MM; // drawing units per second
const textW = (t, size) => t.length * size * 0.6 + 8;
const shortLab = (t = '', max = 58) => {
  const s = String(t || '').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};
let arrowSeq = 0;

/** Greedy rows: each label takes the first row where it does not touch another. */
function stack(items, gap = 10) {
  const rows = [];
  for (const it of items) {
    let r = rows.findIndex((row) => row.every((o) => it.x2 + gap < o.x1 || it.x1 > o.x2 + gap));
    if (r < 0) r = rows.push([]) - 1;
    rows[r].push(it);
    it.row = r;
  }
  return rows.length;
}

/**
 * The strip as SVG: millimetre grid, 5-mm boxes, a 1 mV calibration pulse and the trace.
 * With `ann` (from annotateStrip), labelled arrows point at real waves from a band above the
 * paper, and measurement brackets (gaps, PR, QRS, QT) sit in a band below it.
 */
export function stripSvg(samples, ann = null, { animate = false } = {}) {
  const W = STRIP_SECONDS * SEC_MM * MM;
  const H = H_MM * MM;
  const FS = 13;
  const ptrs = (ann?.pointers || []).map((p) => {
    const label = shortLab(p.label, 58);
    const x = p.t * PX_S;
    const w = textW(label, FS);
    const x1 = Math.min(Math.max(4, x - w / 2), W - 4 - w);
    return { ...p, label, x, x1, x2: x1 + w, w };
  });
  const spans = (ann?.spans || []).map((sp) => {
    const label = shortLab(sp.label, 58);
    const a = sp.t1 * PX_S;
    const b = sp.t2 * PX_S;
    const w = textW(label, FS - 1);
    const cx = (a + b) / 2;
    const x1 = Math.min(Math.max(4, Math.min(a, cx - w / 2)), W - 4 - Math.max(b - a, w));
    return { ...sp, label, a, b, x1, x2: Math.max(b, x1 + w), w, lx: Math.min(Math.max(cx, 4 + w / 2), W - 4 - w / 2) };
  });
  const topRows = stack([...ptrs].sort((p, q) => p.x - q.x));
  const botRows = stack([...spans].sort((p, q) => p.a - q.a), 14);
  const TOP = ann ? 20 + topRows * 22 + 16 : 0;
  const BOT = ann ? 10 + botRows * 30 : 0;
  const base = TOP + H * 0.6;
  const yOf = (mv) => Math.max(TOP + 2, Math.min(TOP + H - 2, base - mv * MV_MM * MM));

  let grid = '';
  for (let x = 0; x <= STRIP_SECONDS * SEC_MM; x++) grid += `<line x1="${x * MM}" y1="${TOP}" x2="${x * MM}" y2="${TOP + H}" class="${x % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  for (let y = 0; y <= H_MM; y++) grid += `<line x1="0" y1="${TOP + y * MM}" x2="${W}" y2="${TOP + y * MM}" class="${y % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  let d = '';
  for (let i = 0; i < samples.length; i += 2) {
    const x = (i / HZ) * PX_S;
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${yOf(samples[i]).toFixed(1)}`;
  }
  const cal = `<path d="M2 ${base} h6 v${-MV_MM * MM} h${5 * MM} v${MV_MM * MM} h6" class="eg-cal"/>`;

  let marks = '';
  if (ann) {
    const arrowId = `egArrow-${++arrowSeq}`;
    marks += `<defs><marker id="${arrowId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="eg-ah"/></marker></defs>`;
    let k = 0;
    const delay = () => (animate ? ` style="animation-delay:${(0.35 + 0.45 * k++).toFixed(2)}s"` : '');
    for (const p of ptrs) {
      const ly = 20 + p.row * 22;
      const ty = yOf(p.mv);
      const dly = delay();
      marks += `<g class="eg-mark"${dly}><line x1="${p.x.toFixed(1)}" y1="${ly + 5}" x2="${p.x.toFixed(1)}" y2="${(ty - 5).toFixed(1)}" class="eg-lead-line" marker-end="url(#${arrowId})"/><circle cx="${p.x.toFixed(1)}" cy="${ty.toFixed(1)}" r="5" class="eg-ring"/><text x="${(p.x1 + p.w / 2).toFixed(1)}" y="${ly}" text-anchor="middle" class="eg-ann">${escapeHtml(p.label)}</text></g>`;
    }
    for (const sp of spans) {
      const y = TOP + H + 12 + sp.row * 30;
      marks += `<g class="eg-mark"${delay()}><line x1="${sp.a.toFixed(1)}" y1="${TOP + H * 0.15}" x2="${sp.a.toFixed(1)}" y2="${y}" class="eg-guide"/><line x1="${sp.b.toFixed(1)}" y1="${TOP + H * 0.15}" x2="${sp.b.toFixed(1)}" y2="${y}" class="eg-guide"/>`;
      marks += `<path d="M${sp.a.toFixed(1)} ${y - 5} v10 M${sp.a.toFixed(1)} ${y} H${sp.b.toFixed(1)} M${sp.b.toFixed(1)} ${y - 5} v10" class="eg-span"/>`;
      marks += `<text x="${sp.lx.toFixed(1)}" y="${y + 15}" text-anchor="middle" class="eg-ann eg-ann-span">${escapeHtml(sp.label)}</text></g>`;
    }
  }
  return `<svg viewBox="0 0 ${W} ${TOP + H + BOT}" class="ecg-svg${ann ? ' annotated' : ''}${ann && animate ? ' drawing' : ''}" role="img" aria-label="Lead II rhythm strip, 10 seconds${ann ? ', with teaching labels' : ''}"><rect x="0" y="${TOP}" width="${W}" height="${H}" class="eg-paper"/>${grid}${cal}<path d="${d}" class="eg-trace"/><text x="${W - 8}" y="${TOP + 16}" text-anchor="end" class="eg-lead">II · 25 mm/s · 10 mm/mV</text>${marks}</svg>`;
}

/**
 * One normal heartbeat, enlarged and labelled in plain words: the reference picture a
 * beginner compares the strip against (P = atria fire, QRS = ventricles fire, T = reset).
 */
export function normalBeatSvg() {
  const r = renderStrip({}, 1);
  const b = r.beats[1];
  const t0 = b.t0 - 0.3;
  const t1 = b.t0 + 0.5;
  const W = 560;
  const H = 320;
  const px = W / (t1 - t0);
  const base = 196;
  const mm = 9; // drawing units per mm vertically here
  const X = (t) => (t - t0) * px;
  const Y = (mv) => base - mv * 10 * mm;
  let d = '';
  for (let i = Math.round(t0 * HZ); i <= Math.round(t1 * HZ); i++) d += `${d ? 'L' : 'M'}${X(i / HZ).toFixed(1)} ${Y(r.samples[i]).toFixed(1)}`;
  const pT = r.p.find((x) => x < b.t0 && x > b.t0 - 0.4);
  const tT = b.t0 + b.qt - 0.1;
  const arrowId = `nbArrow-${++arrowSeq}`;
  const lab = (x, y, ty, text, sub) =>
    `<line x1="${x}" y1="${y + 22}" x2="${x}" y2="${ty - 6}" class="eg-lead-line" marker-end="url(#${arrowId})"/><text x="${x}" y="${y}" text-anchor="middle" class="nb-t">${text}</text><text x="${x}" y="${y + 17}" text-anchor="middle" class="nb-s">${sub}</text>`;
  const span = (a, z, y, text) => `<path d="M${a} ${y - 5} v10 M${a} ${y} H${z} M${z} ${y - 5} v10" class="eg-span"/><text x="${(a + z) / 2}" y="${y + 16}" text-anchor="middle" class="nb-s">${text}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="nb-svg" role="img" aria-label="One normal heartbeat, labelled">
    <defs><marker id="${arrowId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="eg-ah"/></marker></defs>
    <rect x="0" y="0" width="${W}" height="${H}" rx="10" class="eg-paper"/>
    <path d="${d}" class="eg-trace"/>
    ${lab(X(b.t0 + 0.038), 18, Y(1.1) + 2, 'QRS', 'the main pumping chambers (ventricles) fire')}
    ${lab(X(pT), 74, Y(0.15), 'P wave', 'top chambers (atria) fire')}
    ${lab(X(tT), 74, Y(0.3), 'T wave', 'ventricles reset')}
    ${span(X(pT - 0.05), X(b.t0), 256, 'PR: pause in the AV node')}
    ${span(X(b.t0), X(b.t0 + b.qt), 256, 'QT: fire and reset')}
    ${span(X(b.t0), X(b.t0 + b.qrs), 290, 'QRS width')}
  </svg>`;
}

