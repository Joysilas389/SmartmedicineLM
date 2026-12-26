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

/* ------------------ Pure WCAG 2.1 contrast math (Node-importable) ------------------ */

const NAMED_COLORS = Object.freeze({
  white: [255, 255, 255],
  black: [0, 0, 0],
  red: [255, 0, 0],
  blue: [0, 0, 255],
  green: [0, 128, 0],
  yellow: [255, 255, 0],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  orange: [255, 165, 0],
  purple: [128, 0, 128],
  teal: [0, 128, 128],
  navy: [0, 0, 128],
  crimson: [220, 20, 60],
  gold: [255, 215, 0],
  silver: [192, 192, 192],
  ivory: [255, 255, 240],
  beige: [245, 245, 220],
  pink: [255, 192, 203],
  cyan: [0, 255, 255],
  magenta: [255, 0, 255],
  indigo: [75, 0, 130],
  violet: [238, 130, 238],
  coral: [255, 127, 80],
  salmon: [250, 128, 114],
  brown: [165, 42, 42],
  maroon: [128, 0, 0],
  olive: [128, 128, 0],
  lime: [0, 255, 0],
  aqua: [0, 255, 255],
  slate: [112, 128, 144],
});

const clamp01 = (n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const clamp255 = (n) => (Number.isFinite(n) ? Math.min(255, Math.max(0, Math.round(n))) : 0);

/**
 * Parses a CSS/SVG color string (#rgb, #rgba, #rrggbb, #rrggbbaa, rgb(), rgba(), named colors,
 * transparent) into { r, g, b, a } with r,g,b in 0..255 and a in 0..1. Returns null for 'none'
 * or unrecognized strings (e.g. url(#grad)).
 */
export function parseCssColor(value = '') {
  if (value && typeof value === 'object' && Number.isFinite(value.r) && Number.isFinite(value.g) && Number.isFinite(value.b)) {
    return { r: clamp255(value.r), g: clamp255(value.g), b: clamp255(value.b), a: clamp01(value.a ?? 1) };
  }
  const s = String(value || '').trim().toLowerCase();
  if (!s || s === 'none') return null;
  if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (NAMED_COLORS[s]) {
    const [r, g, b] = NAMED_COLORS[s];
    return { r, g, b, a: 1 };
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      const r = parseInt(h[0] + h[0], 16);
      const g = parseInt(h[1] + h[1], 16);
      const b = parseInt(h[2] + h[2], 16);
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  const fn = /^rgba?\(\s*([^)]+)\s*\)$/i.exec(s);
  if (fn) {
    const body = fn[1].replace(/\s*\/\s*/, ',').replace(/\s+/g, ',');
    const parts = body.split(',').filter(Boolean);
    if (parts.length < 3) return null;
    const ch = (tok) => (tok.endsWith('%') ? (parseFloat(tok) / 100) * 255 : parseFloat(tok));
    const r = ch(parts[0]);
    const g = ch(parts[1]);
    const b = ch(parts[2]);
    if (![r, g, b].every(Number.isFinite)) return null;
    let a = 1;
    if (parts[3] !== undefined) {
      a = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      if (!Number.isFinite(a)) return null;
    }
    return { r: clamp255(r), g: clamp255(g), b: clamp255(b), a: clamp01(a) };
  }
  return null;
}

function rgbToHex(c) {
  const p = parseCssColor(c);
  if (!p) return '';
  const h = (n) => clamp255(n).toString(16).padStart(2, '0');
  return `#${h(p.r)}${h(p.g)}${h(p.b)}`;
}

/** Composites foreground color `fg` (with alpha fg.a) over background color `bg`. */
export function blendOver(fg, bg) {
  const f = parseCssColor(fg);
  const b = parseCssColor(bg) || { r: 255, g: 255, b: 255, a: 1 };
  if (!f) return { r: b.r, g: b.g, b: b.b, a: b.a ?? 1 };
  const fa = clamp01(f.a ?? 1);
  const ba = clamp01(b.a ?? 1);
  const outA = fa + ba * (1 - fa);
  if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: clamp255((f.r * fa + b.r * ba * (1 - fa)) / outA),
    g: clamp255((f.g * fa + b.g * ba * (1 - fa)) / outA),
    b: clamp255((f.b * fa + b.b * ba * (1 - fa)) / outA),
    a: outA,
  };
}

