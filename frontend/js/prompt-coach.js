/*
 * Prompt coach. Looks at what the learner has typed or pasted, works out what kind of thing
 * it is (a topic, a passage from a book, a question vignette, lab values, a question), and
 * proposes the prompts most likely to produce real understanding of that input. Uses the
 * knowledge graph to make topic prompts specific: the right differential to compare with,
 * the prerequisites, the classic finding to explain.
 *
 * Pure logic: pass the graph in, so this can be tested without a browser.
 */

const VIGNETTE_AGE = /\b\d{1,3}[- ](year|month|week|day)s?[- ]old\b|\b\d{1,3} ?(yo|y\/o)\b|\b\d{1,3}[MF]\b|\b(newborn|neonate|infant|toddler)\b/i;
const VIGNETTE_CLUE = /\b(presents?|presented|brought|comes to|complains?|develops?|admitted|history of|examination|physical exam|vital signs|temperature|pulse|blood pressure|respirations|laboratory|labs? show|emergency department|urinalysis|biopsy|auscultation)\b/i;
const ASKS = /\b(which of the following|most likely|next best step|most appropriate|best explains|best initial|most accurate)\b/i;
const LAB_VALUE = /\b\d+(\.\d+)?\s?(mg\/dl|mmol\/l|meq\/l|g\/dl|u\/l|iu\/l|mm hg|mmhg|%|\/mm3|pg\/ml|ng\/ml|µmol\/l|umol\/l)\b|\bph\s?7\.\d/i;
const LAB_PANEL_ITEM = /\b(na\+?|k\+?|cl-?|hco3-?|bun|cr|creatinine|glucose|ca2?\+?|mg2?\+?|po4|pco2|pao2|spo2|fio2|ast|alt|alp|ggt|bilirubin|albumin|wbc|hb|hgb|hct|plt|inr|ptt|tsh|hba1c|lactate|troponin|d-dimer|ferritin|mcv|anion gap|ag)\s*[:=]?\s*\d+(\.\d+)?\b/i;
const LAB_ANY = new RegExp(`${LAB_PANEL_ITEM.source}|${LAB_VALUE.source}`, 'gi');

const words = (t) => t.trim().split(/\s+/).filter(Boolean);
const sentences = (t) => (t.match(/[.!?](\s|$)/g) || []).length;

/** What kind of input is this? */
export function classifyInput(raw = '') {
  const t = String(raw).trim();
  if (!t) return 'empty';
  const n = words(t).length;
  const isVignette = VIGNETTE_AGE.test(t) && (VIGNETTE_CLUE.test(t) || ASKS.test(t) || n > 30);
  if (isVignette) return 'vignette';
  const labs = (t.match(LAB_ANY) || []).length;
  if (labs >= 2) return 'labs';
  if (n > 45 || sentences(t) >= 3) return 'passage';
  if (/\?$/.test(t) || /^(what|why|how|when|which|who|where|is|are|does|do|can|should|explain|describe)\b/i.test(t)) return 'question';
  if (n <= 8) return 'topic';
  return 'question';
}

const clip = (t, max = 60) => (t.length > max ? `${t.slice(0, max - 1).trim()}…` : t);

/**
 * Up to `max` suggestions: [{ label, prompt, why }]. `prompt` is the full text to send; for
 * pasted material it wraps the learner's text so nothing is lost.
 *   ctx: { graph, exam: 'step1'|'step2ck'|'step3', pinned: { title, page } }
 */
