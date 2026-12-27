/*
 * Deck classification for flashcards: every card belongs to one deck, and decks sit under
 * either the basic sciences or the clinical specialties, so a large collection stays
 * organised instead of being one scattered list.
 *
 * Pure functions (no DOM, no storage) so they can be tested directly.
 */

import { USMLE_SUBJECTS } from './subjects.js';

export const CATEGORIES = {
  basic: { label: 'Foundational & basic science', icon: 'bi-diagram-2' },
  clinical: { label: 'Clinical specialties', icon: 'bi-hospital' },
  anki: { label: 'Imported Anki decks', icon: 'bi-box-arrow-in-down' },
};

/** Deck order within each category. */
export const DECKS = {
  // The USMLE Step 1 subjects, in the order question banks such as UWorld list them.
  basic: USMLE_SUBJECTS.concat('General principles'),
  clinical: [
    'Cardiology', 'Pulmonology', 'Nephrology', 'Endocrinology', 'Gastroenterology & Hepatology', 'Hematology & Oncology', 'Infectious disease',
    'Neurology', 'Psychiatry', 'Obstetrics & Gynecology', 'Pediatrics', 'Surgery & Emergency', 'Musculoskeletal & Rheumatology', 'Dermatology',
    'Preventive medicine, Biostatistics & Ethics', 'General clinical',
  ],
};
export const deckCategory = (deck) => (DECKS.basic.includes(normaliseDeck(deck)) ? 'basic' : 'clinical');

/** Decks saved under earlier names keep working. */
const LEGACY_DECKS = { 'Behavioural science': 'Behavioral science', 'Biochemistry & Genetics': 'Biochemistry' };
const GENETIC = /\b(inherit\w*|autosomal|x[- ]linked|chromosom\w*|gene\b|genes\b|allele|trinucleotide|karyotype|imprinting|mosaicism|penetrance|hardy[- ]weinberg|mutation)\b/i;
export function normaliseDeck(deck, card = null) {
  if (deck === 'Biochemistry & Genetics' && card && GENETIC.test(`${card.q || ''} ${card.a || ''}`)) return 'Genetics';
  return LEGACY_DECKS[deck] || deck;
}

/** A knowledge-graph system maps to a clinical deck (used when the card is clinical). */
const SYSTEM_TO_CLINICAL = {
  Cardiovascular: 'Cardiology',
  Respiratory: 'Pulmonology',
  Renal: 'Nephrology',
  Endocrine: 'Endocrinology',
  Gastrointestinal: 'Gastroenterology & Hepatology',
  'Hematology & Oncology': 'Hematology & Oncology',
  'Microbiology & Infectious disease': 'Infectious disease',
  Neurology: 'Neurology',
  Psychiatry: 'Psychiatry',
  'Reproductive & Musculoskeletal': 'Musculoskeletal & Rheumatology',
  'Biostatistics, Ethics & Prevention': 'Preventive medicine, Biostatistics & Ethics',
  Pharmacology: 'Pharmacology',
  Immunology: 'Immunology',
  Pediatrics: 'Pediatrics',
  'Obstetrics & Gynecology': 'Obstetrics & Gynecology',
  'Surgery & Emergency': 'Surgery & Emergency',
  Dermatology: 'Dermatology',
  Foundations: 'General principles',
};

