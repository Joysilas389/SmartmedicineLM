/*
 * Adaptive Error-DNA Coach engine.
 * Pure, Node-importable root-cause diagnostics, Practice Lab deep-link routing,
 * deterministic offline FSRS discriminator flashcard generation, live visual
 * remediation prompt building, and safe DOM rendering/wiring (zero inline handlers).
 */
import { rushThreshold } from './fingerprint.js';
import { escapeHtml, safeHref } from './ui.js';

const DAY = 86400000;

export const ERROR_DNA_ARCHETYPES = Object.freeze({
  mechanism_gap: Object.freeze({
    id: 'mechanism_gap',
    label: 'Mechanism Gap',
    icon: 'bi-diagram-3',
    tone: 'hema',
    summary: 'Facts memorized without the causal chain underneath.',
    prescription: 'Rebuild the mechanism with a live interactive diagram.',
  }),
  lookalike_confusion: Object.freeze({
    id: 'lookalike_confusion',
    label: 'Look-Alike Confusion',
    icon: 'bi-intersect',
    tone: 'eosin',
    summary: 'Two close differentials or drugs swapped at the pivot clue.',
    prescription: 'Drill side-by-side discriminator flashcards.',
  }),
  data_misread: Object.freeze({
    id: 'data_misread',
    label: 'Lab / ECG / Imaging Misread',
    icon: 'bi-activity',
    tone: 'anchor',
    summary: 'Key waveform, radiology sign, lab value, or formula misread.',
    prescription: 'Train directly in ECG, Imaging & Sounds, or Calculations.',
  }),
  premature_closure: Object.freeze({
    id: 'premature_closure',
    label: 'Premature Closure & Traps',
    icon: 'bi-stopwatch',
    tone: 'amber',
    summary: 'Rushing, overconfident misses, or falling for tempting distractors.',
    prescription: 'Re-test open misses slowly and decode every stem clue first.',
  }),
});

const ARCHETYPE_IDS = Object.freeze(Object.keys(ERROR_DNA_ARCHETYPES));

