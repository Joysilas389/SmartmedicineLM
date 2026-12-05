/*
 * Test builder logic (no DOM, no storage): what state each question is in, which questions
 * match the learner's criteria, live counts for every filter chip, and the plan for a test:
 * how many come from the bank and how many are written new from the Library or the
 * built-in knowledge base.
 */

export const STATUS_FILTERS = [
  ['unused', 'Unused', 'Never answered'],
  ['incorrect', 'Incorrect', 'Last answer was wrong'],
  ['correct', 'Correct', 'Last answer was right'],
  ['omitted', 'Omitted', 'Submitted without an answer'],
  ['marked', 'Marked', 'Flagged for review'],
  ['starred', 'Starred', 'Your favourites'],
];
export const EXCLUDES = [
  ['starred', 'Leave out starred'],
  ['marked', 'Leave out marked'],
];
export const DIFFICULTIES = [
  ['easy', 'Easy'],
  ['medium', 'Medium'],
  ['hard', 'Hard'],
];
export const ORDERS = [
  ['random', 'Random'],
  ['weakest', 'Weakest first'],
  ['oldest', 'Least recently seen'],
];
export const TIMERS = [
  ['none', 'None'],
  ['up', 'Count up'],
  ['down', 'Countdown'],
];
export const SECONDS_PER_QUESTION = 90;
export const MAX_QUESTIONS = 40;

export const emptyCriteria = () => ({
  name: '',
  exam: null,
  mode: 'tutor',
  timer: 'none',
  theme: 'current',
  status: [],
  exclude: [],
  subjects: [],
  systems: [],
  difficulty: [],
  topic: '',
  count: 10,
  order: 'random',
  write: 'knowledge', // when the bank runs short: 'knowledge' | 'library' | 'none'
  docIds: [],
  sourceLocked: true,
  ids: '',
});

/** Per question: { last: 'correct'|'incorrect'|'omitted'|null, lastAt, marked, wrongRate }. */
export function questionStates(attempts, blocks = []) {
  const out = new Map();
  for (const a of attempts) {
    const s = out.get(a.questionId) || { last: null, lastAt: 0, tries: 0, wrong: 0, marked: false };
    if (!a.omitted) {
      s.tries++;
      if (!a.correct) s.wrong++;
    }
    if (a.at >= s.lastAt) {
      s.lastAt = a.at;
      s.last = a.omitted ? 'omitted' : a.correct ? 'correct' : 'incorrect';
    }
    out.set(a.questionId, s);
  }
  for (const b of blocks)
    for (const [id, ans] of Object.entries(b.answers || {})) {
      if (!ans) continue;
      const s = out.get(id) || { last: null, lastAt: 0, tries: 0, wrong: 0, marked: false };
      if (ans.marked) s.marked = true;
      // Omitted: the test ended with this question unanswered (kept out of attempts, so progress stays honest).
      const at = b.finishedAt || 0;
      if (b.status === 'done' && ans.submitted && !ans.chosen && at >= s.lastAt) {
        s.lastAt = at;
        s.last = 'omitted';
      }
      out.set(id, s);
    }
  return out;
}

const stateOf = (states, q) => states.get(q.id) || { last: null, lastAt: 0, tries: 0, wrong: 0, marked: false };

function hasStatus(st, q, key) {
  if (key === 'unused') return !st.tries;
  if (key === 'marked') return st.marked;
  if (key === 'starred') return Boolean(q.starred);
  return st.last === key;
}

/** Does a question pass every criterion except the one named in `skip` (for faceted counts)? */
function passes(q, st, c, skip) {
  const exam = c.exam || 'step1';
  if ((q.exam || 'step1') !== exam) return false;
  if (skip !== 'status' && c.status.length && !c.status.some((k) => hasStatus(st, q, k))) return false;
  if (c.exclude.includes('starred') && q.starred) return false;
  if (c.exclude.includes('marked') && st.marked) return false;
  if (skip !== 'subjects' && c.subjects.length && !c.subjects.includes(q.subject)) return false;
  if (skip !== 'systems' && c.systems.length && !c.systems.includes(q.system)) return false;
  if (skip !== 'difficulty' && c.difficulty.length && !c.difficulty.includes(q.difficulty || 'medium')) return false;
  if (c.topic) {
    const t = c.topic.toLowerCase();
    if (!`${q.concept || ''} ${q.stem || ''}`.toLowerCase().includes(t)) return false;
  }
  return true;
}

