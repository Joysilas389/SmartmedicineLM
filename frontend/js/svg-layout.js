/*
 * Repairs the layout of a model-drawn illustration after it is on screen:
 *  - text that overflows its comparison box is shrunk to fit,
 *  - labels outside the canvas are pulled back in,
 *  - lines sharing a box that collide are re-stacked, and labels wider than the drawing shrink,
 *  - a label cutting across a shape's outline moves just clear of it (or fully inside it),
 *  - labels that collide are moved apart; their leader lines re-attach to the label's new outline
 *    while the arrow tip stays on its structure,
 *  - arrow tips that stop short of (or run into) the structure they point at land exactly on its edge,
 *  - every label gets a paper-coloured halo, so a label crossing a line of the drawing stays readable.
 * The pure collision maths is exported for tests; the DOM part runs in the browser.
 */

export const overlaps = (a, b, pad = 0) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

/**
 * items: [{ x, y, w, h, movable }] in canvas units. Returns the vertical shift for each item so
 * that no two overlap: fixed items stay, movable ones go down past what they hit (or up, if down
 * would leave the canvas).
 */
export function resolveCollisions(items, bounds, gap = 3) {
  const placed = items.filter((it) => !it.movable).map((it) => ({ ...it }));
  const shifts = items.map(() => 0);
  const order = items.map((it, i) => i).filter((i) => items[i].movable).sort((a, b) => items[a].y - items[b].y || items[a].x - items[b].x);
  for (const i of order) {
    const it = items[i];
    const tryDir = (dir) => {
      let y = it.y;
      for (let k = 0; k < 40; k++) {
        const hit = placed.find((p) => overlaps({ ...it, y }, p, gap));
        if (!hit) return y;
        y = dir > 0 ? hit.y + hit.h + gap : hit.y - it.h - gap;
        if (y < bounds.y || y + it.h > bounds.y + bounds.h) return null;
      }
      return null;
    };
    const down = tryDir(1);
    const up = tryDir(-1);
    let y;
    if (down != null && up != null) y = Math.abs(up - it.y) < Math.abs(down - it.y) ? up : down;
    else if (down != null) y = down;
    else if (up != null) y = up;
    else y = it.y; // nowhere free: leave it (the halo keeps it readable)
    shifts[i] = y - it.y;
    placed.push({ ...it, y });
  }
  return shifts;
}

/** Shift that brings a box inside the bounds (0 when it already fits). */
export function clampShift(box, bounds, margin = 4) {
  let dx = 0;
  let dy = 0;
  if (box.x < bounds.x + margin) dx = bounds.x + margin - box.x;
  else if (box.x + box.w > bounds.x + bounds.w - margin) dx = Math.max(bounds.x + margin - box.x, bounds.x + bounds.w - margin - box.x - box.w);
  if (box.y < bounds.y + margin) dy = bounds.y + margin - box.y;
  else if (box.y + box.h > bounds.y + bounds.h - margin) dy = Math.max(bounds.y + margin - box.y, bounds.y + bounds.h - margin - box.y - box.h);
  return { dx, dy };
}

/** Font scale that makes text of width w fit a box of width boxW (never below 0.6). */
export const fitScale = (w, boxW, pad = 8) => (w <= boxW - 2 * pad ? 1 : Math.max(0.6, (boxW - 2 * pad) / w));

const area = (b) => Math.max(0, b.w) * Math.max(0, b.h);
const intersection = (a, b) => area({ x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) });
export const contains = (outer, inner, tol = 1.5) =>
  inner.x >= outer.x - tol && inner.y >= outer.y - tol && inner.x + inner.w <= outer.x + outer.w + tol && inner.y + inner.h <= outer.y + outer.h + tol;
/** A label that cuts across a shape's outline: overlapping it, but neither inside nor clear of it. */
export const crosses = (label, shape) => intersection(label, shape) > 0.5 && !contains(shape, label);

/**
 * The smallest move that takes a label off a shape's outline: fully above, below, left or right
 * of it, or fully inside it when it fits, without leaving the canvas, landing on another label
 * or cutting across another shape. Returns { dx, dy } or null when there is no clean spot.
 */
export function escapeShape(label, shape, { labels = [], shapes = [], bounds, gap = 4, pad = 6, allowInside = true } = {}) {
  const c = [
    { dx: 0, dy: shape.y - gap - (label.y + label.h) },
    { dx: 0, dy: shape.y + shape.h + gap - label.y },
    { dx: shape.x - gap - (label.x + label.w), dy: 0 },
    { dx: shape.x + shape.w + gap - label.x, dy: 0 },
  ];
  if (allowInside && label.w <= shape.w - 2 * pad && label.h <= shape.h - 2 * pad) {
    const x = Math.min(Math.max(label.x, shape.x + pad), shape.x + shape.w - pad - label.w);
    const y = Math.min(Math.max(label.y, shape.y + pad), shape.y + shape.h - pad - label.h);
    c.push({ dx: x - label.x, dy: y - label.y });
  }
  const ok = ({ dx, dy }) => {
    const b = { ...label, x: label.x + dx, y: label.y + dy };
    if (bounds && !contains(bounds, b, 0)) return false;
    if (labels.some((o) => overlaps(b, o, 2))) return false;
    return !shapes.some((sh) => crosses(b, sh));
  };
  const best = c.filter(ok).sort((p, q) => Math.hypot(p.dx, p.dy) - Math.hypot(q.dx, q.dy))[0];
  return best && Math.hypot(best.dx, best.dy) <= 160 ? best : null; // never fling a label far from its place
}

