/*
 * "Tested here": when a question is answered from the learner's book, the decisive phrase is
 * highlighted on the real PDF page and a margin note records the question that tested it (its key
 * line, the concept, a link back). Revisiting the page later shows what was tested and where.
 * Notes live in the existing highlights store (they sync with the learner's other highlights).
 */
import { db } from './store.js';

const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', κ: 'kappa', μ: 'mu', τ: 'tau', ε: 'epsilon', λ: 'lambda', σ: 'sigma', ω: 'omega' };
const LIGATURES = { '\uFB00': 'ff', '\uFB01': 'fi', '\uFB02': 'fl', '\uFB03': 'ffi', '\uFB04': 'ffl' };
const fold = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[\uFB00-\uFB04]/g, (c) => LIGATURES[c] || c)
    .replace(/[αβγδκμτελσω]/g, (c) => GREEK[c] || c)
    .replace(/\s+/g, ' ')
    .trim();
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Builds a normalised flat string from `src` plus a parallel `map` array giving each flat
 * character's original index in `src`. Handles PDF.js ligatures, Greek letters, smart quotes,
 * dashes, soft hyphens, and (in alnum-only mode) punctuation/symbol differences.
 */
function buildFlatMap(src, alnumOnly = false) {
  let flat = '';
  const map = [];
  for (let i = 0; i < src.length; i++) {
    const raw = src[i];
    if (/\s|\u00AD/.test(raw)) continue;
    let piece = raw.toLowerCase();
    if (LIGATURES[piece]) piece = LIGATURES[piece];
    else if (GREEK[piece]) piece = GREEK[piece];
    else if ('\u2018\u2019\u2032'.includes(piece)) piece = "'";
    else if ('\u201C\u201D\u2033'.includes(piece)) piece = '"';
    else if ('\u2010\u2011\u2012\u2013\u2014\u2212'.includes(piece)) piece = '-';
    if (alnumOnly) {
      piece = piece.replace(/[^a-z0-9]/g, '');
      if (!piece) continue;
    }
    for (let k = 0; k < piece.length; k++) {
      flat += piece[k];
      map.push(i);
    }
  }
  return { flat, map };
}

function normalizeQuery(p, alnumOnly = false) {
  let q = String(p || '')
    .toLowerCase()
    .replace(/[\s\u00AD]+/g, '')
    .replace(/[\uFB00-\uFB04]/g, (c) => LIGATURES[c] || c)
    .replace(/[αβγδκμτελσω]/g, (c) => GREEK[c] || c)
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, '-');
  if (alnumOnly) q = q.replace(/[^a-z0-9]/g, '');
  return q;
}

/**
 * Where `phrase` sits in `text`, highlighting the FULL sentence/fact across PDF.js text-layer
 * quirks (missing spaces, line-break hyphens, ligatures, Greek letters, arrows/bullets).
 * Uses 4 tiers:
 *   1. Exact normalised full match
 *   2. Alphanumeric-only full match (bridges arrows, bullets, smart punctuation)
 *   3. Head-to-tail anchor span (bridges mid-sentence column/OCR glitches while keeping full span)
 *   4. Longest contiguous word-window fallback (never needlessly shrinks to 3–4 words)
 * → { start, end } in `text`, or null.
 */