/** WCAG 2.1 relative luminance (0 = black, 1 = white). */
export function relativeLuminance(rgb) {
  const c = parseCssColor(rgb);
  if (!c) return 0;
  const lin = (v) => {
    const s = clamp255(v) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** WCAG 2.1 contrast ratio (1..21) between two colors (strings or {r,g,b} objects). */
export function contrastRatio(colorA, colorB) {
  const a = parseCssColor(colorA);
  const b = parseCssColor(colorB);
  if (!a || !b || a.a === 0 || b.a === 0) return 1;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** Picks whichever ink (darkInk, lightInk, or pure #000000/#ffffff fallback) yields >= minRatio contrast against bgColor. */
export function pickReadableInk(bgColor, { darkInk = '#1e1b2e', lightInk = '#ffffff', minRatio = 4.5 } = {}) {
  const bg = parseCssColor(bgColor) || { r: 255, g: 255, b: 255, a: 1 };
  const darkRatio = contrastRatio(darkInk, bg);
  const lightRatio = contrastRatio(lightInk, bg);
  let best = darkRatio >= lightRatio ? darkInk : lightInk;
  let bestRatio = Math.max(darkRatio, lightRatio);
  if (bestRatio < minRatio) {
    // Pure black (#000000) vs pure white (#ffffff) mathematically guarantees >= 4.58:1 on every sRGB color.
    const blackRatio = contrastRatio('#000000', bg);
    const whiteRatio = contrastRatio('#ffffff', bg);
    if (blackRatio > bestRatio) {
      best = '#000000';
      bestRatio = blackRatio;
    }
    if (whiteRatio > bestRatio) {
      best = '#ffffff';
    }
  }
  return best;
}

/**
 * Checks fgColor against bgColor; passes through untouched when contrast >= minRatio,
 * otherwise upgrades to the highest-contrast readable ink (guaranteed >= minRatio for any opaque bg).
 */
export function ensureReadableColor(fgColor, bgColor, { minRatio = 4.5, darkInk = '#1e1b2e', lightInk = '#ffffff' } = {}) {
  const bg = parseCssColor(bgColor) || { r: 255, g: 255, b: 255, a: 1 };
  const fgParsed = parseCssColor(fgColor);
  if (!fgParsed || fgParsed.a === 0) {
    const fill = pickReadableInk(bg, { darkInk, lightInk, minRatio });
    return { fill, changed: true, ratioBefore: 1, ratioAfter: contrastRatio(fill, bg) };
  }
  const effFg = fgParsed.a < 1 ? blendOver(fgParsed, bg) : fgParsed;
  const ratioBefore = contrastRatio(effFg, bg);
  if (ratioBefore >= minRatio) {
    return { fill: fgColor, changed: false, ratioBefore, ratioAfter: ratioBefore };
  }
  const fill = pickReadableInk(bg, { darkInk, lightInk, minRatio });
  return { fill, changed: true, ratioBefore, ratioAfter: contrastRatio(fill, bg) };
}

/* ------------------ Pure pointer & callout-pill geometry (Node-importable) ------------------ */

const PATH_TOKEN_RE = /([a-zA-Z])|(-?\d*\.?\d+(?:e[-+]?\d+)?)/gi;
const PATH_ARITY = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/**
 * Walks any SVG path `d` string (including H, V, A, and lowercase relative commands)
 * and returns its start point `a`, end point `b`, and whether every command is a simple
 * absolute M/L/C/Q/S/T command. Returns null for closed paths (Z/z) or degenerate paths.
 */
export function parsePathEndpoints(d = '') {
  const src = String(d || '').trim();
  if (!src) return null;
  const tokens = [...src.matchAll(PATH_TOKEN_RE)];
  if (!tokens.length) return null;

  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let start = null;
  let moved = false;
  let simpleAbsolute = true;
  const nums = [];

  const flush = () => {
    if (!cmd) return;
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;
    if (rel || !'MLCQST'.includes(upper)) simpleAbsolute = false;
    const arity = PATH_ARITY[upper];
    if (arity === undefined) {
      nums.length = 0;
      return;
    }
    if (upper === 'Z') {
      cx = sx;
      cy = sy;
      nums.length = 0;
      return;
    }
    let idx = 0;
    let firstPair = true;
    while (idx + arity <= nums.length) {
      const effective = upper === 'M' && !firstPair ? 'L' : upper;
      firstPair = false;
      if (effective === 'M' || effective === 'L' || effective === 'T') {
        const x = nums[idx];
        const y = nums[idx + 1];
        cx = rel ? cx + x : x;
        cy = rel ? cy + y : y;
        if (effective === 'M') {
          sx = cx;
          sy = cy;
          if (!start) start = { x: cx, y: cy };
        } else {
          moved = true;
        }
      } else if (effective === 'H') {
        cx = rel ? cx + nums[idx] : nums[idx];
        moved = true;
      } else if (effective === 'V') {
        cy = rel ? cy + nums[idx] : nums[idx];
        moved = true;
      } else if (effective === 'C') {
        cx = rel ? cx + nums[idx + 4] : nums[idx + 4];
        cy = rel ? cy + nums[idx + 5] : nums[idx + 5];
        moved = true;
      } else if (effective === 'S' || effective === 'Q') {
        cx = rel ? cx + nums[idx + 2] : nums[idx + 2];
        cy = rel ? cy + nums[idx + 3] : nums[idx + 3];
        moved = true;
      } else if (effective === 'A') {
        cx = rel ? cx + nums[idx + 5] : nums[idx + 5];
        cy = rel ? cy + nums[idx + 6] : nums[idx + 6];
        moved = true;
      }
      idx += arity;
    }
    nums.length = 0;
  };

  for (const m of tokens) {
    if (m[1]) {
      flush();
      cmd = m[1];
      if (cmd === 'Z' || cmd === 'z') return null; // closed shape, not an open leader/arrow
    } else if (m[2] !== undefined) {
      nums.push(parseFloat(m[2]));
    }
  }
  flush();

  if (!start || !moved) return null;
  return { a: start, b: { x: cx, y: cy }, simpleAbsolute };
}

/**
 * Decides which end ('a' or 'b') of a leader/arrow is the pointer tip (on the anatomical
 * structure) vs the label anchor. Arrowhead markers take priority, then label proximity,
 * then distance to the target structure's geometry centroid.
 */
export function pickPointerEnd(L, { targetCenter = null, hasEndMarker = false, hasStartMarker = false, labelBoxes = [] } = {}) {
  if (hasEndMarker && !hasStartMarker) return 'b';
  if (hasStartMarker && !hasEndMarker) return 'a';
  if (labelBoxes.length) {
    const aNear = labelBoxes.some((lb) => near(L.a, lb, 16));
    const bNear = labelBoxes.some((lb) => near(L.b, lb, 16));
    if (aNear && !bNear) return 'b';
    if (bNear && !aNear) return 'a';
  }
  if (targetCenter) {
    const da = Math.hypot(L.a.x - targetCenter.x, L.a.y - targetCenter.y);
    const db = Math.hypot(L.b.x - targetCenter.x, L.b.y - targetCenter.y);
    return da > db ? 'b' : 'a';
  }
  return 'b';
}

/**
 * Identifies compact margin callout pills (rounded <rect> holding 1–2 label lines outside
 * the top title band) that should move as a rigid pill+text unit during overlap resolution,
 * rather than staying locked in place and colliding with neighbors or anatomy.
 */
export function isMovableCalloutPill(pillBox, bounds, textCount = 1) {
  if (!pillBox || !bounds || !bounds.w || !bounds.h) return false;
  if (textCount < 1 || textCount > 2) return false;
  if (pillBox.y < bounds.y + Math.min(82, bounds.h * 0.13)) return false; // top title/subtitle band stays fixed
  if (pillBox.w > Math.min(250, bounds.w * 0.36)) return false;
  if (pillBox.h < 16 || pillBox.h > 72) return false;
  return true;
}

/** Bounding-box union of a non-empty array of { x, y, w, h } boxes. */
export function unionBoxes(boxes = []) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    if (!b) continue;
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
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
    if (el.closest('marker, defs, .svg-mode-hidden, .svg-pin-layer')) continue;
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

const NUM = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;
function leaderEnds(el) {
  if (el.nodeName === 'line') {
    const g = (k) => parseFloat(el.getAttribute(k)) || 0;
    return { a: { x: g('x1'), y: g('y1') }, b: { x: g('x2'), y: g('y2') }, simpleAbsolute: true };
  }
  if (el.nodeName === 'polyline') {
    const n = (el.getAttribute('points') || '').match(NUM)?.map(Number) || [];
    return n.length >= 4 ? { a: { x: n[0], y: n[1] }, b: { x: n[n.length - 2], y: n[n.length - 1] }, simpleAbsolute: true } : null;
  }
  return parsePathEndpoints(el.getAttribute('d') || '');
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
  } else if (el.nodeName === 'polyline') {
    const src = el.getAttribute('points') || '';
    const nums = [...src.matchAll(NUM)].map((m) => parseFloat(m[0]));
    if (nums.length >= 4) {
      if (which === 'a') {
        const oldY = nums[1];
        nums[0] = p.x;
        nums[1] = p.y;
        // Keep horizontal elbow segments crisp when the label end shifts vertically.
        if (nums.length >= 6 && Math.abs(nums[3] - oldY) <= 2) nums[3] = p.y;
      } else {
        nums[nums.length - 2] = p.x;
        nums[nums.length - 1] = p.y;
      }
      const pairs = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pairs.push(`${nums[i].toFixed(1)},${nums[i + 1].toFixed(1)}`);
      el.setAttribute('points', pairs.join(' '));
    }
  } else {
    const src = el.getAttribute('d') || '';
    const parsed = parsePathEndpoints(src);
    if (!parsed || !parsed.simpleAbsolute) {
      // Relative or H/V/A path: rewrite cleanly into an absolute straight leader between the two endpoints.
      const other = toLocal(svg, el, (which === 'a' ? L.b : L.a).x, (which === 'a' ? L.b : L.a).y);
      const aPt = which === 'a' ? p : other;
      const bPt = which === 'b' ? p : other;
      el.setAttribute('d', `M ${aPt.x.toFixed(1)} ${aPt.y.toFixed(1)} L ${bPt.x.toFixed(1)} ${bPt.y.toFixed(1)}`);
    } else {
      const nums = [...src.matchAll(NUM)];
      const [ix, iy] = which === 'a' ? [0, 1] : [nums.length - 2, nums.length - 1];
      const oldX = parseFloat(nums[ix]?.[0] || '0');
      const oldY = parseFloat(nums[iy]?.[0] || '0');
      const ddx = p.x - oldX;
      const ddy = p.y - oldY;
      // Gently shift the adjacent Bézier control point (for C/Q) so curves stay smooth without hooks.
      let adjX = -1;
      let adjY = -1;
      if (which === 'b' && nums.length >= 6 && /[CQ]\s*-?\d/.test(src)) {
        adjX = nums.length - 4;
        adjY = nums.length - 3;
      }
      const parts = [];
      let last = 0;
      nums.forEach((m, i) => {
        let rep = m[0];
        if (i === ix) rep = fx;
        else if (i === iy) rep = fy;
        else if (i === adjX) rep = (parseFloat(m[0]) + ddx * 0.45).toFixed(1);
        else if (i === adjY) rep = (parseFloat(m[0]) + ddy * 0.45).toFixed(1);
        parts.push(src.slice(last, m.index), rep);
        last = m.index + m[0].length;
      });
      parts.push(src.slice(last));
      el.setAttribute('d', parts.join(''));
    }
  }
  L[which] = pt;
}

/** Geometry-only bounding box of a target element or <g> (ignores nested <text> so centroids stay on the anatomy). */
function targetGeometryBox(svg, target) {
  if (!target) return null;
  const shapes = target.matches('rect, circle, ellipse, polygon, path, polyline, line')
    ? [target]
    : [...target.querySelectorAll('rect, circle, ellipse, polygon, path, polyline, line')].filter(
        (sh) => !sh.closest('marker, defs, .svg-mode-hidden, .svg-pin-layer'),
      );
  const boxes = shapes.map((sh) => userBox(svg, sh)).filter(Boolean);
  return unionBoxes(boxes) || userBox(svg, target);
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
    const hasEndMarker = Boolean(L.el.getAttribute('marker-end') || L.el.closest('[marker-end]')?.getAttribute('marker-end'));
    const hasStartMarker = Boolean(L.el.getAttribute('marker-start') || L.el.closest('[marker-start]')?.getAttribute('marker-start'));
    const targetId = L.el.getAttribute('data-for') || L.el.closest('[data-for]')?.getAttribute('data-for');
    let targetCenter = null;
    if (targetId && byId.has(targetId)) {
      const tb = targetGeometryBox(svg, byId.get(targetId));
      if (tb) targetCenter = { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 };
    }
    let which = da <= db ? 'a' : 'b';
    if (hasEndMarker !== hasStartMarker || targetCenter) {
      const ptrEnd = pickPointerEnd(L, { targetCenter, hasEndMarker, hasStartMarker });
      const labelEnd = ptrEnd === 'a' ? 'b' : 'a';
      if ((labelEnd === 'a' && da === Infinity) || (labelEnd === 'b' && db === Infinity)) continue;
      which = labelEnd;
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
 * Straight-ahead march first, then narrow-cone search (±12°, ±24°) so an arrow aimed slightly
 * off-center of a small receptor, vesicle, or valve leaflet still lands crisply on its edge.
 */
export function marchConeToTarget(tip, dir, isOn, { maxAhead = 64, maxConeAhead = 48, maxBack = 14, step = 1 } = {}) {
  const direct = marchToTarget(tip, dir, isOn, { maxAhead, maxBack, step });
  if (direct || isOn(tip)) return direct;
  const len = Math.hypot(dir.x, dir.y) || 1;
  const ux = dir.x / len;
  const uy = dir.y / len;
  let best = null;
  for (const deg of [12, -12, 24, -24]) {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = ux * cos - uy * sin;
    const ry = ux * sin + uy * cos;
    for (let t = step; t <= maxConeAhead; t += step) {
      const pt = { x: tip.x + rx * t, y: tip.y + ry * t };
      if (isOn(pt)) {
        if (!best || t < best.t) best = { t, pt };
        break;
      }
    }
  }
  return best ? best.pt : null;
}

function collectTargetShapes(svg, leaderEls, maxFraction = 0.6) {
  const vb = svg.viewBox.baseVal;
  const canvas = vb.width * vb.height;
  return [...svg.querySelectorAll('rect, circle, ellipse, polygon, path')].filter((el) => {
    if (leaderEls.has(el) || el.closest('marker, defs, .svg-mode-hidden, .svg-pin-layer') || typeof el.isPointInFill !== 'function') return false;
    const f = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
    const st = el.getAttribute('stroke') ?? el.closest('[stroke]')?.getAttribute('stroke');
    const hasFill = Boolean(f && f !== 'none' && f !== 'transparent');
    const hasStroke = Boolean(st && st !== 'none' && st !== 'transparent' && (parseFloat(el.getAttribute('stroke-width') || '1') || 1) >= 1);
    if (!hasFill && !hasStroke) return false;
    const b = userBox(svg, el);
    return b && (b.w >= 4 || b.h >= 4) && b.w * b.h < canvas * maxFraction;
  });
}

/**
 * Arrow tips land exactly on the structure they point at: a tip that stops short of it is
 * extended (straight ahead or within a narrow cone) to touch it, and one that runs into it is
 * pulled back to its edge. Tips near a label (an arrow pointing at text) are left alone.
 */
function snapArrowTips(svg, labelBoxes, attached = new Set()) {
  const allLeaders = leaders(svg);
  const leaderEls = new Set(allLeaders.map((L) => L.el));
  const shapes = collectTargetShapes(svg, leaderEls, 0.6);
  const boxes = new Map(shapes.map((el) => [el, userBox(svg, el)]));
  for (const L of allLeaders) {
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
      const fixed = marchConeToTarget(tip, { x: tip.x - from.x, y: tip.y - from.y }, test);
      if (fixed && Math.hypot(fixed.x - tip.x, fixed.y - tip.y) >= 1.5) setEnd(svg, L, which, fixed);
    }
  }
}

/**
 * Exact pointing: a label line or arrow that names its structure (data-for="tumour", with
 * id="tumour" on the shape or group) is attached to that structure: its pointing end moves to
 * the nearest point of the structure on the way from the label, wherever the model left it.
 * Any tiny pinpoint dot sitting on the old tip or tagged with data-for="<id>" moves with it.
 */
function attachToTargets(svg, labelBoxes = []) {
  const done = new Set();
  const pinDots = [...svg.querySelectorAll('circle')]
    .filter((c) => !c.closest('marker, defs, .svg-mode-hidden, .svg-pin-layer') && (parseFloat(c.getAttribute('r')) || 0) <= 6)
    .map((c) => ({ c, forId: c.getAttribute('data-for') || '', b: userBox(svg, c) }))
    .filter((d) => d.b);
  const movePinDot = (oldTip, newTip, targetId) => {
    for (const d of pinDots) {
      const dc = { x: d.b.x + d.b.w / 2, y: d.b.y + d.b.h / 2 };
      const matchById = Boolean(targetId && d.forId && d.forId === targetId);
      if (matchById || Math.hypot(dc.x - oldTip.x, dc.y - oldTip.y) <= 12) {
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
    const target = [...svg.querySelectorAll('[id]')].find((n) => n.id === id && !n.closest('marker, defs, .svg-mode-hidden, .svg-pin-layer'));
    if (!target) continue;
    const parts = (target.matches('rect, circle, ellipse, polygon, path, polyline, line') ? [target] : [...target.querySelectorAll('rect, circle, ellipse, polygon, path, polyline, line')])
      .filter((sh) => !sh.closest('marker, defs, .svg-mode-hidden, .svg-pin-layer') && typeof sh.isPointInFill === 'function')
      .map((sh) => ({ sh, b: userBox(svg, sh) }))
      .filter((p) => p.b);
    if (!parts.length) continue;
    // Use geometry-only union box so any nested <text> inside <g id="..."> never skews the target centroid.
    const tb = unionBoxes(parts.map((p) => p.b)) || parts[0].b;
    const c = { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 };
    const hasEndMarker = Boolean(L.el.getAttribute('marker-end') || L.el.closest('[marker-end]')?.getAttribute('marker-end'));
    const hasStartMarker = Boolean(L.el.getAttribute('marker-start') || L.el.closest('[marker-start]')?.getAttribute('marker-start'));
    const which = pickPointerEnd(L, { targetCenter: c, hasEndMarker, hasStartMarker, labelBoxes });
    const oldTip = { ...L[which] };
    const from = which === 'b' ? L.a : L.b;
    const on = (pt) => parts.some((p) => onShape(svg, p.sh, p.b, pt));
    if (on(oldTip) && !on(from)) {
      movePinDot(oldTip, oldTip, id);
      done.add(L.el);
      continue; // already on its structure
    }
    const dist = Math.hypot(c.x - from.x, c.y - from.y);
    const hit = marchToTarget(from, { x: c.x - from.x, y: c.y - from.y }, on, { maxAhead: dist + 8, step: 1 });
    const nextTip = hit
      ? { x: hit.x + (c.x - from.x) * (1.5 / (dist || 1)), y: hit.y + (c.y - from.y) * (1.5 / (dist || 1)) }
      : c;
    setEnd(svg, L, which, nextTip);
    movePinDot(oldTip, nextTip, id);
    done.add(L.el);
  }
  return done;
}

/**
 * Final self-check, run once per drawing after every repair: a label line whose tip still lands on
 * nothing (empty space) is hidden rather than left pointing at nothing. The drawing records what it
 * checked in data-audit, so problems are visible in tests and the console.
 */
function auditLeaders(svg, labelBoxes) {
  const all = leaders(svg);
  const shapes = collectTargetShapes(svg, new Set(all.map((L) => L.el)), 0.25);
  const boxes = shapes.map((el) => ({ el, b: userBox(svg, el) })).filter((x) => x.b);
  let checked = 0;
  let hidden = 0;
  let moved = 0;
  const textBoxes = [...svg.querySelectorAll('text')].filter((t) => !isHiddenSvgNode(t) && t.textContent.trim()).map((t) => userBox(svg, t)).filter(Boolean);
  const allBoxes = [...labelBoxes, ...textBoxes];
  for (const L of all) {
    const hit = labelEndOf(L, allBoxes);
    if (!hit) continue; // not a label line
    checked++;
    const { end, box } = hit;
    const aLabel = end === 'a';
    if (box && edgeGap(L[end], box) > 1.5) {
      const fixed = { x: Math.max(box.x, Math.min(box.x + box.w, L[end].x)), y: Math.max(box.y, Math.min(box.y + box.h, L[end].y)) };
      setEnd(svg, L, end, fixed);
      L[end] = fixed;
      moved++;
    }
    const tip = aLabel ? L.b : L.a;
    const landed = boxes.some(({ el, b }) => near(tip, b, 2) && onShape(svg, el, b, tip));
    if (!landed) {
      L.el.style.display = 'none';
      L.el.setAttribute('data-unattached', '1');
      hidden++;
    }
  }
  svg.dataset.audit = JSON.stringify({ leaders: checked, hidden, started: moved });
}

/**
 * Which end of a leader belongs to a label, and that label's box. Models often start a line a
 * little way off its pill (16–80 units), so the end nearer a label counts when the other end is
 * clearly farther from every label.
 */
function labelEndOf(L, boxes, reach = 80) {
  const best = (pt) => boxes.reduce((m, b) => { const g = edgeGap(pt, b); return g < m.g ? { g, b } : m; }, { g: Infinity, b: null });
  const A = best(L.a), B = best(L.b);
  if (A.g <= reach && B.g > A.g + 20) return { end: 'a', tip: 'b', box: A.b, gap: A.g };
  if (B.g <= reach && A.g > B.g + 20) return { end: 'b', tip: 'a', box: B.b, gap: B.g };
  return null;
}

/** Distance from a point to the edge of a box (0 when inside or on it). */
function edgeGap(pt, b) {
  const dx = Math.max(b.x - pt.x, 0, pt.x - (b.x + b.w));
  const dy = Math.max(b.y - pt.y, 0, pt.y - (b.y + b.h));
  return Math.hypot(dx, dy);
}

/** Do segments p1–p2 and p3–p4 cross (touching ends excluded)? */
export function segmentsCross(p1, p2, p3, p4) {
  const d = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/**
 * Two leaders from the same rail that cross each other: their labels trade places (the text moves
 * with its line's label end), so every line runs straight to its target without crossing another.
 */
function uncrossLeaders(svg, labelBoxes) {
  const texts = [...svg.querySelectorAll('text')].filter((t) => !isHiddenSvgNode(t) && t.textContent.trim());
  const boxes = new Map(texts.map((t) => [t, userBox(svg, t)]));
  const items = [];
  const allBoxes = [...labelBoxes, ...[...boxes.values()].filter(Boolean)];
  for (const L of leaders(svg)) {
    const hit = labelEndOf(L, allBoxes);
    if (!hit) continue;
    const { end, tip, box } = hit;
    const label = texts.filter((t) => {
      const b = boxes.get(t);
      return b && b.x < box.x + box.w + 2 && b.x + b.w > box.x - 2 && b.y < box.y + box.h + 2 && b.y + b.h > box.y - 2;
    });
    if (label.length) items.push({ L, end, tip, label });
  }
  // Each label block: the text at the line's end plus the lines stacked with it (title + subtitle),
  // never a text that is the anchor of another line.
  const anchors = new Set(items.flatMap((it) => it.label));
  for (const it of items) {
    for (let grew = true; grew; ) {
      grew = false;
      const u = unionBoxes(it.label.map((t) => boxes.get(t)));
      for (const t of texts) {
        const b = boxes.get(t);
        if (!b || it.label.includes(t) || anchors.has(t)) continue;
        const overlapX = b.x < u.x + u.w && b.x + b.w > u.x;
        const gap = Math.max(b.y - (u.y + u.h), u.y - (b.y + b.h));
        if (overlapX && gap <= 10) {
          it.label.push(t);
          grew = true;
        }
      }
    }
  }
  // The pill or box drawn behind a label travels with its words.
  const backs = [...svg.querySelectorAll('rect, path, polygon, ellipse')].filter((el) => !isHiddenSvgNode(el) && !el.closest('marker, defs'));
  for (const it of items) {
    const u = unionBoxes(it.label.map((t) => boxes.get(t)));
    if (!u) continue;
    for (const el of backs) {
      const b = userBox(svg, el);
      if (!b || b.w * b.h > u.w * u.h * 8) continue;
      const holds = b.x <= u.x + 2 && b.y <= u.y + 2 && b.x + b.w >= u.x + u.w - 2 && b.y + b.h >= u.y + u.h - 2;
      if (holds && !it.label.includes(el)) it.label.push(el);
    }
  }
  const move = (t, dy) => {
    const prev = t.getAttribute('transform') || '';
    t.setAttribute('transform', `translate(0 ${dy.toFixed(1)}) ${prev}`.trim());
  };
  for (let pass = 0; pass < 3; pass++) {
    let swapped = false;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const A = items[i], B = items[j];
        const sameRail = Math.sign(A.L[A.end].x - A.L[A.tip].x) === Math.sign(B.L[B.end].x - B.L[B.tip].x);
        if (!sameRail || !segmentsCross(A.L[A.end], A.L[A.tip], B.L[B.end], B.L[B.tip])) continue;
        if (A.label.some((t) => B.label.includes(t))) continue;
        const top = (it) => unionBoxes(it.label.map((t) => boxes.get(t) || userBox(svg, t)).filter(Boolean)).y;
        const dy = B.L[B.end].y - A.L[A.end].y;
        if (Math.sign(top(B) - top(A)) !== Math.sign(dy)) continue; // labels not in the line order; leave them
        for (const t of A.label) move(t, dy);
        for (const t of B.label) move(t, -dy);
        const ea = { x: A.L[A.end].x, y: A.L[A.end].y + dy };
        const eb = { x: B.L[B.end].x, y: B.L[B.end].y - dy };
        setEnd(svg, A.L, A.end, ea);
        setEnd(svg, B.L, B.end, eb);
        A.L[A.end] = ea;
        B.L[B.end] = eb;
        swapped = true;
      }
    }
    if (!swapped) break;
  }
}

/**
 * Plain label lines (no arrowhead) that stop in empty space are extended to the nearest
 * structure in front of them, so "tumour" ends on the tumour, not beside it.
 */
function snapLabelLines(svg, labelBoxes, attached = new Set()) {
  const vb = svg.viewBox.baseVal;
  const reach = Math.max(vb.width, vb.height) * 0.14;
  const allLeaders = leaders(svg);
  const leaderEls = new Set(allLeaders.map((L) => L.el));
  const shapes = collectTargetShapes(svg, leaderEls, 0.25); // panels and backgrounds are never the target
  const boxes = new Map(shapes.map((el) => [el, userBox(svg, el)]));
  for (const L of allLeaders) {
    const el = L.el;
    if (attached.has(el) || el.getAttribute('marker-end') || el.getAttribute('marker-start') || el.closest('[marker-end], [marker-start]')) continue;
    const aLabel = labelBoxes.some((lb) => near(L.a, lb, 14));
    const bLabel = labelBoxes.some((lb) => near(L.b, lb, 14));
    if (aLabel === bLabel) continue; // a label line has a label at exactly one end
    const which = aLabel ? 'b' : 'a';
    const tip = L[which];
    const from = which === 'b' ? L.a : L.b;
    const shapeArea = (sh) => boxes.get(sh).w * boxes.get(sh).h;
    const under = shapes.filter((sh) => onShape(svg, sh, boxes.get(sh), tip)).sort((p, q) => shapeArea(p) - shapeArea(q))[0];
    const ahead = { x: tip.x - from.x, y: tip.y - from.y };
    const len = Math.hypot(ahead.x, ahead.y) || 1;
    if (!under) {
      const hit = marchConeToTarget(tip, ahead, (pt) => shapes.some((sh) => onShape(svg, sh, boxes.get(sh), pt)), { maxAhead: reach, maxConeAhead: reach * 0.85, step: 2 });
      if (hit) {
        setEnd(svg, L, which, hit);
        continue;
      }
    }
    // Ending in empty space, or only on a big structure (a lumen, an organ) while a much smaller
    // structure sits close by: the label is meant for the small one.
    let best = null;
    for (const sh of shapes) {
      if (sh === under || (under && shapeArea(sh) > shapeArea(under) / 5)) continue;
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

/**
 * Ensures no leader line's label anchor sits inside its own label pill or text box (striking
 * through the letters). Pulls any intruding anchor back to 3px outside the label outline.
 */
function reattachLabelEnds(svg, labelBoxes) {
  if (!labelBoxes.length) return;
  for (const L of leaders(svg)) {
    const hasEndMarker = Boolean(L.el.getAttribute('marker-end') || L.el.closest('[marker-end]')?.getAttribute('marker-end'));
    const hasStartMarker = Boolean(L.el.getAttribute('marker-start') || L.el.closest('[marker-start]')?.getAttribute('marker-start'));
    const ptrEnd = pickPointerEnd(L, { hasEndMarker, hasStartMarker, labelBoxes });
    const labelEnd = ptrEnd === 'a' ? 'b' : 'a';
    const anchor = L[labelEnd];
    const tip = L[ptrEnd];
    const host = labelBoxes.find((lb) => anchor.x >= lb.x && anchor.x <= lb.x + lb.w && anchor.y >= lb.y && anchor.y <= lb.y + lb.h);
    if (host) {
      setEnd(svg, L, labelEnd, attachPoint(host, tip, 3));
    }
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
  for (const r of [...svg.querySelectorAll('rect')].filter((el) => !el.closest('defs, marker, .svg-mode-hidden, .svg-pin-layer') && isHighlighter(svg, el, bounds))) {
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

/* ------------------ Browser WCAG Contrast Self-Healing ------------------ */

function resolveGradientColor(svg, paintStr) {
  const m = /^url\(\s*["']?#([^"')\s]+)["']?\s*\)$/i.exec(String(paintStr || '').trim());
  if (!m) return null;
  const id = m[1];
  const grad = [...svg.querySelectorAll('linearGradient, radialGradient')].find((g) => g.id === id);
  if (!grad) return null;
  const stops = [...grad.querySelectorAll('stop')];
  if (!stops.length) return null;
  // Use the middle stop (anatomical midtone in 3-stop gradients) or average valid stop colors.
  const mid = stops[Math.floor(stops.length / 2)];
  const readStop = (st) => {
    const col = parseCssColor(st.getAttribute('stop-color') || '');
    if (!col) return null;
    const op = parseFloat(st.getAttribute('stop-opacity'));
    return { ...col, a: clamp01(col.a * (Number.isFinite(op) ? op : 1)) };
  };
  const midColor = readStop(mid);
  if (midColor) return midColor;
  const parsed = stops.map(readStop).filter(Boolean);
  if (!parsed.length) return null;
  const sum = parsed.reduce((acc, c) => ({ r: acc.r + c.r, g: acc.g + c.g, b: acc.b + c.b, a: acc.a + c.a }), { r: 0, g: 0, b: 0, a: 0 });
  return { r: sum.r / parsed.length, g: sum.g / parsed.length, b: sum.b / parsed.length, a: sum.a / parsed.length };
}

function effectiveOpacity(el, svg) {
  let op = 1;
  const fillOp = parseFloat(el.getAttribute('fill-opacity'));
  if (Number.isFinite(fillOp)) op *= clamp01(fillOp);
  let cur = el;
  while (cur && cur !== svg) {
    const o = parseFloat(cur.getAttribute?.('opacity'));
    if (Number.isFinite(o)) op *= clamp01(o);
    cur = cur.parentNode;
  }
  return clamp01(op);
}

function resolveElementFill(svg, el) {
  const raw = (el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill') ?? '').trim();
  if (!raw || raw.toLowerCase() === 'none') return null;
  let col = raw.startsWith('url(') ? resolveGradientColor(svg, raw) : parseCssColor(raw);
  if (!col) return null;
  const op = effectiveOpacity(el, svg);
  return { ...col, a: clamp01(col.a * op) };
}

function isHiddenSvgNode(el) {
  if (!el || el.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden')) return true;
  if (el.getAttribute('display') === 'none' || el.getAttribute('visibility') === 'hidden') return true;
  if (el.closest('[display="none"], [visibility="hidden"]')) return true;
  return false;
}

/**
 * Automatic WCAG 2.1 Contrast Self-Healing for live SVG illustrations:
 * detects full-canvas paper backdrop, resolves gradient fills and semi-transparent shapes,
 * checks every visible <text>/<tspan> against its enclosing shape or paper, and upgrades
 * low-contrast fills (< minRatio) while leaving readable high-contrast labels untouched.
 */
export function repairSvgContrast(svg, { paper = '#fbf6ec', minRatio = 4.5, darkInk = '#1e1b2e', lightInk = '#ffffff' } = {}) {
  if (!svg?.isConnected) return 0;
  const vb = svg.viewBox?.baseVal;
  if (!vb?.width || !svg.getBoundingClientRect().width) return 0;
  const bounds = { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
  const basePaper = parseCssColor(paper) || { r: 251, g: 246, b: 236, a: 1 };

  // Traverse in DOM paint order so shapes painted before each text accurately represent its backdrop.
  const ordered = [...svg.querySelectorAll('rect, circle, ellipse, polygon, path, text')];
  let canvasBg = { ...basePaper, a: 1 };
  const shapeLayers = [];
  const textEntries = [];

  ordered.forEach((el, order) => {
    if (isHiddenSvgNode(el)) return;
    const tag = el.nodeName.toLowerCase();
    if (tag === 'text') {
      if (!el.textContent.trim()) return;
      const b = userBox(svg, el);
      if (!b || (!b.w && !b.h)) return;
      textEntries.push({ el, order, b });
      return;
    }
    const col = resolveElementFill(svg, el);
    if (!col || col.a <= 0.02) return;
    const b = userBox(svg, el);
    if (!b || b.w < 4 || b.h < 4) return;
    // Detect full-canvas backdrop <rect> so Master Editorial (#faf9fd) / Netter / Sketch paper is exact.
    if (tag === 'rect' && b.w >= bounds.w * 0.9 && b.h >= bounds.h * 0.9) {
      canvasBg = blendOver(col, canvasBg);
      return;
    }
    shapeLayers.push({ el, tag, order, b, col, area: b.w * b.h });
  });

  let fixed = 0;
  for (const item of textEntries) {
    const t = item.el;
    const cx = item.b.x + item.b.w / 2;
    const cy = item.b.y + item.b.h / 2;
    const pt = { x: cx, y: cy };

    // Composite enclosing painted shapes back-to-front in DOM order over canvasBg.
    let bg = { ...canvasBg, a: 1 };
    let enclosedByShape = false;
    for (const sh of shapeLayers) {
      if (sh.order >= item.order) break;
      if (cx < sh.b.x - 1 || cx > sh.b.x + sh.b.w + 1 || cy < sh.b.y - 1 || cy > sh.b.y + sh.b.h + 1) continue;
      if (sh.tag !== 'rect' && typeof sh.el.isPointInFill === 'function') {
        try {
          if (!onShape(svg, sh.el, sh.b, pt)) continue;
        } catch {
          // fall back to bounding-box containment if CTM/DOMPoint fails
        }
      }
      bg = blendOver(sh.col, bg);
      enclosedByShape = true;
    }

    const bgHex = rgbToHex(bg);
    t.dataset.contrastBg = bgHex;
    t.dataset.contrastEnclosed = enclosedByShape ? '1' : '0';

    const rawFill = (t.getAttribute('fill') ?? t.closest('[fill]')?.getAttribute('fill') ?? '').trim();
    const textFillStr = !rawFill || rawFill.toLowerCase() === 'currentcolor' ? '#1e1b2e' : rawFill;
    let fgColor = textFillStr.startsWith('url(') ? resolveGradientColor(svg, textFillStr) : parseCssColor(textFillStr);
    const tOp = effectiveOpacity(t, svg);
    if (fgColor && tOp < 1) fgColor = { ...fgColor, a: clamp01(fgColor.a * tOp) };

    const res = ensureReadableColor(fgColor || textFillStr, bg, { minRatio, darkInk, lightInk });
    if (res.changed) {
      t.setAttribute('fill', res.fill);
      if (tOp < 0.85) {
        if (t.hasAttribute('fill-opacity') || parseFloat(t.getAttribute('fill-opacity') || '1') < 0.85) t.setAttribute('fill-opacity', '1');
        if (t.hasAttribute('opacity') && parseFloat(t.getAttribute('opacity') || '1') < 0.85) t.setAttribute('opacity', '1');
      }
      fixed++;
    }

    for (const ts of t.querySelectorAll('tspan[fill]')) {
      const tsRaw = (ts.getAttribute('fill') || '').trim();
      if (!tsRaw || tsRaw.toLowerCase() === 'none') continue;
      const tsRes = ensureReadableColor(tsRaw, bg, { minRatio, darkInk, lightInk });
      if (tsRes.changed) {
        ts.setAttribute('fill', tsRes.fill);
        fixed++;
      }
    }
  }
  return fixed;
}

/**
 * Distinguishes small text-callout / comparison boxes from large panel cards or anatomical
 * compartments (such as a cell, cytosol, or ER lumen). Large panels and rects enclosing drawn
 * shapes must NEVER lock free labels as `inBox: true`, otherwise collision repair is skipped.
 */
export function isTextContainerBox(box, bounds, containedShapeCount = 0) {
  if (!box || !bounds || !bounds.w || !bounds.h) return false;
  if (containedShapeCount > 0) return false;
  if (box.w < 70 || box.h < 30) return false;
  if (box.w >= bounds.w * 0.85 || box.h > 180) return false;
  if (box.w * box.h >= bounds.w * bounds.h * 0.16) return false;
  return true;
}

/** Runs every repair on an illustration that is on screen. Safe to call more than once (use { force: true } when revealing a new data-mode). */
export function repairSvgLayout(svg, opts = {}) {
  if (!svg?.isConnected) return;
  if (svg.dataset.laidOut && !opts.force) return;
  // Measure the drawing at rest: a moving actor caught mid-animation would pull leaders off target.
  svg.classList.add('sm-measuring');
  try {
    layoutAtRest(svg, opts);
    // Labels the app places itself go on last, measured from the finished drawing.
    // (A mode switch re-lays the drawing: its labels are placed again for what is now visible.)
    if (opts.force) for (const old of svg.querySelectorAll('.sm-autolabels')) old.remove();
    if (!svg.dataset.autoLabelled || opts.force) {
      svg.dataset.autoLabelled = '1';
      autoLabel(svg);
    }
  } finally {
    svg.classList.remove('sm-measuring');
  }
}

function layoutAtRest(svg, { paper = '#fffdf6', force = false } = {}) {
  const vb = svg.viewBox?.baseVal;
  if (!vb?.width || !svg.getBoundingClientRect().width) return;
  svg.dataset.laidOut = '1';
  const bounds = { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
  const texts = [...svg.querySelectorAll('text')].filter((t) => !isHiddenSvgNode(t) && t.textContent.trim());
  const textBoxes = new Map(texts.map((t) => [t, userBox(svg, t)]));
  const highlights = pairHighlighters(svg, texts, bounds);
  const strips = new Set(highlights.map((h) => h.r));
  const drawnShapes = [...svg.querySelectorAll('circle, ellipse, polygon, path, line, polyline')]
    .filter((el) => !isHiddenSvgNode(el))
    .map((el) => ({ el, b: userBox(svg, el) }))
    .filter(({ b }) => b && (b.w >= 6 || b.h >= 6));
  const countContainedShapes = (rb) => {
    let n = 0;
    for (const { b } of drawnShapes) {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (cx > rb.x + 2 && cx < rb.x + rb.w - 2 && cy > rb.y + 2 && cy < rb.y + rb.h - 2) {
        if (++n >= 1) return n;
      }
    }
    return n;
  };
  const boxes = [...svg.querySelectorAll('rect')]
    .filter((r) => !strips.has(r) && !isHiddenSvgNode(r)) // a highlighter strip is not a box a label must fit inside
    .map((r) => ({ el: r, b: userBox(svg, r), isPill: false }))
    .filter(({ el, b }) => b && el.getAttribute('fill') !== 'none' && el.getAttribute('fill') !== 'transparent' && isTextContainerBox(b, bounds, countContainedShapes(b)));
  const boxEls = new Set(boxes.map((x) => x.el));
  // Detect compact rounded pills (subtitle/tag pills) and numbered circular badges containing text.
  const pills = [
    ...[...svg.querySelectorAll('rect')]
      .filter((r) => !strips.has(r) && !boxEls.has(r) && !isHiddenSvgNode(r))
      .map((r) => ({ el: r, b: userBox(svg, r), isPill: true }))
      .filter(({ el, b }) => b && b.w >= 24 && b.h >= 16 && b.w < bounds.w * 0.9 && b.h <= 46 && el.getAttribute('fill') !== 'none' && el.getAttribute('fill') !== 'transparent' && countContainedShapes(b) === 0),
    ...[...svg.querySelectorAll('circle, ellipse')]
      .filter((c) => !isHiddenSvgNode(c))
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
    const alreadyDone = force && t.dataset.smLaidOut === '1';
    const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const host = containers
      .filter(({ b: r }) => c.x > r.x && c.x < r.x + r.w && c.y > r.y && c.y < r.y + r.h)
      .sort((p, q) => p.b.w * p.b.h - q.b.w * q.b.h)[0];
    if (host && !alreadyDone) {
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
    items.push({ t, box: b, inBox: Boolean(host), locked: alreadyDone, hostEl: host?.el || null, fill: host ? fillOf(host.el) : '' });
  }

  // 1b. lines of text sharing a box that collide are re-stacked (and shrunk if they must be)
  const byHost = new Map();
  for (const it of items) if (it.hostEl && !it.locked) (byHost.get(it.hostEl) || byHost.set(it.hostEl, []).get(it.hostEl)).push(it);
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
    if (it.locked) continue;
    const k = fitScale(it.box.w, bounds.w, 10);
    if (k < 1) {
      scaleText(it.t, k);
      it.box = userBox(svg, it.t) || it.box;
    }
  }

  // 1d. Identify movable callout pills (compact margin <rect> pills holding 1–2 label lines) so they
  // move rigidly with their text during overlap/anatomy-escape repair instead of staying locked on top of neighbors.
  const calloutUnits = [];
  const calloutPillEls = new Set();
  for (const host of containers) {
    if (host.el.nodeName.toLowerCase() !== 'rect') continue;
    const members = byHost.get(host.el);
    if (!members?.length || members.some((m) => m.locked)) continue;
    const hb = userBox(svg, host.el) || host.b;
    if (!isMovableCalloutPill(hb, bounds, members.length)) continue;
    const unit = { kind: 'pill', el: host.el, members, box: { ...hb }, movable: true };
    calloutUnits.push(unit);
    calloutPillEls.add(host.el);
    for (const m of members) m.calloutUnit = unit;
  }

  const moveUnit = (unit, dx, dy) => {
    if (!dx && !dy) return;
    const oldBox = { ...unit.box };
    if (unit.kind === 'pill') {
      translate(svg, unit.el, dx, dy);
      for (const m of unit.members) {
        translate(svg, m.t, dx, dy);
        m.box = { ...m.box, x: m.box.x + dx, y: m.box.y + dy };
      }
    } else if (unit.kind === 'free') {
      translate(svg, unit.it.t, dx, dy);
      unit.it.box = { ...unit.it.box, x: unit.it.box.x + dx, y: unit.it.box.y + dy };
    }
    dragLeaders(svg, oldBox, dx, dy);
    unit.box = { ...unit.box, x: unit.box.x + dx, y: unit.box.y + dy };
  };

  const fixedPills = pills.filter((p) => !calloutPillEls.has(p.el));
  const fixedPillBoxes = fixedPills.map((p) => p.b);
  const movableUnits = [
    ...calloutUnits,
    ...items.filter((it) => !it.inBox && !it.locked && !it.calloutUnit).map((it) => ({ kind: 'free', it, box: { ...it.box }, movable: true })),
  ];
  const fixedUnits = [
    ...items.filter((it) => (it.inBox || it.locked) && !it.calloutUnit).map((it) => ({ kind: 'fixed', it, box: { ...it.box }, movable: false })),
    ...fixedPillBoxes.map((b) => ({ kind: 'fixedPill', box: { ...b }, movable: false })),
  ];
  const allUnits = [...movableUnits, ...fixedUnits];

  // 2. labels and callout pills outside the canvas come back in
  for (const u of movableUnits) {
    const { dx, dy } = clampShift(u.box, bounds);
    if (dx || dy) moveUnit(u, dx, dy);
  }

  // 2b. movable callout pills & free labels overlapping fixed badges or cutting across anatomy move clear
  const allLeaders = leaders(svg);
  const hasLeader = (box) => allLeaders.some((L) => near(L.a, box, 24) || near(L.b, box, 24));
  const shapes = [...svg.querySelectorAll('rect, circle, ellipse, polygon, path')]
    .filter((el) => {
      if (calloutPillEls.has(el) || strips.has(el) || isHiddenSvgNode(el)) return false;
      const f = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
      return f && f !== 'none' && f !== 'transparent' && Number(el.getAttribute('fill-opacity') ?? el.getAttribute('opacity') ?? 1) > 0.15;
    })
    .map((el) => ({ el, b: userBox(svg, el) }))
    .filter(({ b }) => b && area(b) >= 500 && b.w < bounds.w * 0.95 && b.h < bounds.h * 0.95);

  const escapeMovableUnit = (u) => {
    const others = allUnits.filter((o) => o !== u).map((o) => o.box);
    const hitPill = fixedPills.find(({ b }) => overlaps(u.box, b, 2));
    if (hitPill) {
      const move = escapeShape(u.box, hitPill.b, {
        labels: others.filter((o) => o !== hitPill.b),
        shapes: shapes.map((sh) => sh.b),
        bounds,
        allowInside: false,
      });
      if (move) moveUnit(u, move.dx, move.dy);
    }
    const leaderAttached = u.kind === 'pill' || hasLeader(u.box);
    const hitShape = shapes.find(({ el, b }) =>
      crosses(u.box, b) || (leaderAttached && el.nodeName !== 'rect' && area(b) < bounds.w * bounds.h * 0.35 && overlaps(u.box, b, 1)),
    );
    if (hitShape) {
      const move = escapeShape(u.box, hitShape.b, {
        labels: others,
        shapes: shapes.filter((sh) => sh !== hitShape).map((sh) => sh.b),
        bounds,
        allowInside: !leaderAttached,
      });
      if (move) moveUnit(u, move.dx, move.dy);
    }
  };

  for (const u of movableUnits) escapeMovableUnit(u);

  // 3. colliding callout pills & free labels move apart cleanly (6px breathing room prevents halo touch)
  const collisionInputs = allUnits.map((u) => ({ ...u.box, movable: u.movable }));
  const shifts = resolveCollisions(collisionInputs, bounds, 6);
  const shiftedUnits = [];
  allUnits.forEach((u, i) => {
    if (!u.movable || !shifts[i]) return;
    moveUnit(u, 0, shifts[i]);
    shiftedUnits.push(u);
  });

  // 3a. post-shift verification: if a shifted label/pill landed on a shape outline or badge, nudge it clear
  for (const u of shiftedUnits) {
    escapeMovableUnit(u);
    const { dx, dy } = clampShift(u.box, bounds);
    if (dx || dy) moveUnit(u, dx, dy);
  }

  // 3b. arrow tips land exactly on what they point at, and label ends stay cleanly outside label outlines
  const allLabelBoxes = [
    ...calloutUnits.map((u) => userBox(svg, u.el) || u.box),
    ...items.filter((it) => !it.calloutUnit).map((it) => userBox(svg, it.t) || it.box),
  ];
  const attached = attachToTargets(svg, allLabelBoxes);
  snapArrowTips(svg, allLabelBoxes, attached);
  snapLabelLines(svg, allLabelBoxes, attached);
  uncrossLeaders(svg, allLabelBoxes);
  auditLeaders(svg, allLabelBoxes);
  reattachLabelEnds(svg, allLabelBoxes);

  // 3c. highlighter strips follow their words
  placeHighlighters(svg, highlights);

  // 3d. WCAG 2.1 contrast self-healing (runs right before haloing so halos match resolved bg)
  repairSvgContrast(svg, { paper });

  // 4. halo: a label that crosses the drawing stays readable without ever putting a light halo on white text in a dark pill
  for (const it of items) {
    const t = it.t;
    t.dataset.smLaidOut = '1';
    if (t.dataset.highlighted) continue; // a halo would cut holes in the highlight
    const existingStroke = t.getAttribute('stroke');
    if (existingStroke && existingStroke !== 'none' && !t.dataset.haloApplied) continue;
    const rawFill = (t.getAttribute('fill') ?? t.closest('[fill]')?.getAttribute('fill') ?? '#1e1b2e').trim();
    const textLum = relativeLuminance(rawFill);
    const resolvedBg = t.dataset.contrastBg || (it.inBox ? it.fill : '') || paper;
    let haloColor = 'none';
    if (textLum > 0.45) {
      // Light ink (e.g. #ffffff on a dark pill): NEVER apply a light-paper stroke halo.
      haloColor = resolvedBg && relativeLuminance(resolvedBg) < 0.35 && contrastRatio(rawFill, resolvedBg) >= 3.5 ? resolvedBg : 'none';
    } else {
      // Dark ink on a light surface: match enclosing box/resolved light backdrop or paper.
      const candidate = it.inBox ? (resolvedBg || it.fill || paper) : (resolvedBg || paper);
      haloColor = contrastRatio(rawFill, candidate) >= 3.5 ? candidate : 'none';
    }
    if (haloColor === 'none') {
      if (t.dataset.haloApplied) {
        t.removeAttribute('stroke');
        t.removeAttribute('stroke-width');
        t.removeAttribute('paint-order');
        delete t.dataset.haloApplied;
      }
      continue;
    }
    const fs = parseFloat(t.getAttribute('font-size') || getComputedStyle(t).fontSize) || 18;
    t.setAttribute('stroke', haloColor);
    t.setAttribute('stroke-width', (fs * 0.22).toFixed(1));
    t.setAttribute('stroke-linejoin', 'round');
    t.setAttribute('paint-order', 'stroke');
    t.dataset.haloApplied = '1';
  }
}

/* ------------------------------------------------------------------ automatic labelling */
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Words of a label broken into lines of at most `max` characters (at most `lines` lines). */
export function wrapLabel(text = '', max = 22, lines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  if (out.length > lines) {
    const kept = out.slice(0, lines);
    kept[lines - 1] = kept[lines - 1].replace(/.?$/, '…');
    return kept;
  }
  return out;
}

/**
 * Stacks label pills down a rail in the order of their targets: each pill sits as close to its
 * target's height as it can without touching its neighbour (gap) or leaving [yMin, yMax].
 * Entries: { ty, h }. Returns the top y of each pill, in the same order as given.
 */
export function stackRail(entries, { yMin, yMax, gap = 10 }) {
  const order = entries.map((e, i) => ({ ...e, i })).sort((a, b) => a.ty - b.ty);
  for (const e of order) e.y = Math.max(yMin, Math.min(yMax - e.h, e.ty - e.h / 2));
  for (let k = 1; k < order.length; k++) order[k].y = Math.max(order[k].y, order[k - 1].y + order[k - 1].h + gap);
  const over = order.length ? order[order.length - 1].y + order[order.length - 1].h - yMax : 0;
  if (over > 0) {
    order[order.length - 1].y -= over;
    for (let k = order.length - 2; k >= 0; k--) order[k].y = Math.min(order[k].y, order[k + 1].y - order[k].h - gap);
  }
  const ys = [];
  for (const e of order) ys[e.i] = e.y;
  return ys;
}

/** A point that is really ON the element's drawn shape, as near its middle as possible. */
function anchorOn(svg, el) {
  const shapes = (el.matches('rect, circle, ellipse, polygon, path, polyline, line') ? [el] : [...el.querySelectorAll('rect, circle, ellipse, polygon, path, polyline, line')])
    .filter((sh) => !isHiddenSvgNode(sh) && typeof sh.isPointInFill === 'function')
    .map((sh) => ({ sh, b: userBox(svg, sh) }))
    .filter((x) => x.b);
  if (!shapes.length) return null;
  const all = unionBoxes(shapes.map((x) => x.b));
  const mid = { x: all.x + all.w / 2, y: all.y + all.h / 2 };
  const on = (pt) => shapes.some(({ sh, b }) => onShape(svg, sh, b, pt));
  if (on(mid)) return mid;
  let best = null;
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      const pt = { x: all.x + (all.w * i) / 8, y: all.y + (all.h * j) / 8 };
      if (!on(pt)) continue;
      const d = Math.hypot(pt.x - mid.x, pt.y - mid.y);
      if (!best || d < best.d) best = { ...pt, d };
    }
  }
  return best ? { x: best.x, y: best.y } : mid;
}

/**
 * Structures marked data-callout="Label" (and optionally data-note="few words") are labelled by the
 * app, not the model: pills in a rail on the structure's side, stacked in the order of their
 * targets (so leaders cannot cross), each leader running from the pill's edge to a point measured
 * ON the structure. Rails sit outside the drawing; the canvas widens when there is no room.
 */
export function autoLabel(svg) {
  const marked = [...svg.querySelectorAll('[data-callout]')].filter((el) => !isHiddenSvgNode(el) && el.getAttribute('data-callout').trim());
  if (!marked.length) return 0;
  const vb = svg.viewBox.baseVal;
  const RAIL = 176, PAD = 14, GAP = 10, LINE = 13;
  // the drawing's extent, ignoring full-canvas backgrounds
  const canvas = vb.width * vb.height;
  const art = unionBoxes([...svg.querySelectorAll('rect, circle, ellipse, polygon, path')]
    .filter((el) => !isHiddenSvgNode(el) && !el.closest('marker, defs'))
    .map((el) => userBox(svg, el))
    .filter((b) => b && b.w * b.h < canvas * 0.85)) || { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
  const items = marked
    .map((el) => {
      const at = anchorOn(svg, el);
      if (!at) return null;
      const title = wrapLabel(el.getAttribute('data-callout'), 22, 2);
      const note = el.getAttribute('data-note') ? wrapLabel(el.getAttribute('data-note'), 30, 2) : [];
      return { el, at, title, note, side: at.x < art.x + art.w / 2 ? 'left' : 'right', h: PAD + title.length * LINE + note.length * 11 + 4 };
    })
    .filter(Boolean);
  // On a narrow screen side labels can never be both readable and beside the drawing, so each
  // structure gets a numbered pin placed ON it, and the names are listed under the drawing.
  const shownW = svg.getBoundingClientRect?.().width || 0;
  if (shownW > 0 && shownW < 560) return pinLabels(svg, items, vb.width / shownW);
  // make room for the rails outside the drawing
  let x0 = vb.x, x1 = vb.x + vb.width;
  const needL = items.some((it) => it.side === 'left');
  const needR = items.some((it) => it.side === 'right');
  const leftEdge = art.x - 24, rightEdge = art.x + art.w + 24;
  if (needL && leftEdge - RAIL < x0 + 8) x0 = leftEdge - RAIL - 8;
  if (needR && rightEdge + RAIL > x1 - 8) x1 = rightEdge + RAIL + 8;
  const yMin = vb.y + 8, yMax = vb.y + vb.height - 8;
  if (x0 !== vb.x || x1 !== vb.x + vb.width) svg.setAttribute('viewBox', `${x0} ${vb.y} ${x1 - x0} ${vb.height}`);
  const layer = document.createElementNS(SVG_NS, 'g');
  layer.setAttribute('class', 'sm-autolabels');
  layer.setAttribute('font-family', 'Inter, system-ui, Arial, sans-serif');
  for (const side of ['left', 'right']) {
    const group = items.filter((it) => it.side === side);
    const ys = stackRail(group.map((it) => ({ ty: it.at.y, h: it.h })), { yMin, yMax, gap: GAP });
    group.forEach((it, k) => {
      const y = ys[k];
      const px = side === 'left' ? leftEdge - RAIL : rightEdge;
      const id = it.el.id || (it.el.id = `sm-cl-${Math.random().toString(36).slice(2, 8)}`);
      // One group per label, tied to its structure, so it can follow that structure's visibility.
      const one = document.createElementNS(SVG_NS, 'g');
      one.setAttribute('class', 'sm-label');
      one.setAttribute('data-label-for', id);
      layer.appendChild(one);
      const pill = document.createElementNS(SVG_NS, 'rect');
      for (const [a, v] of [['x', px], ['y', y], ['width', RAIL], ['height', it.h], ['rx', 9], ['fill', '#ffffff'], ['stroke', '#cfc8e3'], ['stroke-width', 1.2]]) pill.setAttribute(a, v);
      one.appendChild(pill);
      let ty = y + PAD / 2 + 10;
      for (const [k2, ln] of it.title.entries()) {
        const t = document.createElementNS(SVG_NS, 'text');
        for (const [a, v] of [['x', px + 10], ['y', ty + k2 * LINE], ['font-size', 11.5], ['font-weight', 700], ['fill', '#1e1b2e']]) t.setAttribute(a, v);
        t.textContent = ln;
        one.appendChild(t);
      }
      ty += it.title.length * LINE - 1;
      for (const [k3, ln] of it.note.entries()) {
        const t = document.createElementNS(SVG_NS, 'text');
        for (const [a, v] of [['x', px + 10], ['y', ty + k3 * 11], ['font-size', 9.5], ['fill', '#5b5670']]) t.setAttribute(a, v);
        t.textContent = ln;
        one.appendChild(t);
      }
      const sx = side === 'left' ? px + RAIL : px;
      const sy = y + it.h / 2;
      const line = document.createElementNS(SVG_NS, 'polyline');
      const elbow = side === 'left' ? sx + 12 : sx - 12;
      line.setAttribute('points', `${sx},${sy} ${elbow},${sy} ${it.at.x.toFixed(1)},${it.at.y.toFixed(1)}`);
      for (const [a, v] of [['fill', 'none'], ['stroke', '#3b3550'], ['stroke-width', 1.2], ['data-for', id], ['data-auto', '1']]) line.setAttribute(a, v);
      one.appendChild(line);
      const dot = document.createElementNS(SVG_NS, 'circle');
      for (const [a, v] of [['cx', it.at.x.toFixed(1)], ['cy', it.at.y.toFixed(1)], ['r', 3], ['fill', '#3b3550'], ['stroke', '#ffffff'], ['stroke-width', 1], ['data-for', id]]) dot.setAttribute(a, v);
      one.appendChild(dot);
    });
  }
  svg.appendChild(layer);
  fitCanvas(svg);
  return items.length;
}

/**
 * A soft contact shadow under the main still structures, so the plate reads with depth rather than
 * as flat cut-outs. Moving actors are left alone (a filtered animation costs frames on phones), and
 * at most 30 shapes get it, so drawing speed is unaffected.
 */
let depthFilterSeq = 0;

function addDepth(svg, canvas) {
  if (svg.querySelector('filter[id^="sm-depth"]')) return;
  let defs = svg.querySelector('defs');
  if (!defs) {
    defs = document.createElementNS(SVG_NS, 'defs');
    svg.insertBefore(defs, svg.firstChild);
  }
  const fid = `sm-depth-${++depthFilterSeq}`;
  // Light from the upper left: a soft specular sheen shapes each structure, plus a contact shadow.
  const f = document.createElementNS(SVG_NS, 'filter');
  for (const [k, v] of [['id', fid], ['x', '-15%'], ['y', '-15%'], ['width', '130%'], ['height', '140%'], ['color-interpolation-filters', 'sRGB']]) f.setAttribute(k, v);
  f.innerHTML = `<feGaussianBlur in="SourceAlpha" stdDeviation="2.4" result="b"/>
    <feSpecularLighting in="b" surfaceScale="3.2" specularConstant=".6" specularExponent="16" lighting-color="#ffffff" result="s"><feDistantLight azimuth="225" elevation="42"/></feSpecularLighting>
    <feComposite in="s" in2="SourceAlpha" operator="in" result="si"/>
    <feComposite in="SourceGraphic" in2="si" operator="arithmetic" k1="0" k2="1" k3=".55" k4="0" result="lit"/>
    <feGaussianBlur in="SourceAlpha" stdDeviation="1.8" result="sb"/><feOffset in="sb" dx="0" dy="1.8" result="so"/>
    <feComponentTransfer in="so" result="sh"><feFuncA type="linear" slope=".25"/></feComponentTransfer>
    <feMerge><feMergeNode in="sh"/><feMergeNode in="lit"/></feMerge>`;
  defs.appendChild(f);
  const shapes = [...svg.querySelectorAll('rect, circle, ellipse, polygon, path')]
    .filter((el) => !isHiddenSvgNode(el) && !el.closest('marker, defs, .sm-autolabels, [data-motion], .sm-motion-wrap, text') && !el.hasAttribute('filter'))
    .filter((el) => {
      const fill = (el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill') ?? '').trim().toLowerCase();
      if (!fill || fill === 'none' || fill === 'transparent') return false;
      const b = userBox(svg, el);
      return b && b.w * b.h > 120 && b.w * b.h < canvas * 0.3;
    })
    .slice(0, 30);
  for (const el of shapes) el.setAttribute('filter', `url(#${fid})`);
}

/**
 * Crops the canvas to what is drawn (art, words, labels) with a small margin, so empty bands do not
 * shrink the drawing, and lays one paper-coloured backdrop under the whole canvas (the model's own
 * background did not reach the label rails).
 */
function fitCanvas(svg) {
  const vb = svg.viewBox.baseVal;
  const canvas = vb.width * vb.height;
  const boxes = [...svg.querySelectorAll('rect, circle, ellipse, polygon, path, polyline, line, text')]
    .filter((el) => !isHiddenSvgNode(el) && !el.closest('marker, defs'))
    .map((el) => userBox(svg, el))
    .filter((b) => b && b.w * b.h < canvas * 0.85 && b.w > 0.5 && b.h > 0.5);
  const all = unionBoxes(boxes);
  if (!all) return;
  const M = 16;
  const x = Math.max(vb.x, all.x - M);
  const y = Math.max(vb.y, all.y - M);
  const w = Math.min(vb.x + vb.width, all.x + all.w + M) - x;
  const h = Math.min(vb.y + vb.height, all.y + all.h + M) - y;
  if (w > 40 && h > 40) svg.setAttribute('viewBox', `${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`);
  addDepth(svg, canvas);
  const back = document.createElementNS(SVG_NS, 'rect');
  for (const [a, v] of [['x', x], ['y', y], ['width', w], ['height', h], ['fill', '#faf9fd'], ['class', 'sm-canvas-back']]) back.setAttribute(a, v);
  const first = [...svg.children].find((c) => !/^(title|desc|defs|metadata)$/i.test(c.nodeName));
  svg.insertBefore(back, first || null);
}

/**
 * Numbered pins for narrow screens: a pin sits exactly on each labelled structure (so it can never
 * point at empty space) and stays about 22 px on screen; pins that would touch are nudged apart
 * along the line between them. The names go in svg._legend for a list under the drawing.
 */
function pinLabels(svg, items, unitsPerPx) {
  const r = 11 * unitsPerPx;
  const layer = document.createElementNS(SVG_NS, 'g');
  layer.setAttribute('class', 'sm-autolabels sm-pins');
  layer.setAttribute('font-family', 'Inter, system-ui, Arial, sans-serif');
  const placed = [];
  const ordered = [...items].sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x);
  ordered.forEach((it, i) => {
    const id = it.el.id || (it.el.id = `sm-cl-${Math.random().toString(36).slice(2, 8)}`);
    let { x, y } = it.at;
    // A structure smaller than the pin keeps its pin beside it (above, or below near the top edge),
    // tied to it by a short line, so the pin never hides what it names.
    const box = userBox(svg, it.el);
    if (box && Math.max(box.w, box.h) < 3 * r) {
      const vb = svg.viewBox.baseVal;
      const cx = box.x + box.w / 2, cy = box.y + box.h / 2, d = 2.3 * r;
      const spots = [
        { x: cx, y: box.y - d },
        { x: box.x + box.w + d, y: cy },
        { x: box.x - d, y: cy },
        { x: cx, y: box.y + box.h + d },
      ].filter((p) => p.x > vb.x + r && p.x < vb.x + vb.width - r && p.y > vb.y + r && p.y < vb.y + vb.height - r);
      // the side that touches the fewest other labelled structures and pins
      const others = items.filter((o) => o !== it).map((o) => userBox(svg, o.el)).filter(Boolean);
      const touches = (p) =>
        others.filter((b) => p.x + r > b.x && p.x - r < b.x + b.w && p.y + r > b.y && p.y - r < b.y + b.h).length +
        placed.filter((q) => Math.hypot(q.x - p.x, q.y - p.y) < 2.3 * r).length;
      const best = spots.sort((p1, p2) => touches(p1) - touches(p2))[0];
      if (best) ({ x, y } = best);
    }
    for (let pass = 0; pass < 6; pass++) {
      const hit = placed.find((p) => Math.hypot(p.x - x, p.y - y) < 2.3 * r);
      if (!hit) break;
      const d = Math.hypot(x - hit.x, y - hit.y) || 1;
      x = hit.x + ((x - hit.x || 1) / d) * 2.4 * r;
      y = hit.y + ((y - hit.y) / d) * 2.4 * r;
    }
    placed.push({ x, y });
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'sm-label sm-pin');
    g.setAttribute('data-label-for', id);
    if (x !== it.at.x || y !== it.at.y) {
      const tie = document.createElementNS(SVG_NS, 'line');
      for (const [a, v] of [['x1', x], ['y1', y], ['x2', it.at.x], ['y2', it.at.y], ['stroke', '#3b3550'], ['stroke-width', 1.4 * unitsPerPx], ['data-for', id], ['data-auto', '1']]) tie.setAttribute(a, v);
      g.appendChild(tie);
    }
    const c = document.createElementNS(SVG_NS, 'circle');
    for (const [a, v] of [['cx', x], ['cy', y], ['r', r], ['fill', '#3b3550'], ['stroke', '#ffffff'], ['stroke-width', 2 * unitsPerPx], ['data-for', id]]) c.setAttribute(a, v);
    g.appendChild(c);
    const t = document.createElementNS(SVG_NS, 'text');
    for (const [a, v] of [['x', x], ['y', y + 4.5 * unitsPerPx], ['font-size', 13 * unitsPerPx], ['font-weight', 700], ['fill', '#ffffff'], ['text-anchor', 'middle']]) t.setAttribute(a, v);
    t.textContent = String(i + 1);
    g.appendChild(t);
    layer.appendChild(g);
    it.n = i + 1;
    it.id = id;
  });
  svg.appendChild(layer);
  svg._legend = ordered.map((it) => ({ n: it.n, id: it.id, title: it.title.join(' '), note: it.note.join(' ') }));
  return items.length;
}

/** Is this element drawn right now (not hidden by a step, a mode switch or display:none)? */
function isShownNow(el, svg) {
  for (let n = el; n && n !== svg; n = n.parentNode) {
    if (n.nodeType !== 1) continue;
    if (n.getAttribute('visibility') === 'hidden' || n.getAttribute('display') === 'none' || n.hasAttribute('hidden')) return false;
    if (n.classList?.contains('svg-mode-hidden')) return false;
  }
  return true;
}

/**
 * Labels follow their structures: a label (or numbered pin and its list entry) is shown only while
 * the structure it names is drawn, so stepping through a drawing or switching modes never leaves a
 * label pointing at empty paper. A label on a moving actor (data-motion="dock") is shown only while
 * the actor rests where the label points, in step with the actor's own animation.
 */
export function syncLabels(svg) {
  if (!svg) return 0;
  let n = 0;
  const legend = svg.closest?.('.diagram')?.querySelector('.sm-legend');
  const escAttr = (v) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'));
  for (const g of svg.querySelectorAll('.sm-label[data-label-for]')) {
    const id = g.getAttribute('data-label-for');
    const safeId = id ? escAttr(id) : '';
    const target = safeId ? svg.querySelector(`[id="${safeId}"]`) : null;
    const show = Boolean(target) && isShownNow(target, svg);
    const vis = show ? 'visible' : 'hidden';
    if (g.getAttribute('visibility') !== vis) g.setAttribute('visibility', vis);
    const row = safeId ? legend?.querySelector(`[data-label-for="${safeId}"]`) : null;
    if (row && row.hidden === show) row.hidden = !show;
    if (show) n++;
    const actor = target?.closest?.('[data-motion="dock"]');
    if (g.classList.contains('sm-label-dock') !== Boolean(actor)) g.classList.toggle('sm-label-dock', Boolean(actor));
    if (actor && typeof actor.getAnimations === 'function' && !g.style.animationDelay) {
      const run = actor.getAnimations().find((x) => x.animationName === 'smMotionDock');
      const t = Number(run?.currentTime);
      if (Number.isFinite(t)) g.style.animationDelay = `${-Math.round(t)}ms`; // same clock as its actor
    }
  }
  return n;
}