/**
 * Lines of text sharing a box (heading plus lines) that collide: returns the font scale (≤ 1)
 * and the vertical shift for each line so they stack, evenly spaced, centred in the box.
 */
export function stackInBox(lines, box, { gap = 4, pad = 6 } = {}) {
  const order = lines.map((l, i) => i).sort((a, b) => lines[a].y - lines[b].y);
  const clash = order.some((i, k) => k > 0 && overlaps(lines[order[k - 1]], lines[i], 1));
  if (!clash) return { scale: 1, shifts: lines.map(() => 0) };
  const total = lines.reduce((t, l) => t + l.h, 0) + gap * (lines.length - 1);
  const avail = box.h - 2 * pad;
  const scale = total > avail ? Math.max(0.6, avail / total) : 1;
  const height = total * scale;
  let y = box.y + Math.max(pad, (box.h - height) / 2);
  const shifts = lines.map(() => 0);
  for (const i of order) {
    shifts[i] = y - lines[i].y; // measured on the unscaled line; good enough for a few units
    y += lines[i].h * scale + gap * scale;
  }
  return { scale, shifts };
}

/**
 * Decides which <text> items in an illustration should be masked during "Pin test" (anatomical
 * & mechanism labels) versus kept visible (main title, subtitle pill, panel headings, step badges,
 * single-character symbols). Pure function so it can be unit-tested without a DOM.
 */
export function classifyPinLabels(items, bounds) {
  if (!items.length) return [];
  const alnum = (s) => (String(s || '').match(/[A-Za-z0-9]/g) || []).length;
  const sizes = items
    .filter((it) => alnum(it.text) >= 2)
    .map((it) => Number(it.fontSize) || 16)
    .sort((a, b) => a - b);
  const medianFs = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 16;
  const titleBandY = bounds.y + Math.min(82, bounds.h * 0.13);
  const panelHeaderRe = /^(?:panel\s*\d|step\s*\d|stage\s*\d|phase\s*\d|legend\b|key\b)/i;

  const mask = items.map((it) => {
    const txt = String(it.text || '').trim();
    if (alnum(txt) < 2) return false;
    if (it.hasLeader) return true;
    const cy = it.box.y + it.box.h * 0.5;
    if (cy <= titleBandY) return false;
    const fs = Number(it.fontSize) || medianFs;
    if (fs >= medianFs * 1.38 && it.box.y < bounds.y + bounds.h * 0.22) return false;
    if (it.bold && fs >= medianFs * 1.15) return false;
    if (panelHeaderRe.test(txt) && fs >= medianFs * 1.05) return false;
    return true;
  });

  // Fallback for sparse or all-bold plates so Pin test always masks real labels below the title.
  if (mask.filter(Boolean).length < 2) {
    return items.map((it) => alnum(it.text) >= 2 && it.box.y + it.box.h * 0.5 > titleBandY);
  }
  return mask;
}

/* ------------------------------ browser part ------------------------------ */

function userBox(svg, el) {
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  const inv = svg.getScreenCTM()?.inverse();
  if (!inv) return null;
  const p = (x, y) => {
    const pt = svg.createSVGPoint();
    pt.x = x;
    pt.y = y;
    return pt.matrixTransform(inv);
  };
  const a = p(r.left, r.top);
  const b = p(r.right, r.bottom);
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}

/** Element-local → canvas scale (so a shift in canvas units can be written in the element's own units). */
function localScale(svg, el) {
  const m = svg.getScreenCTM()?.inverse().multiply(el.getScreenCTM() || svg.getScreenCTM());
  return { sx: m?.a || 1, sy: m?.d || 1 };
}

function translate(svg, el, dx, dy) {
  if (!dx && !dy) return;
  const { sx, sy } = localScale(svg, el);
  const prev = el.getAttribute('transform') || '';
  el.setAttribute('transform', `${prev} translate(${(dx / sx).toFixed(2)} ${(dy / sy).toFixed(2)})`.trim());
}

const near = (pt, box, d = 26) => pt.x > box.x - d && pt.x < box.x + box.w + d && pt.y > box.y - d && pt.y < box.y + box.h + d;

/** Canvas ↔ element coordinates (elements may sit inside translated or scaled groups). */
function toCanvas(svg, el, x, y) {
  const m = svg.getScreenCTM().inverse().multiply(el.getScreenCTM());
  const pt = svg.createSVGPoint();
  pt.x = x;
  pt.y = y;
  return pt.matrixTransform(m);
}
function toLocal(svg, el, x, y) {
  const m = el.getScreenCTM().inverse().multiply(svg.getScreenCTM());
  const pt = svg.createSVGPoint();
  pt.x = x;
  pt.y = y;
  return pt.matrixTransform(m);
}

