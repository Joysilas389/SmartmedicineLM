/*
 * Repairs letters lost in PDF text extraction. Many textbook PDFs draw "f", "fi", "fl", "ff",
 * "ffi" and "ffl" with special joined glyphs (ligatures) that carry no proper letter code, so
 * the extracted text shows a box or a private symbol instead: "In□ectious", "speci□c",
 * "in□ammation". Each broken symbol is used consistently throughout one document, so we
 * learn, per symbol, which letters it stands for: English spelling rules (after "f" a "c" or
 * "n" is impossible, so "speci□c" must be "specific") plus a list of common words decide.
 * Real Unicode ligature characters (U+FB00–FB06) are simply expanded. Pure; tested in node.
 */

const REAL = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };
// Symbols that are not real letters: control characters, the private-use area, U+FFFD.
export const BROKEN = /[\u0000-\u0008\u0080-\u009F\u000B\u000C\u000E-\u001F-�]/;
const BROKEN_G = new RegExp(BROKEN.source, 'g');
const CANDIDATES = ['f', 'fi', 'fl', 'ff', 'ffi', 'ffl'];
const PRIOR = { f: 0.4, fi: 0.3, fl: 0.2, ff: 0, ffi: -0.2, ffl: -0.3 };
const VOWELS = 'aeiouy';
// Letters that can follow each candidate inside an English word ('' = end of the word).
const AFTER = {
  f: new Set([...'aeiouylrft', '']),
  fi: new Set([...'abcdefghijklmnopqrstuvwxyz']),
  fl: new Set([...'aeiouy']),
  ff: new Set([...'aeiouylrs', '']),
  ffi: new Set([...'abcdefghijklmnopqrstuvwxyz']),
  ffl: new Set([...'aeiouy']),
};

// Common words that contain f, fi, fl, ff, ffi or ffl (everyday and medical).
const WORDS = new Set(
  `of off if for from after before often left life safe self half staff stiff cuff chief brief proof roof leaf wife knife
  first find fine final finally field figure fill filled film filter fix fixed fit five fibre fiber fibrous fibrosis fibrin fibrinogen fibroblast fibroid fibrillation fibula
  file profile fifth fifty finding findings fingers finger fire fiscal fish fistula fixation fission
  specific specificity specifically define defined defines definition definitive definite deficit deficiency deficient
  significant significantly signify identify identified identification classify classified classification modify modified
  qualify quantify amplify amplification simplify purify verify justify notify magnify calcified calcification ossified
  artificial beneficial superficial sacrifice office officer official efficient efficiency sufficient sufficiently proficient
  affinity infinite infiltrate infiltration infiltrates infiltrating fistulae refill confirm confirmed confirmation
  flow flows fluid fluids flu flush flora flare flank flap flat flattened flex flexion flexor flexible flicker flight float floor flower fluctuate fluorescent fluorescence fluoride fluoroquinolone fluoroquinolones flagella flagellum flaccid flame flutter
  inflammation inflammatory inflamed influence influenza inflow outflow reflux reflex reflect reflection afflict conflict
  effect effects effective effectively effector affect affected affects afferent efferent effort effusion effusions affair
  different difference differences differential differentiate differentiated differentiation diffuse diffusely diffusion
  differ suffer suffering offer offered offset staffing stuffed scaffold sniff giraffe toffee coffee
  infect infected infection infections infectious infective infest disinfect fever feverish fungal fungus fungi function functional
  defense defenses defence defences defend defensive feature features female fetal fetus feed feeding feel feet fecal feces
  face facial factor factors fact facts fail failure faint fall false familial family far fast fat fatal fatigue fatty fear
  form forms formed formation format former forward found four fraction fracture free frequent frequency fresh front full fully
  further furthermore fusion fused focal focus foci folate folic follicle follicles follicular follow followed following food foot force foreign
  infarct infarction infant infants infer inferior inflate inform information infusion infuse transfusion perfusion profuse
  confuse confused confusion refer referred referral prefer different suffix prefix affix
  benefit benefits fifteen fiftieth oxford afford`.split(/\s+/).filter(Boolean),
);

const isLetter = (c) => /\p{L}/u.test(c || '');

/** Every occurrence of a broken symbol, with the letters around it inside its word. */
function occurrences(text) {
  const out = [];
  BROKEN_G.lastIndex = 0;
  let m;
  while ((m = BROKEN_G.exec(text))) {
    let a = m.index;
    let b = m.index + 1;
    while (a > 0 && (isLetter(text[a - 1]) || BROKEN.test(text[a - 1]))) a--;
    while (b < text.length && (isLetter(text[b]) || BROKEN.test(text[b]))) b++;
    out.push({ ch: m[0], at: m.index, left: text.slice(a, m.index), right: text.slice(m.index + 1, b) });
  }
  return out;
}

