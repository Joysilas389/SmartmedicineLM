/*
 * Pure helpers for illustrated notes and booklets (no DOM; tested in node).
 */

/** "==clue==", "==g:clue==", "==p:clue==", "==b:clue==" → highlighter marks. */
export const HIGHLIGHT_RE = /^==(?:([ygpb]):)?(?=\S)([^\n]*?\S)==(?!=)/;
export const HIGHLIGHT_COLORS = { y: 'yellow', g: 'green', p: 'pink', b: 'blue' };

/** Extracts the <svg>…</svg> element from a fenced block's text (drops XML prologue, comments, text around it). */
export function extractSvg(src = '') {
  const s = String(src).replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  const start = s.search(/<svg[\s>]/i);
  const end = s.toLowerCase().lastIndexOf('</svg>');
  if (start < 0 || end < start) return '';
  return s.slice(start, end + 6).trim();
}

/**
 * Several illustrations on one page would otherwise share gradient ids ("grad1"), and the
 * browser would paint every picture with the first one's gradients. Prefix every id and every
 * internal reference to it (url(#id), href="#id").
 */
export function namespaceSvgIds(svg = '', prefix = 'sv') {
  const str = typeof svg === 'string' ? svg : String(svg ?? '');
  if (!str) return '';
  const ids = new Set();
  str.replace(/\sid\s*=\s*(["'])([^"']+)\1/g, (_, q, id) => ids.add(id));
  if (!ids.size) return str;
  const map = (id) => (ids.has(id) ? `${prefix}-${id}` : id);
  return str
    .replace(/(\sid\s*=\s*)(["'])([^"']+)\2/g, (_, a, q, id) => `${a}${q}${map(id)}${q}`)
    .replace(/url\(\s*(["']?)\s*#([^"')\s]+)\s*\1\s*\)/gi, (_, q, id) => `url(#${map(id)})`)
    .replace(/((?:xlink:)?href\s*=\s*)(["'])#([^"']+)\2/g, (_, a, q, id) => `${a}${q}#${map(id)}${q}`)
    .replace(/(\sdata-for\s*=\s*)(["'])([^"']+)\2/g, (_, a, q, id) => `${a}${q}${map(id)}${q}`);
}

/** Semantic motion types supported by the illustration motion engine. */
export const VALID_MOTIONS = Object.freeze(['flow', 'pulse', 'bind', 'bounce', 'wash', 'contract', 'dilate']);

/** Normalizes a data-motion attribute to one of the allowed semantic tokens (or '' if invalid). */
export function normalizeMotion(value = '') {
  const key = String(value || '').trim().toLowerCase();
  return VALID_MOTIONS.includes(key) ? key : '';
}

/** Supported playback speed presets for live motion and step-through illustrations. */
export const ILLUSTRATION_SPEEDS = Object.freeze([0.25, 0.5, 1, 1.5, 2]);

/** Visual-key role categories (moving/active vs static/fixed anatomy). */
export const VALID_ROLES = Object.freeze(['moving', 'static']);

/** Semantic visual tones for interactive data-mode state pills. */
export const VALID_MODE_TONES = Object.freeze(['normal', 'pathology', 'drug', 'accent', 'neutral']);

/** Normalizes a data-role attribute to 'moving', 'static', or ''. */
export function normalizeRole(value = '') {
  const key = String(value || '').trim().toLowerCase();
  return VALID_ROLES.includes(key) ? key : '';
}

/** Normalizes a data-mode-tone attribute to a supported tone (defaulting to 'neutral'). */
export function normalizeModeTone(value = '') {
  const key = String(value || '').trim().toLowerCase();
  return VALID_MODE_TONES.includes(key) ? key : 'neutral';
}

/** Normalizes a playback speed to the nearest preset in ILLUSTRATION_SPEEDS (default 1). */
export function normalizeSpeed(value = 1) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  let best = ILLUSTRATION_SPEEDS[0];
  let bestDist = Math.abs(n - best);
  for (const s of ILLUSTRATION_SPEEDS) {
    const d = Math.abs(n - s);
    if (d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}

/** DOMPurify settings for model-drawn illustrations: shapes, gradients, text and safe semantic data-* attrs only. */
export const SVG_PURIFY = {
  USE_PROFILES: { svg: true, svgFilters: true },
  ALLOW_DATA_ATTR: true,
  ADD_ATTR: [
    'data-motion', 'data-step', 'data-label', 'data-for',
    'data-mode', 'data-mode-label', 'data-mode-tone',
    'data-role', 'data-legend', 'data-metric', 'data-value',
  ],
  FORBID_TAGS: ['style', 'image', 'foreignObject', 'a', 'script', 'use', 'animate', 'animateMotion', 'animateTransform', 'set', 'iframe', 'video', 'audio'],
  FORBID_ATTR: ['style', 'href', 'xlink:href', 'onload', 'onclick', 'onerror'],
};

/** Attribute values that would make the browser fetch something from outside the drawing. */
export const isExternalRef = (value = '') => {
  const s = String(value ?? '').trim();
  if (!s) return false;
  if (/^(https?:|data:|javascript:)/i.test(s)) return true;
  for (const m of s.matchAll(/url\(\s*(['"]?)\s*([^)'"]*?)\s*\1\s*\)/gi)) {
    const target = (m[2] || '').trim();
    if (!target.startsWith('#')) return true;
  }
  return false;
};

/** Parses a ```recall block ("Q: … / A: …" pairs). */
export function parseRecall(src = '') {
  const out = [];
  let cur = null;
  for (const raw of String(src).split('\n')) {
    const line = raw.trim().replace(/^\d+[.)]\s*/, '');
    const q = line.match(/^(?:Q|Question)\s*\d*\s*[:.)]\s*(.*)$/i);
    const a = line.match(/^(?:A|Answer)\s*\d*\s*[:.)]\s*(.*)$/i);
    if (q) {
      if (cur?.q) out.push(cur);
      cur = { q: q[1], a: '' };
    } else if (a && cur) cur.a = a[1];
    else if (line && cur) {
      if (cur.a) cur.a += ' ' + line;
      else cur.q += ' ' + line;
    }
  }
  if (cur?.q) out.push(cur);
  return out.filter((c) => c.q && c.a);
}

const Q_HEAD = /^#{1,3}\s+(?:Question|Q)\s*\.?\s*(\d+)\b(.*)$/gim;

/** The question pages in a booklet answer: [{ n, title }]. */
export function questionHeadings(text = '') {
  const out = [];
  for (const m of String(text).matchAll(Q_HEAD)) {
    const rest = m[2].replace(/^[\s·:.\-–—]+/, '').trim();
    out.push({ n: Number(m[1]), title: rest ? `Question ${m[1]} · ${rest}` : `Question ${m[1]}` });
  }
  return out;
}

/** Highest question number written so far across a booklet's answers. */
export function questionsDone(texts = []) {
  let max = 0;
  for (const t of texts) for (const h of questionHeadings(t)) max = Math.max(max, h.n);
  return max;
}

/** The next batch to write, or null when the booklet is complete. */
export function nextRange(total, done, perBatch) {
  if (done >= total) return null;
  const start = done + 1;
  return { start, end: Math.min(total, start + Math.max(1, perBatch) - 1) };
}


/* ------------------------------ references never belong inside a drawing ------------------------------ */
const CITE_MARK = /\s*\[(?:W|S)\d{1,2}(?:\s*[,;]\s*(?:W|S)\d{1,2})*\]/g;
/** A drawing label that is really a reference (a URL, an article title with PMC/DOI, a "Sources:" line). */
export const isReferenceText = (t = '') =>
  /(https?:\/\/|www\.|\bdoi\b|\bPMC\d|\bPMID\b|\.(?:com|org|gov|net)\b)/i.test(t) || /^\s*(sources?|references?|citations?)\s*[:\-]/i.test(t);
/** Removes [W#]/[S#] markers from the drawing source (labels stay, markers go). */
export const stripCitationMarks = (svgSource = '') => String(svgSource).replace(CITE_MARK, '');
