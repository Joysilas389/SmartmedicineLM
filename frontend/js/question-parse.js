import { ALL_SUBJECTS } from './subjects.js';
/*
 * Turns the model's question JSON into validated question records.
 * Tolerates code fences, leading text and truncated output (keeps every complete question),
 * rejects malformed items, and shuffles options so the answer position is unbiased.
 */
const TRAPS = new Set(['differential_confusion', 'distractor_trap', 'mechanism_gap', 'knowledge_gap', 'recognition_failure', 'misread_clue', 'calculation_error']);
const LETTERS = ['A', 'B', 'C', 'D', 'E'];

/** Extracts every complete top-level object inside the "questions" array, even if the JSON is cut off. */
export function extractQuestionObjects(raw = '') {
  const repair = (s) => s.replace(/,\s*([}\]])/g, '$1');
  const text = String(raw)
    .replace(/\[\[SM:[A-Z]+\]\]/g, '')
    .replace(/```(?:json)?/gi, '');
  try {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const obj = JSON.parse(repair(text.slice(start, end + 1)));
      if (Array.isArray(obj?.questions)) return obj.questions;
      if (Array.isArray(obj)) return obj;
    }
  } catch {
    /* fall through to the tolerant scan */
  }
  const arr = text.indexOf('[', Math.max(0, text.indexOf('"questions"')));
  if (arr < 0) return [];
  const out = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let objStart = -1;
  for (let i = arr + 1; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') {
      if (depth === 0) objStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && objStart >= 0) {
        try {
          out.push(JSON.parse(repair(text.slice(objStart, i + 1))));
        } catch {
          /* skip a malformed item */
        }
        objStart = -1;
      }
    } else if (ch === ']' && depth === 0) break;
  }
  return out;
}

const str = (v, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Validates one raw item. Returns a normalised question or null. */
export function normalizeQuestion(q, { rand = Math.random, uid = () => Math.random().toString(36).slice(2), validTags = null } = {}) {
  if (!q || typeof q !== 'object') return null;
  const stem = str(q.stem, 3000);
  const options = (Array.isArray(q.options) ? q.options : [])
    .map((o) => ({
      text: str(o?.text, 400),
      correct: o?.correct === true,
      explanation: str(o?.explanation, 1500),
      wouldBeRightIf: str(o?.would_be_right_if ?? o?.wouldBeRightIf, 400),
      trap: TRAPS.has(o?.trap) ? o.trap : null,
    }))
    .filter((o) => o.text);
  if (stem.length < 40 || options.length < 4 || options.length > 6) return null;
  if (options.filter((o) => o.correct).length !== 1) return null;
  const texts = new Set(options.map((o) => o.text.toLowerCase()));
  if (texts.size !== options.length) return null;
  if (/\b(all|none) of the above\b/i.test(options.map((o) => o.text).join(' '))) return null;

  const shuffled = shuffle(options, rand).map((o, i) => ({ ...o, id: LETTERS[i] }));
  const fc = q.flashcard && typeof q.flashcard === 'object' ? { q: str(q.flashcard.q, 300), a: str(q.flashcard.a, 600) } : null;
  const rawLens = q.examiner_lens ?? q.examinerLens;
  const examinerLens =
    rawLens && typeof rawLens === 'object'
      ? {
          testing: str(rawLens.testing, 400),
          contrastOrSimilarity: str(rawLens.contrast_or_similarity ?? rawLens.contrastOrSimilarity, 450),
          mustKeepInMind: (Array.isArray(rawLens.must_keep_in_mind ?? rawLens.mustKeepInMind) ? (rawLens.must_keep_in_mind ?? rawLens.mustKeepInMind) : [])
            .map((m) => str(m, 260))
            .filter(Boolean)
            .slice(0, 5),
        }
      : null;
  const hasLens = Boolean(examinerLens && (examinerLens.testing || examinerLens.contrastOrSimilarity || examinerLens.mustKeepInMind.length));
  return {
    id: `q_${uid()}`,
    concept: str(q.concept, 80) || 'General',
    system: str(q.system, 60),
    subject: ALL_SUBJECTS.includes(q.subject) ? q.subject : '',
    difficulty: ['easy', 'medium', 'hard'].includes(q.difficulty) ? q.difficulty : 'medium',
    stem,
    options: shuffled,
    answer: shuffled.find((o) => o.correct).id,
    examinerLens: hasLens ? examinerLens : null,
    clues: parseClues(q.clues, stem),
    synthesis: str(q.synthesis, 500),
    contrasts: (Array.isArray(q.contrasts) ? q.contrasts : [])
      .filter((c) => c && typeof c === 'object')
      .map((c) => ({ versus: str(c.versus, 100), difference: str(c.difference, 400) }))
      .filter((c) => c.versus && c.difference)
      .slice(0, 3),
    therapy: str(q.therapy, 600),
    recall: (Array.isArray(q.recall) ? q.recall : [])
      .filter((r) => r && typeof r === 'object')
      .map((r) => ({ q: str(r.q, 300), a: str(r.a, 500) }))
      .filter((r) => r.q && r.a)
      .slice(0, 3),
    mechanism: str(q.mechanism, 800),
    highYield: str(q.high_yield ?? q.highYield, 400),
    prerequisites: (Array.isArray(q.prerequisites) ? q.prerequisites : []).map((p) => str(p, 80)).filter(Boolean).slice(0, 5),
    flashcard: fc?.q && fc?.a ? fc : null,
    sources: (Array.isArray(q.sources) ? q.sources : []).filter((t) => typeof t === 'string' && /^S\d{1,2}$/.test(t) && (!validTags || validTags.has(t))),
    createdAt: Date.now(),
  };
}

export function parseQuestions(raw, opts = {}) {
  return extractQuestionObjects(raw)
    .map((q) => normalizeQuestion(q, opts))
    .filter(Boolean);
}

/** Rough progress while streaming: how many question stems have started. */
export const countStems = (partial = '') => (String(partial).match(/"stem"\s*:/g) || []).length;

const CLUE_WEIGHTS = new Set(['key', 'decisive', 'red_flag']);

/**
 * Clues as { text, means, weight }. Accepts the older "clue → meaning" strings too. `found`
 * says whether the clue's words appear in the stem, so the page can highlight them there.
 */
export function parseClues(list, stem = '') {
  const lower = String(stem).toLowerCase();
  return (Array.isArray(list) ? list : [])
    .map((c) => {
      if (typeof c === 'string') {
        const [text, ...rest] = c.split(/\s*(?:→|->)\s*/);
        return { text: str(text, 160), means: str(rest.join(' → '), 300), weight: 'key' };
      }
      if (!c || typeof c !== 'object') return null;
      return { text: str(c.text ?? c.clue, 160), means: str(c.means ?? c.meaning, 300), weight: CLUE_WEIGHTS.has(c.weight) ? c.weight : 'key' };
    })
    .filter((c) => c && c.text)
    .map((c) => ({ ...c, found: c.text.length >= 3 && lower.includes(c.text.toLowerCase()) }))
    .slice(0, 6);
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const HL = { key: 'yellow', decisive: 'green', red_flag: 'pink' };

/** The stem as safe HTML with each found clue highlighted (yellow key, green decisive, pink red flag). */
export function markStem(stem = '', clues = []) {
  const text = String(stem);
  const lower = text.toLowerCase();
  const spans = [];
  for (const c of clues || []) {
    if (!c?.text || c.text.length < 3) continue;
    const at = lower.indexOf(c.text.toLowerCase());
    if (at < 0) continue;
    const end = at + c.text.length;
    if (spans.some((s) => at < s.end && end > s.start)) continue; // never nest or overlap
    spans.push({ start: at, end, color: HL[c.weight] || 'yellow' });
  }
  spans.sort((a, b) => a.start - b.start);
  let out = '';
  let pos = 0;
  for (const s of spans) {
    out += escHtml(text.slice(pos, s.start)) + `<mark class="qclue hl-${s.color}">${escHtml(text.slice(s.start, s.end))}</mark>`;
    pos = s.end;
  }
  return out + escHtml(text.slice(pos));
}