const DATA_CUE_RE =
  /\b(ecg|ekg|stemi|nstemi|av block|arrhythmia|qt\b|p wave|qrs|t wave|st elevation|murmur|auscultation|auscultate|crackles|wheeze|stridor|cxr|chest x-?ray|x-?ray|ct scan|head ct|radiograph|imaging|pneumothorax|pleural effusion|free air|anion gap|winter'?s?|clearance|fena|osmol|osmolar|sensitivity|specificity|nnt|half-?life|formula|calculate|calculation|lab value|electrolyte panel|abg|arterial blood gas)\b/i;

const LOOKALIKE_TEXT_RE = /\b(versus|vs\.?|distinguish|differentiate|look-?alike|confused with|compare)\b/i;

const MEDICAL_SUFFIX_RE =
  /(olol|pril|sartan|statin|cillin|mycin|cycline|prazole|tidine|dipine|semide|thiazide|pam|lam|caine|vir|zole|mab|nib|itis|osis|oma|emia|pathy|uria)$/i;

const LAB_ECG_RE =
  /\b(ecg|ekg|stemi|nstemi|atrial fibrillation|a-?fib|atrial flutter|svt|vtach|v-?fib|av block|mobitz|wenckebach|wpw|delta wave|torsades|long qt|brugada|bundle branch|lbbb|rbbb|st elevation|pr interval|qrs|arrhythmia|heart block|sinus bradycardia|sinus tachycardia)\b/i;

const LAB_CALC_RE =
  /\b(anion gap|winter'?s?\s*formula|osmolar gap|osmolality|fena|clearance|half-?life|loading dose|maintenance dose|sensitivity|specificity|ppv|npv|odds ratio|relative risk|nnt|nnh|attributable risk|alveolar gas|a-?a gradient|corrected calcium|corrected sodium|parkland|formula|calculate|calculation|biostat\w*)\b/i;

const LAB_DIAGNOSTICS_RE =
  /\b(murmurs?|holosystolic|pansystolic|crescendo-?decrescendo|diastolic rumble|continuous machinery|hocm|mvp|mitral valve prolapse|mitral regurgitation|aortic stenosis|aortic regurgitation|mitral stenosis|tricuspid regurgitation|pda|vsd|auscultat\w*|crackles|rales|wheez\w*|stridor|rhonchi|pleural friction rub|lung sounds?|breath sounds?|cxr|chest x-?ray|radiograph|head ct|ct scan|epidural hematoma|subdural hematoma|subarachnoid|abdominal x-?ray|kub|pneumothorax|pleural effusion|free air|pneumoperitoneum|small bowel obstruction|sbo|radiology|imaging)\b/i;

const VISUAL_SCENE_ROUTES = Object.freeze([
  {
    id: 'nephron-diuretics',
    label: 'Open Nephron & Diuretics Visual Lab',
    re: /\b(nephron|diuretic\w*|furosemide|bumetanide|torsemide|loop diuretic|thiazide|hydrochlorothiazide|hctz|chlorthalidone|acetazolamide|spironolactone|eplerenone|amiloride|triamterene|nkcc2|ncc\b|enac|proximal convoluted tubule|thick ascending limb|distal convoluted tubule|collecting duct|carbonic anhydrase)\b/i,
  },
  {
    id: 'cardiac-cycle',
    label: 'Open Cardiac Cycle & Wiggers Visual Lab',
    re: /\b(cardiac cycle|wiggers|isovolumetric|lvedp|lvesv|edv|esv|pressure-?volume|dicrotic notch|ventricular filling|atrial kick|valvular mechanics|valve|valves|s1|s2|s3|s4)\b/i,
  },
  {
    id: 'competitive-binding',
    label: 'Open Competitive Binding Visual Lab',
    re: /\b(competitive binding|competitive antagonist|radioimmunoassay|ria\b|elisa|epitope|immunoassay|receptor affinity|ec50|km\b|lineweaver)\b/i,
  },
  {
    id: 'myasthenia-gravis',
    label: 'Open Myasthenia Gravis Visual Lab',
    re: /\b(myasthenia|achr|neuromuscular junction|nmj\b|pyridostigmine|neostigmine|edrophonium|lambert-?eaton|acetylcholine receptor|thymoma)\b/i,
  },
  {
    id: 'beta-lactam',
    label: 'Open Beta-Lactam Visual Lab',
    re: /\b(beta-?lactam\w*|penicillin|amoxicillin|cephalosporin|carbapenem|clavulanate|sulbactam|tazobactam|pbp\b|transpeptidase|peptidoglycan|cell wall synthesis)\b/i,
  },
  {
    id: 'cardiac-tamponade',
    label: 'Open Cardiac Tamponade Visual Lab',
    re: /\b(tamponade|pulsus paradoxus|beck'?s? triad|pericardial effusion|pericardial sac|pericardiocentesis|electrical alternans|kussmaul)\b/i,
  },
  {
    id: 'starling-perfusion',
    label: 'Open Starling & Edema Visual Lab',
    re: /(?<!frank[-\s])\bstarling\b|\b(hydrostatic|oncotic|capillary filtration|interstitial edema|nephrotic|transudate|exudate|tissue perfusion|septic shock|capillary leak)\b/i,
  },
  {
    id: 'ion-drug-cell',
    label: 'Open Ion & Drug Transport Visual Lab',
    re: /\b(digoxin|na\/?k-?atpase|sodium-?potassium pump|insulin.*potassium|hyperkalemia|hypokalemia|sulfonylurea|k-?atp|ion channel|membrane transport|action potential|electrolyte shift)\b/i,
  },
]);

const LAB_PHYSIO_RE =
  /\b(physiology|hemodynamic\w*|cardiac output|frank[-\s]?starling|preload|afterload|svr\b|shock|acid-?base|metabolic acidosis|metabolic alkalosis|respiratory acidosis|respiratory alkalosis|ventilation|v\/q|oxygen-?hemoglobin|bohr effect|autoregulation)\b/i;

function toQuestionMap(questionsById) {
  const map = new Map();
  if (questionsById instanceof Map) {
    for (const [k, v] of questionsById.entries()) {
      if (k != null && v) map.set(String(k), v);
    }
    return map;
  }
  if (Array.isArray(questionsById)) {
    for (const q of questionsById) {
      if (q && q.id != null) map.set(String(q.id), q);
    }
    return map;
  }
  if (questionsById && typeof questionsById === 'object') {
    for (const [k, v] of Object.entries(questionsById)) {
      if (v) map.set(String(k), v);
    }
  }
  return map;
}

function findOptions(attempt, question) {
  const opts = Array.isArray(question?.options) ? question.options : [];
  const correctOpt = opts.find((o) => o && (o.correct || (question?.answer && o.id === question.answer))) || null;
  const chosenOpt = opts.find((o) => o && attempt?.chosen != null && o.id === attempt.chosen) || null;
  return { correctOpt, chosenOpt };
}

function looksLikePair(chosenText = '', correctText = '') {
  const a = String(chosenText || '').trim().toLowerCase();
  const b = String(correctText || '').trim().toLowerCase();
  if (!a || !b || a === b) return false;
  const wordsA = a.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  const wordsB = b.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
  for (const wa of wordsA) {
    if (wordsB.includes(wa)) return true;
    const mA = wa.match(MEDICAL_SUFFIX_RE);
    if (mA) {
      for (const wb of wordsB) {
        const mB = wb.match(MEDICAL_SUFFIX_RE);
        if (mB && mA[1] === mB[1]) return true;
      }
    }
  }
  return false;
}

function mapErrorType(errorType, text) {
  switch (errorType) {
    case 'mechanism_gap':
      return 'mechanism_gap';
    case 'differential_confusion':
      return 'lookalike_confusion';
    case 'calculation_error':
      return 'data_misread';
    case 'misread_clue':
      return DATA_CUE_RE.test(text) ? 'data_misread' : 'premature_closure';
    case 'distractor_trap':
      return 'premature_closure';
    case 'recognition_failure':
      return DATA_CUE_RE.test(text) ? 'data_misread' : 'premature_closure';
    case 'knowledge_gap':
    case 'recall_failure':
      return DATA_CUE_RE.test(text) ? 'data_misread' : 'mechanism_gap';
    default:
      return null;
  }
}

/**
 * Pure helper mirroring openMistakes() without touching IndexedDB:
 * sorts attempts ascending by `at`, takes latest attempt per `questionId`,
 * filters `!a.correct`, and returns descending by `at`.
 */
export function extractOpenMistakes(attempts = []) {
  if (!Array.isArray(attempts) || !attempts.length) return [];
  const ordered = attempts
    .filter((a) => a && a.questionId != null)
    .slice()
    .sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
  const latest = new Map();
  for (const a of ordered) latest.set(a.questionId, a);
  const out = [];
  for (const a of latest.values()) {
    if (!a.correct) out.push(a);
  }
  return out.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

/**
 * Classifies a missed attempt into one of the 4 Error-DNA root-cause archetypes.
 * Precedence: confirmed `errorType` > auto `suggestedError` > fallback heuristics.
 */
export function classifyAttemptDna(attempt, question = null, opts = {}) {
  const { rushSeconds = null } = opts && typeof opts === 'object' ? opts : {};
  const a = attempt && typeof attempt === 'object' ? attempt : {};
  const q = question && typeof question === 'object' ? question : null;
  const text = [a.concept, a.system, q?.concept, q?.system, q?.stem].filter(Boolean).join(' ');

  if (a.errorType) {
    const mapped = mapErrorType(a.errorType, text);
    if (mapped) return mapped;
  }
  if (a.suggestedError) {
    const mapped = mapErrorType(a.suggestedError, text);
    if (mapped) return mapped;
  }

  const rushed = Boolean(rushSeconds && Number(a.seconds) > 0 && Number(a.seconds) < rushSeconds);
  const overconfident = a.confidence === 'sure' && !a.correct;
  if (rushed || overconfident) return 'premature_closure';

  if (DATA_CUE_RE.test(text)) return 'data_misread';

  const { correctOpt, chosenOpt } = findOptions(a, q);
  if (LOOKALIKE_TEXT_RE.test(text) || looksLikePair(chosenOpt?.text, correctOpt?.text)) {
    return 'lookalike_confusion';
  }

  return 'mechanism_gap';
}

/**
 * Deep-links a concept / system / stem / Error-DNA archetype to the highest-yield Practice Lab.
 */
export function routePracticeLab(opts = {}) {
  const { concept = '', system = '', stem = '', archetype = '' } = opts && typeof opts === 'object' ? opts : {};
  const text = [concept, system, stem].filter(Boolean).join(' ');

  if (LAB_ECG_RE.test(text)) {
    return { href: '#/practice?tab=ecg', label: 'Open ECG Strips Lab', icon: 'bi-activity', kind: 'ecg' };
  }
  if (LAB_CALC_RE.test(text)) {
    return { href: '#/practice?tab=calc', label: 'Open Calculations Drill', icon: 'bi-calculator', kind: 'calc' };
  }
  if (LAB_DIAGNOSTICS_RE.test(text)) {
    return { href: '#/practice?tab=diagnostics', label: 'Open Imaging & Sounds Lab', icon: 'bi-soundwave', kind: 'diagnostics' };
  }
  for (const scene of VISUAL_SCENE_ROUTES) {
    if (scene.re.test(text)) {
      return {
        href: `#/practice?tab=visuals&scene=${scene.id}`,
        label: scene.label,
        icon: 'bi-play-circle',
        kind: 'visuals',
      };
    }
  }
  if (LAB_PHYSIO_RE.test(text)) {
    return { href: '#/practice?tab=physio', label: 'Open Physiology Lab', icon: 'bi-sliders', kind: 'physio' };
  }
  if (archetype === 'premature_closure') {
    return { href: '#/practice?tab=detective', label: 'Train in Clinical Detective', icon: 'bi-search-heart', kind: 'detective' };
  }
  if (archetype === 'lookalike_confusion') {
    return { href: '#/practice?tab=blitz', label: 'Drill Rapid Blitz Discriminators', icon: 'bi-lightning-charge', kind: 'blitz' };
  }
  if (archetype === 'data_misread') {
    return { href: '#/practice?tab=diagnostics', label: 'Open Imaging & Sounds Lab', icon: 'bi-soundwave', kind: 'diagnostics' };
  }
  return { href: '#/practice?tab=visuals', label: 'Open Visual Lab', icon: 'bi-play-circle', kind: 'visuals' };
}

function compactClue(question) {
  if (!question) return '';
  if (typeof question.clues === 'string' && question.clues.trim()) {
    const s = question.clues.trim().replace(/\s+/g, ' ');
    return s.length > 100 ? `${s.slice(0, 97)}…` : s;
  }
  if (Array.isArray(question.clues) && question.clues.length) {
    const first = question.clues[0];
    const s = String(typeof first === 'string' ? first : first?.clue || first?.text || '').trim().replace(/\s+/g, ' ');
    if (s) return s.length > 100 ? `${s.slice(0, 97)}…` : s;
  }
  return '';
}

/**
 * Deterministically builds offline FSRS discriminator flashcards from open mistakes.
 * Accepts `questionsById` as a Map, plain object, or array of question records.
 * Output cards are directly compatible with `addCards()`.
 */
export function buildDiscriminatorCards(openMisses, questionsById, opts = {}) {
  const { max = 10 } = opts && typeof opts === 'object' ? opts : {};
  if (!Array.isArray(openMisses) || !openMisses.length) return [];
  const cap = Math.max(0, Number(max) || 0);
  if (!cap) return [];

  const qMap = toQuestionMap(questionsById);
  const seen = new Set();
  const out = [];

  for (const a of openMisses) {
    if (!a || a.correct) continue;
    const q = a.questionId != null ? qMap.get(String(a.questionId)) || null : null;
    const concept = String(q?.concept || a.concept || 'Clinical Concept').trim();
    const system = String(q?.system || a.system || '').trim();
    const { correctOpt, chosenOpt } = findOptions(a, q);

    let cardQ = '';
    let cardA = '';

    if (chosenOpt && correctOpt && chosenOpt.id !== correctOpt.id && chosenOpt.text && correctOpt.text) {
      const clue = compactClue(q);
      cardQ = `Discriminator (${concept}): Why is "${correctOpt.text.trim()}" right instead of "${chosenOpt.text.trim()}"?${clue ? ` [Clue: ${clue}]` : ''}`;
      const rightWhy = String(correctOpt.explanation || 'Matches the decisive mechanistic and clinical pivot in the stem.').trim();
      const wrongWhy = String(chosenOpt.explanation || chosenOpt.trap || 'Distractor trap — lacks the decisive feature in this vignette.').trim();
      cardA = `${correctOpt.text.trim()}: ${rightWhy} | Why not ${chosenOpt.text.trim()}: ${wrongWhy}`;
    } else if (q?.flashcard?.q && q?.flashcard?.a) {
      cardQ = String(q.flashcard.q).trim();
      cardA = String(q.flashcard.a).trim();
    } else if (correctOpt?.text) {
      cardQ = `Discriminator (${concept}): What decisive clue confirms "${correctOpt.text.trim()}"?`;
      cardA = `${correctOpt.text.trim()}: ${String(correctOpt.explanation || 'Confirm via the primary mechanism and key stem finding.').trim()}`;
    } else if (a.concept) {
      cardQ = `Error-DNA Review (${concept}): What is the core mechanism and decisive USMLE discriminator for ${concept}?`;
      cardA = `Explain the first-principles mechanism of ${concept} and name the single clinical, lab, or imaging pivot that separates it from its top look-alike.`;
    }

    if (!cardQ || !cardA) continue;
    const key = cardQ.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      q: cardQ,
      a: cardA,
      type: 'Error-DNA discriminator',
      concept,
      system,
    });
    if (out.length >= cap) break;
  }

  return out;
}

/**
 * Builds a rich Chat prompt invoking Pillar 1's Live Generative Interactive Visual Studio.
 */
export function buildVisualRemediationPrompt({ concept = '', chosenText = '', correctText = '', archetype = '' } = {}) {
  const topic = String(concept || 'this clinical mechanism').trim();
  const chosen = String(chosenText || '').trim();
  const correct = String(correctText || '').trim();
  const compareClause =
    chosen && correct && chosen.toLowerCase() !== correct.toLowerCase()
      ? ` comparing "${correct}" vs "${chosen}" side by side`
      : correct
        ? ` showing why "${correct}" is the right answer`
        : '';

  const focusByArchetype = {
    lookalike_confusion: 'Highlight the single decisive side-by-side discriminator that separates these two look-alikes.',
    data_misread: 'Spotlight the exact waveform, imaging landmark, lab pattern, or formula pivot that clinches the diagnosis.',
    premature_closure: 'Expose the tempting distractor trap and anchor the stem pivot clue that rules it out.',
    mechanism_gap: 'Walk step by step through the causal chain from normal physiology to pathology.',
  };
  const focus = focusByArchetype[archetype] || focusByArchetype.mechanism_gap;

  return `Generate a live interactive multi-mode visual diagram for ${topic}${compareClause}. Include interactive data-mode states (Normal vs Pathology or Comparison), label active and fixed structures with data-role="moving" or data-role="static" plus data-legend, start with plain-English intuition first, and finish with the decisive USMLE pivot. ${focus}`;
}

function allocatePercentages(counts, total) {
  const pctMap = Object.fromEntries(ARCHETYPE_IDS.map((id) => [id, 0]));
  if (total <= 0) return pctMap;

  const entries = ARCHETYPE_IDS.map((id, idx) => {
    const raw = (counts[id] / total) * 100;
    const floor = Math.floor(raw);
    return { id, idx, count: counts[id], floor, rem: raw - floor };
  });

  let remainder = 100 - entries.reduce((sum, e) => sum + e.floor, 0);
  const byRem = entries
    .filter((e) => e.count > 0)
    .slice()
    .sort((a, b) => b.rem - a.rem || b.count - a.count || a.idx - b.idx);

  for (const e of entries) pctMap[e.id] = e.floor;
  for (let i = 0; i < remainder && byRem.length; i++) {
    const target = byRem[i % byRem.length];
    pctMap[target.id] += 1;
  }
  return pctMap;
}

/**
 * Computes the complete Error-DNA diagnostic profile and prioritized 1-tap remediation prescriptions.
 */
export function analyzeErrorDna(opts = {}) {
  const { attempts = [], questions = [], openMisses = null, lostMessages = [], now = Date.now(), days = 90 } =
    opts && typeof opts === 'object' ? opts : {};
  const attemptsArr = Array.isArray(attempts) ? attempts.filter(Boolean) : [];
  const qMap = toQuestionMap(questions);
  const lostArr = Array.isArray(lostMessages) ? lostMessages.filter(Boolean) : [];
  const cutoff = now - days * DAY;

  const recent = attemptsArr.filter((a) => a.at == null || Number(a.at) >= cutoff);
  const misses = recent.filter((a) => !a.correct);
  const openList = Array.isArray(openMisses) ? openMisses.filter((a) => a && !a.correct) : extractOpenMistakes(recent);

  const rushSeconds = rushThreshold(recent);
  const overconfidentCount = misses.filter((a) => a.confidence === 'sure').length;
  const rushedCount = rushSeconds ? misses.filter((a) => Number(a.seconds) > 0 && Number(a.seconds) < rushSeconds).length : 0;

  const counts = Object.fromEntries(ARCHETYPE_IDS.map((id) => [id, 0]));
  const archConcepts = Object.fromEntries(ARCHETYPE_IDS.map((id) => [id, new Map()]));
  const conceptStats = new Map();

  for (const a of misses) {
    const q = a.questionId != null ? qMap.get(String(a.questionId)) || null : null;
    const arch = classifyAttemptDna(a, q, { rushSeconds });
    counts[arch] += 1;

    const concept = String(q?.concept || a.concept || '').trim();
    const system = String(q?.system || a.system || '').trim();
    if (concept) {
      archConcepts[arch].set(concept, (archConcepts[arch].get(concept) || 0) + 1);
      const prev = conceptStats.get(concept) || {
        concept,
        system,
        count: 0,
        lastAt: -1,
        sampleQuestion: null,
        sampleAttempt: null,
      };
      prev.count += 1;
      if (!prev.system && system) prev.system = system;
      const at = Number(a.at) || 0;
      if (at >= prev.lastAt || (!prev.sampleQuestion && q)) {
        prev.lastAt = at;
        prev.sampleAttempt = a;
        prev.sampleQuestion = q || prev.sampleQuestion;
      }
      conceptStats.set(concept, prev);
    }
  }

  const totalMisses = misses.length;
  const openCount = openList.length;
  const lostCount = lostArr.length;
  const pctMap = allocatePercentages(counts, totalMisses);

  const profile = ARCHETYPE_IDS.map((id) => {
    const meta = ERROR_DNA_ARCHETYPES[id];
    const topConcepts = [...archConcepts[id].entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([name]) => name);
    return {
      ...meta,
      count: counts[id],
      pct: pctMap[id],
      topConcepts,
    };
  }).sort((a, b) => b.count - a.count || ARCHETYPE_IDS.indexOf(a.id) - ARCHETYPE_IDS.indexOf(b.id));

  const dominant = totalMisses > 0 && profile[0]?.count > 0 ? profile[0] : null;

  let topConcept = null;
  if (conceptStats.size) {
    const best = [...conceptStats.values()].sort((a, b) => b.count - a.count || b.lastAt - a.lastAt)[0];
    topConcept = {
      concept: best.concept,
      system: best.system,
      count: best.count,
      sampleQuestion: best.sampleQuestion,
      sampleAttempt: best.sampleAttempt,
    };
  } else if (lostArr.length) {
    const lostMsg = lostArr.find((m) => m.concept) || lostArr[0];
    if (lostMsg?.concept) {
      topConcept = {
        concept: String(lostMsg.concept).trim(),
        system: String(lostMsg.system || '').trim(),
        count: lostArr.length,
        sampleQuestion: null,
        sampleAttempt: null,
      };
    }
  }

  const prescriptions = [];
  if (totalMisses > 0 || lostCount > 0) {
    const { correctOpt, chosenOpt } = findOptions(topConcept?.sampleAttempt, topConcept?.sampleQuestion);
    const focusConcept = topConcept?.concept || dominant?.topConcepts?.[0] || 'your weakest mechanism';
    const focusSystem = topConcept?.system || '';
    const focusStem = topConcept?.sampleQuestion?.stem || '';

    const rxMap = {};

    rxMap.visual = {
      kind: 'visual',
      action: 'visual',
      label: topConcept?.concept ? `Live visual: ${topConcept.concept}` : 'Generate live interactive visual',
      detail: 'Open a multi-mode Normal vs Pathology diagram in Chat.',
      icon: 'bi-stars',
      concept: focusConcept,
      prompt: buildVisualRemediationPrompt({
        concept: focusConcept,
        chosenText: chosenOpt?.text || '',
        correctText: correctOpt?.text || '',
        archetype: dominant?.id || 'mechanism_gap',
      }),
    };

    if (openCount > 0) {
      const cardCount = Math.min(openCount, 10);
      rxMap.flashcards = {
        kind: 'flashcards',
        action: 'cards',
        label: `Make ${cardCount} discriminator card${cardCount === 1 ? '' : 's'}`,
        detail: 'Save offline FSRS contrast cards from your open misses.',
        icon: 'bi-stack',
        count: cardCount,
        concept: topConcept?.concept || '',
      };
    }

    const labRoute = routePracticeLab({
      concept: topConcept?.concept || '',
      system: focusSystem,
      stem: focusStem,
      archetype: dominant?.id || '',
    });
    rxMap.lab = {
      kind: 'lab',
      action: 'lab',
      label: labRoute.label,
      detail: topConcept?.concept
        ? `Matched hands-on drill for ${topConcept.concept}.`
        : `Targeted practice matched to ${dominant?.label || 'your study focus'}.`,
      icon: labRoute.icon,
      href: labRoute.href,
      labKind: labRoute.kind,
    };

    if (openCount > 0) {
      rxMap.retest = {
        kind: 'retest',
        action: 'retest',
        label: `Re-test ${openCount} open mistake${openCount === 1 ? '' : 's'}`,
        detail: 'Work through missed vignettes slowly in tutor mode.',
        icon: 'bi-arrow-repeat',
        count: openCount,
      };
    }

    const priorityByDominant = {
      mechanism_gap: ['visual', 'lab', 'flashcards', 'retest'],
      lookalike_confusion: ['flashcards', 'visual', 'lab', 'retest'],
      data_misread: ['lab', 'visual', 'flashcards', 'retest'],
      premature_closure: ['retest', 'lab', 'visual', 'flashcards'],
    };
    const order = priorityByDominant[dominant?.id] || ['visual', 'flashcards', 'lab', 'retest'];
    for (const k of order) {
      if (rxMap[k]) prescriptions.push(rxMap[k]);
    }
  }

  return {
    totalMisses,
    openCount,
    lostCount,
    rushSeconds,
    overconfidentCount,
    rushedCount,
    profile,
    dominant,
    topConcept,
    prescriptions,
  };
}

/**
 * Renders the Adaptive Error-DNA Coach card as sanitized HTML.
 * Strictly escapes all dynamic strings and emits zero inline event handlers.
 */
export function renderErrorDnaCard(report, { compact = false, title = 'Adaptive Error-DNA Coach' } = {}) {
  const r = report || {};
  const hasData = (r.totalMisses || 0) > 0 || (r.lostCount || 0) > 0;
  const safeTitle = escapeHtml(title);

  if (!hasData) {
    return `<div class="edna-card${compact ? ' edna-compact' : ''} edna-empty" data-edna-card="1">
      <div class="edna-head">
        <div class="edna-head-main">
          <span class="edna-eyebrow"><i class="bi bi-fingerprint me-1"></i>Error-DNA Coach</span>
          <h3 class="edna-title">${safeTitle}</h3>
        </div>
        <span class="edna-badge">Ready</span>
      </div>
      <p class="edna-empty-copy">As you answer questions or flag confusing lessons, Error-DNA diagnoses whether misses come from mechanism gaps, look-alike confusion, data/ECG/imaging misreads, or premature closure — and builds 1-tap interactive visuals, offline FSRS discriminator cards, and lab drills.</p>
      <div class="edna-rx-grid">
        <button type="button" class="edna-rx-btn edna-rx-lab" data-edna-action="lab" data-edna-href="#/practice?tab=visuals">
          <i class="bi bi-play-circle"></i>
          <span><b>Explore Visual Lab</b><small>Interactive mechanisms &amp; generative diagrams</small></span>
        </button>
        <button type="button" class="edna-rx-btn edna-rx-lab" data-edna-action="lab" data-edna-href="#/practice?tab=diagnostics">
          <i class="bi bi-soundwave"></i>
          <span><b>Try Imaging &amp; Sounds</b><small>Heart murmurs, lung sounds &amp; radiology pins</small></span>
        </button>
      </div>
    </div>`;
  }

  const dom = r.dominant;
  const domTone = escapeHtml(dom?.tone || 'hema');
  const domIcon = escapeHtml(dom?.icon || 'bi-stars');
  const domLabel = dom ? escapeHtml(dom.label) : 'Concept Clarification Needed';
  const domSummary = dom
    ? escapeHtml(dom.summary)
    : 'You flagged lessons that lost you — turn them into an interactive visual breakdown.';
  const domRx = dom ? escapeHtml(dom.prescription) : 'Launch a live multi-mode visual diagram in Chat.';

  const metaPills = [];
  if (r.openCount > 0) metaPills.push(`<span class="edna-pill">${escapeHtml(String(r.openCount))} open mistake${r.openCount === 1 ? '' : 's'}</span>`);
  if (r.rushedCount > 0) metaPills.push(`<span class="edna-pill edna-pill-warn"><i class="bi bi-stopwatch me-1"></i>${escapeHtml(String(r.rushedCount))} rushed</span>`);
  if (r.overconfidentCount > 0) metaPills.push(`<span class="edna-pill edna-pill-warn"><i class="bi bi-exclamation-diamond me-1"></i>${escapeHtml(String(r.overconfidentCount))} overconfident</span>`);
  if (r.lostCount > 0) metaPills.push(`<span class="edna-pill"><i class="bi bi-question-circle me-1"></i>${escapeHtml(String(r.lostCount))} flagged lesson${r.lostCount === 1 ? '' : 's'}</span>`);
  if (r.topConcept?.concept) metaPills.push(`<span class="edna-pill edna-pill-focus">Top leak: ${escapeHtml(r.topConcept.concept)}</span>`);

  const profileRows = (Array.isArray(r.profile) ? r.profile : [])
    .filter((row) => (!compact ? true : row.count > 0))
    .slice(0, compact ? 3 : 4);

  const barsHtml =
    r.totalMisses > 0 && profileRows.length
      ? `<div class="edna-bars">${profileRows
          .map((row) => {
            const tone = escapeHtml(row.tone || 'hema');
            const concepts = !compact && row.topConcepts?.length
              ? `<div class="edna-bar-concepts">${row.topConcepts.map((c) => escapeHtml(c)).join(' · ')}</div>`
              : '';
            return `<div class="edna-bar-row${row.count ? '' : ' is-zero'}">
              <div class="edna-bar-head">
                <span class="edna-bar-label"><i class="bi ${escapeHtml(row.icon || 'bi-circle')} me-1"></i>${escapeHtml(row.label)}</span>
                <span class="edna-bar-stat"><b>${escapeHtml(String(row.pct))}%</b> <small>(${escapeHtml(String(row.count))})</small></span>
              </div>
              <div class="edna-bar-track"><span class="edna-bar-fill edna-tone-${tone}" style="width:${Math.max(0, Math.min(100, Number(row.pct) || 0))}%"></span></div>
              ${concepts}
            </div>`;
          })
          .join('')}</div>`
      : '';

  const rxList = (Array.isArray(r.prescriptions) ? r.prescriptions : []).slice(0, compact ? 3 : 4);
  const rxHtml = rxList.length
    ? `<div class="edna-rx-grid">${rxList
        .map((rx, idx) => {
          const action = rx.action || (rx.kind === 'flashcards' ? 'cards' : rx.kind);
          const hrefAttr = rx.href ? ` data-edna-href="${escapeHtml(safeHref(rx.href))}"` : '';
          return `<button type="button" class="edna-rx-btn edna-rx-${escapeHtml(action)}" data-edna-action="${escapeHtml(action)}" data-edna-index="${idx}"${hrefAttr}>
            <i class="bi ${escapeHtml(rx.icon || 'bi-arrow-right-circle')}"></i>
            <span><b>${escapeHtml(rx.label)}</b><small>${escapeHtml(rx.detail || '')}</small></span>
          </button>`;
        })
        .join('')}</div>`
    : '';

  return `<div class="edna-card${compact ? ' edna-compact' : ''}" data-edna-card="1">
    <div class="edna-head">
      <div class="edna-head-main">
        <span class="edna-eyebrow"><i class="bi bi-fingerprint me-1"></i>Error-DNA Coach</span>
        <h3 class="edna-title">${safeTitle}</h3>
      </div>
      ${dom ? `<span class="edna-badge edna-tone-${domTone}">${escapeHtml(String(dom.pct))}% ${domLabel}</span>` : `<span class="edna-badge">${escapeHtml(String(r.lostCount))} flagged</span>`}
    </div>
    <div class="edna-dominant edna-tone-${domTone}">
      <div class="edna-dom-icon"><i class="bi ${domIcon}"></i></div>
      <div class="edna-dom-body">
        <div class="edna-dom-label">${domLabel}</div>
        <p class="edna-dom-summary">${domSummary}</p>
        <p class="edna-dom-rx"><strong>Prescription:</strong> ${domRx}</p>
      </div>
    </div>
    ${metaPills.length ? `<div class="edna-meta">${metaPills.join('')}</div>` : ''}
    ${barsHtml}
    ${rxHtml}
  </div>`;
}

/**
 * Attaches click listeners to rendered Error-DNA prescription buttons via addEventListener.
 */
export function wireErrorDnaCard(container, report, { onVisual, onMakeCards, onRetest, onNavigate } = {}) {
  if (!container || typeof container.querySelectorAll !== 'function') return;
  const buttons = container.querySelectorAll('[data-edna-action]');
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const action = btn.dataset.ednaAction;
      const idx = btn.dataset.ednaIndex != null ? Number(btn.dataset.ednaIndex) : -1;
      const rx = idx >= 0 && Array.isArray(report?.prescriptions) ? report.prescriptions[idx] : null;

      if (action === 'visual') {
        const prompt =
          rx?.prompt ||
          buildVisualRemediationPrompt({
            concept: report?.topConcept?.concept || '',
            archetype: report?.dominant?.id || 'mechanism_gap',
          });
        onVisual?.(prompt, rx);
      } else if (action === 'cards') {
        onMakeCards?.(rx, report);
      } else if (action === 'retest') {
        onRetest?.(rx, report);
      } else if (action === 'lab') {
        const href = safeHref(rx?.href || btn.dataset.ednaHref || '#/practice?tab=visuals') || '#/practice?tab=visuals';
        onNavigate?.(href, rx);
      }
    });
  }
}
