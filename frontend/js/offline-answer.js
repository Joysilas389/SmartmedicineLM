/*
 * Offline answers: when AI credits run out, the connection drops, or the learner chooses to save
 * credits, a question is answered from the learner's OWN material instead of failing:
 *   - the most relevant sentences from their uploaded documents (with page citations),
 *   - the most relevant paragraphs from lessons the AI already wrote for them,
 *   - what the knowledge map says about the concept (prerequisites, causes, treatment),
 *   - their related flashcards.
 * Nothing is generated, so nothing can be invented: every line comes from something they have.
 * (Training a private language model on the documents would cost GPU time and would still
 * hallucinate without telling you the page; retrieval is the reliable way to do this.)
 */

const STOP = new Set(
  'a an and are as at be been but by can do does did explain for from has have how i in into is it its me my of on or please tell that the their them then there these this to was what when where which who why will with you your about give show teach detail detailed management guideline guidelines'.split(' ')
);

export const termsOf = (q = '') =>
  [...new Set(String(q).toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)))];

/** Splits text into sentences without breaking on "e.g." or decimals. */
export function sentences(text = '') {
  return String(text)
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\uf000-\uf0ff]/g, ' ') // PDF bullet glyphs and control characters
    .replace(/\s+/g, ' ')
    .replace(/\b(e\.g|i\.e|vs|approx|et al|fig|no)\./gi, '$1§')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9(])/)
    .map((s) => s.replace(/§/g, '.').replace(/^[A-D✓√]\s+(?=[A-Z])/, '').trim()) // drop a leading evidence-grade letter
    .filter((s) => s.length > 25 && s.split(' ').length >= 8); // titles and fragments are not sentences
}

// Guideline language: recommendations are what a learner asking "what does it say" needs.
const RECOMMEND = /\b(should|recommended|recommend|is not recommended|offered|offer|advised|informed|must|consider|indicated|contraindicat\w*)\b/i;
// Front matter, methods and reference lists: never useful as an answer.
const BOILERPLATE = /(https?:\/\/|www\.|\bet al\b|MeSH|search terms|were searched|Green-top Guideline No|Evidence\s*level|Downloaded from|Terms and Conditions|Creative Commons|doi:|DOI|Please cite|Appendix|guideline was (developed|produced)|peer reviewed|conflicts? of interest|Cochrane Library|ISBN|©|ª|Guidelines Committee)/i;

/** How informative each term is across the candidate sentences (rare words count more). */
export function termWeights(pool, terms) {
  const n = Math.max(1, pool.length);
  const w = {};
  for (const term of terms) {
    const df = pool.filter((s) => s.toLowerCase().includes(term)).length;
    w[term] = df ? Math.log(1 + n / df) : 0;
  }
  return w;
}

export function scoreSentence(s, terms, weights = null) {
  if (BOILERPLATE.test(s)) return 0;
  if (/\?\s*$/.test(s)) return 0; // a question (heading or paper title) is not an answer
  const t = s.toLowerCase();
  let score = 0;
  let hits = 0;
  for (const term of terms)
    if (t.includes(term)) {
      hits++;
      score += weights ? weights[term] : term.length > 6 ? 1.5 : 1;
    }
  if (!hits) return 0;
  if (RECOMMEND.test(s)) score += 1.2;
  if (s.length > 420) score *= 0.7; // run-on extraction artefacts read badly
  return score;
}

/** Best `n` sentences of a passage, kept in their original order so they still read naturally. */
export function bestSentences(text, terms, n = 3, weights = null) {
  const list = sentences(text).map((s, i) => ({ s, i, score: scoreSentence(s, terms, weights) }));
  return list
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s);
}

/**
 * Picks the best sentences across ALL passages (at most `perPassage` from any one), then groups
 * them by passage in page order. Returns [{ tag, page, sentences }].
 */
