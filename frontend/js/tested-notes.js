/*
 * "Tested here": when a question is answered from the learner's book, the decisive phrase is
 * highlighted on the real PDF page and a margin note records the question that tested it (its key
 * line, the concept, a link back). Revisiting the page later shows what was tested and where.
 * Notes live in the existing highlights store (they sync with the learner's other highlights).
 */
import { db } from './store.js';
import { loadPdfLib } from './lazy-lib.js';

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
    .filter((t) => t.length >= 28 && t.length <= 360)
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

/** Validates the AI's topicPage choice when no single sentence states the fact verbatim → { page, why } or null. */
export function readBookTopicPick(obj, pages) {
  if (obj?.topicPage == null) return null;
  let pi = Number(obj.topicPage);
  if (!Number.isInteger(pi) || !pages[pi]) {
    const byLabel = pages.findIndex((p) => p?.label != null && String(p.label) === String(obj.topicPage));
    if (byLabel < 0) return null;
    pi = byLabel;
  }
  if (!pages[pi]) return null;
  return { page: pi, why: String(obj.why || '').slice(0, 200) };
}

/** The 📖 quotes the lesson wrote: [{ book, page (printed), phrase }]. */
export function bookQuotes(answer = '') {
  return [...String(answer).matchAll(/📖\s*\*\*Your book,\s*(.+?)\s+p\.\s*(\d+):\*\*\s*["“]([^"”]{6,360})["”]/g)].map((m) => ({ book: m[1].trim(), page: Number(m[2]), phrase: m[3].trim() }));
}

/**
 * Saves (or adds to) a permanent First Aid mapping on a PDF page:
 * - kind === 'highlight': full-sentence permanent highlight + USMLE vignette note
 * - kind === 'addendum': question/answer NOT verbatim in First Aid, added to the matching topic page/section
 */
export async function recordTested({ docId, page, phrase = '', kind = 'highlight', section = '', test }) {
  if (!docId || !page) return;
  const cleanPhrase = String(phrase || '').replace(/\s+/g, ' ').trim();
  const isAddendum = kind === 'addendum' || !cleanPhrase;
  const target = `pdf:${docId}:${page}`;
  const cleanTest = {
    chatId: test?.chatId || '',
    msgId: test?.msgId || '',
    concept: String(test?.concept || '').slice(0, 140),
    answer: String(test?.answer || '').slice(0, 260),
    why: String(test?.why || '').slice(0, 240),
    response: String(test?.response || '').replace(/\s+/g, ' ').trim().slice(0, 480),
    stem: String(test?.stem || '').replace(/\s+/g, ' ').trim().slice(0, 1600),
    at: test?.at || Date.now(),
  };
  const all = await db.byIndex('highlights', 'target', target);
  let existing = null;
  if (isAddendum) {
    existing = all.find(
      (h) =>
        (h.kind === 'addendum' || !h.phrase) &&
        ((cleanTest.msgId && (h.tested || []).some((t) => t.msgId === cleanTest.msgId)) ||
          (cleanTest.concept && norm(h.concept || h.tested?.[0]?.concept) === norm(cleanTest.concept)))
    );
  } else {
    const qNorm = normalizeQuery(cleanPhrase, true);
    existing = all.find((h) => {
      const hNorm = normalizeQuery(h.phrase || h.text, true);
      return hNorm && qNorm && (hNorm === qNorm || (hNorm.length >= 20 && qNorm.includes(hNorm)) || (qNorm.length >= 20 && hNorm.includes(qNorm)));
    });
  }
  if (existing) {
    if (!isAddendum && cleanPhrase.length > String(existing.phrase || '').length + 8) {
      existing.phrase = cleanPhrase;
      existing.text = cleanPhrase.slice(0, 400);
      existing.start = null;
      existing.end = null;
    }
    if (section && !existing.section) existing.section = String(section).slice(0, 120);
    existing.tested = [...(existing.tested || []).filter((t) => t.msgId !== cleanTest.msgId), cleanTest].slice(-8);
    await db.put('highlights', existing);
    return existing;
  }
  const h = {
    id: `hl_${Math.random().toString(36).slice(2, 10)}`,
    target,
    kind: isAddendum ? 'addendum' : 'highlight',
    section: String(section || '').slice(0, 120),
    concept: cleanTest.concept,
    phrase: isAddendum ? '' : cleanPhrase,
    text: (isAddendum ? cleanTest.answer || cleanTest.concept : cleanPhrase).slice(0, 400),
    start: null,
    end: null,
    color: isAddendum ? 'green' : 'yellow',
    tested: [cleanTest],
    createdAt: Date.now(),
  };
  await db.put('highlights', h);
  return h;
}

/** Notes tested or added on a page, newest first. */
export async function testedOnPage(docId, page) {
  const list = await db.byIndex('highlights', 'target', `pdf:${docId}:${page}`);
  return list
    .flatMap((h) =>
      (h.tested || []).map((t) => ({
        ...t,
        hlId: h.id,
        kind: h.kind || (h.phrase ? 'highlight' : 'addendum'),
        section: h.section || '',
        phrase: h.phrase || '',
      }))
    )
    .sort((a, b) => (b.at || 0) - (a.at || 0));
}

/** Sorted list of PDF page numbers in `docId` that have at least one mapped USMLE vignette. */
export async function testedPagesInDoc(docId) {
  if (!docId) return [];
  const prefix = `pdf:${docId}:`;
  const all = await db.all('highlights').catch(() => []);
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

/** True when a library document is a First Aid textbook (handles spaces, underscores, or hyphens). */
export function isFirstAidDoc(doc) {
  const label = `${doc?.title || ''} ${doc?.fileName || ''}`.replace(/[_\-.]+/g, ' ');
  return /\bfirst\s+aid\b/i.test(label);
}

/** Picks the newest ready First Aid edition in `docs` (e.g. First Aid 2027 ahead of 2026). */
export function preferredFirstAidDoc(docs = []) {
  const fa = (docs || []).filter((d) => d?.status === 'ready' && isFirstAidDoc(d));
  if (!fa.length) return null;
  const yearOf = (d) => {
    const m = `${d?.title || ''} ${d?.fileName || ''}`.match(/20(2\d|3\d)/);
    return m ? Number(m[0]) : 0;
  };
  return fa.sort((a, b) => yearOf(b) - yearOf(a) || (b.createdAt || 0) - (a.createdAt || 0))[0];
}

/** Extracts a clean one-line correct answer from a lesson's [!ANSWER] callout or bold answer line. */
export function extractAnswerFromLesson(text = '') {
  const s = String(text || '');
  const callout = s.match(/\[!ANSWER\][^\n]*\n>\s*([^\n]+)/i);
  if (callout) return callout[1].replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 240);
  const bold = s.match(/\*\*\s*(?:Correct\s+)?answer[^*]*\*\*[^\n]*/i);
  return bold ? bold[0].replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 240) : '';
}

const META_HEADING_RE = /^(what your documents say|offline answer|common misconception|the physical picture|plain[- ]english mental picture|confirming your understanding|step\s*[12]\s*[—–-]\s*key clues|step\s*\d+\s*[:—–-]|annotated vignette|margin notes|definitive answer|first-principles mechanism|systematic elimination|comparison table|final answer|why each|why not the other|why the other|other options|distractors|building the causal chain|the single most important clue|clinical pearl|core concept|summary|recap|overview|key takeaway)/i;

/** Extracts a genuine medical concept heading from an assistant lesson (ignoring meta/template headings). */
export function extractConceptFromLesson(text = '', fallback = '') {
  const cleanFallback = String(fallback || '').trim();
  if (cleanFallback && !META_HEADING_RE.test(cleanFallback)) return cleanFallback.slice(0, 140);
  for (const m of String(text || '').matchAll(/^#{1,3}\s+([^\n]{4,120})/gm)) {
    const h = m[1].replace(/[*_`]/g, '').trim();
    if (h && !META_HEADING_RE.test(h)) return h.slice(0, 140);
  }
  return '';
}

/**
 * Cleans raw PDF running headers (e.g. "IMMUNOLOGY ` IMMUNOLOGY—CELLULAR COMPONENTSSECTION II98")
 * into a crisp, readable section label ("Immunology — Cellular Components").
 */
export function cleanSectionLabel(section = '') {
  let s = String(section || '')
    .replace(/[`~|]/g, ' ')
    .replace(/SEC\s*TION\s*[IVX]*\s*\d*/gi, ' ')
    .replace(/\b\d{1,4}\s*$/g, '')
    .replace(/\s*[—–-]\s*/g, ' — ')
    .replace(/\s+/g, ' ')
    .trim();
  // Deduplicate repeated leading chapter name (e.g. "IMMUNOLOGY IMMUNOLOGY — CELLULAR COMPONENTS")
  s = s.replace(/^([A-Za-z][A-Za-z &/]+?)\s+\1(?=\s|—|$)/i, '$1').trim();
  s = s.replace(/^—\s*|\s*—$/g, '').trim();
  if (s.length < 3) return '';
  return s.slice(0, 64);
}

/** True when `response` duplicates `answer` (so we never show the same text twice in a card). */
export function isDuplicateNoteText(a = '', b = '') {
  const na = normalizeQuery(a, true);
  const nb = normalizeQuery(b, true);
  if (!na || !nb) return false;
  const prefix = Math.min(48, na.length, nb.length);
  return na === nb || na.includes(nb) || nb.includes(na) || na.slice(0, prefix) === nb.slice(0, prefix);
}

const FRONT_MATTER_RE = /\b(Preface|Contributors|Acknowledgments|Table of Contents|How to Use This Book|Selected USMLE Laboratory Values|Resident,\s*Department of|Associate Professor of|Assistant Professor of|Medical Student,\s*|Copyright\s*©|ISBN\s*978|All rights reserved|First Aid Team|Senior Editors|Faculty Advisors)\b/i;

/**
 * True only for real medical content pages of a textbook (excludes cover, copyright, contributors,
 * preface, TOC, exam-prep guide, Selected USMLE Lab Values, and back index pages).
 */
export function isFirstAidContentPage(doc, page, text = '') {
  const p = Number(page) || 0;
  if (p < 1) return false;
  const off = Number(doc?.pageOffset) || 0;
  if (off > 0 && p <= off) return false;
  const total = Number(doc?.pageCount) || 0;
  if (isFirstAidDoc(doc) && total > 300) {
    // First Aid front matter + Section I Guide + Selected Lab Values sit in the first ~28 PDF pages
    if (p <= Math.max(28, off)) return false;
    // Back index pages (dense "Topic, 123, 456" entries) sit in the final ~45 pages
    if (p > total - 45) {
      const numRatio = ((String(text).match(/\b\d{2,3}\b/g) || []).length) / Math.max(1, String(text).split(/\s+/).length);
      if (numRatio > 0.18 || /\bIndex\b/i.test(String(text).slice(0, 120))) return false;
    }
  }
  if (text && FRONT_MATTER_RE.test(String(text).slice(0, 1200))) return false;
  return true;
}

const STOP_WORDS = new Set(
  'the and with from that this which what most likely following patient year years old man woman boy girl infant comes clinic office hospital emergency department brought presents history shows these those there their after before into over under about would could should because given best next step first many most more less than then when where while being been have were your also only very some such each other both further explain please basics jargon knowledge topic understand selected clues pivots common misconception physical picture confirming understanding documents resident question vignette answer option choice correct explanation exam usmle student review section table values normal abnormal reveals least days weeks months hours past without symptoms examination temperature blood pressure heart rate pulse respiratory medicine medical'.split(' ')
);

function queryTermsFrom(concept, answer, stem = '') {
  const raw = `${concept} ${answer} ${stem}`.toLowerCase().match(/[a-z][a-z0-9+-]{3,}/g) || [];
  const seen = new Set();
  const out = [];
  for (const w of raw) {
    if (STOP_WORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= 14) break;
  }
  return out;
}

/**
 * Extracts canonical medical entities bolded inside the AI's explanation (e.g. **Abatacept**,
 * **Bare lymphocyte syndrome**, **Rituximab**, **DiGeorge syndrome**) so conceptual synonyms
 * and eponyms not present in the raw vignette still surface the exact First Aid page.
 */
export function extractLessonEntities(text = '', max = 10) {
  const out = [];
  const seen = new Set();
  for (const m of String(text || '').matchAll(/\*\*([^*\n]{3,60})\*\*/g)) {
    const raw = m[1].replace(/^[A-H][.)]\s*/, '').replace(/[:—–-]\s*$/, '').trim();
    if (!raw || raw.length < 3 || META_HEADING_RE.test(raw)) continue;
    const key = fold(raw);
    if (!key || STOP_WORDS.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(raw);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Selects up to `max` candidate sentences from a First Aid page for AI conceptual evaluation.
 * Prioritizes sentences matching conceptual terms, then pads with the page's substantive medical
 * sentences so semantically matched pages with different wording/synonyms are never hidden from AI.
 */
export function pageSentencesForAI(chunkText = '', terms = [], max = 6) {
  const ranked = topSentences(chunkText, terms, max);
  if (ranked.length >= max) return ranked;
  const seen = new Set(ranked.map((s) => fold(s)));
  const out = [...ranked];
  for (const s of splitFacts(chunkText)) {
    if (s.length < 32 || s.length > 340) continue;
    const k = fold(s);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** Extracts a concise high-yield answer explanation (for facts not printed verbatim in First Aid). */
export function extractResponseSummary(text = '') {
  const s = String(text || '');
  const bottom = s.match(/\[!BOTTOMLINE\][^\n]*\n((?:>\s*[^\n]+\n?)+)/i);
  if (bottom) {
    return bottom[1].replace(/^>\s*/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 440);
  }
  const hy = s.match(/\[!(?:HIGHYIELD|STEP1|REMEMBER)\][^\n]*\n((?:>\s*[^\n]+\n?)+)/i);
  if (hy) {
    return hy[1].replace(/^>\s*/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 440);
  }
  const ansBlock = s.match(/\[!ANSWER\][^\n]*\n((?:>\s*[^\n]+\n?)+)/i);
  if (ansBlock) {
    return ansBlock[1].replace(/^>\s*/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 440);
  }
  const paras = s
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n{2,}/)
    .map((p) => p.replace(/^[#>*\-\s]+/, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 40 && !/^\[!/.test(p));
  return (paras[0] || '').slice(0, 440);
}

/** True when a user message looks like an actual USMLE/medical exam vignette or MCQ. */
export function looksLikeExamQuestion(stem = '') {
  const s = String(stem || '').replace(/\s+/g, ' ').trim();
  if (s.length < 45) return false;
  const hasOptions = /\bA[.)]\s+\S+[\s\S]{3,}\bB[.)]\s+\S+/i.test(s);
  const hasVignette = /\b\d{1,3}[- ]year[- ]old\b/i.test(s) && (/\?/.test(s) || s.length >= 140);
  const hasMcqAsk = /\b(which of the following|most likely (diagnosis|cause|mechanism|finding|pathogen|drug|enzyme|interaction|next step)|best next step)\b/i.test(s);
  return hasOptions || hasVignette || hasMcqAsk;
}

/**
 * Pure extractor: pairs ONLY real exam questions / tested medical concepts with their AI lessons
 * (skips offline document dumps, casual follow-up banter, and duplicate vignettes), sorted chronologically.
 */
export function extractPastQAPairs(messages = []) {
  const byChat = new Map();
  for (const m of messages || []) {
    if (!m?.chatId || !m?.id) continue;
    if (!byChat.has(m.chatId)) byChat.set(m.chatId, []);
    byChat.get(m.chatId).push(m);
  }
  const pairs = [];
  const seenStems = new Set();
  for (const [chatId, list] of byChat) {
    list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    let lastUser = null;
    for (const m of list) {
      if (m.role === 'user') {
        lastUser = m;
        continue;
      }
      if (m.role !== 'assistant') continue;
      const text = String(m.text || m.content || '').trim();
      if (text.length < 180) continue;
      // Skip offline fallback dumps ("Offline answer. ... What your documents say")
      if (/Offline answer\.|##\s*What your documents say/i.test(text.slice(0, 400))) continue;
      const stem = String(m.studyFor || lastUser?.text || lastUser?.content || '').replace(/\s+/g, ' ').trim();
      if (stem.length < 40) continue;
      const concept = extractConceptFromLesson(text, m.conceptName || m.concept || '');
      const answer = extractAnswerFromLesson(text);
      const isExam = looksLikeExamQuestion(stem);
      // Only map real exam questions/vignettes OR definitive answered medical concepts
      if (!isExam && !(answer && concept)) continue;
      const stemKey = normalizeQuery(stem.slice(0, 140), true);
      if (stemKey.length >= 30 && seenStems.has(stemKey)) continue;
      if (stemKey.length >= 30) seenStems.add(stemKey);
      pairs.push({
        chatId,
        msgId: m.id,
        stem: stem.slice(0, 1600),
        text,
        concept,
        answer,
        response: extractResponseSummary(text),
        conceptPages: Array.isArray(m.conceptPages) ? m.conceptPages : [],
        at: m.createdAt || Date.now(),
      });
    }
  }
  return pairs.sort((a, b) => (a.at || 0) - (b.at || 0));
}

/**
 * Maps a single exam Q&A pair onto a real medical content page of `doc` (e.g. First Aid 2027):
 *   1. Direct 📖 quote on a content page → 'highlight'
 *   2. Saved conceptPage on a content page → 'highlight'
 *   3. Focused medical-concept search (concept + answer, NEVER noisy vignette filler) filtered strictly
 *      to real content pages (excluding preface, contributors, TOC, lab values, index).
 *   4. AI `verifyFn` (bookpick) confirms the ONE exact First Aid explanation sentence; if not stated
 *      verbatim in First Aid, attaches a 'kind: addendum' ONLY when a real content page has strong
 *      medical concept overlap (>= 2 distinct concept/answer terms) — never mapping garbage!
 */
export async function mapQAPairToDoc({ pair, doc, searchFn, verifyFn }) {
  if (!pair || !doc?.id) return null;
  const response = pair.response || extractResponseSummary(pair.text || '');
  const baseTest = {
    chatId: pair.chatId,
    msgId: pair.msgId,
    concept: pair.concept || '',
    answer: pair.answer || '',
    why: '',
    response,
    stem: pair.stem,
    at: pair.at || Date.now(),
  };

  // 1. Direct 📖 quote in the lesson matching this book (content pages only)
  const quote = bookQuotes(pair.text).find(
    (q) => norm(q.book) === norm(doc.title) || (isFirstAidDoc(doc) && /\bfirst[\s_.-]+aid\b/i.test(q.book))
  );
  if (quote && quote.page > 0) {
    const pdfPage = quote.page + (Number(doc.pageOffset) || 0);
    if (isFirstAidContentPage(doc, pdfPage, quote.phrase) && quote.phrase.length >= 24) {
      return { docId: doc.id, page: pdfPage, phrase: quote.phrase, kind: 'highlight', test: baseTest };
    }
  }

  // 2. Previously AI-checked conceptPage already pointing at a content page of this document
  const savedPage = (pair.conceptPages || []).find(
    (p) => p?.docId === doc.id && p?.page && (p.snippet || p.text) && isFirstAidContentPage(doc, p.page, p.snippet || p.text)
  );
  if (savedPage) {
    const terms = queryTermsFrom(pair.concept, pair.answer);
    const phrase = savedPage.snippet || bestSentence(savedPage.text || '', terms);
    if (phrase && phrase.length >= 24) {
      return {
        docId: doc.id,
        page: savedPage.page,
        phrase,
        kind: 'highlight',
        section: savedPage.section || '',
        test: { ...baseTest, why: savedPage.why || '' },
      };
    }
  }

  // 3. Conceptual + semantic retrieval inside real content pages of `doc.id`.
  // Combine (a) concept + answer + lesson mechanism summary (which translates indirect vignette clues
  // into canonical First Aid terminology like "CTLA4-Ig" -> "abatacept / anergy") and (b) bolded
  // clinical entities from the lesson, so synonym/eponym/paraphrase pages are always surfaced.
  if (typeof searchFn !== 'function') return null;
  const lessonEntities = extractLessonEntities(pair.text || '');
  const coreTerms = queryTermsFrom(pair.concept, pair.answer, `${response} ${lessonEntities.join(' ')}`);
  const terms = coreTerms.length >= 3 ? coreTerms : queryTermsFrom(pair.concept, pair.answer, `${response} ${pair.stem}`);
  if (terms.length < 2) return null;

  const primaryQuery = [pair.concept, pair.answer, response.slice(0, 140)].filter(Boolean).join(' ').slice(0, 300);
  const entityQuery = [pair.concept, ...lessonEntities.slice(0, 8)].filter(Boolean).join(' ').slice(0, 220);

  const [hitsA, hitsB] = await Promise.all([
    searchFn(primaryQuery, { docIds: [doc.id], k: 8, minCoverage: 0.2, strict: false }).catch(() => []),
    entityQuery && entityQuery !== primaryQuery
      ? searchFn(entityQuery, { docIds: [doc.id], k: 6, minCoverage: 0.2, strict: false }).catch(() => [])
      : Promise.resolve([]),
  ]);
  const rawHits = [...hitsA, ...hitsB];

  const candidates = [];
  const seenPages = new Set();
  for (const h of rawHits) {
    const chunkText = h?.chunk?.text || '';
    const page = h?.chunk?.page;
    if (!page || !chunkText || seenPages.has(page)) continue;
    if (!isFirstAidContentPage(doc, page, chunkText)) continue;
    seenPages.add(page);
    const sentences = pageSentencesForAI(chunkText, terms, 6);
    const foldedPage = fold(chunkText);
    const coreHits = (coreTerms.length ? coreTerms : terms).filter((t) => foldedPage.includes(fold(t))).length;
    if (!sentences.length) continue;
    const printed = Number(doc.pageOffset) ? page - Number(doc.pageOffset) : page;
    candidates.push({
      page,
      label: String(printed >= 1 ? printed : page),
      section: cleanSectionLabel(h.chunk.section || ''),
      sentences,
      coreHits,
      chunkText,
    });
    if (candidates.length >= 5) break;
  }
  if (!candidates.length) return null;

  // 4. AI conceptual verification (bookpick): reads candidate First Aid sentences with full clinical
  // understanding (synonyms, eponyms, mechanism paraphrases) to pick the exact sentence OR topicPage addendum.
  if (typeof verifyFn === 'function') {
    const aiPages = candidates.filter((c) => c.sentences.length > 0);
    if (aiPages.length) {
      try {
        const reply = await verifyFn({
          stem: pair.stem,
          concept: pair.concept || pair.answer || terms.slice(0, 4).join(' '),
          answer: pair.answer || '',
          response,
          pages: aiPages.map((p) => ({ label: p.label, section: p.section, sentences: p.sentences })),
        });
        const pick = readBookPick(reply, aiPages);
        if (pick) {
          const chosen = aiPages[pick.page];
          return {
            docId: doc.id,
            page: chosen.page,
            phrase: chosen.sentences[pick.sentence],
            kind: 'highlight',
            section: chosen.section,
            test: { ...baseTest, why: pick.why || baseTest.why },
          };
        }
        // AI explicitly identified a matching topic page for an addendum (fact not printed verbatim in First Aid)
        const topicPick = readBookTopicPick(reply, aiPages);
        if (topicPick) {
          const chosen = aiPages[topicPick.page];
          return {
            docId: doc.id,
            page: chosen.page,
            phrase: '',
            kind: 'addendum',
            section: chosen.section,
            test: { ...baseTest, why: topicPick.why || 'Not stated verbatim in First Aid — added to matching topic page.' },
          };
        }
        // If AI returned an explicit null for BOTH page and topicPage, respect it unless a single sentence
        // strongly carries >= 3 distinct answer terms (or legacy mock without topicPage key).
        const hasTopicKey = reply && Object.prototype.hasOwnProperty.call(reply, 'topicPage');
        const bestTopic = candidates.sort((a, b) => b.coreHits - a.coreHits)[0];
        if (bestTopic && bestTopic.coreHits >= 2) {
          const ansTerms = queryTermsFrom('', pair.answer);
          const strongSentence =
            ansTerms.length >= 3
              ? bestTopic.sentences.find((s) => ansTerms.filter((t) => fold(s).includes(fold(t))).length >= 3)
              : '';
          if (strongSentence) {
            return {
              docId: doc.id,
              page: bestTopic.page,
              phrase: strongSentence,
              kind: 'highlight',
              section: bestTopic.section,
              test: baseTest,
            };
          }
          if (!hasTopicKey) {
            return {
              docId: doc.id,
              page: bestTopic.page,
              phrase: '',
              kind: 'addendum',
              section: bestTopic.section,
              test: { ...baseTest, why: 'Not stated verbatim in First Aid — added to matching topic page.' },
            };
          }
        }
        return null;
      } catch (err) {
        console.warn('AI book verification skipped, falling back to strict concept check', err);
      }
    }
  }

  // 5. Strict non-AI fallback: require >= 2 distinct medical concept/answer terms on the content page
  const best = candidates.sort((a, b) => b.coreHits - a.coreHits)[0];
  if (!best || best.coreHits < 2) return null;
  const answerTerms = queryTermsFrom('', pair.answer);
  const foldedBest = fold(best.chunkText);
  const answerCovered = !answerTerms.length || answerTerms.some((t) => foldedBest.includes(fold(t)));
  if (best.sentences.length && answerCovered) {
    return {
      docId: doc.id,
      page: best.page,
      phrase: best.sentences[0],
      kind: 'highlight',
      section: best.section,
      test: baseTest,
    };
  }
  return {
    docId: doc.id,
    page: best.page,
    phrase: '',
    kind: 'addendum',
    section: best.section,
    test: { ...baseTest, why: 'Not stated verbatim in First Aid — added to matching topic page.' },
  };
}

/**
 * Deletes all auto-mapped USMLE highlights and addenda for `docId` (preserving any manual highlights
 * the learner drew themselves) and resets the incremental watermark so mapping can run fresh.
 */
export async function clearDocumentMappings(docId) {
  if (!docId) return 0;
  const prefix = `pdf:${docId}:`;
  const all = await db.all('highlights').catch(() => []);
  let removed = 0;
  for (const h of all) {
    if (!h?.target?.startsWith(prefix) || !h.tested?.length) continue;
    await db.del('highlights', h.id);
    removed++;
  }
  await db.del('meta', `faMap:${docId}`).catch(() => {});
  return removed;
}

/** Removes a single mapped vignette note from a highlight (deleting the highlight if none remain). */
export async function deleteTestedNote(hlId, msgId) {
  if (!hlId) return;
  const h = await db.get('highlights', hlId).catch(() => null);
  if (!h) return;
  const left = (h.tested || []).filter((t) => t.msgId !== msgId);
  if (!left.length) {
    await db.del('highlights', h.id);
  } else {
    h.tested = left;
    await db.put('highlights', h);
  }
}

/**
 * Maps all unmapped past exam Q&As in IndexedDB onto `doc` (e.g. First Aid 2027), skipping any msgId
 * already mapped to `doc` so it always continues cleanly from where it ended with zero duplicates.
 */
export async function backfillDocumentMappings(doc, { searchFn, verifyFn, onProgress } = {}) {
  if (!doc?.id || doc.status !== 'ready') return { total: 0, scanned: 0, newlyMapped: 0, pages: [] };
  const prefix = `pdf:${doc.id}:`;
  const [existingHighlights, allMessages] = await Promise.all([
    db.all('highlights').catch(() => []),
    db.all('messages').catch(() => []),
  ]);

  const alreadyMapped = new Set();
  for (const h of existingHighlights) {
    if (!h?.target?.startsWith(prefix)) continue;
    for (const t of h.tested || []) {
      if (t?.msgId) alreadyMapped.add(t.msgId);
    }
  }

  const pairs = extractPastQAPairs(allMessages);
  const pending = pairs.filter((p) => !alreadyMapped.has(p.msgId));
  let newlyMapped = 0;
  let scanned = 0;
  let lastAt = 0;

  for (let i = 0; i < pending.length; i++) {
    const pair = pending[i];
    scanned++;
    if ((pair.at || 0) > lastAt) lastAt = pair.at || 0;
    const mapped = await mapQAPairToDoc({ pair, doc, searchFn, verifyFn });
    if (mapped) {
      await recordTested(mapped);
      newlyMapped++;
    }
    if (typeof onProgress === 'function') {
      onProgress({ done: scanned, total: pending.length, newlyMapped });
    }
    if (i % 2 === 1) await new Promise((r) => setTimeout(r, 0));
  }

  const pages = await testedPagesInDoc(doc.id);
  await db
    .put('meta', {
      id: `faMap:${doc.id}`,
      lastMappedAt: Math.max(lastAt, Date.now()),
      mappedPages: pages.length,
      totalMessages: pairs.length,
      updatedAt: Date.now(),
    })
    .catch(() => {});

  return { total: pairs.length, scanned, newlyMapped, pages };
}

/** Converts Unicode medical symbols into WinAnsi-safe ASCII for standard PDF Helvetica fonts. */
export function sanitizePdfText(s = '') {
  return String(s || '')
    .replace(/[\uFB00-\uFB04]/g, (c) => LIGATURES[c] || c)
    .replace(/[αβγδκμτελσω]/g, (c) => GREEK[c] || c)
    .replace(/[→⇒➜]/g, '->')
    .replace(/[←⇐]/g, '<-')
    .replace(/[↑⇑]/g, 'up ')
    .replace(/[↓⇓]/g, 'down ')
    .replace(/[≥]/g, '>=')
    .replace(/[≤]/g, '<=')
    .replace(/[≠]/g, '!=')
    .replace(/[±]/g, '+/-')
    .replace(/[•▪▸■◦]/g, '-')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Word-wraps text into lines of at most `maxChars` characters for PDF side-margin cards. */
export function wrapPdfLines(text = '', maxChars = 42, maxLines = 8) {
  const words = sanitizePdfText(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ` ${w}`;
    else {
      lines.push(cur);
      cur = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length + 4) {
    lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, Math.max(0, maxChars - 3))}...`;
  }
  return lines;
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Downloads a book from the learner's library so they can read it offline in Adobe/Foxit/GoodNotes:
 * - annotated=true (default for PDFs with mapped notes): expands each mapped page's right margin
 *   with crisp vector USMLE vignette cards & "Added to First Aid" addenda while keeping the original
 *   First Aid page 100% vector-sharp on the left!
 * - annotated=false (or no mapped notes / non-PDF): downloads the original file directly.
 */
export async function downloadDocumentFile(doc, { annotated = true, onProgress } = {}) {
  if (!doc?.id) throw new Error('No document selected.');
  const safeBase = (doc.title || doc.fileName || 'SmartMedicineLM-Book').replace(/[\\/:*?"<>|]+/g, '').trim() || 'SmartMedicineLM-Book';
  const fileRec = await db.get('files', doc.id).catch(() => null);

  // Non-PDF or missing original binary → download original blob or clean text/notes companion
  if (!fileRec?.blob) {
    const chunks = (await db.byIndex('chunks', 'docId', doc.id).catch(() => [])).sort((a, b) => (a.page || 0) - (b.page || 0));
    const notesByPage = new Map();
    const prefix = `pdf:${doc.id}:`;
    for (const h of await db.all('highlights').catch(() => [])) {
      if (!h?.target?.startsWith(prefix) || !h.tested?.length) continue;
      const p = Number(h.target.slice(prefix.length));
      if (!notesByPage.has(p)) notesByPage.set(p, []);
      for (const t of h.tested) notesByPage.get(p).push({ ...t, kind: h.kind || (h.phrase ? 'highlight' : 'addendum'), phrase: h.phrase || '' });
    }
    if (!chunks.length && !notesByPage.size) {
      throw new Error('This file is not stored on this device yet. Open it on the device where you uploaded it.');
    }
    const out = [`# ${doc.title}\n`];
    const pages = [...new Set([...chunks.map((c) => c.page), ...notesByPage.keys()])].filter(Boolean).sort((a, b) => a - b);
    for (const p of pages) {
      const printed = doc.pageOffset ? p - doc.pageOffset : p;
      out.push(`\n## Page ${printed >= 1 ? printed : p}\n`);
      const text = chunks.filter((c) => c.page === p).map((c) => c.text).join('\n');
      if (text) out.push(text);
      for (const n of notesByPage.get(p) || []) {
        out.push(`\n> **${n.kind === 'addendum' ? 'ADDED TO FIRST AID' : 'USMLE VIGNETTE'} — ${n.concept || 'Tested concept'}**`);
        if (n.answer) out.push(`> Answer: ${n.answer}`);
        if (n.phrase) out.push(`> Highlighted: "${n.phrase}"`);
        if (n.response) out.push(`> Note: ${n.response}`);
        if (n.stem) out.push(`> Vignette: ${n.stem}`);
      }
    }
    triggerBlobDownload(new Blob([out.join('\n')], { type: 'text/markdown;charset=utf-8' }), `${safeBase} - Study Notes.md`);
    return { mode: 'markdown', annotatedPages: notesByPage.size };
  }

  if (doc.fileType !== 'pdf' || !annotated) {
    const ext = doc.fileName?.includes('.') ? doc.fileName.slice(doc.fileName.lastIndexOf('.')) : doc.fileType === 'pdf' ? '.pdf' : '';
    const fname = safeBase.toLowerCase().endsWith(ext.toLowerCase()) ? safeBase : `${safeBase}${ext}`;
    triggerBlobDownload(fileRec.blob, fname);
    return { mode: 'original', annotatedPages: 0 };
  }

  // Collect all mapped USMLE vignettes & "Added to First Aid" addenda grouped by 1-based PDF page
  const prefix = `pdf:${doc.id}:`;
  const byPage = new Map();
  for (const h of await db.all('highlights').catch(() => [])) {
    if (!h?.target?.startsWith(prefix) || !h.tested?.length) continue;
    const p = Number(h.target.slice(prefix.length));
    if (!Number.isInteger(p) || p < 1) continue;
    if (!byPage.has(p)) byPage.set(p, []);
    for (const t of h.tested) {
      byPage.get(p).push({
        ...t,
        kind: h.kind || (h.phrase ? 'highlight' : 'addendum'),
        section: h.section || '',
        phrase: h.phrase || '',
      });
    }
  }

  if (!byPage.size) {
    triggerBlobDownload(fileRec.blob, `${safeBase}.pdf`);
    return { mode: 'original', annotatedPages: 0 };
  }

  const PDFLib = await loadPdfLib();
  const bytes = await fileRec.blob.arrayBuffer();
  const pdfDoc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
  const fontReg = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const { rgb } = PDFLib;
  const pdfPages = pdfDoc.getPages();
  const marginW = 240;
  const pageNums = [...byPage.keys()].filter((p) => p <= pdfPages.length).sort((a, b) => a - b);

  for (let idx = 0; idx < pageNums.length; idx++) {
    const pNum = pageNums[idx];
    const page = pdfPages[pNum - 1];
    const { width: origW, height: origH } = page.getSize();
    page.setSize(origW + marginW, origH);

    // Subtle warm margin background panel on the right side of the original First Aid page
    page.drawRectangle({
      x: origW,
      y: 0,
      width: marginW,
      height: origH,
      color: rgb(0.995, 0.985, 0.94),
      borderColor: rgb(0.91, 0.84, 0.56),
      borderWidth: 0.75,
    });

    let cursorY = origH - 22;
    const xPad = origW + 10;
    const cardW = marginW - 20;
    const notes = byPage.get(pNum);

    page.drawText(sanitizePdfText(`USMLE Margin Notes (${notes.length})`), {
      x: xPad,
      y: cursorY,
      size: 9.5,
      font: fontBold,
      color: rgb(0.42, 0.16, 0.85),
    });
    cursorY -= 14;

    for (let nIdx = 0; nIdx < notes.length; nIdx++) {
      if (cursorY < 48) break;
      const n = notes[nIdx];
      const isAdd = n.kind === 'addendum';
      const badge = isAdd ? 'ADDED TO FIRST AID (NOT IN TEXT)' : `TESTED HERE #${nIdx + 1}`;
      const accent = isAdd ? rgb(0.02, 0.52, 0.36) : rgb(0.42, 0.16, 0.85);
      const cardBg = isAdd ? rgb(0.93, 0.99, 0.96) : rgb(1, 1, 0.98);

      const blocks = [];
      if (n.concept) blocks.push({ bold: true, color: rgb(0.18, 0.13, 0.36), lines: wrapPdfLines(n.concept, 38, 2) });
      if (n.answer) blocks.push({ bold: true, color: rgb(0.02, 0.44, 0.3), lines: wrapPdfLines(`Ans: ${n.answer}`, 40, 3) });
      if (n.phrase) blocks.push({ bold: false, color: rgb(0.32, 0.24, 0.02), lines: wrapPdfLines(`"${n.phrase}"`, 42, 4) });
      if (isAdd && (n.response || n.why)) blocks.push({ bold: false, color: rgb(0.08, 0.25, 0.2), lines: wrapPdfLines(n.response || n.why, 42, 5) });
      else if (n.why) blocks.push({ bold: false, color: rgb(0.3, 0.15, 0.58), lines: wrapPdfLines(n.why, 42, 3) });
      if (n.stem) blocks.push({ bold: false, color: rgb(0.24, 0.24, 0.3), lines: wrapPdfLines(`Q: ${n.stem}`, 44, 5) });

      const lineH = 9.5;
      const totalLines = blocks.reduce((acc, b) => acc + b.lines.length, 0);
      const cardH = Math.min(cursorY - 12, 22 + totalLines * lineH + blocks.length * 3);
      if (cardH < 34) break;

      page.drawRectangle({
        x: xPad,
        y: cursorY - cardH,
        width: cardW,
        height: cardH,
        color: cardBg,
        borderColor: accent,
        borderWidth: 0.75,
      });

      let ty = cursorY - 11;
      page.drawText(sanitizePdfText(badge), { x: xPad + 6, y: ty, size: 6.8, font: fontBold, color: accent });
      ty -= 11;

      for (const b of blocks) {
        for (const line of b.lines) {
          if (ty < cursorY - cardH + 5) break;
          page.drawText(line, { x: xPad + 6, y: ty, size: 7.4, font: b.bold ? fontBold : fontReg, color: b.color });
          ty -= lineH;
        }
        ty -= 2.5;
      }
      cursorY -= cardH + 8;
    }

    if (typeof onProgress === 'function') onProgress({ done: idx + 1, total: pageNums.length });
    if (idx % 8 === 7) await new Promise((r) => setTimeout(r, 0));
  }

  const outBytes = await pdfDoc.save();
  triggerBlobDownload(new Blob([outBytes], { type: 'application/pdf' }), `${safeBase} - Annotated.pdf`);
  return { mode: 'annotated-pdf', annotatedPages: pageNums.length };
}
