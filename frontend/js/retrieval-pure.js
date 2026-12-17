/*
 * Relevance gate for library retrieval (pure, tested in node).
 *
 * BM25 rewards any shared word, so a long pasted vignette weakly matches almost every passage.
 * A passage counts as relevant only if it contains a good share of the question's DISTINCTIVE
 * terms: the rarest words in the question (highest inverse document frequency), where a word
 * the library never uses is the most distinctive of all ("aspergillosis" in a cardiology-only
 * library means the library cannot answer).
 */

/** idf with the same smoothing as the BM25 scorer; a term absent from the library gets the maximum. */
export const idfOf = (n, df) => Math.log(1 + (n - (df || 0) + 0.5) / ((df || 0) + 0.5));

/**
 * Share (0–1) of the question's distinctive weight that a passage contains.
 *   terms: distinct question tokens (no synonym expansion)
 *   has(term): does the passage contain it (synonyms allowed)
 *   df(term): in how many passages the term appears;  n: number of passages
 *   top: how many of the rarest question terms define "distinctive"
 */
export function distinctiveCoverage(terms, has, df, n, top = 8) {
  top = terms.length > 40 ? 14 : top; // a long vignette has more clues worth weighing
  // A word the library never uses ("volunteer", "checkup") cannot be matched and says nothing about
  // which page fits; only words that occur somewhere in the library count toward coverage.
  const ranked = [...new Set(terms)].filter((t) => df(t) > 0).map((t) => ({ t, w: idfOf(n, df(t)) })).sort((a, b) => b.w - a.w).slice(0, top);
  const total = ranked.reduce((s, x) => s + x.w, 0);
  if (!total) return 0;
  return ranked.reduce((s, x) => s + (has(x.t) ? x.w : 0), 0) / total;
}

/**
 * The gate: enough distinctive coverage, or a strong semantic match that also shares at least one
 * of the question's distinctive terms. The small in-browser embedding model does not know many
 * abbreviations ("DKA"), so on its own it rates any medical-sounding page as "close"; only a
 * near-paraphrase (veryStrongSemantic) may count without a shared term.
 */
export const isRelevant = (
  { coverage = 0, semantic = 0 },
  { minCoverage = 0.3, strongSemantic = 0.5, veryStrongSemantic = 0.7 } = {},
) => coverage >= minCoverage || (semantic >= strongSemantic && coverage > 0) || semantic >= veryStrongSemantic;