export function suggestPrompts(raw = '', ctx = {}, max = 5) {
  const text = String(raw).trim();
  const kind = classifyInput(text);
  const exam = ctx.exam || 'step1';
  const clinical = exam !== 'step1';
  const out = [];
  const add = (label, prompt, why) => out.length < max && !out.some((o) => o.label === label) && out.push({ label, prompt, why });

  if (ctx.pinned && (kind === 'empty' || kind === 'topic' || kind === 'question')) {
    const where = `page ${ctx.pinned.page} of "${ctx.pinned.title}"`;
    add('Explain this page from zero', `Explain ${where} from zero: the central idea first, then the causal mechanism, then why it matters clinically.`, 'Uses the page you pinned');
    add('Hardest idea on this page', `What is the hardest concept on ${where}? Teach it to me step by step with a concrete mental model.`, 'Targets the sticking point');
    add('Questions from this page', `Write 3 graded USMLE-style questions testing ${where} (recall → mechanism → vignette). Do not reveal the answers until I reply.`, 'Checks you really understood it');
    add('Exam traps on this page', `What are the top NBME traps and look-alike discriminators on ${where}? End with a 1-sentence anchor.`, 'Turns notes into exam points');
    add('Flashcards from this page', `Make 6 mechanism-based flashcards from ${where} (questions requiring causal reconstruction, not trivia).`, 'For spaced repetition');
  }

  switch (kind) {
    case 'vignette':
      add('Walk me through it', `Walk me through this vignette like an NBME tutor: decode decisive vs supporting clues, build the differential, derive the answer mechanistically, run an NBME Trap Autopsy on the #1 runner-up, and state what single change would make each other option right.\n\n${text}`, 'Builds full exam reasoning and trap immunity');
      add('Hint only, no answer', `Don't give me the answer yet. Point me to the single most decisive clue in this vignette and ask me what mechanism or differential branch it opens.\n\n${text}`, 'Lets you do the thinking first');
      add(
        exam === 'step3' ? 'Next best step & CCS orders' : clinical ? 'Next best step and why' : 'Mechanism behind the answer',
        exam === 'step3'
          ? `For this vignette, walk through the Step 3 management algorithm: immediate stabilization and initial orders, disposition (ED/ward/ICU/discharge), monitoring and reassessment triggers, escalation if the patient fails to improve, and why the #1 tempting wrong order fails.\n\n${text}`
          : clinical
            ? `For this vignette, run the Step 2 CK management algorithm: stabilize if unstable → best initial test → most accurate confirmatory test → first-line therapy → why the #1 runner-up step is wrong here → what single detail (instability, pregnancy, allergy) changes the answer.\n\n${text}`
            : `Trace the 2nd- and 3rd-order USMLE Step 1 leap in this vignette: link every clinical and lab finding in the stem down to the exact molecular receptor, enzyme, pathway, or histology as a causal chain.\n\n${text}`,
        exam === 'step3' ? 'How Step 3 & CCS examine it' : clinical ? 'How Step 2 CK examines it' : 'How Step 1 examines it'
      );
      add('NBME trap & stem flip', `Expose the #1 NBME trap in this vignette (why the runner-up fools students and the single word that rules it out), then flip one key detail in the stem so that runner-up becomes correct.\n\n${text}`, 'Trains discrimination between look-alikes');
      add('Turn it into flashcards', `Make 4 high-yield mechanism and distractor-trap flashcards from the concepts this vignette tests.\n\n${text}`, 'For spaced repetition');
      break;
    case 'passage':
      add('Explain in plain language', `Explain what this passage is saying in plain language first, then derive the underlying mechanism, then explain how USMLE examiners test it. Define every technical term.\n\n${text}`, 'Understand before memorising');
      add('What must I remember?', `Triage this passage into Must know, Should know, and Can skip — then give the single mental model and #1 exam trap that tie it together.\n\n${text}`, 'The 80/20 of the passage');
      add('Draw the causal chain', `Turn the process described in this passage into a causal chain from trigger to clinical consequence, plus a clean diagram if it clarifies the relationships.\n\n${text}`, 'Makes the logic visible');
      add('What does it assume I know?', `What prerequisite ideas does this passage assume I already understand? Teach those briefly from first principles, then re-explain the passage.\n\n${text}`, 'Finds your hidden gap');
      add('Test me on this', `Ask me 3 graded exam-style questions on this passage (recall → 2nd-order mechanism → clinical application). Wait for my answers.\n\n${text}`, 'Active recall');
      break;
    case 'labs':
      add('Interpret these results', `Interpret these lab results step by step: compute any key ratios or compensation (anion gap, Winter's formula, corrected Ca/Na, AST:ALT if applicable), identify the unifying pattern, state the most likely diagnosis, and flag immediate red flags.\n\n${text}`, 'Patterns and math, not isolated values');
      add('Why is each value abnormal?', `For each abnormal value here, derive the exact physiology and molecular mechanism driving it in that direction.\n\n${text}`, 'Mechanism behind the numbers');
      add('What would I order next?', `Given these results, what is the single best next test that changes management, what is the confirmatory gold standard, and how does each result narrow the differential?\n\n${text}`, 'Diagnostic reasoning');
      add(
        clinical ? 'Stabilise & treat now' : 'Trace to the organ defect',
        clinical
          ? `Given these results, what immediate stabilization or threshold-triggered treatment is needed right now, what is first-line therapy, and what contraindication must I check first?\n\n${text}`
          : `Trace this exact lab signature back to the underlying transporter, hormone, enzyme, or cellular defect as a causal chain.\n\n${text}`,
        clinical ? 'Immediate Step 2/3 action' : '2nd-order Step 1 leap'
      );
      add('What mimics this pattern?', `Name the top 2 look-alike conditions that produce a similar lab panel and the single lab value or bedside clue that separates them.\n\n${text}`, 'Prevents differential traps');
      break;
    case 'topic':
    case 'question': {
      const concept = ctx.graph?.match?.(text) || ctx.graph?.find?.(text) || null;
      const name = concept?.name || (kind === 'topic' ? text : null);
      if (name) {
        add('Teach me from zero', `Teach me ${name} from absolute zero.`, 'Full layered lesson');
        const diff = concept?.relations?.find((r) => r.type === 'differential_of');
        if (diff) add(`Compare with ${clip(diff.target, 26)}`, `Compare ${name} vs ${diff.target}: the mechanism that separates them, why the runner-up fools students, and the single most reliable finding that distinguishes them.`, 'The classic exam confusion');
        const finding = concept?.relations?.find((r) => r.type === 'presents_with' || r.type === 'causes');
        if (finding) add(`Why ${clip(finding.target.toLowerCase(), 28)}?`, `Why does ${name} cause ${finding.target.toLowerCase()}? Derive it as a 2nd-order causal chain from first principles.`, 'Derive the finding, not memorise it');
        const prereqs = concept && ctx.graph?.prerequisites ? ctx.graph.prerequisites(concept.id, 1).map((p) => p.concept.name) : [];
        if (prereqs.length) add('What do I need first?', `Before ${name}, briefly teach me ${prereqs.slice(0, 3).join(', ')}, then show how they lead into ${name}.`, 'Fixes the foundation');
        add(
          clinical ? 'Management algorithm' : 'Illness script & leap',
          clinical
            ? `Give me the ${exam === 'step3' ? 'Step 3 management & disposition' : 'Step 2 CK management'} algorithm for ${name}: stabilize → best initial test → most accurate test → first-line therapy → what changes if unstable, pregnant, or allergic.`
            : `Build the Step 1 illness script and 2nd-order molecular leap for ${name}: Epidemiology → Pathophysiology → Classic Triad → Gold-Standard Test → First-Line Rx → Fatal Complication → #1 NBME Trap.`,
          clinical ? 'Step 2/3 decision tree' : 'High-yield board mental model'
        );
        add(clinical ? 'Give me a case' : 'Give me a clinical case', `Give me a clinical case on ${name} and let me reason through it before you explain.`, 'Applied reasoning');
        add('2-minute review', `Give me a 2-minute high-yield review of ${name}: core chain, #1 look-alike discriminator, classic trap, and 3 rapid recall checks.`, 'Quick revision');
        add('Test me', `Test me on ${name} with graded questions from recall to 2nd-order application. Wait for my answers.`, 'Active recall');
      }
      if (kind === 'question' && text.length > 10) {
        add('Answer, then explain why', `${text}\n\nAnswer directly first, derive why from first principles, and explain why the #1 tempting alternative is wrong.`, 'Direct answer plus the reasoning');
        add("Explain it like I'm new", `${text}\n\nI am new to this: explain it in plain language, defining every term, before building the full mechanism.`, 'Beginner-friendly');
        add('Expose the exam trap', `${text}\n\nAnswer directly, then expose the classic NBME trap here and the single clue that rules out the #1 distractor.`, 'Board-style precision');
      }
      break;
    }
    default:
      break;
  }
  return out;
}

