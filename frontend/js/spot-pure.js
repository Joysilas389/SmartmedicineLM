/*
 * Spot the error, pure helpers: sentence splitting, matching the model's planted errors to
 * sentences, and marking the learner's flags. Tested in node.
 */

// Abbreviations that end with a full stop but do not end a sentence.
const ABBREV = /\b(e\.g|i\.e|vs|etc|approx|Dr|Mr|Mrs|Ms|St|No|Fig|cf|al|spp|sp)\.$/i;

/** Splits prose into sentences, keeping abbreviations and decimals (0.5 mg) intact. */
export function splitSentences(text = '') {
  const out = [];
  const re = /[^.!?]+(?:[.!?]+["')\]]*|$)/g;
  let buf = '';
  for (const m of String(text).matchAll(re)) {
    buf += m[0];
    const t = buf.trim();
    if (!t) continue;
    const next = text.slice(m.index + m[0].length);
    // keep going if this "sentence" ends in an abbreviation, or the next char continues a number
    // a lone lower-case letter before the stop is part of an abbreviation (the e. of e.g.)
    if (ABBREV.test(t) || /\b[a-z]\.$/.test(t) || (/\d\.$/.test(t) && /^\d/.test(next))) continue;
    out.push(t);
    buf = '';
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2));

/** Parses the ```errors block: [{ wrong, correct, why, kind }] (tolerant of fences and junk). */
export function parseErrors(src = '') {
  const t = String(src).replace(/```(?:json|errors)?/gi, '');
  const a = t.indexOf('[');
  const b = t.lastIndexOf(']');
  if (a < 0 || b < a) return [];
  try {
    const list = JSON.parse(t.slice(a, b + 1));
    return (Array.isArray(list) ? list : [])
      .filter((e) => e && typeof e.wrong === 'string' && typeof e.correct === 'string')
      .map((e) => ({ wrong: e.wrong.trim(), correct: e.correct.trim(), why: String(e.why || '').trim(), kind: String(e.kind || '').trim() }))
      .slice(0, 8);
  } catch {
    return [];
  }
}

/**
 * For each planted error, the index of the sentence it lives in (or -1): an exact (normalised)
 * containment first, else the sentence sharing the most words (at least 60% of the error's words).
 */
export function matchErrors(sentences, errors) {
  const used = new Set();
  return errors.map((e) => {
    const n = norm(e.wrong);
    let idx = sentences.findIndex((s, i) => !used.has(i) && (norm(s).includes(n) || (n.length > 20 && n.includes(norm(s)))));
    if (idx < 0) {
      const w = words(e.wrong);
      let best = -1;
      let bestScore = 0;
      sentences.forEach((s, i) => {
        if (used.has(i)) return;
        const sw = words(s);
        let hit = 0;
        for (const x of w) if (sw.has(x)) hit++;
        const score = w.size ? hit / w.size : 0;
        if (score > bestScore) {
          bestScore = score;
          best = i;
        }
      });
      idx = bestScore >= 0.6 ? best : -1;
    }
    if (idx >= 0) used.add(idx);
    return idx;
  });
}

/** Marks an attempt: flags is a Set of sentence indices; errorAt the result of matchErrors. */
export function gradeSpot(flags, errorAt) {
  const errorSet = new Set(errorAt.filter((i) => i >= 0));
  const found = [...errorSet].filter((i) => flags.has(i));
  const missed = [...errorSet].filter((i) => !flags.has(i));
  const falseFlags = [...flags].filter((i) => !errorSet.has(i));
  return { found, missed, falseFlags, total: errorSet.size };
}