export function matching(questions, states, c) {
  return questions.filter((q) => passes(q, stateOf(states, q), c));
}

/** Live counts for each chip: how many questions it would match, given the other choices. */
export function facetCounts(questions, states, c) {
  const count = (facet, test) => questions.filter((q) => passes(q, stateOf(states, q), c, facet) && test(q, stateOf(states, q))).length;
  const tally = (facet, keys, test) => Object.fromEntries(keys.map((k) => [k, count(facet, (q, st) => test(q, st, k))]));
  return {
    status: tally('status', STATUS_FILTERS.map(([k]) => k), (q, st, k) => hasStatus(st, q, k)),
    subjects: (keys) => tally('subjects', keys, (q, _st, k) => q.subject === k),
    systems: (keys) => tally('systems', keys, (q, _st, k) => q.system === k),
    difficulty: tally('difficulty', DIFFICULTIES.map(([k]) => k), (q, _st, k) => (q.difficulty || 'medium') === k),
  };
}

/** Orders the matching questions. `rand` is injectable for tests. */
export function ordered(list, states, order, rand = Math.random) {
  const out = list.slice();
  if (order === 'weakest') {
    const score = (q) => {
      const s = stateOf(states, q);
      return (s.last === 'incorrect' ? 3 : s.last === 'omitted' ? 2 : 0) + (s.tries ? s.wrong / s.tries : 1);
    };
    return out.sort((a, b) => score(b) - score(a));
  }
  if (order === 'oldest') return out.sort((a, b) => stateOf(states, a).lastAt - stateOf(states, b).lastAt);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The plan for a test: bank questions first, then (if allowed) new ones written to fill the gap.
 * Returns { fromBank, toWrite, total, minutes, shortBy }.
 */
export function planTest(matchCount, c, { libraryReady = false } = {}) {
  const want = Math.max(1, Math.min(MAX_QUESTIONS, Number(c.count) || 10));
  const fromBank = Math.min(matchCount, want);
  const canWrite = c.write === 'knowledge' || (c.write === 'library' && libraryReady && c.docIds.length > 0);
  // Writing new questions only makes sense for unused questions (a new question has no history).
  const historyOnly = c.status.length > 0 && !c.status.includes('unused');
  const toWrite = canWrite && !historyOnly && !c.ids.trim() ? want - fromBank : 0;
  const total = fromBank + toWrite;
  return { fromBank, toWrite, total, shortBy: want - total, minutes: Math.ceil((total * SECONDS_PER_QUESTION) / 60) };
}

/** Question IDs pasted by the learner: full IDs or the short #code shown on each question. */
export function resolveIds(text, questions) {
  const tokens = String(text || '')
    .split(/[\s,;]+/)
    .map((t) => t.replace(/^#/, '').trim().toLowerCase())
    .filter(Boolean);
  const found = [];
  for (const t of tokens) {
    const q = questions.find((x) => x.id.toLowerCase() === t || shortId(x.id) === t);
    if (q && !found.includes(q.id)) found.push(q.id);
  }
  return found;
}

/** The short code shown on each question (last 6 characters of its ID). */
export const shortId = (id) => String(id).replace(/[^a-z0-9]/gi, '').slice(-6).toLowerCase();

/** A one-line description of the selection, used as the default test name's subtitle. */
export function describe(c, labels = {}) {
  const parts = [];
  if (c.subjects.length) parts.push(c.subjects.length <= 2 ? c.subjects.join(' & ') : `${c.subjects.length} subjects`);
  if (c.systems.length) parts.push(c.systems.length <= 2 ? c.systems.join(' & ') : `${c.systems.length} systems`);
  if (c.topic) parts.push(c.topic);
  if (c.status.length) parts.push(c.status.map((k) => labels[k] || k).join(' or ').toLowerCase());
  return parts.join(' · ') || 'All topics';
}
