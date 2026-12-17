/*
 * Pure helpers for illustrated notes and booklets (no DOM; tested in node).
 */

/** "==clue==", "==g:clue==", "==p:clue==", "==b:clue==" → highlighter marks. */
export const HIGHLIGHT_RE = /^==(?:(y|g|p|b|r|yellow|green|pink|blue|red)\s*:\s*)?(?=\S)([^\n]*?\S)==(?!=)/i;
export const HIGHLIGHT_COLORS = { y: 'yellow', g: 'green', p: 'pink', b: 'blue', r: 'pink', yellow: 'yellow', green: 'green', pink: 'pink', blue: 'blue', red: 'pink' };

/** Splits "clue | inline annotation note" into { text, note }. Plain "clue" returns { text, note: '' }. */
export function parseHighlightContent(raw = '') {
  // Models sometimes echo the template word ("clue:feels well"); it is never part of the clue.
  const s = String(raw || '').replace(/^\s*clue\s*:\s*/i, '');
  const idx = s.indexOf('|');
  if (idx === -1) return { text: s.trim(), note: '' };
  const text = s.slice(0, idx).trim();
  const note = s.slice(idx + 1).trim();
  return text && note ? { text, note } : { text: s.trim(), note: '' };
}

/**
 * The clue's colour when the model gave no g:/p:/b: prefix, read from what its note says:
 * a trap or distractor → pink, the decisive pivot → green, a mechanism → blue, else yellow.
 */
export function clueKindFromNote(note = '') {
  const n = String(note).toLowerCase();
  if (/distract|red flag|red herring|trap|tempt|no bearing|irrelevant|not relevant|incidental|unrelated|misdirect|mislead|not (the )?(cause|answer|why)|rules? out|decoy|background (noise|detail)|does ?n.t (matter|explain|change)/.test(n)) return 'pink';
  if (/decisive|pivot|clinch|pathognomonic|key (finding|clue|contrast)|the tell|gives (away )?the answer|points? (straight |directly )?to (the )?(answer|diagnosis)|rule-?in|diagnostic of|hallmark|proves|isolates|control (group|comparison)|same vaccine|contrast with|only difference|distinguish/.test(n)) return 'green';
  if (/mechanism|pathway|because .* (activates|releases|binds)|secret/.test(n)) return 'blue';
  return 'yellow';
}

/** Note text without Markdown emphasis marks (they show as literal ** in a tap card). */
export function cleanNote(note = '') {
  return String(note).replace(/\*+|__/g, '').replace(/\s{2,}/g, ' ').trim();
}

/** Extracts the <svg>…</svg> element from a fenced block's text (drops XML prologue, comments, text around it). */
export function extractSvg(src = '') {
  const s = String(src).replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  const start = s.search(/<svg[\s>]/i);
  const end = s.toLowerCase().lastIndexOf('</svg>');
  if (start < 0 || end < start) return '';
  return s.slice(start, end + 6).trim();
}

/**
 * Several illustrations on one page would otherwise share gradient ids ("grad1"), and the
 * browser would paint every picture with the first one's gradients. Prefix every id and every
 * internal reference to it (url(#id), href="#id").
 */