/** Leader lines and arrows: stroked lines and unfilled paths, with their two ends in canvas units. */
function leaders(svg) {
  const out = [];
  for (const el of svg.querySelectorAll('line, path, polyline')) {
    if (el.closest('marker, defs')) continue;
    if (el.nodeName !== 'line') {
      const f = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
      if (f && f !== 'none') continue; // a filled path is a shape, not a leader
    }
    const ends = leaderEnds(el);
    if (!ends) continue;
    out.push({ el, a: toCanvas(svg, el, ends.a.x, ends.a.y), b: toCanvas(svg, el, ends.b.x, ends.b.y), local: ends });
  }
  return out;
}

const NUM = /-?\d*\.?\d+(?:e-?\d+)?/gi;
function leaderEnds(el) {
  if (el.nodeName === 'line') {
    const g = (k) => parseFloat(el.getAttribute(k)) || 0;
    return { a: { x: g('x1'), y: g('y1') }, b: { x: g('x2'), y: g('y2') } };
  }
  if (el.nodeName === 'polyline') {
    const n = (el.getAttribute('points') || '').match(NUM)?.map(Number) || [];
    return n.length >= 4 ? { a: { x: n[0], y: n[1] }, b: { x: n[n.length - 2], y: n[n.length - 1] } } : null;
  }
  const d = el.getAttribute('d') || '';
  // Only absolute move/line/curve commands have their last pair as the true end point;
  // relative (lower-case), H/V, arc and closed paths are left alone.
  const cmds = d.replace(/\d[eE]-?\d/g, '0').match(/[a-zA-Z]/g) || [];
  if (!cmds.length || cmds.some((c) => !'MLCQST'.includes(c))) return null;
  const n = d.match(NUM)?.map(Number) || [];
  return n.length >= 4 ? { a: { x: n[0], y: n[1] }, b: { x: n[n.length - 2], y: n[n.length - 1] } } : null;
}

/** Writes a new position for one end ('a' = start, 'b' = end) of a leader, in canvas units. */
function setEnd(svg, L, which, pt) {
  const el = L.el;
  const p = toLocal(svg, el, pt.x, pt.y);
  const fx = p.x.toFixed(1);
  const fy = p.y.toFixed(1);
  if (el.nodeName === 'line') {
    el.setAttribute(which === 'a' ? 'x1' : 'x2', fx);
    el.setAttribute(which === 'a' ? 'y1' : 'y2', fy);
  } else {
    const attr = el.nodeName === 'polyline' ? 'points' : 'd';
    const src = el.getAttribute(attr) || '';
    const nums = [...src.matchAll(NUM)];
    const [ix, iy] = which === 'a' ? [0, 1] : [nums.length - 2, nums.length - 1];
    const parts = [];
    let last = 0;
    nums.forEach((m, i) => {
      parts.push(src.slice(last, m.index), i === ix ? fx : i === iy ? fy : m[0]);
      last = m.index + m[0].length;
    });
    parts.push(src.slice(last));
    el.setAttribute(attr, parts.join(''));
  }
  L[which] = pt;
}

/**
 * After a label moves, the end of every leader that belonged to it is re-attached to the
 * nearest point on the label's new outline, while the other end (the arrow tip on the
 * structure) stays exactly where it was.
 */
function dragLeaders(svg, oldBox, dx, dy) {
  const newBox = { x: oldBox.x + dx, y: oldBox.y + dy, w: oldBox.w, h: oldBox.h };
  const byId = new Map();
  for (const n of svg.querySelectorAll('[id]')) if (!n.closest('marker, defs')) byId.set(n.id, n);
  for (const L of leaders(svg)) {
    const da = near(L.a, oldBox) ? Math.hypot(L.a.x - (oldBox.x + oldBox.w / 2), L.a.y - (oldBox.y + oldBox.h / 2)) : Infinity;
    const db = near(L.b, oldBox) ? Math.hypot(L.b.x - (oldBox.x + oldBox.w / 2), L.b.y - (oldBox.y + oldBox.h / 2)) : Infinity;
    if (da === Infinity && db === Infinity) continue;
    let which = da <= db ? 'a' : 'b';
    const targetId = L.el.getAttribute('data-for') || L.el.closest('[data-for]')?.getAttribute('data-for');
    if (targetId && byId.has(targetId)) {
      const tb = userBox(svg, byId.get(targetId));
      if (tb) {
        const tc = { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 };
        const ta = Math.hypot(L.a.x - tc.x, L.a.y - tc.y);
        const tbDist = Math.hypot(L.b.x - tc.x, L.b.y - tc.y);
        const labelEnd = ta >= tbDist ? 'a' : 'b';
        if ((labelEnd === 'a' && da === Infinity) || (labelEnd === 'b' && db === Infinity)) continue;
        which = labelEnd;
      }
    }
    const other = which === 'a' ? L.b : L.a;
    setEnd(svg, L, which, attachPoint(newBox, other));
  }
}

