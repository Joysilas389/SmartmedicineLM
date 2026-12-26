import { studyChanged } from './study-sync.js';
/*
 * Recall questions: questions the learner already solved come back at growing intervals as a
 * Synapse Pulse card they answer again. Right → a thumbs-up and the next, longer interval.
 * Wrong → encouragement, the solution, and the scenario in which their pick WOULD have been right;
 * the question then returns soon. Pure helpers (no DOM, no storage) except readQuiz/writeQuiz.
 */

const MIN = 60_000;
const DAY = 86_400_000;
/** Intervals after each successful recall: same session, then 1, 3, 7, 16, 35, 90 days. */
export const STEPS = [20 * MIN, 1 * DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY, 90 * DAY];
const AGAIN_AFTER_MISS = 10 * MIN;
const KEY = 'sm.recallq.v1';

const strip = (s = '') =>
  String(s)
    .replace(/==(?:[a-z]+\s*:\s*)?([^=|]+?)(?:\s*\|[^=]*)?==/gi, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\[(?:S|W)\d+\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** The part of a pasted question before its answer options. */
export function stemOf(text = '') {
  const t = String(text).replace(/\r/g, '');
  const q = t.lastIndexOf('?');
  if (q > 40) return strip(t.slice(0, q + 1));
  const opt = t.search(/(?:^|\n)\s*\(?A[.)]\s/);
  return strip(opt > 40 ? t.slice(0, opt) : t);
}

const section = (md, title) => {
  const m = new RegExp(`^#{2,4}\\s*${title}[^\\n]*\\n`, 'im').exec(String(md));
  if (!m) return '';
  const rest = String(md).slice(m.index + m[0].length);
  const end = rest.search(/^#{2,4}\s/m);
  return end < 0 ? rest : rest.slice(0, end);
};

/**
 * Reads a solved exam question from the learner's message and the lesson that answered it.
 * Options come from the lesson's answer callout and its "Why not the other options" bullets,
 * so pasted options with no spacing ("AB lymphocytesBMonocytes…") never matter.
 * → { stem, options: [{ id, text, correct, why, flip }], answer: { id, text, why } } or null.
 */
export function parseSolvedQuestion(userText = '', lessonText = '') {
  const md = String(lessonText);
  const call = md.match(/\[!ANSWER\][^\n]*\n((?:>.*\n?)+)/i);
  if (!call) return null;
  const body = call[1].replace(/^>\s?/gm, '');
  const a = body.match(/\*\*\s*\(?([A-H])[.):]\s*([^*\n]+?)\s*\*\*\s*(?:[—–-]\s*)?([^\n]*)/);
  if (!a) return null;
  const answer = { id: a[1].toUpperCase(), text: strip(a[2]).replace(/[.:;,]$/, ''), why: strip(a[3]) };

  const wrong = [];
  for (const line of section(md, 'Why not the other options').split('\n')) {
    const m = line.match(/^\s*[-*]\s+\*\*\s*(?:\(?([A-H])[.):]\s*)?([^*]+?)\s*:?\s*\*\*\s*:?\s*(.+)$/);
    if (!m) continue;
    const why = strip(m[3]);
    const flipM = why.match(/(?:it\s+)?would\s+be\s+(?:the\s+)?(?:right\s+|correct\s+)?answer\s+if\s+([^.]+)/i);
    wrong.push({
      id: m[1] ? m[1].toUpperCase() : '',
      text: strip(m[2]).replace(/[.:;,]$/, ''),
      why: flipM ? why.slice(0, flipM.index).replace(/[;,\s]+$/, '').trim() : why,
      flip: flipM ? strip(flipM[1]) : '',
    });
  }
  const others = wrong.filter((w) => w.text && w.text.toLowerCase() !== answer.text.toLowerCase() && w.id !== answer.id);
  if (others.length < 2) return null;
  const stem = stemOf(userText);
  if (stem.split(/\s+/).length < 12) return null;

  let options = [{ id: answer.id, text: answer.text, correct: true, why: answer.why, flip: '' }, ...others.map((w) => ({ ...w, correct: false }))];
  if (options.every((o) => o.id)) options.sort((x, y) => x.id.localeCompare(y.id));
  // Letters the lesson did not give are filled in order, skipping the ones in use.
  const used = new Set(options.map((o) => o.id).filter(Boolean));
  const free = 'ABCDEFGH'.split('').filter((l) => !used.has(l));
  options = options.map((o) => (o.id ? o : { ...o, id: free.shift() }));
  return { stem, options, answer: { ...answer } };
}

/** A bank question (options with `correct` and `explanation`) in the same shape. */
export function fromBankQuestion(q) {
  if (!q?.stem || !Array.isArray(q.options)) return null;
  const right = q.options.find((o) => o.correct);
  if (!right || q.options.length < 3) return null;
  return {
    stem: strip(q.stem),
    options: q.options.map((o) => ({ id: o.id, text: strip(o.text), correct: Boolean(o.correct), why: strip(o.explanation || ''), flip: '' })),
    answer: { id: right.id, text: strip(right.text), why: strip(right.explanation || q.takeaway || '') },
  };
}

/** Is this question due? A question never reviewed is due once its first interval has passed. */
export function isDue(rec, createdAt = 0, now = Date.now()) {
  if (!rec) return createdAt + STEPS[0] <= now;
  return (rec.due || 0) <= now;
}

/** The record after an attempt: right → next, longer interval (compressed before an upcoming exam date); wrong → back soon, then from the start. */
export function gradeRecall(rec, correct, now = Date.now(), { examDate = '' } = {}) {
  const step = rec?.step ?? 0;
  if (correct) {
    const next = Math.min(step + 1, STEPS.length - 1);
    let interval = STEPS[next];
    if (examDate) {
      const examMs = new Date(`${examDate}T00:00:00`).getTime();
      const remaining = examMs - now;
      // When exam day is within 45 days, cap intervals so studied cards resurface before exam day.
      if (Number.isFinite(remaining) && remaining > DAY && remaining <= 45 * DAY) {
        interval = Math.min(interval, Math.max(DAY, Math.floor(remaining * 0.45)));
      }
    }
    return { step: next, due: now + interval, last: now, right: (rec?.right || 0) + 1, wrong: rec?.wrong || 0 };
  }
  return { step: 0, due: now + AGAIN_AFTER_MISS, last: now, right: rec?.right || 0, wrong: (rec?.wrong || 0) + 1 };
}

/** "tomorrow", "in 3 days", "in 20 minutes" for the next return. */
export function whenNext(ms) {
  if (ms < 60 * MIN) return `in ${Math.max(1, Math.round(ms / MIN))} minutes`;
  const d = Math.round(ms / DAY);
  return d <= 1 ? 'tomorrow' : `in ${d} days`;
}

const PRAISE = ['You remembered it!', 'Spot on, it stuck!', 'Nailed it again!', 'Your memory held up!', 'Exactly right!'];
const CHEER = ['Good try. This is how it sticks.', 'Close call. Here is the key.', 'No problem. Missing it now is how you remember it on exam day.'];

/** The feedback for a pick: { correct, title, lines[] } (plain text). */
export function feedbackFor(item, pickedId, now = Date.now()) {
  const picked = item.options.find((o) => o.id === pickedId);
  const right = item.options.find((o) => o.correct);
  const n = Math.floor(now / 1000);
  if (picked?.correct) {
    return { correct: true, title: `👍 ${PRAISE[n % PRAISE.length]}`, lines: [right.why ? `${right.id}. ${right.text}: ${right.why}` : `${right.id}. ${right.text}`] };
  }
  const lines = [`The answer is ${right.id}. ${right.text}${right.why ? `: ${right.why.replace(/[.\s]*$/, '.')}` : '.'}`];
  if (picked) {
    if (picked.why) lines.push(`Why not ${picked.id}: ${picked.why.replace(/[.\s]*$/, '.')}`);
    if (picked.flip) lines.push(`${picked.id} would have been right if ${picked.flip}.`);
  }
  return { correct: false, title: CHEER[n % CHEER.length], lines };
}

export function readQuiz() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}

export function writeQuiz(id, rec) {
  try {
    const map = readQuiz();
    map[id] = rec;
    localStorage.setItem(KEY, JSON.stringify(map));
    studyChanged();
  } catch { /* storage full or off: the question simply returns as new */ }
}
