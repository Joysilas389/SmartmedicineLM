/*
 * "Study these pages in your book": after an answer that used the learner's library, the pages it
 * drew on are listed (book, page, section) with the passage and the vignette's key words
 * highlighted. Tapping a page opens it in the reader with that passage found. Pure functions here.
 */
const STOP = new Set(
  'the and with from that this which what most likely following patient year years old man woman presents history shows these those there their after before into over under about would could should because given best next step first many most more less than then when where while being been have were your into also only very some such each other both further likely shows found reveals'.split(' ')
);

/** Key words of a question or vignette (clinical terms, labs, drugs), most distinctive first. */
export function keyTerms(text = '', max = 12) {
  const counts = new Map();
  for (const w of String(text).toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) || []) {
    if (STOP.has(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[0].length - a[0].length || b[1] - a[1])
    .slice(0, max)
    .map(([w]) => w);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Snippet HTML with the terms it contains marked. */
export function highlight(snippet = '', terms = []) {
  const safe = esc(snippet);
  const hits = terms.filter((t) => t.length >= 4).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!hits.length) return safe;
  return safe.replace(new RegExp(`\\b(${hits.join('|')})\\w*`, 'gi'), '<mark>$&</mark>');
}

/**
 * Distinct pages to study, in the order the answer relied on them (cited first), at most `max`.
 * Each: { docId, docName, page, section, html, find } — `find` is the passage phrase the reader searches for.
 */
export function studyPages(sources = [], question = '', max = 4) {
  const terms = keyTerms(question);
  const seen = new Set();
  const out = [];
  for (const s of sources) {
    if (!s?.docId || !s.page) continue;
    const key = `${s.docId}:${s.page}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const snippet = String(s.snippet || s.text || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    const hitTerm = terms.find((t) => snippet.toLowerCase().includes(t));
    out.push({ docId: s.docId, docName: s.docName || 'Document', page: s.page, label: s.label || s.page, section: s.section || '', html: highlight(snippet, terms), why: s.why || '', find: s.concept ? snippet.split(' ').slice(0, 5).join(' ') : hitTerm || snippet.split(' ').slice(0, 4).join(' ') });
    if (out.length >= max) break;
  }
  return out;
}