export function selectAcross(passages, terms, total = 8, perPassage = 3) {
  const pool = [];
  // A reference list (journal citations) never answers a question.
  const isReferences = (t) => (t.match(/\b(19|20)\d{2};\s?\d+|\bet al\b/g) || []).length >= 2;
  passages.forEach((p, pi) => {
    if (!isReferences(p.text)) sentences(p.text).forEach((s, si) => pool.push({ p, pi, si, s }));
  });
  const weights = termWeights(pool.map((x) => x.s), terms);
  const ranked = pool.map((x) => ({ ...x, score: scoreSentence(x.s, terms, weights) })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  const picked = [];
  const count = new Map();
  const seen = new Set();
  for (const x of ranked) {
    if (picked.length >= total) break;
    const key = x.s.toLowerCase().replace(/\W+/g, ' ').slice(0, 80);
    if (seen.has(key) || (count.get(x.pi) || 0) >= perPassage) continue;
    seen.add(key);
    count.set(x.pi, (count.get(x.pi) || 0) + 1);
    picked.push(x);
  }
  const groups = new Map();
  for (const x of picked.sort((a, b) => (a.p.page ?? 0) - (b.p.page ?? 0) || a.pi - b.pi || a.si - b.si)) {
    if (!groups.has(x.p.tag)) groups.set(x.p.tag, { tag: x.p.tag, page: x.p.page, sentences: [] });
    groups.get(x.p.tag).sentences.push(x.s);
  }
  return [...groups.values()];
}

/** Plain paragraphs of an earlier lesson (code blocks, diagrams and markup removed). */
export function lessonParagraphs(markdown = '') {
  return String(markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[\[SM:[A-Z]+\]\]/g, '')
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .replace(/^>\s?\[![A-Z]+\]\s*/gm, '')
        .replace(/^\s*>\s?/gm, '')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/\*\*|__|`/g, '')
        .replace(/\[(S\d+)\]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((p) => p.length > 60 && !/^\|/.test(p));
}

/**
 * Assembles the answer (pure).
 *   input: { question, reason, passages: [{tag, docName, page, text}], lessons: [{chatId, title, text}],
 *            concept: {name, system, prereqs:[names], relations:[{type, target}], mastery}, cards: [{q, a}] }
 * Returns { markdown, usedTags, empty }.
 */
export function buildOfflineAnswer(input) {
  const terms = termsOf(input.question);
  const parts = [];
  const usedTags = [];
  parts.push(
    `> [!NOTE]\n> **Offline answer.** ${input.reason} This answer is put together from your own material: your documents, earlier lessons and flashcards. Nothing in it is newly written by AI, so nothing is made up, but it cannot explain beyond what you already have.`
  );

  const docLines = [];
  for (const g of selectAcross(input.passages || [], terms, 8, 3)) {
    usedTags.push(g.tag);
    docLines.push(`- ${g.sentences.join(' ')} [${g.tag}]`);
  }
  if (docLines.length) parts.push(`## What your documents say\n${docLines.join('\n')}`);

  const lessonLines = [];
  const seenChats = new Set();
  const scored = [];
  for (const l of input.lessons || []) for (const para of lessonParagraphs(l.text)) scored.push({ l, para, score: scoreSentence(para, terms) });
  for (const x of scored.filter((x) => x.score >= Math.min(2, terms.length)).sort((a, b) => b.score - a.score)) {
    if (seenChats.has(x.l.chatId) || lessonLines.length >= 3) continue;
    seenChats.add(x.l.chatId);
    const excerpt = x.para.length > 600 ? `${x.para.slice(0, 597).replace(/\s+\S*$/, '')}…` : x.para;
    lessonLines.push(`- ${excerpt} *(from your lesson [${x.l.title.replace(/[[\]]/g, '')}](#/chat/${x.l.chatId}))*`);
  }
  if (lessonLines.length) parts.push(`## From your earlier lessons\n${lessonLines.join('\n')}`);

  const c = input.concept;
  if (c) {
    const label = { causes: 'Causes', caused_by: 'Caused by', presents_with: 'Presents with', diagnosed_by: 'Diagnosed by', treated_by: 'Treated by', differential_of: 'Differential', associated_with: 'Associated with' };
    const rel = {};
    for (const r of c.relations || []) if (label[r.type]) (rel[r.type] ||= []).push(r.target);
    const lines = [`**${c.name}** (${c.system})${c.mastery != null ? ` · your mastery ${Math.round(c.mastery * 100)}%` : ''}`];
    if (c.prereqs?.length) lines.push(`- **Understand first:** ${c.prereqs.join(', ')}`);
    for (const [k, v] of Object.entries(rel)) lines.push(`- **${label[k]}:** ${v.join('; ')}`);
    if (lines.length > 1) parts.push(`## On your knowledge map\n${lines.join('\n')}`);
  }

  if (input.cards?.length) parts.push(`## Your related flashcards\n${input.cards.slice(0, 4).map((x) => `- **${x.q}** ${x.a}`).join('\n')}`);

  const empty = !docLines.length && !lessonLines.length && !(input.cards?.length) && !(c && (c.prereqs?.length || c.relations?.length));
  if (empty)
    parts.push(`Nothing in your library, earlier lessons or flashcards matches this question yet. Upload a document that covers it (Library → Add), or ask again once AI answers are available.`);
  parts.push(`*When AI answers are available again, ask the same question for a full explanation, or tap **Explain differently** under this answer.*`);
  return { markdown: parts.join('\n\n'), usedTags, empty };
}