/** How well one candidate fits one occurrence: a known word wins, an impossible spelling loses. */
export function fitScore(cand, left, right) {
  const L = left.replace(BROKEN_G, 'f').toLowerCase();
  const R = right.replace(BROKEN_G, 'f').toLowerCase();
  const next = R[0] || '';
  let s = PRIOR[cand];
  if (!AFTER[cand].has(next)) s -= 10;
  if (cand.startsWith('ff') && L && !VOWELS.includes(L.at(-1))) s -= 3; // "ff" follows a vowel (offer, effect, staff)
  if (!L && cand.startsWith('ff')) s -= 4; // words do not start with "ff"
  if (cand.length > 1 && !next) s -= 2; // "fi"/"fl" rarely end a word
  if (WORDS.has(L + cand + R)) s += 6;
  return s;
}

/**
 * Learns what each broken symbol stands for across a whole document. Returns
 * Map(symbol → letters, or null when the symbol stands for different ligatures in different words).
 */
export function learnLigatures(texts) {
  const totals = new Map();
  const local = new Map(); // per symbol: each occurrence's own best fit
  const best = (o) => CANDIDATES.reduce((b, c) => (fitScore(c, o.left, o.right) > fitScore(b, o.left, o.right) ? c : b), 'f');
  for (const t of texts) {
    if (!t || !BROKEN.test(t)) continue;
    for (const o of occurrences(t)) {
      const row = totals.get(o.ch) || Object.fromEntries(CANDIDATES.map((c) => [c, 0]));
      for (const c of CANDIDATES) row[c] += fitScore(c, o.left, o.right);
      totals.set(o.ch, row);
      (local.get(o.ch) || local.set(o.ch, []).get(o.ch)).push(best(o));
    }
  }
  const map = new Map();
  for (const [ch, row] of totals) {
    const pick = CANDIDATES.reduce((b, c) => (row[c] > row[b] ? c : b), 'f');
    const picks = local.get(ch);
    const agree = picks.filter((p) => p === pick).length / picks.length;
    // One symbol, one ligature (most fonts): use it everywhere. A font that reuses one symbol
    // for several ligatures shows up as disagreement: then each word decides for itself.
    map.set(ch, agree >= 0.8 ? pick : null);
  }
  return map;
}

/**
 * Applies the learnt letters. Where the document-wide choice would make an impossible spelling
 * in a particular word (a font that reuses one symbol for several ligatures), that word gets
 * its own best fit instead.
 */
export function repairText(text, map = new Map()) {
  if (!text) return text;
  let s = text.replace(/[ﬀ-ﬆ]/g, (c) => REAL[c]);
  if (!BROKEN.test(s)) return s;
  const occ = occurrences(s);
  let out = '';
  let pos = 0;
  for (const o of occ) {
    let pick = map.get(o.ch);
    if (!pick || fitScore(pick, o.left, o.right) < -5) pick = CANDIDATES.reduce((best, c) => (fitScore(c, o.left, o.right) > fitScore(best, o.left, o.right) ? c : best), 'f');
    out += s.slice(pos, o.at) + pick;
    pos = o.at + 1;
  }
  return out + s.slice(pos);
}

/** Convenience: learn from and repair a whole document's texts at once. */
export function repairAll(texts) {
  const map = learnLigatures(texts);
  const lossy = texts.some((t) => hasBrokenLetters(t));
  return texts.map((t) => (lossy ? repairTh(repairText(t, map)) : repairText(t, map)));
}

/*
 * Some fonts draw "Th" as one glyph that extraction drops completely ("Trough the", "Tis is").
 * Only applied to documents that already show lost letters, and only to capitalised words
 * that are not English otherwise.
 */
const TH = { Trough: 'Through', Tis: 'This', Tese: 'These', Tose: 'Those', Tey: 'They', Tere: 'There', Tus: 'Thus', Teir: 'Their', Tat: 'That', Ten: null };
export function repairTh(text) {
  if (!text) return text;
  return text.replace(/\b(Trough|Tis|Tese|Tose|Tey|Tere|Tus|Teir|Tat)\b(?=\s+[a-z])/g, (w) => TH[w] || w);
}

export const hasBrokenLetters = (t) => BROKEN.test(t || '') || /[ﬀ-ﬆ]/.test(t || '');
