/*
 * Retrieval: hybrid search over the learner's chunks, run in the browser.
 *   - lexical BM25 with light stemming and medical synonym expansion
 *   - semantic vector search (embeddings.js), when enabled and ready
 * fused with Reciprocal Rank Fusion. The interface (search(query, opts) → ranked chunks
 * with provenance) stays the same whichever signals are available.
 */
import { db } from './store.js';
import { repairAll, hasBrokenLetters } from './ligatures.js';
import { vectorSearch } from './embeddings.js';
import { distinctiveCoverage, isRelevant } from './retrieval-pure.js';

/** Reciprocal Rank Fusion: merges ranked id lists; items high in several lists win. */
export function rrf(lists, k = 60) {
  const score = new Map();
  for (const list of lists) list.forEach((id, rank) => score.set(id, (score.get(id) || 0) + 1 / (k + rank + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id, s]) => ({ id, score: s }));
}

const STOP = new Set(
  'a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my of on or our please should so tell than that the their them then there these they this to was we were what when where which while who why will with would you your about explain teach give show from zero absolute scratch review minute minutes quick test quiz know nothing understand simple simply like also more most very some any each other such only own same just now medicine medical'.split(' ')
);

// Small, high-value synonym groups (layperson ↔ clinical ↔ abbreviation).
const SYNONYMS = [
  ['kidney', 'renal', 'nephron', 'nephro'],
  ['heart', 'cardiac', 'cardio', 'myocardial'],
  ['liver', 'hepatic', 'hepato'],
  ['lung', 'pulmonary', 'respiratory'],
  ['brain', 'cerebral', 'neuro'],
  ['blood', 'hematologic', 'haematologic', 'serum', 'plasma'],
  ['potassium', 'k', 'hypokalemia', 'hyperkalemia', 'kalemia'],
  ['sodium', 'na', 'hyponatremia', 'hypernatremia', 'natremia'],
  ['calcium', 'ca', 'hypocalcemia', 'hypercalcemia'],
  ['aki', 'acute kidney injury'],
  ['ckd', 'chronic kidney disease'],
  ['gfr', 'glomerular filtration'],
  ['raas', 'renin', 'angiotensin', 'aldosterone'],
  ['mi', 'myocardial infarction', 'infarct'],
  ['htn', 'hypertension'],
  ['dm', 'diabetes', 'diabetic'],
  ['dka', 'ketoacidosis'],
  ['ecg', 'ekg', 'electrocardiogram'],
  ['pth', 'parathyroid'],
  ['adh', 'vasopressin', 'antidiuretic'],
  ['edema', 'oedema', 'swelling'],
  ['anemia', 'anaemia'],
  ['proteinuria', 'protein urine', 'albuminuria'],
];

function stem(w) {
  if (w.length <= 4) return w;
  return w
    .replace(/(ies)$/, 'y')
    .replace(/(sses)$/, 'ss')
    .replace(/([^s])s$/, '$1')
    .replace(/(ing|edly|ed)$/, '')
    .replace(/(ation|ations)$/, 'ate');
}

const GREEK = { α: ' alpha ', β: ' beta ', γ: ' gamma ', δ: ' delta ', ε: ' epsilon ', κ: ' kappa ', λ: ' lambda ', μ: ' mu ', σ: ' sigma ', τ: ' tau ', ω: ' omega ' };
export function tokenize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[αβγδεκλμστω]/g, (c) => GREEK[c])
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9+\- ]+/g, ' ')
    .split(/[\s\-]+/)
    .filter((w) => w && (w.length > 1 || /\d/.test(w)) && !STOP.has(w))
    .map(stem);
}

function expand(tokens) {
  const set = new Set(tokens);
  for (const group of SYNONYMS) {
    const stems = group.flatMap((g) => tokenize(g));
    if (stems.some((s) => set.has(s))) stems.forEach((s) => set.add(s));
  }
  return [...set];
}

/* ---------------- index ---------------- */
let index = null; // { docs: Map(chunkId -> {chunk, tf, len}), df: Map, avgLen, n, key }

export function invalidateIndex() {
  index = null;
  warmIndex();
}

/** True once the library's search index is built (searches then take milliseconds). */
export function indexReady() {
  return Boolean(index);
}

