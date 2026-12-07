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
  const ids = new Set();
  svg.replace(/\sid\s*=\s*(["'])([^"']+)\1/g, (_, q, id) => ids.add(id));
  if (!ids.size) return svg;
  const map = (id) => (ids.has(id) ? `${prefix}-${id}` : id);
  return svg
    .replace(/(\sid\s*=\s*)(["'])([^"']+)\2/g, (_, a, q, id) => `${a}${q}${map(id)}${q}`)
    .replace(/url\(\s*(["']?)#([^"')\s]+)\1\s*\)/g, (_, q, id) => `url(#${map(id)})`)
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

/** DOMPurify settings for model-drawn illustrations: shapes, gradients, text and safe semantic data-* attrs only. */
export const SVG_PURIFY = {
  USE_PROFILES: { svg: true, svgFilters: true },
  ALLOW_DATA_ATTR: true,
  ADD_ATTR: ['data-motion', 'data-step', 'data-label', 'data-for'],
  FORBID_TAGS: ['style', 'image', 'foreignObject', 'a', 'script', 'use', 'animate', 'animateMotion', 'animateTransform', 'set', 'iframe', 'video', 'audio'],
  FORBID_ATTR: ['style', 'href', 'xlink:href', 'onload', 'onclick', 'onerror'],
};

/** Attribute values that would make the browser fetch something from outside the drawing. */
export const isExternalRef = (value = '') => /url\(\s*["']?(?!#)/i.test(value) || /^\s*(https?:|data:|javascript:)/i.test(value);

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