/* Discipline cues, checked in order: the first that matches wins. */
const DISCIPLINE_RULES = [
  ['Pharmacology', /\b(drug|dose|dosing|half[- ]life|receptor (agonist|antagonist)|agonist|antagonist|inhibitor of|blocks? the .*receptor|pharmacokinetic|pharmacodynamic|first[- ]pass|cyp\d|adverse effect|side effect|contraindicat\w+|toxicity of|antidote|mechanism of action)\b/i],
  ['Microbiology', /\b(bacteri\w*|virus\w*|viral|fungal|fungus|parasit\w*|protozo\w*|helminth|gram[- ](positive|negative)|culture|organism|toxin|spore|capsule|biofilm|antibiotic resistance|pathogen)\b/i],
  ['Immunology', /\b(antibod\w*|antigen|immunoglobulin|complement|t[- ]cell|b[- ]cell|mhc|hla|cytokine|interleukin|hypersensitivity|autoimmun\w*|vaccine response|immunodeficien\w*)\b/i],
  ['Biostatistics', /\b(sensitivity|specificity|predictive value|likelihood ratio|odds ratio|relative risk|number needed to (treat|harm)|confidence interval|p[- ]value|type (i|ii|1|2) error|statistical power|study design|cohort study|case[- ]control|randomi[sz]ed|bias\b|confound\w*|incidence|prevalence)\b/i],
  ['Embryology', /\b(embryo\w*|fetal development|pharyngeal (arch|pouch|cleft)|neural (tube|crest)|somite|gastrulation|germ layer|ectoderm|mesoderm|endoderm|derivative of|develops from)\b/i],
  ['Genetics', GENETIC],
  ['Biochemistry', /\b(enzyme|substrate|cofactor|coenzyme|vitamin|deficiency of vitamin|glycolysis|gluconeogenesis|krebs|citric acid cycle|beta[- ]oxidation|urea cycle|amino acid|nucleotide|purine|pyrimidine|dna|rna|transcription|translation|glycogen|lysosomal storage)\b/i],
  ['Anatomy', /\b(anatom\w*|nerve|innervat\w*|artery|arterial supply|vein|venous drainage|muscle|ligament|foramen|fossa|dermatome|lymphatic drainage|origin and insertion|course of the)\b/i],
  ['Histology', /\b(histolog\w*|epitheli\w* type|cell junction|tight junction|desmosome|hemidesmosome|organelle|cilia|microvilli|basement membrane|stain(s|ed)? for normal|normal tissue)\b/i],
  ['Pathology', /\b(biopsy|gross specimen|morpholog\w*|necrosis|apoptosis|dysplasia|metaplasia|neoplas\w*|carcinoma|sarcoma|granuloma|amyloid|inclusion bod\w*|stain\w*|microscop\w*)\b/i],
  ['Physiology', /\b(physiolog\w*|homeostas\w*|feedback|gradient|pressure|compliance|resistance|filtration|reabsorb\w*|secret\w*|action potential|depolaris\w*|depolariz\w*|contractility|preload|afterload|cardiac output|osmo\w*|oncotic|clearance|ventilation|perfusion|shunt)\b/i],
  ['Pathophysiology', /\b(pathophysiolog\w*|pathogenesis|mechanism of (disease|injury|the (symptom|sign|finding))|why does .* (cause|lead to|result in) (the )?(symptom|sign|edema|hypo\w*|hyper\w*))\b/i],
  ['Behavioral science', /\b(behaviou?ral|psychosocial|grief|coping|defen[cs]e mechanism|developmental milestone|learning theory)\b/i],
];

/* Cues that a card is about caring for a patient rather than the science underneath. */
const CLINICAL_CUE = /\b(next best step|most appropriate|management of|manage\b|treat(ment|ed|s)? (of|with|the patient)|first[- ]line|admit|discharge|disposition|screening|prophylaxis|follow[- ]up|monitor\w* therapy|when to (start|stop|refer)|indication for|diagnos(is|e|tic) (of|approach)|work[- ]?up|which test|initial test|guideline|counsel\w*|prognosis|complication of .* treatment)\b/i;

const SPECIALTY_CUE = [
  ['Obstetrics & Gynecology', /\b(pregnan\w*|obstetric|gestation\w*|prenatal|postpartum|labou?r|eclampsia|menstrual|uterine|ovarian|cervical (cancer|screening)|contracept\w*)\b/i],
  ['Pediatrics', /\b(neonat\w*|newborn|infant|child\w*|paediatric|pediatric|milestone|kawasaki|bronchiolitis|croup)\b/i],
  ['Surgery & Emergency', /\b(surger\w*|surgical|operat\w*|postoperative|trauma|resuscitat\w*|acute abdomen|appendicitis|obstruction|emergency department|triage|atls)\b/i],
  ['Dermatology', /\b(rash|skin lesion|dermatit\w*|psorias\w*|eczema|urticaria|melanoma|dermatolog\w*)\b/i],
];

const text = (card) => `${card?.q || ''} ${card?.a || ''} ${card?.topic || ''} ${card?.type || ''}`;

/**
 * Decides a card's deck.
 *   card: { q, a, topic, exam }
 *   concept: the knowledge-graph concept it is linked to, if any ({ system })
 * Returns { deck, category }.
 */
export function classifyCard(card, concept = null) {
  const t = text(card);
  const system = concept?.system || '';

  // 1. An explicit discipline in the wording wins: this is basic science whatever organ it concerns.
  for (const [deck, re] of DISCIPLINE_RULES) {
    if (re.test(t)) {
      // …unless the card is clearly about managing a patient with that drug or organism.
      if (CLINICAL_CUE.test(t) && (deck === 'Microbiology' || deck === 'Pharmacology')) break;
      return { deck, category: deckCategory(deck) };
    }
  }

  // 2. A named specialty in the wording.
  for (const [deck, re] of SPECIALTY_CUE) if (re.test(t)) return { deck, category: 'clinical' };

  // 3. Otherwise use the concept's system, as clinical when the card is about patient care.
  const clinical = CLINICAL_CUE.test(t) || card?.exam === 'step2ck' || card?.exam === 'step3';
  if (system) {
    if (!clinical && (system === 'Foundations' || system === 'Pharmacology' || system === 'Immunology')) {
      const deck = system === 'Foundations' ? 'General principles' : system;
      return { deck, category: 'basic' };
    }
    const deck = SYSTEM_TO_CLINICAL[system] || 'General clinical';
    if (!clinical && deck !== 'General clinical') {
      // An organ-system card with no clinical cue is still physiology/pathology teaching.
      return { deck: 'Physiology', category: 'basic', system: deck };
    }
    return { deck, category: deckCategory(deck) };
  }
  return clinical ? { deck: 'General clinical', category: 'clinical' } : { deck: 'General principles', category: 'basic' };
}