export function findPhrase(text = '', phrase = '') {
  const src = String(text);
  const rawPhrase = String(phrase || '').trim();
  if (!src || rawPhrase.length < 4) return null;

  const exact = buildFlatMap(src, false);
  const alnum = buildFlatMap(src, true);

  const tryOn = (index, p, alnumOnly, minLen = 6, fromPos = 0) => {
    const q = normalizeQuery(p, alnumOnly);
    if (q.length < minLen) return null;
    const at = index.flat.indexOf(q, fromPos);
    if (at < 0) return null;
    return { start: index.map[at], end: index.map[at + q.length - 1] + 1, flatStart: at, flatEnd: at + q.length };
  };

  // Tier 1 & Tier 2: full sentence match (exact normalised, then alphanumeric-only)
  const full = tryOn(exact, rawPhrase, false) || tryOn(alnum, rawPhrase, true);
  if (full) return { start: full.start, end: full.end };

  // Tier 3: Head-to-tail anchor span (highlights the ENTIRE sentence even if the middle has an OCR/layout glitch)
  const words = rawPhrase.split(/\s+/).filter(Boolean);
  if (words.length >= 6) {
    for (const n of [5, 4, 3]) {
      if (words.length < n * 2) continue;
      const headPhrase = words.slice(0, n).join(' ');
      const tailPhrase = words.slice(-n).join(' ');
      const head = tryOn(alnum, headPhrase, true, 6);
      if (!head) continue;
      const tail = tryOn(alnum, tailPhrase, true, 6, head.flatEnd);
      if (tail) {
        const spanLen = tail.end - head.start;
        if (spanLen > 0 && spanLen <= Math.max(rawPhrase.length * 1.9 + 120, 420)) {
          return { start: head.start, end: tail.end };
        }
      }
    }
  }

  // Tier 4: Longest contiguous word-window fallback (prefer longer prefix/suffix before shorter)
  for (const n of [10, 8, 6, 5]) {
    if (words.length >= n) {
      const m =
        tryOn(alnum, words.slice(0, n).join(' '), true, 6) ||
        tryOn(alnum, words.slice(-n).join(' '), true, 6);
      if (m) return { start: m.start, end: m.end };
    }
  }

  return null;
}

const splitFacts = (text) =>
  String(text || '')
    .split(/(?<=[.;])\s+|\n+|(?:\s*[•▪▸■]\s*)/)
    .map((s) => s.replace(/^[•▪▸■\-–—\s]+/, '').trim())
    .filter(Boolean);

/** The sentence of a passage that carries the most of the concept's words (for pages without a quote). */
export function bestSentence(text = '', terms = []) {
  const want = terms.map(fold).filter((t) => t.length >= 4);
  let best = '';
  let score = -1;
  for (const t of splitFacts(text)) {
    if (t.length < 12 || t.length > 340) continue;
    const n = want.filter((w) => fold(t).includes(w)).length;
    if (n > score) [best, score] = [t, n];
  }
  return best || String(text).trim().slice(0, 220);
}

