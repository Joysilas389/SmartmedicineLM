/*
 * Mistake fingerprint: how a learner gets questions wrong, not just which topics. Built from
 * their own attempts: the reason given in "What went wrong?" (or the app's suggestion when
 * they skipped it), the time taken and the confidence they reported. No DOM, no storage.
 */
const DAY = 86400000;

export const PATTERNS = {
  lookalike: { label: 'Mixing up look-alikes', types: ['differential_confusion'], fix: 'pairs', fixLabel: 'Drill look-alike pairs', advice: 'Similar conditions get mixed up. Compare them side by side and learn the one clue that separates each pair.' },
  trap: { label: 'Pulled by tempting options', types: ['distractor_trap'], fix: 'mistakes', fixLabel: 'Redo my mistakes', advice: 'Decide your answer from the stem before you read the options, then check it against them.' },
  mechanism: { label: 'Knowing facts, not the mechanism', types: ['mechanism_gap'], fix: 'learn', fixLabel: 'Learn the mechanism', advice: 'Ask "why" until you reach first principles, then redraw the causal chain from memory.' },
  facts: { label: 'Fact gaps or forgetting', types: ['knowledge_gap', 'recall_failure'], fix: 'cards', fixLabel: 'Review fading flashcards', advice: 'Learn it once properly, then let spaced repetition keep it. A few minutes a day beats a long session a week.' },
  pattern: { label: 'Missing the pattern in the vignette', types: ['recognition_failure'], fix: 'mistakes', fixLabel: 'Redo my mistakes', advice: 'You know it but miss it in a case. After each question, read "Clues decoded" and name the decisive clue yourself.' },
  slips: { label: 'Misreading clues and small slips', types: ['misread_clue', 'calculation_error'], fix: 'nudge', fixLabel: 'Turn on slow-down nudges', advice: 'Read the last line first, then the stem, and underline age, timing and key labs. Write formulas out.' },
  rushing: { label: 'Answering too fast', types: [], fix: 'nudge', fixLabel: 'Turn on slow-down nudges', advice: 'Your misses often come much faster than your right answers. A few extra seconds on the stem pays off.' },
};
const TYPE_TO_PATTERN = Object.fromEntries(Object.entries(PATTERNS).flatMap(([k, p]) => p.types.map((t) => [t, k])));

const median = (xs) => {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Seconds below which an answer counts as rushed for this learner (null until there is enough data). */
export function rushThreshold(attempts) {
  const right = attempts.filter((a) => a.correct && a.seconds > 0).map((a) => a.seconds);
  if (right.length < 5) return null;
  return Math.max(10, Math.round(median(right) * 0.45));
}

function shares(misses, rush) {
  const counts = Object.fromEntries(Object.keys(PATTERNS).map((k) => [k, 0]));
  let classified = 0;
  for (const a of misses) {
    const key = TYPE_TO_PATTERN[a.errorType || a.suggestedError];
    if (key) {
      counts[key]++;
      classified++;
    }
    if (rush && a.seconds > 0 && a.seconds < rush) counts.rushing++;
  }
  return { counts, classified };
}

export function fingerprint(attempts, { now = Date.now(), days = 90 } = {}) {
  const recent = attempts.filter((a) => a.at >= now - days * DAY);
  const misses = recent.filter((a) => !a.correct && a.chosen);
  const rush = rushThreshold(recent);
  const { counts, classified } = shares(misses, rush);
  // Reasons share the classified misses (they add up to 100%); rushing is about timing and can
  // overlap any reason, so it is reported on its own.
  const base = Math.max(1, classified);
  const rows = Object.entries(counts)
    .filter(([key]) => key !== 'rushing')
    .map(([key, count]) => ({ key, count, pct: Math.round((count / base) * 100) }))
    .filter((r) => r.count)
    .sort((a, b) => b.count - a.count);
  const rushed = counts.rushing;
  // the month just gone against the month before it, for the biggest pattern
  let trend = null;
  const top = rows[0]?.key;
  if (top) {
    const win = (from, to) => {
      const m = attempts.filter((a) => !a.correct && a.chosen && a.at >= from && a.at < to);
      const sh = shares(m, rush);
      if (sh.classified < 5) return null;
      return Math.round((sh.counts[top] / sh.classified) * 100);
    };
    const after = win(now - 30 * DAY, now + 1);
    const before = win(now - 60 * DAY, now - 30 * DAY);
    if (after != null && before != null && after !== before) trend = { key: top, before, after };
  }
  return {
    misses: misses.length,
    classified,
    unclassified: misses.filter((a) => !a.errorType && !a.suggestedError).length,
    rows,
    top,
    trend,
    rush,
    rushed,
    rushedPct: misses.length ? Math.round((rushed / misses.length) * 100) : 0,
    overconfident: misses.filter((a) => a.confidence === 'sure').length,
  };
}
