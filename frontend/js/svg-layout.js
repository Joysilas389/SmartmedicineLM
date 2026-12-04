/*
 * Repairs the layout of a model-drawn illustration after it is on screen:
 *  - text that overflows its comparison box is shrunk to fit,
 *  - labels outside the canvas are pulled back in,
 *  - lines sharing a box that collide are re-stacked, and labels wider than the drawing shrink,
 *  - a label cutting across a shape's outline moves just clear of it (or fully inside it),
 *  - labels that collide are moved apart (their leader lines follow),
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
    let y = tryDir(1);
    if (y == null) y = tryDir(-1);
    if (y == null) y = it.y; // nowhere free: leave it (the halo keeps it readable)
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
export function escapeShape(label, shape, { labels = [], shapes = [], bounds, gap = 4, pad = 6 } = {}) {
  const c = [
    { dx: 0, dy: shape.y - gap - (label.y + label.h) },
    { dx: 0, dy: shape.y + shape.h + gap - label.y },
    { dx: shape.x - gap - (label.x + label.w), dy: 0 },
    { dx: shape.x + shape.w + gap - label.x, dy: 0 },
  ];
  if (label.w <= shape.w - 2 * pad && label.h <= shape.h - 2 * pad) {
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

/** Moves the end of any leader line that touched a label's old position along with the label. */
function dragLeaders(svg, oldBox, dx, dy) {
  const toUser = (el, x, y) => {
    const m = svg.getScreenCTM().inverse().multiply(el.getScreenCTM());
    const pt = svg.createSVGPoint();
    pt.x = x;
    pt.y = y;
    return pt.matrixTransform(m);
  };
  for (const line of svg.querySelectorAll('line')) {
    const { sx, sy } = localScale(svg, line);
    for (const [kx, ky] of [['x1', 'y1'], ['x2', 'y2']]) {
      const x = parseFloat(line.getAttribute(kx)) || 0;
      const y = parseFloat(line.getAttribute(ky)) || 0;
      if (near(toUser(line, x, y), oldBox)) {
        line.setAttribute(kx, (x + dx / sx).toFixed(1));
        line.setAttribute(ky, (y + dy / sy).toFixed(1));
        break;
      }
    }
  }
  for (const path of svg.querySelectorAll('path')) {
    const d = path.getAttribute('d') || '';
    const m = d.match(/^\s*M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/i);
    if (!m) continue;
    const x = parseFloat(m[1]);
    const y = parseFloat(m[2]);
    if (!near(toUser(path, x, y), oldBox, 18)) continue;
    const { sx, sy } = localScale(svg, path);
    path.setAttribute('d', d.replace(m[0], `M${(x + dx / sx).toFixed(1)} ${(y + dy / sy).toFixed(1)}`));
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

/** Runs every repair on an illustration that is on screen. Safe to call more than once. */
export function repairSvgLayout(svg, { paper = '#fffdf6' } = {}) {
  if (!svg?.isConnected || svg.dataset.laidOut) return;
  const vb = svg.viewBox?.baseVal;
  if (!vb?.width || !svg.getBoundingClientRect().width) return;
  svg.dataset.laidOut = '1';
  const bounds = { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
  const texts = [...svg.querySelectorAll('text')].filter((t) => t.textContent.trim());
  const boxes = [...svg.querySelectorAll('rect')]
    .map((r) => ({ el: r, b: userBox(svg, r) }))
    .filter(({ el, b }) => b && b.w >= 70 && b.h >= 34 && b.w < bounds.w * 0.9 && el.getAttribute('fill') !== 'none');

  // 1. text inside a box: shrink to fit the box, then treat as fixed
  const items = [];
  for (const t of texts) {
    let b = userBox(svg, t);
    if (!b) continue;
    const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const host = boxes.filter(({ b: r }) => c.x > r.x && c.x < r.x + r.w && c.y > r.y && c.y < r.y + r.h).sort((p, q) => p.b.w * p.b.h - q.b.w * q.b.h)[0];
    if (host) {
      const k = fitScale(b.w, host.b.w);
      if (k < 1) {
        scaleText(t, k);
        b = userBox(svg, t) || b;
      }
      // …and slides fully inside it if it hangs over an edge
      const { dx, dy } = clampShift(b, host.b, 4);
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

  // 2b. a label cutting across a shape's outline moves just clear of it (or fully inside it)
  const shapes = [...svg.querySelectorAll('rect, circle, ellipse, polygon, path')]
    .filter((el) => {
      const f = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
      return f && f !== 'none' && f !== 'transparent' && !el.closest('marker, defs') && Number(el.getAttribute('fill-opacity') ?? el.getAttribute('opacity') ?? 1) > 0.15;
    })
    .map((el) => ({ el, b: userBox(svg, el) }))
    .filter(({ b }) => b && area(b) >= 500 && b.w < bounds.w * 0.95 && b.h < bounds.h * 0.95);
  for (const it of items) {
    if (it.inBox) continue;
    const hit = shapes.find(({ b }) => crosses(it.box, b));
    if (!hit) continue;
    const others = items.filter((o) => o !== it).map((o) => o.box);
    const move = escapeShape(it.box, hit.b, { labels: others, shapes: shapes.filter((sh) => sh !== hit).map((sh) => sh.b), bounds });
    if (!move) continue;
    translate(svg, it.t, move.dx, move.dy);
    dragLeaders(svg, it.box, move.dx, move.dy);
    it.box = { ...it.box, x: it.box.x + move.dx, y: it.box.y + move.dy };
  }

  // 3. colliding labels move apart
  const shifts = resolveCollisions(items.map((it) => ({ ...it.box, movable: !it.inBox })), bounds, 3);
  items.forEach((it, i) => {
    if (!shifts[i]) return;
    translate(svg, it.t, 0, shifts[i]);
    dragLeaders(svg, it.box, 0, shifts[i]);
  });

  // 4. halo: a label that crosses the drawing stays readable
  for (const it of items) {
    const t = it.t;
    if (t.getAttribute('stroke') && t.getAttribute('stroke') !== 'none') continue;
    const fs = parseFloat(t.getAttribute('font-size') || getComputedStyle(t).fontSize) || 18;
    t.setAttribute('stroke', it.inBox ? it.fill || 'none' : paper);
    t.setAttribute('stroke-width', (fs * 0.22).toFixed(1));
    t.setAttribute('stroke-linejoin', 'round');
    t.setAttribute('paint-order', 'stroke');
  }
}
