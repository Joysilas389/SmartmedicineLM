/*
 * Seamless "Continue": the rest of a cut-off answer is appended to the same message.
 * Pure helpers (tested in node).
 */

const MARKS = /\n*\[\[SM:(TRUNCATED|EMPTY|REFUSED)\]\]\s*/g;
const LEGACY_NOTE = /\n*> \[!NOTE\]\n> This answer reached the length limit\.[^\n]*\s*$/;

/**
 * What the model continues from. If the cut happened inside a fenced block (an illustration,
 * a chain, flashcards), that half block cannot be finished reliably, so the answer is cut back
 * to just before it and the model writes the block again in full.
 */
export function continuationBase(content = '') {
  let base = String(content).replace(LEGACY_NOTE, '').replace(MARKS, '').replace(/\s+$/, '');
  const fences = [...base.matchAll(/^ {0,3}```([\w-]*)/gm)];
  let openLang = null;
  if (fences.length % 2 === 1) {
    const open = fences[fences.length - 1];
    openLang = open[1] || 'code';
    base = base.slice(0, open.index).replace(/\s+$/, '');
  }
  return { base, openLang };
}

/**
 * Joins the continuation onto the base. Models sometimes restart the last sentence or
 * paragraph; the longest repeated stretch (the end of base that the continuation starts with)
 * is dropped, so nothing appears twice.
 */
export function stitch(base = '', cont = '') {
  if (!cont) return base;
  let rest = cont;
  const trimmed = cont.replace(/^\s+/, '');
  const from = Math.max(0, base.length - 3000);
  for (let start = from; start <= base.length - 12; start++) {
    const tail = base.slice(start);
    if (trimmed.startsWith(tail)) {
      rest = trimmed.slice(tail.length);
      break;
    }
    // the repeat may differ only in leading whitespace of the tail
    const t2 = tail.replace(/^\s+/, '');
    if (t2.length >= 12 && trimmed.startsWith(t2)) {
      rest = trimmed.slice(t2.length);
      break;
    }
  }
  if (!base) return rest.replace(/^\s+/, '');
  // a dangling heading at the end of base must be followed by a paragraph break before body text
  if (/(?:^|\n) {0,3}#{1,6}\s+[^\n]+$/.test(base) && !/^\n/.test(rest)) return `${base}\n\n${rest.replace(/^\s+/, '')}`;
  // a new block or heading starts on its own paragraph; a word or sentence just carries on
  if (/^\s*(```|#{1,6}\s|>\s|\|)/.test(rest) && !/\n\n$/.test(base)) return `${base.replace(/\s+$/, '')}\n\n${rest.replace(/^\s+/, '')}`;
  if (/^\s*[-*]\s|^\s*\d+[.)]\s/.test(rest) && !/\n$/.test(base)) return `${base}\n${rest.replace(/^\s+/, '')}`;
  return base + rest;
}