/** Where a leader should leave a label: the point on the label's outline (padded) nearest the far end. */
export function attachPoint(box, toward, pad = 3) {
  const b = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
  const cx = Math.min(Math.max(toward.x, b.x), b.x + b.w);
  const cy = Math.min(Math.max(toward.y, b.y), b.y + b.h);
  if (cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h) return { x: b.x + b.w / 2, y: toward.y < b.y + b.h / 2 ? b.y : b.y + b.h };
  return { x: cx, y: cy };
}

/**
 * Walks from an arrow tip along the arrow's direction until it meets the structure it points
 * at (isOn(point) → true), up to maxAhead units forward; if the tip already sits on it, or has
 * overshot into it, steps back to its edge. Returns the corrected tip, or null to leave it.
 */
export function marchToTarget(tip, dir, isOn, { maxAhead = 45, maxBack = 14, step = 1 } = {}) {
  const len = Math.hypot(dir.x, dir.y) || 1;
  const ux = dir.x / len;
  const uy = dir.y / len;
  const at = (t) => ({ x: tip.x + ux * t, y: tip.y + uy * t });
  if (isOn(tip)) {
    // A slight overshoot is pulled back to the edge; a tip well inside is left alone, because
    // it may point at the inside on purpose (a region of an organ, a nucleus in a cell).
    for (let t = -step; t >= -maxBack; t -= step) if (!isOn(at(t))) return t === -step ? null : at(t + step);
    return null;
  }
  for (let t = step; t <= maxAhead; t += step) if (isOn(at(t))) return at(t);
  return null;
}

/**
 * Arrow tips land exactly on the structure they point at: a tip that stops short of it is
 * extended to touch it, and one that runs deep into it is pulled back to its edge. Tips near
 * a label (an arrow pointing at text) and tips with nothing in line ahead are left alone.
 */
function snapArrowTips(svg, labelBoxes, attached = new Set()) {
  const vb = svg.viewBox.baseVal;
  const canvas = vb.width * vb.height;
  const shapes = [...svg.querySelectorAll('rect, circle, ellipse, polygon, path')].filter((el) => {
    if (el.closest('marker, defs') || typeof el.isPointInFill !== 'function') return false;
    const f = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
    if (!f || f === 'none' || f === 'transparent') return false;
    const b = userBox(svg, el);
    return b && b.w * b.h < canvas * 0.6;
  });
  const boxes = new Map(shapes.map((el) => [el, userBox(svg, el)]));
  for (const L of leaders(svg)) {
    const el = L.el;
    if (attached.has(el)) continue;
    const endMarker = el.getAttribute('marker-end') || el.closest('[marker-end]')?.getAttribute('marker-end');
    const startMarker = el.getAttribute('marker-start') || el.closest('[marker-start]')?.getAttribute('marker-start');
    for (const [which, has] of [['b', endMarker], ['a', startMarker]]) {
      if (!has) continue;
      const tip = L[which];
      const from = which === 'b' ? directionPoint(svg, el, true) || L.a : directionPoint(svg, el, false) || L.b;
      if (labelBoxes.some((lb) => near(tip, lb, 10))) continue;
      // background panels that contain the whole arrow are not what it points at
      const candidates = shapes.filter((sh) => {
        const b = boxes.get(sh);
        return !(near(L.a, b, -1) && near(L.b, b, -1));
      });
      const isOn = (pt) => candidates.some((sh) => onShape(svg, sh, boxes.get(sh), pt));
      // when the tip is already on something, only the smallest shape under it counts as the target
      const under = candidates
        .filter((sh) => onShape(svg, sh, boxes.get(sh), tip))
        .sort((p, q) => boxes.get(p).w * boxes.get(p).h - boxes.get(q).w * boxes.get(q).h)[0];
      const test = under ? (pt) => onShape(svg, under, boxes.get(under), pt) : isOn;
      const fixed = marchToTarget(tip, { x: tip.x - from.x, y: tip.y - from.y }, test);
      if (fixed && Math.hypot(fixed.x - tip.x, fixed.y - tip.y) >= 1.5) setEnd(svg, L, which, fixed);
    }
  }
}

/**
 * Exact pointing: a label line or arrow that names its structure (data-for="tumour", with
 * id="tumour" on the shape or group) is attached to that structure: its pointing end moves to
 * the nearest point of the structure on the way from the label, wherever the model left it.
 * Any tiny pinpoint dot sitting on the old tip moves with it. Returns the lines it attached.
 */
