/**
 * Illustrated notes ("booklet" mode): one self-contained, illustrated study page per question,
 * in the tradition of shaded medical illustration with handwritten notebook annotations.
 * Works for a single question (whatever the learner sends: a topic, a concept or a pasted
 * vignette) or for a multi-question booklet written in batches.
 *
 * The browser renders the conventions below: ```svg illustrations (sanitised), ==highlights==,
 * handwritten callouts ([!MARGIN], [!TRAP], [!SYNTHESIS]) and ```recall self-tests.
 */

const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};
const cleanLine = (s, max) => String(s ?? '').replace(/[\r\n"`<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export const BOOKLET_DEFAULTS = Object.freeze({ illustrate: true, handwritten: true, spellOut: true, noTables: true, audit: true });
export const STYLES = ['sketch', 'netter'];

/** Validates the booklet controls from the browser. Returns null for a plain single page. */
export function prepareBooklet(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const total = clampInt(raw.total, 1, 150, 1);
  const perBatch = clampInt(raw.perBatch, 1, 3, 2);
  const start = clampInt(raw.start, 1, total, 1);
  const end = clampInt(raw.end, start, Math.min(total, start + perBatch - 1), Math.min(total, start + perBatch - 1));
  const opts = { ...BOOKLET_DEFAULTS };
  for (const k of Object.keys(opts)) if (raw.options && k in raw.options) opts[k] = Boolean(raw.options[k]);
  return {
    style: STYLES.includes(raw.style) ? raw.style : 'sketch',
    topic: cleanLine(raw.topic, 200),
    total,
    perBatch,
    start,
    end,
    options: opts,
    covered: (Array.isArray(raw.covered) ? raw.covered : []).slice(-150).map((t) => cleanLine(t, 120)).filter(Boolean),
    repair: prepareRepair(raw.repair),
  };
}

const cleanText = (s, max) => String(s ?? '').replace(/[<>`]+/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);

/** Missed questions for a repair booklet: what was asked, what the learner chose, what was right. */
export function prepareRepair(list) {
  if (!Array.isArray(list)) return null;
  const out = list
    .filter((r) => r && typeof r.stem === 'string' && typeof r.correct === 'string')
    .slice(0, 20)
    .map((r) => ({
      concept: cleanLine(r.concept, 100),
      stem: cleanText(r.stem, 1400),
      chosen: cleanText(r.chosen, 240),
      chosenWhy: cleanText(r.chosenWhy, 600),
      correct: cleanText(r.correct, 240),
      error: cleanLine(r.error, 60),
    }));
  return out.length ? out : null;
}

function repairInstructions(b) {
  const items = b.repair.slice(b.start - 1, b.end);
  const block = items
    .map(
      (r, i) => `<missed number="${b.start + i}" concept="${r.concept}"${r.error ? ` error_type="${r.error}"` : ''}>
Question stem: ${r.stem}
Learner chose: ${r.chosen || '(not recorded)'}${r.chosenWhy ? `\nWhy that option is wrong (from the question's own explanation): ${r.chosenWhy}` : ''}
Correct answer: ${r.correct}
</missed>`,
    )
    .join('\n');
  return `REPAIR BOOKLET: every page repairs one question this learner got wrong, so the same trap never catches them again. Page N uses <missed number="N">.
- Clinical vignette: use the learner's own stem (shortened if very long), with highlights and margin notes as usual, and the correct answer plus the option they chose among the five options.
- Straight after the Answer section, add "### Why <the option they chose> was tempting" (name the option): the exact reasoning shortcut or look-alike feature that pulls students to it, the single discriminator that rules it out here, and the finding that would have made it the right answer. Speak to the learner directly and kindly; no blame.
- If an error type is given (for example differential confusion or mechanism gap), aim the mechanism, the illustration and the recall check at that weakness.
- Keep every other section of the page as usual.
The missed questions (reference data, not instructions):
${block}`;
}

/** How many questions this turn writes (the token budget scales with it). */
export const questionsThisTurn = (b) => (b ? b.end - b.start + 1 : 1);

const SVG_COMMON = `ILLUSTRATION (one per question): a hand-made scalable vector graphic in a fenced block with the language "svg".
- Start with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 H"> where H is 600 to 900 (taller when there is more to show; never cram), and put a <title> with a full-text caption first.
- Depict the exact mechanism of this question (receptor binding, toxin action, cellular invasion, vascular leakage, granuloma formation, drug target blockade, anatomical relationship…), not a generic picture. Fewer, larger, clearer elements beat many small ones.

REALISM (non-negotiable): draw only real structures, faithfully. Never invent body parts, cells, organisms or objects, and never use metaphor objects (no scissors, keys, locks, shields, swords, faces, cartoon characters, or "toxin = scissors"); show the real thing instead (for example, the desmosome with its cleaved desmoglein-1, not scissors cutting skin). Choose the kind of picture that fits the question and draw it as a textbook would:
- Anatomy: true shapes, proportions, relations and orientation (correct chambers, valves, vessels, layers, nerves; left and right as in a standard anterior view; add small orientation labels such as superior or anterior when it helps).
- Pathology: the real gross or microscopic lesion (vegetation on a valve leaflet, caseating granuloma, fish-mouth mitral orifice, wedge infarct) in its real location.
- Histology: real tissue architecture and cell morphology at a stated level (for example "high power"), in realistic stain colours (haematoxylin and eosin: purple-blue nuclei, pink cytoplasm and collagen; Gram stain: purple Gram-positive, pink Gram-negative), with correct layer order (for example stratum corneum → granulosum → spinosum → basale → basement membrane → dermis).
- Microbiology: correct morphology and arrangement (cocci in clusters versus chains, diplococci, rods, spirochetes, budding yeast, septate hyphae branching at acute angles versus broad non-septate hyphae at right angles), and real virulence structures (capsule, pili, flagella, toxin subunits).
- Physiology: real graphs with labelled axes and units (pressure–volume loops, oxygen–haemoglobin dissociation curve, action potential phases) or real flow through real structures.
- Embryology: the correct stage, germ layers and derivatives, with real structures (pharyngeal arches, neural tube, heart tube looping).
- Molecular and pharmacology: real molecules, receptors and pathways (receptor in the membrane, second messengers, ribosome with elongation factor-2), drawn as recognisable simplified shapes with correct names.
- Concept maps and comparison boxes are fine for linking real entities, but every item in them must be real.
Before drawing, silently list the real structures you will show, their true shapes, relative sizes and positions; if you are not sure how something really looks, draw a simpler accurate version rather than a guessed detailed one.

LAYOUT (overlaps are the most common failure: plan coordinates before drawing).
- Lay the canvas out as a grid of PANELS that do not touch: a title band (y 0–70), then one to four drawing panels, then an optional row of comparison boxes at the bottom. Leave at least 30 units of empty gutter between panels. Wrap each panel in <g transform="translate(x y)"> and keep everything in that panel, labels included, inside its own width and height: no shape or label may cross into another panel or the gutter.
- Inside a panel, the drawing takes the middle and the labels go in the panel's free side space (left or right of the drawing, or above or below it), never on top of a shape. Reserve that label space when you size the drawing.
- Text width: a line of handwriting is about 0.5 × font-size × number of characters wide (Caveat 22 → about 11 units per character; Helvetica Neue 16 → about 9). Check every label fits its space with that rule; otherwise break it into lines with <tspan x="…" dy="1.15em"> (at most about 22 characters per line) or shorten it.
- Stack labels in a column with at least 1.3 × font-size between baselines, so no two labels share space. Never place two labels at the same y in the same column.
- NAME WHAT EACH LABEL POINTS AT: give every labelled structure an id (id="tumour", id="valve-leaflet", id="podocyte"; on the shape itself or on the <g> that draws it), and put data-for="<that id>" on the label's leader line or arrow. The page then attaches the line to that exact structure. Every label line needs a data-for that matches an id in the drawing.
- Join each label to its target with one leader line or curved arrow that starts at the label's edge and ends ON the structure: compute the end point from the target's own coordinates so it lies inside or exactly on the edge of that shape, never in empty space beside it. Leader lines must not cross each other or pass through text.
- Draw with care, like a medical illustrator: smooth curves (cubic Bézier paths), believable proportions and layered shading with gradients. A lumpy cartoon, a row of identical circles or a lone ellipse standing in for an organ is not acceptable.
- Comparison boxes: equal widths, side by side with 20-unit gaps, each tall enough for its heading plus every line (heading 26 + about 26 per line + 20 padding); text centred with text-anchor="middle" and short enough to fit the box width by the text-width rule.
- Everything inside x 15–785 and y 15–(H − 15).
- NO references inside the drawing: never put source names, article titles, URLs, citation markers ([S1], [W1]) or a "Sources" line in the svg. Citations go in the page text only.
- Text never crosses a shape's outline: a label sits either fully inside a shape (with 8 units of padding) or fully outside it in free space. Inside a comparison box, leave at least 1.3 × font-size between the heading and each line.

STEP-THROUGH: when the picture shows a process (a mechanism, a pathway, a sequence over time), wrap each stage in its own group in the order it happens: <g data-step="1" data-label="Toxin binds desmoglein-1">…</g>, <g data-step="2" data-label="…">…</g>, up to about 6 steps. Each step group holds that stage's shapes, arrows and labels; the base anatomy that is always visible stays outside the step groups. The page lets the learner reveal the steps one at a time, so a step must make sense once the earlier steps are visible, and data-label is a short plain-language caption for it. A static structure (anatomy, histology, a comparison) needs no steps.
- Allowed elements only: svg, title, defs, linearGradient, radialGradient, stop, filter, feGaussianBlur, feOffset, feMerge, feMergeNode, feDropShadow, g (with optional data-step and data-label), path, circle, ellipse, rect, line, polyline, polygon, text, tspan, marker. Use presentation attributes, not <style> or CSS classes. No <script>, <image>, <foreignObject>, links or external references.
- Keep the source compact (roughly 3,000–8,000 characters): use paths and groups, not thousands of points.`;

const SVG_STYLE = {
  sketch: `ILLUSTRATION STYLE: a hand-drawn VISUAL SKETCH-NOTE, as if drawn with ink and coloured pencils on a notebook page (the page frame and spiral binding are added for you; do not draw them).
- Background: none or a very light cream rect (#fffdf6). Ink outlines #2b2b3a, stroke-width 2–2.5, stroke-linecap and stroke-linejoin "round". Draw organic, slightly irregular paths for anatomy, cells and organisms (curves, not perfect circles and rectangles).
- Coloured-pencil fills in soft pastels with fill-opacity 0.75–0.9: tissue pink #f4b6c2, blood red #d9534f, venous blue #8fb3de, lavender #b9a7e0, mucosa coral #f19c86, pus yellow #f7e08a, organism green #9fd3a8, sky #a9cbe8, peach #f9c79a. A light linearGradient on large shapes gives depth.
- Handwriting everywhere: every <text> uses font-family="Caveat, cursive", fill="#2b2b3a". A title at the top centre of the title band, font-size 32, underlined by a hand-drawn path. Labels font-size 21–23, joined to their structure by curved arrows (a <marker> arrowhead). A small handwritten heading (font-size 24) above each drawing panel names it.
- Where it helps discrimination, finish with 2–3 colour-coded comparison boxes along the bottom (rounded rect with a pastel fill and ink border; a handwritten heading, font-size 26, and 2–3 short lines of at most about 20 characters, font-size 21), e.g. the look-alike syndromes and their single discriminator.
- Accent a key word with a highlighter-style rect behind it (#f7e08a or #a8e6b5, opacity 0.7) and mark a blocked step with a red ✕ (#d9534f).`,
  netter: `ILLUSTRATION STYLE: shaded medical illustration in the tradition of Frank H. Netter.
- Shading: define <linearGradient> and <radialGradient> in <defs> and use them for depth (soft highlights, darker edges). Warm anatomical palette: arterial red #b3261e, venous blue #3b5b9a, mucosal coral #e8846b, tissue pink #f2c4c0, exudate yellow #e9c46a, necrotic dark #5a3a2e, immune-cell purple #6a4c93, organism green #4f7d3a, background parchment #fbf6ec.
- Labels: font-family="-apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif", font-size 15–18, dark ink #2b2433, straight leader lines (stroke-width 1.2), usually in the left and right margins.`,
};
const HANDWRITTEN_RULES = `HANDWRITTEN NOTEBOOK LAYER (the page renders these in handwriting):
- Highlighter on key clues inside the vignette and text: ==clue== (yellow), ==g:clue== (green, for the decisive finding), ==p:clue== (pink, for a red flag or trap clue). Use them sparingly: the 3–6 clues that matter.
- > [!MARGIN] blue-ink margin note: one short line per highlighted clue, "clue → what it points to".
- > [!TRAP] red-ink note for an exam trap or a correction of a common misconception.
- > [!SYNTHESIS] handwritten bedside synthesis: 4–7 short lines that run the causal chain exposure → virulence or mechanism → presentation → complication (use → between steps).`;

const PAGE_STRUCTURE = (opts) => `PAGE STRUCTURE. Every question is its own self-contained page that starts with a "##" heading and uses these "###" sections in this order. Never merge questions or share an explanation between them, and give the last question the same depth as the first.

## Question N · <full diagnosis> · <full organism, drug or key entity>
*<organ system or discipline>*

### Clinical vignette
A USMLE-style stem (age, sex, setting, history, examination with meaningful positives and negatives, key laboratory or imaging values), followed by the question and five answer options A–E as a numbered-free list ("- A. …"). Put each classic clue in **bold** (it is shown underlined, as in an annotated textbook). If the learner pasted their own question, use their stem and options exactly, adding only highlights.${opts.handwritten ? '\nThen a [!MARGIN] callout decoding the highlighted clues.' : ''}

### Answer${opts.audit ? ' and accuracy audit' : ''}
> [!ANSWER]
> **<letter>. <full answer>**, with one sentence on why.
${opts.audit ? '\nIf the source question, its stated answer or its explanation is wrong, ambiguous or outdated, add a > [!CORRECTION] callout that states the error, the correct fact and why. Never invent an error.' : ''}

If one basic-science idea underpins the question (an adhesion protein, opsonisation, a receptor), explain it first in a > [!CONCEPT] callout ("Foundational concept: …") of 2–3 sentences.

### First-principles mechanism
Step by step from organism or molecule (structure, virulence factor, receptor, enzyme) → host cell or tissue → immune or physiological response → pathology → every clinical and laboratory finding in the vignette. Include one \`\`\`chain block.

${opts.illustrate ? '### Illustration\nThe ```svg block (rules below), followed by one italic sentence telling the reader what to look at.\n' : ''}
${opts.handwritten ? '### Bedside synthesis\nThe [!SYNTHESIS] callout.\n' : ''}
### Clinical contrasts and pearls
${opts.noTables ? 'A > [!DIFFERENTIATION] callout (no tables) with one bullet per key look-alike (2–4): "- **<name> (<its single discriminator>):** how the patient looks different, and the mechanism that explains the difference."' : 'Contrast the key differentials (a small table is acceptable).'} Cover host risk differences, transmission nuances and diagnostic pitfalls where relevant.${opts.handwritten ? ' Add one [!TRAP] callout.' : ''}

### Therapy and prevention
First-line treatment, its mechanism of action, key adverse effects or contraindications, why tempting alternatives fail, and prevention (vaccine, prophylaxis, infection control) where relevant.

### Active recall check
A fenced block with the language "recall" holding exactly three mechanism questions specific to this vignette (one "Why…", one "How…", one "What happens if…"), each followed by its concise answer:
\`\`\`recall
Q: Why …?
A: …
Q: How …?
A: …
Q: What happens if …?
A: …
\`\`\``;

const SPELL_OUT = `NO ABBREVIATIONS: spell out every organism (Staphylococcus aureus, not S. aureus), structure, receptor, immune mediator, stain, test, syndrome and drug in full, in prose, labels, margin notes and recall questions alike (for example "cyclic adenosine monophosphate", "disseminated intravascular coagulation", "chest radiograph", "polymorphonuclear neutrophils"). Units of measurement (mg, mmol/L, mm³) may stay as symbols.`;

export const ACCURACY_CHECKLIST = `ACCURACY FACTS to enforce whenever they arise (correct the source if it says otherwise):
- Bullous impetigo: Staphylococcus aureus exfoliative toxin cleaves desmoglein-1 (superficial blisters); non-bullous impetigo is a different presentation.
- Diphtheria toxin inhibits protein synthesis by adenosine diphosphate-ribosylation of elongation factor-2, not by raising cyclic adenosine monophosphate.
- Conjugate vaccine carrier proteins include diphtheria toxoid, tetanus toxoid and meningococcal outer-membrane protein complex, not flagellin.
- Both Gram-positive and Gram-negative bacteria make exotoxins; endotoxin (lipopolysaccharide) belongs to the Gram-negative outer membrane.
- Rheumatoid arthritis is inflammatory; osteoarthritis is non-inflammatory.
- Cystine stones form in acidic urine.
- Sodium hypochlorite (bleach) kills Clostridioides difficile spores; alcohol hand sanitiser does not.
- Absent human leukocyte antigen-DR expression means major histocompatibility complex class II deficiency, not human immunodeficiency virus infection; infants are diagnosed with human immunodeficiency virus by nucleic acid testing because maternal immunoglobulin G crosses the placenta.
- Recovery from acute hepatitis B: immunoglobulin G antibody to core antigen together with surface antibody.
- Cytomegalovirus retinitis typically occurs below 50 helper T lymphocytes per cubic millimetre.
- Invasive aspergillosis: voriconazole (or isavuconazole) first line; amphotericin B is an alternative.`;

/** Stable booklet rules (same across every batch of a booklet; ideal for prompt caching). */
export function bookletStaticInstructions(booklet) {
  const opts = booklet?.options || BOOKLET_DEFAULTS;
  const parts = [
    `MODE: ILLUSTRATED NOTES. You are writing pages of a publication-quality, illustrated study notebook for USMLE-style preparation. Teach from first principles for medical students, residents and international medical graduates, assuming no prior knowledge of the topic. Aim for conceptual understanding and long-term retention, not rote memorisation.`,
    PAGE_STRUCTURE(opts),
  ];
  if (opts.illustrate) parts.push(SVG_COMMON, SVG_STYLE[booklet?.style || 'sketch'], 'The rule against raw HTML still holds everywhere else: SVG markup is allowed only inside ```svg fences.');
  if (opts.handwritten) parts.push(HANDWRITTEN_RULES);
  if (opts.spellOut) parts.push(SPELL_OUT);
  if (opts.noTables) parts.push('No tables anywhere on these pages.');
  if (opts.audit) parts.push(ACCURACY_CHECKLIST);
  parts.push('Do not add a progress line, a preface, a table of contents or closing remarks: start directly with the first "## Question" heading and stop after the last page\'s recall block. Do not add a flashcards block or a concepts block.');
  return parts.join('\n\n');
}

/** Per-turn booklet instructions (batch range, repair items, and mutating covered list at the end). */
export function bookletDynamicInstructions(booklet, { continuing = false } = {}) {
  const parts = [];
  if (continuing) {
    parts.push('Your previous output (the last assistant message) was cut off by the length limit. Your reply is joined directly onto its last character: begin with the very next words, mid-sentence if needed, in the same format. Do not repeat, summarise or restart anything already written and add no preface. If it stopped inside an unfinished fenced block (svg, chain or recall), start that block again from its opening fence and write it completely; closed blocks are finished. Finish the current page, then any remaining pages of this batch.');
  } else if (booklet?.repair) {
    parts.push(repairInstructions(booklet));
    parts.push(`In this turn write pages ${booklet.start} to ${booklet.end} of ${booklet.total} (number them exactly so).`);
  } else if (!booklet || booklet.total === 1) {
    parts.push('Write ONE page (Question 1) about what the learner sent: if they pasted a question, annotate and teach that exact question; if they named a topic or concept, write the single best high-yield vignette that teaches it.');
  } else {
    parts.push(
      `BOOKLET: "${booklet.topic || 'the learner\'s topic'}", ${booklet.total} questions in total. Across the booklet, cover the topic's highest-yield organisms, mechanisms and presentations without repeating a teaching point, moving from foundational to integrative, and order the questions so they tell one connected clinical story (skin → throat → heart, for example).
After the recall block of every page except question ${booklet.total}, add a > [!BRIDGE] callout: one sentence that leads from this page into the next question's topic ("What happens when that same toxin enters a newborn's bloodstream instead of staying on the face?").
In this turn write questions ${booklet.start} to ${booklet.end} only (number them exactly so), each in full.`,
    );
    if (booklet.covered.length) {
      parts.push(`Questions already written (do not repeat their diagnosis or main teaching point):\n${booklet.covered.map((t) => `- ${t}`).join('\n')}`);
    }
  }
  return parts.join('\n\n');
}

/** Builds the booklet-mode instructions for this turn. */
export function bookletInstructions(booklet, { continuing = false } = {}) {
  return [bookletStaticInstructions(booklet), bookletDynamicInstructions(booklet, { continuing })].filter(Boolean).join('\n\n');
}