/* ------------------------------------------------------------------ prompt library */
/** Categorised templates; text inside [brackets] is a placeholder the learner replaces. */
export const PROMPT_LIBRARY = [
  {
    title: 'Learn a topic',
    items: [
      ['From absolute zero', 'Teach me [topic] from absolute zero: plain-language core first, then first-principles mechanism, clinical presentation, and high-yield exam links.'],
      ['Illness script & classic presentation', 'Build a complete USMLE illness script for [disease]: Epidemiology → Pathophysiology → Classic Triad/Presentation → Gold-Standard Test → First-Line Rx → Fatal Complication.'],
      ['2nd/3rd-order USMLE leap', 'For [disease or clinical symptom], trace the 2nd- and 3rd-order USMLE leap all the way from bedside presentation down to the exact molecular receptor, enzyme, or histology.'],
      ['High-yield visual mental model', 'Give me a high-yield visual mental model of [topic]: one clean Mermaid diagram, one step-by-step causal chain, and one unforgettable 1-sentence spatial anchor.'],
      ['Just the core 20%', 'What is the core 20% of [topic] that explains 80% of exam questions? Give the one mental model that lets me derive the rest.'],
      ['Prerequisites first', 'What prerequisites must I master before [topic]? Teach those briefly from first principles, then show how they unlock [topic].'],
    ],
  },
  {
    title: 'Question vignettes & NBME traps',
    items: [
      ['Walk me through a vignette', 'Walk me through this vignette: decode each clue, build the differential, derive the answer mechanistically, and explain why each distractor fails.\n\n[paste the vignette]'],
      ['NBME Trap Autopsy', 'Do an NBME Trap Autopsy on [topic or pasted vignette]: explain why the #1 distractor fools strong students, name the single word or clue in the stem that rules it out, and show what would have to change to make that distractor right.'],
      ['Hint, not the answer', 'Do not reveal the answer yet. Point me to the single most decisive clue in this vignette and ask me what mechanism or diagnosis it suggests.\n\n[paste the vignette]'],
      ['Why was I wrong?', 'I chose [my option] but the answer was [correct answer]. Diagnose my exact reasoning error (knowledge gap, misread clue, or distractor trap) and give one rule so I never miss this again.\n\n[paste the vignette]'],
      ['Change one detail', 'Change one key detail in this vignette so the runner-up answer becomes correct, and explain the exact clinical pivot and mechanism.\n\n[paste the vignette]'],
    ],
  },
  {
    title: 'Clinical reasoning & Step 2/3',
    items: [
      ['Step 2/3 management algorithm', 'Give me the Step 2 CK / Step 3 management algorithm for [condition]: Stabilize (ABCDE) → Best initial test → Most accurate confirmatory test → First-line therapy → What changes if the patient is unstable, pregnant, or allergic.'],
      ['Approach to a symptom', 'What is the systematic clinical approach to [symptom]? Organise the differential by mechanism, flag must-not-miss emergencies first, and show how each finding narrows it.'],
      ['Interpret lab results', 'Interpret these lab results as a unified clinical pattern (including key ratios/compensation), state the most likely cause, and tell me the single best next test:\n\n[paste the values]'],
      ['Give me a clinical case', 'Give me an exam-style clinical case on [topic] without naming the diagnosis. Let me reason through the clues and commit to an answer before you explain.'],
    ],
  },
  {
    title: 'Pharmacology, biostats & wards',
    items: [
      ['Drug mechanism → adverse effects', 'For [drug or drug class], derive every major adverse effect, contraindication, and drug interaction directly from its receptor or enzyme mechanism — no bare memorisation lists.'],
      ['Biostats & test tradeoffs', 'Walk me through [biostats concept or study excerpt]: explain sensitivity/specificity, PPV/NPV, likelihood ratios, NNT/NNH, or the exact bias/confounder at play, with a clean 2×2 or clinical calculation.'],
      ['Ward pimping & oral presentation drill', 'Run a ward pimping & oral presentation drill on [patient problem or topic]: ask me rapid attending-level follow-up questions one at a time, wait for my answer after each, then grade my reasoning with a 1-line clinical pearl.'],
      ['Derive it, do not list it', 'Why does [disease] cause [finding]? Derive it step by step as a causal chain from first principles.'],
    ],
  },
  {
    title: 'Understand something you are reading',
    items: [
      ['Explain a passage', 'Explain this passage in plain language first, then derive the underlying mechanism, then explain how examiners test it:\n\n[paste the passage here]'],
      ['What should I remember?', 'Triage this passage into Must know, Should know, and Can skip — then give the single mental model that connects it:\n\n[paste the passage here]'],
      ['Explain one sentence', 'I do not understand this sentence. Unpack every technical term and explain the physiology step by step:\n\n"[paste the sentence]"'],
      ['From my library', 'Using [document name], explain page [number] from zero, highlight the highest-yield exam concept, and write 2 quick check questions.'],
    ],
  },
  {
    title: 'Compare and remember',
    items: [
      ['Compare two look-alikes', 'Compare [A] vs [B] in a high-yield discriminator table, then state the single most reliable distinguishing feature and the mechanism behind it.'],
      ['2-minute rapid review', 'Give me a 2-minute high-yield review of [topic]: core causal chain, top look-alike discriminator, classic NBME trap, and 3 rapid recall questions.'],
      ['Make mechanism flashcards', 'Make 6 high-yield mechanism and discriminator flashcards on [topic] (questions that force causal reconstruction, not trivia).'],
      ['Test me (graded difficulty)', 'Test me on [topic] with 4 questions progressing from recall to 2nd-order mechanism and vignette application. Wait for my answers.'],
      ['I still do not get it', 'I still do not understand [concept]. Do not repeat the textbook version — isolate the sticking point, give me a concrete mapped analogy, and walk me through one step at a time.'],
    ],
  },
];

/** The first [placeholder] in a template, as a { start, end } selection. */
export function firstPlaceholder(template) {
  const m = /\[[^\]]+\]/.exec(template);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}