/** The `n` sentences/bullets of a passage that carry the most of the concept's words, best first. */
export function topSentences(text = '', terms = [], n = 4) {
  const want = [...new Set(terms.map(fold).filter((t) => t.length >= 4))];
  return splitFacts(text)
    .filter((t) => t.length >= 18 && t.length <= 360)
    .map((t) => ({ t, n: want.filter((w) => fold(t).includes(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || b.t.length - a.t.length)
    .slice(0, n)
    .map((x) => x.t);
}

/** Validates the book check's reply against what was offered → { page, sentence, why } or null. */
export function readBookPick(obj, pages) {
  if (obj?.page == null || obj?.sentence == null) return null;
  let pi = Number(obj.page);
  const si = Number(obj?.sentence);
  if (!Number.isInteger(si)) return null;
  if (!Number.isInteger(pi) || !pages[pi]) {
    const byLabel = pages.findIndex((p) => p?.label != null && String(p.label) === String(obj.page));
    if (byLabel < 0) return null;
    pi = byLabel;
  }
  if (!pages[pi] || !pages[pi].sentences?.[si]) return null;
  return { page: pi, sentence: si, why: String(obj.why || '').slice(0, 200) };
}

/** The 📖 quotes the lesson wrote: [{ book, page (printed), phrase }]. */
export function bookQuotes(answer = '') {
  return [...String(answer).matchAll(/📖\s*\*\*Your book,\s*(.+?)\s+p\.\s*(\d+):\*\*\s*["“]([^"”]{6,360})["”]/g)].map((m) => ({ book: m[1].trim(), page: Number(m[2]), phrase: m[3].trim() }));
}

/** Saves (or adds to) the permanent highlight + "tested here" USMLE vignette note on a PDF page. */
export async function recordTested({ docId, page, phrase, test }) {
  if (!docId || !page || !phrase) return;
  const target = `pdf:${docId}:${page}`;
  const cleanPhrase = String(phrase).replace(/\s+/g, ' ').trim();
  const cleanTest = {
    chatId: test?.chatId || '',
    msgId: test?.msgId || '',
    concept: String(test?.concept || '').slice(0, 140),
    answer: String(test?.answer || '').slice(0, 260),
    why: String(test?.why || '').slice(0, 240),
    stem: String(test?.stem || '').replace(/\s+/g, ' ').trim().slice(0, 1600),
    at: test?.at || Date.now(),
  };
  const all = await db.byIndex('highlights', 'target', target);
  const qNorm = normalizeQuery(cleanPhrase, true);
  const existing = all.find((h) => {
    const hNorm = normalizeQuery(h.phrase || h.text, true);
    return hNorm && qNorm && (hNorm === qNorm || (hNorm.length >= 20 && qNorm.includes(hNorm)) || (qNorm.length >= 20 && hNorm.includes(qNorm)));
  });
  if (existing) {
    // If the new phrase is a fuller sentence containing the older shorter quote, upgrade it and force re-match.
    if (cleanPhrase.length > String(existing.phrase || '').length + 8) {
      existing.phrase = cleanPhrase;
      existing.text = cleanPhrase.slice(0, 400);
      existing.start = null;
      existing.end = null;
    }
    existing.tested = [...(existing.tested || []).filter((t) => t.msgId !== cleanTest.msgId), cleanTest].slice(-8);
    await db.put('highlights', existing);
    return existing;
  }
  const h = { id: `hl_${Math.random().toString(36).slice(2, 10)}`, target, phrase: cleanPhrase, text: cleanPhrase.slice(0, 400), start: null, end: null, color: 'yellow', tested: [cleanTest], createdAt: Date.now() };
  await db.put('highlights', h);
  return h;
}

/** Notes tested on a page, newest first. */
export async function testedOnPage(docId, page) {
  const list = await db.byIndex('highlights', 'target', `pdf:${docId}:${page}`);
  return list.flatMap((h) => (h.tested || []).map((t) => ({ ...t, hlId: h.id, phrase: h.phrase || h.text }))).sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** Sorted list of PDF page numbers in `docId` that have at least one mapped USMLE vignette. */
export async function testedPagesInDoc(docId) {
  if (!docId) return [];
  const prefix = `pdf:${docId}:`;
  const all = await db.getAll('highlights').catch(() => []);
  const pages = new Set();
  for (const h of all) {
    if (!h?.target?.startsWith(prefix) || !h.tested?.length) continue;
    const p = Number(h.target.slice(prefix.length));
    if (Number.isInteger(p) && p > 0) pages.add(p);
  }
  return [...pages].sort((a, b) => a - b);
}

/**
 * Computes Adobe/Foxit-grade HiDPI canvas dimensions and PDF.js render transform.
 * Always supersamples at >= 2.25x (2.75x on narrow mobile viewports where scale < 1) so dense
 * 6–8pt First Aid textbook text stays razor-sharp, while clamping total backing pixels <= 16M
 * so iOS Safari and mobile GPUs never drop the canvas.
 */
export function computePdfRenderMetrics({ baseWidth, baseHeight, availWidth, zoom = 1, dpr = 1 }) {
  const bw = Math.max(1, Number(baseWidth) || 612);
  const bh = Math.max(1, Number(baseHeight) || 792);
  const avail = Math.max(200, Number(availWidth) || 600);
  const z = Math.min(4, Math.max(0.5, Number(zoom) || 1));
  const scale = Math.min(avail / bw, 2.5) * z;
  const cssWidth = Math.max(1, Math.round(bw * scale));
  const cssHeight = Math.max(1, Math.round(bh * scale));
  const minSuper = scale < 1 ? 2.75 : 2.25;
  let outputScale = Math.min(3.5, Math.max(minSuper, (Number(dpr) || 1) * (scale < 1 ? 1.5 : 1.25)));
  const maxPixels = 16_000_000;
  if (cssWidth * cssHeight * outputScale * outputScale > maxPixels) {
    outputScale = Math.max(0.5, Math.sqrt(maxPixels / (cssWidth * cssHeight)));
  }
  const canvasWidth = Math.max(1, Math.round(cssWidth * outputScale));
  const canvasHeight = Math.max(1, Math.round(cssHeight * outputScale));
  const transform = [canvasWidth / (bw * scale), 0, 0, canvasHeight / (bh * scale), 0, 0];
  return { scale, outputScale, cssWidth, cssHeight, canvasWidth, canvasHeight, transform };
}