export function namespaceSvgIds(svg = '', prefix = 'sv') {
  const str = typeof svg === 'string' ? svg : String(svg ?? '');
  if (!str) return '';
  const ids = new Set();
  str.replace(/\sid\s*=\s*(["'])([^"']+)\1/g, (_, q, id) => ids.add(id));
  if (!ids.size) return str;
  const map = (id) => (ids.has(id) ? `${prefix}-${id}` : id);
  return str
    .replace(/(\sid\s*=\s*)(["'])([^"']+)\2/g, (_, a, q, id) => `${a}${q}${map(id)}${q}`)
    .replace(/url\(\s*(["']?)\s*#([^"')\s]+)\s*\1\s*\)/gi, (_, q, id) => `url(#${map(id)})`)
    .replace(/((?:xlink:)?href\s*=\s*)(["'])#([^"']+)\2/g, (_, a, q, id) => `${a}${q}#${map(id)}${q}`)
    .replace(/(\sdata-for\s*=\s*)(["'])([^"']+)\2/g, (_, a, q, id) => `${a}${q}${map(id)}${q}`);
}

/** Semantic motion types supported by the illustration motion engine. */
export const VALID_MOTIONS = Object.freeze(['flow', 'pulse', 'bind', 'bounce', 'wash', 'contract', 'dilate', 'dock']);

/** "dx,dy" (drawing units) for data-from on a docking actor; defaults to arriving from the left. */
export function parseDockFrom(value = '') {
  const m = String(value || '').match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return { dx: -80, dy: 0 };
  const clamp = (n) => Math.max(-400, Math.min(400, Number(n)));
  return { dx: clamp(m[1]), dy: clamp(m[2]) };
}

/** Normalizes a data-motion attribute to one of the allowed semantic tokens (or '' if invalid). */
export function normalizeMotion(value = '') {
  const key = String(value || '').trim().toLowerCase();
  return VALID_MOTIONS.includes(key) ? key : '';
}

/** Supported playback speed presets for live motion and step-through illustrations. */
export const ILLUSTRATION_SPEEDS = Object.freeze([0.25, 0.5, 1, 1.5, 2]);

/** Visual-key role categories (moving/active vs static/fixed anatomy). */
export const VALID_ROLES = Object.freeze(['moving', 'static']);

/** Semantic visual tones for interactive data-mode state pills. */
export const VALID_MODE_TONES = Object.freeze(['normal', 'pathology', 'drug', 'accent', 'neutral']);

/** Normalizes a data-role attribute to 'moving', 'static', or ''. */
export function normalizeRole(value = '') {
  const key = String(value || '').trim().toLowerCase();
  return VALID_ROLES.includes(key) ? key : '';
}

/** Normalizes a data-mode-tone attribute to a supported tone (defaulting to 'neutral'). */
export function normalizeModeTone(value = '') {
  const key = String(value || '').trim().toLowerCase();
  return VALID_MODE_TONES.includes(key) ? key : 'neutral';
}

/** Normalizes a playback speed to the nearest preset in ILLUSTRATION_SPEEDS (default 1). */
export function normalizeSpeed(value = 1) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  let best = ILLUSTRATION_SPEEDS[0];
  let bestDist = Math.abs(n - best);
  for (const s of ILLUSTRATION_SPEEDS) {
    const d = Math.abs(n - s);
    if (d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}

/** DOMPurify settings for model-drawn illustrations: shapes, gradients, text and safe semantic data-* attrs only. */
export const SVG_PURIFY = {
  USE_PROFILES: { svg: true, svgFilters: true },
  ALLOW_DATA_ATTR: true,
  ADD_ATTR: [
    'data-motion', 'data-step', 'data-label', 'data-for',
    'data-mode', 'data-mode-label', 'data-mode-tone',
    'data-role', 'data-legend', 'data-metric', 'data-value', 'data-from',
  ],
  FORBID_TAGS: ['style', 'image', 'foreignObject', 'a', 'script', 'use', 'animate', 'animateMotion', 'animateTransform', 'set', 'iframe', 'video', 'audio'],
  FORBID_ATTR: ['style', 'href', 'xlink:href', 'onload', 'onclick', 'onerror'],
};

/** Attribute values that would make the browser fetch something from outside the drawing. */
export const isExternalRef = (value = '') => {
  const s = String(value ?? '').trim();
  if (!s) return false;
  if (/^(https?:|data:|javascript:)/i.test(s)) return true;
  for (const m of s.matchAll(/url\(\s*(['"]?)\s*([^)'"]*?)\s*\1\s*\)/gi)) {
    const target = (m[2] || '').trim();
    if (!target.startsWith('#')) return true;
  }
  return false;
};

/** Parses a ```recall block ("Q: … / A: …" pairs). */
export function parseRecall(src = '') {
  const out = [];
  let cur = null;
  for (const raw of String(src).split('\n')) {
    const line = raw.trim().replace(/^\d+[.)]\s*/, '');
    const q = line.match(/^(?:Q|Question)\s*\d*\s*[:.)]\s*(.*)$/i);
    const a = line.match(/^(?:A|Answer)\s*\d*\s*[:.)]\s*(.*)$/i);
    if (q) {
      if (cur?.q) out.push(cur);
      cur = { q: q[1], a: '' };
    } else if (a && cur) cur.a = a[1];
    else if (line && cur) {
      if (cur.a) cur.a += ' ' + line;
      else cur.q += ' ' + line;
    }
  }
  if (cur?.q) out.push(cur);
  return out.filter((c) => c.q && c.a);
}

const Q_HEAD = /^#{1,3}\s+(?:Question|Q)\s*\.?\s*(\d+)\b(.*)$/gim;

/** The question pages in a booklet answer: [{ n, title }]. */
export function questionHeadings(text = '') {
  const out = [];
  for (const m of String(text).matchAll(Q_HEAD)) {
    const rest = m[2].replace(/^[\s·:.\-–—]+/, '').trim();
    out.push({ n: Number(m[1]), title: rest ? `Question ${m[1]} · ${rest}` : `Question ${m[1]}` });
  }
  return out;
}

/** Highest question number written so far across a booklet's answers. */
export function questionsDone(texts = []) {
  let max = 0;
  for (const t of texts) for (const h of questionHeadings(t)) max = Math.max(max, h.n);
  return max;
}

/** The next batch to write, or null when the booklet is complete. */
export function nextRange(total, done, perBatch) {
  if (done >= total) return null;
  const start = done + 1;
  return { start, end: Math.min(total, start + Math.max(1, perBatch) - 1) };
}


/* ------------------------------ references never belong inside a drawing ------------------------------ */
const CITE_MARK = /\s*\[(?:W|S)\d{1,2}(?:\s*[,;]\s*(?:W|S)\d{1,2})*\]/g;
/** A drawing label that is really a reference (a URL, an article title with PMC/DOI, a "Sources:" line). */
export const isReferenceText = (t = '') =>
  /(https?:\/\/|www\.|\bdoi\b|\bPMC\d|\bPMID\b|\.(?:com|org|gov|net)\b)/i.test(t) || /^\s*(sources?|references?|citations?)\s*[:\-]/i.test(t);
/** Removes [W#]/[S#] markers from the drawing source (labels stay, markers go). */
export const stripCitationMarks = (svgSource = '') => String(svgSource).replace(CITE_MARK, '');

/* ------------------------------ silent truncation, side-by-side modes & pasted choices ------------------------------ */

const DANGLING_END_RE =
  /(?:[,;:(—–-]$|\b(?:a|an|the|and|or|but|for|nor|so|yet|of|in|on|at|to|by|with|from|into|onto|upon|over|under|between|through|during|without|within|because|while|whereas|although|though|however|not|very|more|most|less|than|that|which|who|whom|whose|this|these|those|is|are|was|were|be|been|being|has|have|had|can|could|may|might|must|shall|should|will|would|otherwise\s+well|such\s+as|due\s+to|leads?\s+to|results?\s+in))$/i;

/**
 * Detects when an assistant answer was silently cut off mid-sentence or mid-page (for example an
 * Edge stream drop or saved truncated response that lacks an explicit [[SM:TRUNCATED]] marker).
 */
export function looksCutOffMidSentence(raw = '', { booklet = false, mode = '' } = {}) {
  const cleaned = String(raw || '')
    .replace(/\[\[SM:(?:TRUNCATED|EMPTY|REFUSED)\]\]/g, '')
    .trim();
  if (cleaned.length < 220) return false;
  if (/\*Stopped(?:\s+before a response arrived)?\.\*$/i.test(cleaned)) return false;

  // 1. Unclosed fenced code block (svg, chain, recall, flashcards, etc.)
  const fences = cleaned.match(/^ {0,3}```/gm);
  if (fences && fences.length % 2 === 1) return true;

  // 2. Booklet page started a structured vignette/mechanism but never reached Active recall check
  if (booklet && /^###\s+(?:Clinical vignette|First-principles mechanism)/im.test(cleaned)) {
    const hasRecall = /^###\s+Active recall check/im.test(cleaned) || /```recall\b/i.test(cleaned);
    const endsWithBridge = /> \[!BRIDGE\]/i.test(cleaned.slice(-400));
    if (!hasRecall && !endsWithBridge) return true;
  }

  // 2b. Spot-the-error answer ended before emitting its required ```errors block
  if (mode === 'spoterror' && !/```errors\b[\s\S]*?```/i.test(cleaned)) return true;

  // 3. Abrupt mid-sentence ending or bare dangling heading on the last non-empty line
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lastRaw = lines[lines.length - 1] || '';
  if (!lastRaw) return false;
  if (/^#{2,6}\s+\S/.test(lastRaw)) return true; // ended right after writing a section heading with zero body
  if (/^```|^[-*_]{3,}$|^\|.*\|$/.test(lastRaw)) return false;
  const last = lastRaw.replace(/^(?:>\s*)+/, '').replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '').trim();
  const hadTrailingCite = /\s*\[(?:W|S)\d{1,2}(?:\s*[,;]\s*(?:W|S)\d{1,2})*\]\s*$/.test(last);
  const lastNoCite = hadTrailingCite ? last.replace(/\s*\[(?:W|S)\d{1,2}(?:\s*[,;]\s*(?:W|S)\d{1,2})*\]\s*$/, '').trim() : last;
  if (lastNoCite.length < 24) return false;
  if (/[.!?…"”’)\]`:]$/.test(lastNoCite) || /(?:\*\*|\*|==)$/.test(lastNoCite)) return false;
  if (DANGLING_END_RE.test(lastNoCite)) return true;
  if (hadTrailingCite) return true; // ended on a citation tag with no sentence-ending punctuation before it (e.g. "...mediated mainly by C [W1]")
  if (lastNoCite.length >= 90 && /[.!?]\s+\S/.test(lastNoCite)) return true;
  return false;
}

/**
 * Returns true when 2+ <g data-mode="..."> groups occupy disjoint horizontal side-by-side panels
 * (horizontal overlap < 20% of the narrower box) rather than sharing the same stage.
 */
export function detectDisjointSideBySideModes(modeBoxes = []) {
  const valid = (Array.isArray(modeBoxes) ? modeBoxes : []).filter(
    (b) => b && Number.isFinite(b.x) && Number.isFinite(b.w) && b.w > 20 && Number.isFinite(b.h) && b.h > 20,
  );
  if (valid.length < 2) return false;
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const a = valid[i];
      const b = valid[j];
      const overlapX = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
      const minW = Math.min(a.w, b.w);
      if (overlapX >= minW * 0.2) return false;
    }
  }
  return true;
}

/**
 * Formats pasted UWorld/NBME multiple-choice questions whose option letters were glued onto the
 * previous choice without line breaks (e.g. "AB cell...BCytotoxic...CDestruction...DMHC...").
 * Non-destructive display helper; leaves normal text untouched unless A..D appear sequentially.
 */
export function formatPastedQuestionDisplay(raw = '') {
  const text = String(raw || '');
  if (text.length < 60) return text;
  // Find where glued choice A starts (after ? or newline + optional spaces, followed immediately by an uppercase letter)
  const startMatch = /(?:^|[?\n])\s*(A)(?=[A-Z][a-zA-Z0-9\s-]{2,})/.exec(text);
  if (!startMatch) return text;
  const aIdx = startMatch.index + startMatch[0].length - 1;
  const tail = text.slice(aIdx);
  // Look for strictly sequential glued boundaries B, C, D (and optional E, F) preceded by lowercase/digit/paren
  const letters = ['B', 'C', 'D', 'E', 'F'];
  const splits = [{ letter: 'A', idx: 0 }];
  let cursor = 4;
  for (const letter of letters) {
    const re = new RegExp(`(?<=[a-z0-9)])${letter}(?=[A-Z][a-zA-Z0-9\\s-]{2,})`, 'g');
    re.lastIndex = cursor;
    const m = re.exec(tail);
    if (!m) break;
    splits.push({ letter, idx: m.index });
    cursor = m.index + 4;
  }
  if (splits.length < 4) return text; // Require at least A..D to avoid false positives

  const stem = text.slice(0, aIdx).trimEnd();
  const formattedChoices = splits
    .map((s, i) => {
      const end = i + 1 < splits.length ? splits[i + 1].idx : tail.length;
      const body = tail.slice(s.idx + 1, end).trim();
      return `${s.letter}. ${body}`;
    })
    .join('\n');
  return stem ? `${stem}\n\n${formattedChoices}` : formattedChoices;
}


/** Swaps the fenced block whose body is `code` (any language) for a ```svg block of `next`. */
export function replaceFencedBlock(content = '', code = '', next = '') {
  const src = String(content ?? '');
  const body = String(code ?? '').trim();
  if (!body) return src;
  const at = src.indexOf(body);
  if (at < 0) return src;
  const open = src.lastIndexOf('```', at);
  const close = src.indexOf('```', at + body.length);
  if (open < 0 || close < 0) return src;
  return `${src.slice(0, open)}\`\`\`svg\n${String(next).trim()}\n\`\`\`${src.slice(close + 3)}`;
}