function attachToTargets(svg) {
  const done = new Set();
  const pinDots = [...svg.querySelectorAll('circle')]
    .filter((c) => !c.closest('marker, defs') && (parseFloat(c.getAttribute('r')) || 0) <= 6)
    .map((c) => ({ c, b: userBox(svg, c) }))
    .filter((d) => d.b);
  const movePinDot = (oldTip, newTip) => {
    for (const d of pinDots) {
      const dc = { x: d.b.x + d.b.w / 2, y: d.b.y + d.b.h / 2 };
      if (Math.hypot(dc.x - oldTip.x, dc.y - oldTip.y) <= 8) {
        const p = toLocal(svg, d.c, newTip.x, newTip.y);
        d.c.setAttribute('cx', p.x.toFixed(1));
        d.c.setAttribute('cy', p.y.toFixed(1));
        d.b = { ...d.b, x: newTip.x - d.b.w / 2, y: newTip.y - d.b.h / 2 };
      }
    }
  };
  for (const L of leaders(svg)) {
    const id = L.el.getAttribute('data-for') || L.el.closest('[data-for]')?.getAttribute('data-for');
    if (!id) continue;
    const target = [...svg.querySelectorAll('[id]')].find((n) => n.id === id);
    if (!target) continue;
    const parts = (target.matches('rect, circle, ellipse, polygon, path, polyline, line') ? [target] : [...target.querySelectorAll('rect, circle, ellipse, polygon, path')])
      .filter((sh) => typeof sh.isPointInFill === 'function')
      .map((sh) => ({ sh, b: userBox(svg, sh) }))
      .filter((p) => p.b);
    if (!parts.length) continue;
    const tb = userBox(svg, target) || parts[0].b;
    const c = { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 };
    // the label end is the one farther from the structure; the other end is the one that points
    const da = Math.hypot(L.a.x - c.x, L.a.y - c.y);
    const db = Math.hypot(L.b.x - c.x, L.b.y - c.y);
    const which = da > db ? 'b' : 'a';
    const oldTip = { ...L[which] };
    const from = which === 'b' ? L.a : L.b;
    const on = (pt) => parts.some((p) => onShape(svg, p.sh, p.b, pt));
    if (on(oldTip) && !on(from)) {
      done.add(L.el);
      continue; // already on its structure
    }
    const dist = Math.hypot(c.x - from.x, c.y - from.y);
    const hit = marchToTarget(from, { x: c.x - from.x, y: c.y - from.y }, on, { maxAhead: dist + 4, step: 1 });
    const nextTip = hit
      ? { x: hit.x + (c.x - from.x) * (1.5 / (dist || 1)), y: hit.y + (c.y - from.y) * (1.5 / (dist || 1)) }
      : c;
    setEnd(svg, L, which, nextTip);
    movePinDot(oldTip, nextTip);
    done.add(L.el);
  }
  return done;
}

/**
 * Plain label lines (no arrowhead) that stop in empty space are extended to the nearest
 * structure in front of them, so "tumour" ends on the tumour, not beside it.
 */
function snapLabelLines(svg, labelBoxes, attached = new Set()) {
  const vb = svg.viewBox.baseVal;
  const canvas = vb.width * vb.height;
  const reach = Math.max(vb.width, vb.height) * 0.12;
  const shapes = [...svg.querySelectorAll('rect, circle, ellipse, polygon, path')].filter((el) => {
    if (el.closest('marker, defs') || typeof el.isPointInFill !== 'function') return false;
    const f = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
    if (!f || f === 'none' || f === 'transparent') return false;
    const b = userBox(svg, el);
    return b && b.w * b.h < canvas * 0.25; // panels and backgrounds are never the target
  });
  const boxes = new Map(shapes.map((el) => [el, userBox(svg, el)]));
  for (const L of leaders(svg)) {
    const el = L.el;
    if (attached.has(el) || el.getAttribute('marker-end') || el.getAttribute('marker-start') || el.closest('[marker-end], [marker-start]')) continue;
    const aLabel = labelBoxes.some((lb) => near(L.a, lb, 12));
    const bLabel = labelBoxes.some((lb) => near(L.b, lb, 12));
    if (aLabel === bLabel) continue; // a label line has a label at exactly one end
    const which = aLabel ? 'b' : 'a';
    const tip = L[which];
    const from = which === 'b' ? L.a : L.b;
    const area = (sh) => boxes.get(sh).w * boxes.get(sh).h;
    const under = shapes.filter((sh) => onShape(svg, sh, boxes.get(sh), tip)).sort((p, q) => area(p) - area(q))[0];
    const ahead = { x: tip.x - from.x, y: tip.y - from.y };
    const len = Math.hypot(ahead.x, ahead.y) || 1;
    if (!under) {
      const hit = marchToTarget(tip, ahead, (pt) => shapes.some((sh) => onShape(svg, sh, boxes.get(sh), pt)), { maxAhead: reach, step: 2 });
      if (hit) {
        setEnd(svg, L, which, hit);
        continue;
      }
    }
    // Ending in empty space, or only on a big structure (a lumen, an organ) while a much smaller
    // structure sits close by: the label is meant for the small one.
    let best = null;
    for (const sh of shapes) {
      if (sh === under || (under && area(sh) > area(under) / 5)) continue;
      const b = boxes.get(sh);
      const cx = Math.max(b.x, Math.min(tip.x, b.x + b.w));
      const cy = Math.max(b.y, Math.min(tip.y, b.y + b.h));
      const d = Math.hypot(cx - tip.x, cy - tip.y);
      if (d > reach * 1.5 || (best && d >= best.d)) continue;
      best = { d, sh, b };
    }
    if (!best) continue;
    const c = { x: best.b.x + best.b.w / 2, y: best.b.y + best.b.h / 2 };
    const p = marchToTarget(tip, { x: c.x - tip.x, y: c.y - tip.y }, (pt) => onShape(svg, best.sh, best.b, pt), { maxAhead: Math.hypot(c.x - tip.x, c.y - tip.y) + 2, step: 1.5 });
    if (p && len > 4) setEnd(svg, L, which, p);
  }
}