/** Groups cards into { basic: [{deck, cards, due}], clinical: [...], anki: [...] }, decks in fixed order. */
export function groupCards(cards, now = Date.now()) {
  const byDeck = new Map();
  for (const c of cards) {
    const deck = normaliseDeck(c.deck || 'General principles', c);
    const cat = c.category || (c.source === 'anki' ? 'anki' : deckCategory(deck));
    const key = `${cat}::${deck}`;
    const entry = byDeck.get(key) || { deck, category: cat, cards: [], due: 0 };
    entry.cards.push(c);
    if ((c.due || 0) <= now) entry.due++;
    byDeck.set(key, entry);
  }
  const out = { basic: [], clinical: [], anki: [] };
  for (const cat of ['basic', 'clinical']) {
    const seen = new Set();
    for (const deck of DECKS[cat]) {
      const e = byDeck.get(`${cat}::${deck}`);
      if (e) { out[cat].push(e); seen.add(deck); }
    }
    for (const e of byDeck.values()) {
      if (e.category === cat && !seen.has(e.deck)) out[cat].push(e);
    }
  }
  for (const e of byDeck.values()) {
    if (e.category === 'anki') out.anki.push(e);
  }
  out.anki.sort((a, b) => a.deck.localeCompare(b.deck, undefined, { numeric: true, sensitivity: 'base' }));
  return out;
}

/** Classifies a due card into Anki's 3 counters: 'new' (blue), 'learn' (red), 'review' (green), or 'later'. */
export function cardBucket(c, now = Date.now()) {
  if (!c) return 'later';
  if ((c.due || 0) > now) return 'later';
  if (c.state === 'learning' || c.state === 'relearning' || ((c.lapses || 0) > 0 && (c.interval || 0) < 1)) return 'learn';
  if (!c.reps || c.state === 'new') return 'new';
  return 'review';
}

const NAT_SORT = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Builds an AnkiDroid-style collapsible deck tree from flat flashcards.
 *  - Imported Anki decks split on `::` (e.g. `SBA::UWorld::2026::Block 1`) with natural numeric sorting.
 *  - SmartMedicineLM decks nest neatly under `Foundational & basic science` and `Clinical specialties`.
 *  - Every parent node aggregates recursive `total`, `due`, `newCount`, `learnCount`, `reviewCount`, and `cards`.
 */
export function buildDeckTree(cards, now = Date.now()) {
  const rootMap = new Map();

  const ensureNode = (map, key, name, fullPath, category) => {
    let node = map.get(key);
    if (!node) {
      node = {
        key,
        name,
        fullPath,
        category,
        cards: [],
        childrenMap: new Map(),
        children: [],
        total: 0,
        due: 0,
        newCount: 0,
        learnCount: 0,
        reviewCount: 0,
      };
      map.set(key, node);
    }
    return node;
  };

  for (const c of cards) {
    const deck = normaliseDeck(c.deck || 'General principles', c);
    const cat = c.category || (c.source === 'anki' ? 'anki' : deckCategory(deck));
    const bucket = cardBucket(c, now);
    const segments =
      cat === 'anki'
        ? deck.split('::').map((s) => s.trim()).filter(Boolean)
        : [CATEGORIES[cat]?.label || 'Decks', deck];
    if (!segments.length) segments.push('Anki Deck');

    let curMap = rootMap;
    let prefix = '';
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      prefix = i === 0 ? `${cat}::${seg}` : `${prefix}::${seg}`;
      const fullPath = cat === 'anki' ? segments.slice(0, i + 1).join('::') : i === 0 ? CATEGORIES[cat].label : deck;
      const node = ensureNode(curMap, prefix, seg, fullPath, cat);
      node.cards.push(c);
      node.total++;
      if (bucket !== 'later') node.due++;
      if (bucket === 'new') node.newCount++;
      else if (bucket === 'learn') node.learnCount++;
      else if (bucket === 'review') node.reviewCount++;
      curMap = node.childrenMap;
    }
  }

  const finalize = (map) => {
    const arr = [...map.values()];
    for (const n of arr) {
      n.children = finalize(n.childrenMap);
      delete n.childrenMap;
    }
    arr.sort((a, b) => {
      // Keep imported Anki roots first, then Basic, then Clinical; natural numeric sort within each
      const rank = (x) => (x.category === 'anki' ? 0 : x.category === 'basic' ? 1 : 2);
      return rank(a) - rank(b) || NAT_SORT(a, b);
    });
    return arr;
  };

  return finalize(rootMap);
}