let warming = null;
/** Builds the index in the background, so the first question after opening the app is fast. */
export function warmIndex() {
  if (index || warming || typeof window === 'undefined') return warming;
  const run = () => (warming = buildIndex().catch(() => null).finally(() => (warming = null)));
  if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 800);
  return warming;
}

async function buildIndex() {
  const chunks = await db.all('chunks');
  const docs = new Map();
  const df = new Map();
  let total = 0;
  let k = 0;
  for (const c of chunks) {
    // Hand the phone back every few hundred passages so building a big book's index never freezes the screen.
    if (++k % 250 === 0) await new Promise((r) => setTimeout(r, 0));
    const toks = tokenize(`${c.section || ''} ${c.text}`);
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    docs.set(c.id, { chunk: c, tf, len: toks.length });
    total += toks.length;
  }
  index = { docs, df, n: docs.size, avgLen: total / Math.max(1, docs.size) };
  rememberPageOffsets(chunks).catch(() => {});
  return index;
}

/** Reads each book's printed page numbering once and keeps it on the document. */
async function rememberPageOffsets(chunks) {
  const { inferPageOffset } = await import('./page-labels.js');
  const { state } = await import('./state.js');
  const byDoc = new Map();
  for (const c of chunks) {
    if (!byDoc.has(c.docId)) byDoc.set(c.docId, new Map());
    const pages = byDoc.get(c.docId);
    pages.set(c.page, `${pages.get(c.page) || ''} ${c.text}`);
  }
  for (const [docId, pages] of byDoc) {
    const doc = state.documents?.find((d) => d.id === docId);
    if (!doc || doc.pageOffset !== undefined || doc.fileType !== 'pdf') continue;
    doc.pageOffset = inferPageOffset([...pages].map(([page, text]) => ({ page, text })));
    await db.put('documents', doc);
  }
}

/**
 * search(query, { docIds, k, pinned: {docId, page} }) → [{ chunk, score }]
 * `docIds` null/undefined = whole library.
 */
/**
 * Library search. With strict (the default for answering questions), a passage is kept only if
 * it contains enough of the question's distinctive terms or is a strong semantic match, so a
 * question the library does not cover returns nothing (and the answer can use the web instead)
 * rather than the least-bad passages.
 */
/**
 * Cleans pasted Qbank questions for Library retrieval:
 * - Strips Qbank UI chrome (`Submit answers`, `Select all that apply`, `QID15048...`, `Explanation`)
 *   and leading study-prompt wrappers (`Highlight clues and distractions...`).
 * - Separates glued option strings (`AAutoimmune...BGraft...`) so words tokenize cleanly.
 * - Returns both `full` (for BM25 scoring) and `stem` (question body before A–E options, so 4 wrong
 *   distractor choices never dilute distinctiveCoverage and hide the exact First Aid page).
 */