function onShape(svg, sh, b, pt) {
  if (!b || !near(pt, b, 1)) return false;
  const p = toLocal(svg, sh, pt.x, pt.y);
  const dp = new DOMPoint(p.x, p.y);
  return sh.isPointInFill(dp) || (typeof sh.isPointInStroke === 'function' && sh.isPointInStroke(dp));
}

/** A point just before the tip along the drawn path, so a curved arrow keeps its true heading. */
function directionPoint(svg, el, atEnd) {
  if (typeof el.getTotalLength !== 'function') return null;
  try {
    const len = el.getTotalLength();
    if (!len) return null;
    const p = el.getPointAtLength(atEnd ? Math.max(0, len - 8) : Math.min(len, 8));
    return toCanvas(svg, el, p.x, p.y);
  } catch {
    return null;
  }
}

function scaleText(t, k) {
  for (const el of [t, ...t.querySelectorAll('tspan[font-size]')]) {
    const fs = parseFloat(el.getAttribute('font-size') || getComputedStyle(el).fontSize) || 16;
    el.setAttribute('font-size', (fs * k).toFixed(1));
  }
}

const fillOf = (el) => {
  const f = el.getAttribute('fill') || el.closest('[fill]')?.getAttribute('fill') || '';
  return /^#[0-9a-f]{3,8}$/i.test(f) ? f : '';
};

/* ---- highlighter strips: translucent yellow or green bars drawn behind a key word ---- */
function rgbOf(c = '') {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(c).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, (x) => x + x) : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}
function isHighlighter(svg, r, bounds) {
  const rgb = rgbOf(r.getAttribute('fill') || r.closest('[fill]')?.getAttribute('fill'));
  if (!rgb) return false;
  const see = (k) => parseFloat(r.getAttribute(k) ?? r.closest(`[${k}]`)?.getAttribute(k) ?? '1');
  if (Math.min(see('opacity'), see('fill-opacity')) >= 0.95) return false; // highlighter ink is see-through
  const [R, G, B] = rgb;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const light = (max + min) / 2;
  let hue = 0;
  if (max !== min) {
    const d = max - min;
    hue = max === R ? 60 * (((G - B) / d) % 6) : max === G ? 60 * ((B - R) / d + 2) : 60 * ((R - G) / d + 4);
  }
  hue = (hue + 360) % 360;
  if (light < 0.55 || hue < 35 || hue > 170) return false; // pale yellow to pale green
  const b = userBox(svg, r);
  return Boolean(b && b.h <= 70 && b.w < bounds.w * 0.7);
}
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Pairs each strip with the word it was drawn behind. Strips behind no word are removed. */
function pairHighlighters(svg, texts, bounds) {
  const pairs = [];
  for (const r of [...svg.querySelectorAll('rect')].filter((el) => !el.closest('defs, marker') && isHighlighter(svg, el, bounds))) {
    const rb = userBox(svg, r);
    let best = null;
    for (const t of texts) {
      const tb = userBox(svg, t);
      if (!tb) continue;
      // behind the word, or drawn a little above or below it (a strip one line-height off)
      const across = Math.max(0, Math.min(rb.x + rb.w, tb.x + tb.w) - Math.max(rb.x, tb.x)) / Math.min(rb.w, tb.w || 1);
      const gap = Math.max(0, Math.max(rb.y, tb.y) - Math.min(rb.y + rb.h, tb.y + tb.h)); // 0 when they overlap vertically
      const share = overlap(rb, tb) / Math.min(rb.w * rb.h, tb.w * tb.h || 1);
      const score = share > 0.2 ? 2 + share : across >= 0.5 && gap <= Math.max(rb.h, tb.h) ? 1 + across - gap / 100 : 0;
      if (score && (!best || score > best.score)) best = { t, score };
    }
    if (best) {
      pairs.push({ r, t: best.t });
      r.setAttribute('display', 'none'); // out of the way while labels look for free space
    } else r.remove(); // a strip over a drawing, with no word under it, only hides the drawing
  }
  return pairs;
}

/** After the labels have moved, each strip sits exactly behind its word again. */
function placeHighlighters(svg, pairs) {
  for (const { r, t } of pairs) {
    if (!r.isConnected || !t.isConnected) continue;
    r.removeAttribute('display');
    t.parentNode.insertBefore(r, t); // same group as the word, painted just beneath it
    r.removeAttribute('transform');
    const tb = userBox(svg, t);
    if (!tb) continue;
    const pad = Math.max(3, tb.h * 0.12);
    const a = toLocal(svg, r, tb.x - pad, tb.y + tb.h * 0.08);
    const b = toLocal(svg, r, tb.x + tb.w + pad, tb.y + tb.h * 0.98);
    r.setAttribute('x', Math.min(a.x, b.x).toFixed(1));
    r.setAttribute('y', Math.min(a.y, b.y).toFixed(1));
    r.setAttribute('width', Math.abs(b.x - a.x).toFixed(1));
    r.setAttribute('height', Math.abs(b.y - a.y).toFixed(1));
    r.setAttribute('rx', (pad * 0.8).toFixed(1));
    t.dataset.highlighted = '1';
  }
}

