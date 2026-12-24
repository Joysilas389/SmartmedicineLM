/**
 * Web evidence. When the learner's library has nothing relevant (or they ask for web
 * references alongside it), a provider that supports web search may search a fixed set of
 * reputable, evidence-based medical sites and cite them.
 *
 *   webMode: off | fallback (default: only when the library has nothing relevant) | always
 */
export const WEB_MODES = ['off', 'fallback', 'always'];

/** Reputable sources: government health agencies, guideline bodies, the NCBI Bookshelf
 * (StatPearls), Cochrane, major journals, and specialty societies. Override with WEB_SEARCH_DOMAINS. */
export const REPUTABLE_DOMAINS = [
  'ncbi.nlm.nih.gov',
  'nih.gov',
  'medlineplus.gov',
  'cdc.gov',
  'who.int',
  'fda.gov',
  'uspreventiveservicestaskforce.org',
  'nice.org.uk',
  'cochranelibrary.com',
  'nejm.org',
  'thelancet.com',
  'jamanetwork.com',
  'bmj.com',
  'ahajournals.org',
  'acc.org',
  'idsociety.org',
  'aafp.org',
  'acog.org',
  'publications.aap.org',
  'diabetesjournals.org',
  'kdigo.org',
  'ginasthma.org',
  'goldcopd.org',
  'cancer.gov',
  'merckmanuals.com',
  'usmle.org',
  'rheumatology.org',
  'eular.org',
  'hematology.org',
  'neurology.org',
  'gastro.org',
  'thoracic.org',
  'psychiatry.org',
  'endocrine.org',
  'asco.org',
];

export function domainsFrom(env = {}) {
  const custom = String(env.WEB_SEARCH_DOMAINS || '')
    .split(',')
    .map((d) => d.trim().replace(/^https?:\/\//, '').replace(/\/+$/, ''))
    .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}(\/[\w./-]*)?$/i.test(d));
  return custom.length ? custom.slice(0, 40) : REPUTABLE_DOMAINS;
}

const FAST_FOUNDATIONAL_MODES = new Set(['learn', 'reexplain', 'compare', 'case', 'vignette', 'explainback', 'review']);
const VOLATILE_CLINICAL_RE =
  /\b(guideline|guidelines|latest|current|recent|update|updated|2024|2025|2026|2027|protocol|who|nice|acc|aha|esc|cdc|uspstf|fda|stg|ghana stg|dose|dosing|regimen|first[- ]line (drug|therapy|agent))\b/i;

/** Should this turn use the web? Never when source-locked to the library, never for continuations. */
export function wantsWeb(controls = {}, knowledgeMode = 'hybrid', sources = [], mode = '', queryText = '') {
  const webMode = WEB_MODES.includes(controls.webMode) ? controls.webMode : 'fallback';
  if (webMode === 'off' || knowledgeMode === 'library' || mode === 'continue' || mode === 'image_quiz') return false;
  if (webMode === 'always') return true;
  if (mode === 'recall' || mode === 'spoterror') return false;
  // Foundational concept teaching ("from absolute zero", case breakdowns, comparisons, reviews)
  // answers much faster and avoids web_search pause_turn stalls unless current guidelines/dosing are asked.
  // Nothing in the learner's books: always look at reputable web sources rather than answer from memory.
  if (!sources.length) return true;
  if (FAST_FOUNDATIONAL_MODES.has(mode) && !VOLATILE_CLINICAL_RE.test(String(queryText || ''))) return false;
  return false;
}

/** Added to the system prompt only when the provider can actually search. */
export function webInstructions(hasLibrarySources) {
  return `WEB EVIDENCE: you have a web_search tool restricted to reputable medical sources (guideline bodies, government health agencies, the NCBI Bookshelf and StatPearls, Cochrane, major journals, specialty societies).
- ${hasLibrarySources ? 'The learner\'s library passages above stay the primary source and keep their [S#] tags; use the web to check them, add what they lack, and flag any conflict or outdated recommendation.' : 'The learner\'s library has nothing relevant to this question, so ground the answer in what you find on the web. Say so once, briefly and warmly, at the start (for example "This is not covered in your library, so I have used reputable online sources."), then teach as usual.'}
- ${hasLibrarySources ? 'Search 1–2 times' : 'You MUST run web_search at least once BEFORE writing the answer (never answer this one from memory alone), then search once more if needed'} with precise clinical queries (prefer StatPearls/NCBI Bookshelf, the current guideline or a review). Every key fact the answer rests on (the decisive mechanism, the answer itself, any number, drug or recommendation) must come from a source you found, so it carries a citation. Base specific claims, numbers, drug choices and recommendations on what you found; do not stretch a source beyond what it says.
- Citations to web results are attached automatically: do not write [W#] tags, URLs or a reference list yourself.
- Teach in your own plain words. Never copy a source's sentences or its research phrasing (animal studies, "in aged mice", study jargon) into the lesson; turn what you found into the simple, step-by-step explanation the format asks for, and keep each cited sentence short and beginner-readable.
- Keep the teaching format exactly as instructed; the search is evidence for the lesson, not a replacement for it.`;
}