export function cleanSearchStem(raw = '') {
  let s = String(raw || '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00a0\u2000-\u200b\u202f]/g, ' ')
    .replace(/⇄/g, ' ')
    .replace(/\bQID\s*\d+[\s\S]*$/i, ' ')
    .replace(/\bSubmit answers\b[\s\S]*$/i, ' ')
    .replace(/\bSelect all that apply[^\n.]*\.?/gi, ' ')
    .replace(/^\s*(?:highlight\s+clues(?:\s+and\s+distract(?:ors|ions))?[^.!?\n]*[.!?\n]+|explain\s+(?:this|from)[^.!?\n]*[.!?\n]+)/i, ' ')
    .trim();

  // Separate glued Qbank answer choices like "AAutoimmune endocrinopathyBGraft versus host"
  s = s.replace(/(?<=[a-z.?])\s*([A-E])([A-Z][a-z]{2,})/g, '\n$1. $2');

  // Split stem vs A-E answer options block
  const optStart = s.search(/(?:\n|\?\s*)\s*\(?A[.)]\s+[A-Z]/);
  const stem = optStart > 40 ? s.slice(0, optStart).trim() : s;
  return { full: s.replace(/\s+/g, ' ').trim(), stem: stem.replace(/\s+/g, ' ').trim() };
}

export async function search(query, { docIds = null, k = 6, pinned = null, minScore = 1.2, strict = true, minCoverage = 0.3 } = {}) {
  const idx = index || (warming && (await warming)) || (await buildIndex());
  const allowed = docIds && docIds.length ? new Set(docIds) : null;
  // Clean Qbank boilerplate & separate glued options; for long vignettes, drop pure negative-history
  // filler sentences and compute coverage on the stem so 4 wrong MCQ options don't drown out the clue.
  const { full: cleanedFull, stem: cleanedStem } = cleanSearchStem(query);
  const dropNegatives = (txt) =>
    txt.split(/\s+/).length > 50
      ? txt
          .split(/(?<=[.!?])\s+/)
          .filter((sn) => !/\b(does not|do not|denies|no (history|known|significant)|negative|unremarkable|feels well|is otherwise healthy|non-?contributory)\b/i.test(sn))
          .join(' ')
      : txt;
  const clueStem = dropNegatives(cleanedStem);
  const clueFull = dropNegatives(cleanedFull);

  const SETTING = new Set([
    'volunteer', 'hospital', 'office', 'clinic', 'checkup', 'check', 'visit', 'come', 'comes', 'brought',
    'emergency', 'department', 'work', 'job', 'starting', 'start', 'prior', 'routine', 'examination',
    'physical', 'appointment', 'health', 'healthy', 'year', 'old', 'woman', 'man', 'boy', 'girl',
    'patient', 'patients', 'history', 'following', 'most', 'likely', 'responsible', 'finding', 'type',
    'types', 'cell', 'cells', 'researcher', 'researchers', 'experiment', 'experiments', 'novel',
    'develop', 'harvest', 'harvested', 'modify', 'modified', 'expand', 'expanded', 'infuse', 'infused',
    'treatment', 'therapy', 'potential', 'complication', 'complications', 'highlight', 'clue', 'clues',
    'distraction', 'distractions', 'distractor', 'distractors', 'explain', 'explanation', 'submit', 'answer', 'answers',
  ].map((w) => tokenize(w)[0]).filter(Boolean));

  const stemTokens = [...new Set(tokenize(clueStem))];
  const allTokens = [...new Set(tokenize(clueFull))];
  const base = stemTokens.length >= 14 ? stemTokens.filter((t) => !SETTING.has(t)) : stemTokens;
  const scoreBase = allTokens.length >= 18 ? allTokens.filter((t) => !SETTING.has(t)) : allTokens;
  // A pasted vignette has many narrative words no single page shares; judge pages on its distinctive
  // stem clues with a lower bar, while letting BM25 score matches from both stem and answer options.
  const longQuery = allTokens.length >= 18 || stemTokens.length >= 14;
  const effMin = longQuery ? Math.min(minCoverage, 0.14) : minCoverage;
  const topTerms = longQuery ? 12 : 8;
  const qTokens = expand(scoreBase.length ? scoreBase : allTokens);
  // synonyms count as the term they expand (a passage saying "renal" covers "kidney")
  const synonymsOf = new Map(base.map((t) => [t, new Set(expand([t]))]));
  const k1 = 1.4;
  const b = 0.72;
  const scored = [];

  for (const { chunk, tf, len } of idx.docs.values()) {
    if (allowed && !allowed.has(chunk.docId)) continue;
    let score = 0;
    let matched = 0;
    for (const q of qTokens) {
      const f = tf.get(q);
      if (!f) continue;
      matched++;
      const n = idx.df.get(q) || 0;
      const idf = Math.log(1 + (idx.n - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * len) / idx.avgLen)));
    }
    // Bonus when the section heading itself matches the question.
    if (chunk.section && matched) {
      const sec = new Set(tokenize(chunk.section));
      if (qTokens.some((q) => sec.has(q))) score *= 1.25;
    }
    if (score < minScore) continue;
    const coverage = distinctiveCoverage(base, (t) => [...synonymsOf.get(t)].some((x) => tf.has(x)), (t) => idx.df.get(t) || 0, idx.n, topTerms);
    // For long exam vignettes/MCQs, a page with strong high-IDF BM25 score + >=2 matched medical terms
    // (e.g. "CD19" + "hypogammaglobulinemia" or "chimeric antigen receptor") is genuinely relevant even
    // when the stem has lots of narrative/research prose.
    const strongEntityHit = longQuery && matched >= 2 && score >= 6.5;
    if (strict && !strongEntityHit && !isRelevant({ coverage }, { minCoverage: effMin })) continue;
    scored.push({ chunk, score, coverage });
  }

  scored.sort((a, b2) => b2.score - a.score);
  // For a vignette, pages that only share the setting or social history (tobacco, hospital) score far
  // below the page with the clinical clues: keep the pages close to the best one.
  if (longQuery && scored.length) {
    const best = scored[0].score;
    for (let i = scored.length - 1; i >= 0; i--) if (scored[i].score < best * 0.5) scored.splice(i, 1);
  }

  // Semantic signal: fuse the BM25 ranking with the vector ranking.
  let ranked = scored;
  // The on-device embedding model may still be loading: never let it hold up the answer.
  const semantic = await Promise.race([vectorSearch(query, { docIds, k: 40 }).catch(() => null), new Promise((r) => setTimeout(() => r(null), 1500))]);
  if (semantic?.length) {
    const byId = new Map(scored.map((r) => [r.chunk.id, r]));
    // in strict mode only strong semantic matches may add passages the keyword gate rejected
    const coverageOf = (id) => {
      const tf = idx.docs.get(id)?.tf;
      return tf ? distinctiveCoverage(base, (t) => [...synonymsOf.get(t)].some((x) => tf.has(x)), (t) => idx.df.get(t) || 0, idx.n, topTerms) : 0;
    };
    const sem = strict ? semantic.filter((r) => byId.has(r.id) || isRelevant({ semantic: r.score, coverage: coverageOf(r.id) }, { minCoverage: effMin })) : semantic;
    const fused = rrf([scored.slice(0, 40).map((r) => r.chunk.id), sem.map((r) => r.id)]);
    ranked = fused
      .map(({ id, score }) => (byId.get(id) ? { ...byId.get(id), score } : idx.docs.get(id) ? { chunk: idx.docs.get(id).chunk, score } : null))
      .filter((r) => r && (!allowed || allowed.has(r.chunk.docId)));
  }

  // Diversity: at most 2 chunks per page so one page doesn't crowd out the rest.
  const perPage = new Map();
  const results = [];
  for (const r of ranked) {
    const key = `${r.chunk.docId}:${r.chunk.page}`;
    if ((perPage.get(key) || 0) >= 2) continue;
    perPage.set(key, (perPage.get(key) || 0) + 1);
    results.push(r);
    if (results.length >= k) break;
  }

  // A page the learner explicitly pinned ("Ask about this page") always comes first.
  if (pinned) {
    const pageChunks = [...idx.docs.values()]
      .map((d) => d.chunk)
      .filter((c) => c.docId === pinned.docId && c.page === pinned.page)
      .sort((a, b2) => a.order - b2.order)
      .map((chunk) => ({ chunk, score: Infinity }));
    const ids = new Set(pageChunks.map((p) => p.chunk.id));
    return [...pageChunks, ...results.filter((r) => !ids.has(r.chunk.id))].slice(0, Math.max(k, pageChunks.length + 2));
  }
  return results;
}

export async function pageText(docId, page) {
  const chunks = (await db.byIndex('chunks', 'docId', docId)).filter((c) => c.page === page).sort((a, b) => a.order - b.order);
  const texts = chunks.map((c) => c.text);
  // Text synced from a device that has not repaired it yet: fix lost letters as it is shown.
  return (texts.some(hasBrokenLetters) ? repairAll(texts) : texts).join('\n\n');
}

/** Full-text search inside one document (viewer search box). */
export async function searchInDocument(docId, term, limit = 40) {
  const t = term.trim().toLowerCase();
  if (t.length < 2) return [];
  const chunks = (await db.byIndex('chunks', 'docId', docId)).sort((a, b) => a.page - b.page || a.order - b.order);
  const hits = [];
  // Spacing and line breaks in a PDF's text never block a match.
  const re = new RegExp(t.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'i');
  for (const c of chunks) {
    const m = re.exec(c.text);
    if (!m) continue;
    const i = m.index;
    const start = Math.max(0, i - 60);
    hits.push({ page: c.page, before: c.text.slice(start, i), match: m[0], after: c.text.slice(i + m[0].length, i + m[0].length + 80) });
    if (hits.length >= limit) break;
  }
  return hits;
}