/** Runs every repair on an illustration that is on screen. Safe to call more than once. */
export function repairSvgLayout(svg, { paper = '#fffdf6' } = {}) {
  if (!svg?.isConnected || svg.dataset.laidOut) return;
  const vb = svg.viewBox?.baseVal;
  if (!vb?.width || !svg.getBoundingClientRect().width) return;
  svg.dataset.laidOut = '1';
  const bounds = { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
  const texts = [...svg.querySelectorAll('text')].filter((t) => t.textContent.trim());
  const textBoxes = new Map(texts.map((t) => [t, userBox(svg, t)]));
  const highlights = pairHighlighters(svg, texts, bounds);
  const strips = new Set(highlights.map((h) => h.r));
  const boxes = [...svg.querySelectorAll('rect')]
    .filter((r) => !strips.has(r) && !r.closest('defs, marker')) // a highlighter strip is not a box a label must fit inside
    .map((r) => ({ el: r, b: userBox(svg, r), isPill: false }))
    .filter(({ el, b }) => b && b.w >= 70 && b.h >= 34 && b.w < bounds.w * 0.9 && el.getAttribute('fill') !== 'none');
  const boxEls = new Set(boxes.map((x) => x.el));
  // Detect compact rounded pills (subtitle/tag pills) and numbered circular badges containing text.
  const pills = [
    ...[...svg.querySelectorAll('rect')]
      .filter((r) => !strips.has(r) && !boxEls.has(r) && !r.closest('defs, marker'))
      .map((r) => ({ el: r, b: userBox(svg, r), isPill: true }))
      .filter(({ el, b }) => b && b.w >= 24 && b.h >= 16 && b.w < bounds.w * 0.9 && b.h <= 46 && el.getAttribute('fill') !== 'none' && el.getAttribute('fill') !== 'transparent'),
    ...[...svg.querySelectorAll('circle, ellipse')]
      .filter((c) => !c.closest('defs, marker'))
      .map((c) => ({ el: c, b: userBox(svg, c), isPill: true }))
      .filter(({ el, b }) => {
        if (!b || b.w < 16 || b.h < 16 || b.w > 56 || b.h > 56) return false;
        const f = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
        if (!f || f === 'none' || f === 'transparent') return false;
        return texts.some((t) => {
          const tb = textBoxes.get(t);
          if (!tb) return false;
          const cx = tb.x + tb.w / 2;
          const cy = tb.y + tb.h / 2;
          return cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h;
        });
      }),
  ];
  const containers = [...boxes, ...pills];

  // 1. text inside a box, pill, or badge: shrink to fit, then treat as fixed
  const items = [];
  for (const t of texts) {
    let b = textBoxes.get(t);
    if (!b) continue;
    const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const host = containers
      .filter(({ b: r }) => c.x > r.x && c.x < r.x + r.w && c.y > r.y && c.y < r.y + r.h)
      .sort((p, q) => p.b.w * p.b.h - q.b.w * q.b.h)[0];
    if (host) {
      const k = fitScale(b.w, host.b.w, host.isPill ? 4 : 8);
      if (k < 1) {
        scaleText(t, k);
        b = userBox(svg, t) || b;
      }
      // …and slides fully inside it if it hangs over an edge
      const { dx, dy } = clampShift(b, host.b, host.isPill ? 2 : 4);
      if (dx || dy) {
        translate(svg, t, dx, dy);
        b = { ...b, x: b.x + dx, y: b.y + dy };
      }
    }
    items.push({ t, box: b, inBox: Boolean(host), hostEl: host?.el || null, fill: host ? fillOf(host.el) : '' });
  }

  // 1b. lines of text sharing a box that collide are re-stacked (and shrunk if they must be)
  const byHost = new Map();
  for (const it of items) if (it.hostEl) (byHost.get(it.hostEl) || byHost.set(it.hostEl, []).get(it.hostEl)).push(it);
  for (const [hostEl, group] of byHost) {
    if (group.length < 2) continue;
    const hb = userBox(svg, hostEl);
    if (!hb) continue;
    const { scale, shifts } = stackInBox(group.map((g) => g.box), hb);
    group.forEach((g, i) => {
      if (scale < 1) scaleText(g.t, scale);
      if (shifts[i]) translate(svg, g.t, 0, shifts[i]);
      g.box = userBox(svg, g.t) || g.box;
    });
  }

  // 1c. a label wider than the whole drawing is shrunk to fit it
  for (const it of items) {
    const k = fitScale(it.box.w, bounds.w, 10);
    if (k < 1) {
      scaleText(it.t, k);
      it.box = userBox(svg, it.t) || it.box;
    }
  }

  // 2. labels outside the canvas come back in
  for (const it of items) {
    if (it.inBox) continue;
    const { dx, dy } = clampShift(it.box, bounds);
    if (dx || dy) {
      translate(svg, it.t, dx, dy);
      dragLeaders(svg, it.box, dx, dy);
      it.box = { ...it.box, x: it.box.x + dx, y: it.box.y + dy };
    }
  }

  // 2b. free labels overlapping pills/badges or cutting across shapes move clear with leader re-attachment
  const allLeaders = leaders(svg);
  const hasLeader = (box) => allLeaders.some((L) => near(L.a, box, 24) || near(L.b, box, 24));
  const shapes = [...svg.querySelectorAll('rect, circle, ellipse, polygon, path')]
    .filter((el) => {
      const f = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
      return f && f !== 'none' && f !== 'transparent' && !el.closest('marker, defs') && !strips.has(el) && Number(el.getAttribute('fill-opacity') ?? el.getAttribute('opacity') ?? 1) > 0.15;
    })
    .map((el) => ({ el, b: userBox(svg, el) }))
    .filter(({ b }) => b && area(b) >= 500 && b.w < bounds.w * 0.95 && b.h < bounds.h * 0.95);
  const pillBoxes = pills.map((p) => p.b);

  const escapeFreeLabel = (it) => {
    const others = [...items.filter((o) => o !== it).map((o) => o.box), ...pillBoxes];
    const hitPill = pills.find(({ b }) => overlaps(it.box, b, 2));
    if (hitPill) {
      const move = escapeShape(it.box, hitPill.b, {
        labels: others.filter((o) => o !== hitPill.b),
        shapes: shapes.map((sh) => sh.b),
        bounds,
        allowInside: false,
      });
      if (move) {
        translate(svg, it.t, move.dx, move.dy);
        dragLeaders(svg, it.box, move.dx, move.dy);
        it.box = { ...it.box, x: it.box.x + move.dx, y: it.box.y + move.dy };
      }
    }
    const leaderAttached = hasLeader(it.box);
    const hitShape = shapes.find(({ el, b }) =>
      crosses(it.box, b) || (leaderAttached && el.nodeName !== 'rect' && area(b) < bounds.w * bounds.h * 0.35 && overlaps(it.box, b, 1)),
    );
    if (hitShape) {
      const move = escapeShape(it.box, hitShape.b, {
        labels: others,
        shapes: shapes.filter((sh) => sh !== hitShape).map((sh) => sh.b),
        bounds,
        allowInside: !leaderAttached,
      });
      if (move) {
        translate(svg, it.t, move.dx, move.dy);
        dragLeaders(svg, it.box, move.dx, move.dy);
        it.box = { ...it.box, x: it.box.x + move.dx, y: it.box.y + move.dy };
      }
    }
  };

  for (const it of items) if (!it.inBox) escapeFreeLabel(it);

  // 3. colliding labels move apart (keeping pills/badges and boxed text as fixed obstacles)
  const collisionInputs = [
    ...items.map((it) => ({ ...it.box, movable: !it.inBox })),
    ...pillBoxes.map((b) => ({ ...b, movable: false })),
  ];
  const shifts = resolveCollisions(collisionInputs, bounds, 4);
  const shiftedItems = [];
  items.forEach((it, i) => {
    if (!shifts[i]) return;
    const oldBox = { ...it.box };
    translate(svg, it.t, 0, shifts[i]);
    dragLeaders(svg, oldBox, 0, shifts[i]);
    it.box = { ...it.box, y: it.box.y + shifts[i] };
    shiftedItems.push(it);
  });

  // 3a. post-shift verification: if a shifted label landed on a shape outline or pill, nudge it clear
  for (const it of shiftedItems) {
    if (it.inBox) continue;
    escapeFreeLabel(it);
    const { dx, dy } = clampShift(it.box, bounds);
    if (dx || dy) {
      const oldBox = { ...it.box };
      translate(svg, it.t, dx, dy);
      dragLeaders(svg, oldBox, dx, dy);
      it.box = { ...it.box, x: it.box.x + dx, y: it.box.y + dy };
    }
  }

  // 3b. arrow tips land exactly on what they point at
  const attached = attachToTargets(svg);
  snapArrowTips(svg, items.map((it) => userBox(svg, it.t) || it.box), attached);
  snapLabelLines(svg, items.map((it) => userBox(svg, it.t) || it.box), attached);

  // 3c. highlighter strips follow their words
  placeHighlighters(svg, highlights);

  // 4. halo: a label that crosses the drawing stays readable
  for (const it of items) {
    const t = it.t;
    if (t.dataset.highlighted || (t.getAttribute('stroke') && t.getAttribute('stroke') !== 'none')) continue; // a halo would cut white holes in the highlight
    const fs = parseFloat(t.getAttribute('font-size') || getComputedStyle(t).fontSize) || 18;
    t.setAttribute('stroke', it.inBox ? it.fill || 'none' : paper);
    t.setAttribute('stroke-width', (fs * 0.22).toFixed(1));
    t.setAttribute('stroke-linejoin', 'round');
    t.setAttribute('paint-order', 'stroke');
  }
}
