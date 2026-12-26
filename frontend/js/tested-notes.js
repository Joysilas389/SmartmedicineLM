/*
 * "Tested here": when a question is answered from the learner's book, the decisive phrase is
 * highlighted on the real PDF page and a margin note records the question that tested it (its key
 * line, the concept, a link back). Revisiting the page later shows what was tested and where.
 * Notes live in the existing highlights store (they sync with the learner's other highlights).
 */
import { db } from './store.js';

const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', κ: 'kappa', μ: 'mu', τ: 'tau' };
const fold = (s) => String(s || '').toLowerCase().replace(/[αβγδκμτ]/g, (c) => GREEK[c]).replace(/\s+/g, ' ').trim();
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Where `phrase` sits in `text`, ignoring case and spacing differences (a PDF text layer splits
 * words oddly). Falls back to the phrase's first six words. → { start, end } in `text`, or null.
 */
export function findPhrase(text = '', phrase = '') {
  const src = String(text);
  // normalised copy with a map back to original indices
  let flat = '';
  const map = [];
  let space = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (/\s/.test(c)) {
      // Spaces are ignored entirely: a PDF text layer often drops the one at a line break.
      space = true;
    } else {
      flat += c.toLowerCase();
      map.push(i);
      space = false;
    }
  }
  const tryFind = (p) => {
    const q = norm(p).replace(/\s+/g, '');
    if (q.length < 6) return null;
    const at = flat.indexOf(q);
    if (at < 0) return null;
    return { start: map[at], end: map[at + q.length - 1] + 1 };
  };
  return tryFind(phrase) || tryFind(String(phrase).split(/\s+/).slice(0, 6).join(' ')) || tryFind(String(phrase).split(/\s+/).slice(-6).join(' '));
}

/** The sentence of a passage that carries the most of the concept's words (for pages without a quote). */
export function bestSentence(text = '', terms = []) {
  const want = terms.map(fold).filter((t) => t.length >= 4);
  let best = '';
  let score = -1;
  for (const s of String(text).split(/(?<=[.;:])\s+|\n+/)) {
    const t = s.trim();
    if (t.length < 12 || t.length > 220) continue;
    const n = want.filter((w) => fold(t).includes(w)).length;
    if (n > score) [best, score] = [t, n];
  }
  return best || String(text).trim().slice(0, 160);
}

/** The `n` sentences of a passage that carry the most of the concept's words, best first. */
export function topSentences(text = '', terms = [], n = 3) {
  const want = terms.map(fold).filter((t) => t.length >= 4);
  return String(text)
    .split(/(?<=[.;])\s+|\n+/)
    .map((s) => s.trim())
    .filter((t) => t.length >= 25 && t.length <= 260)
    .map((t) => ({ t, n: want.filter((w) => fold(t).includes(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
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
  return { page: pi, sentence: si, why: String(obj.why || '').slice(0, 160) };
}

/** The 📖 quotes the lesson wrote: [{ book, page (printed), phrase }]. */
export function bookQuotes(answer = '') {
  return [...String(answer).matchAll(/📖\s*\*\*Your book,\s*(.+?)\s+p\.\s*(\d+):\*\*\s*["“]([^"”]{6,240})["”]/g)].map((m) => ({ book: m[1].trim(), page: Number(m[2]), phrase: m[3].trim() }));
}

/** Saves (or adds to) the highlight + "tested here" note on a PDF page. */
export async function recordTested({ docId, page, phrase, test }) {
  if (!docId || !page || !phrase) return;
  const target = `pdf:${docId}:${page}`;
  const existing = (await db.byIndex('highlights', 'target', target)).find((h) => norm(h.phrase || h.text) === norm(phrase));
  if (existing) {
    existing.tested = [...(existing.tested || []).filter((t) => t.msgId !== test.msgId), test].slice(-6);
    await db.put('highlights', existing);
    return existing;
  }
  const h = { id: `hl_${Math.random().toString(36).slice(2, 10)}`, target, phrase, text: phrase.slice(0, 400), start: null, end: null, color: 'yellow', tested: [test], createdAt: Date.now() };
  await db.put('highlights', h);
  return h;
}

/** Notes tested on a page, newest first. */
export async function testedOnPage(docId, page) {
  const list = await db.byIndex('highlights', 'target', `pdf:${docId}:${page}`);
  return list.flatMap((h) => (h.tested || []).map((t) => ({ ...t, hlId: h.id, phrase: h.phrase || h.text }))).sort((a, b) => (b.at || 0) - (a.at || 0));
}
