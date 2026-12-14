/*
 * The public home page, shown to visitors who are not signed in. Sign in / Create account
 * open the sign-in card as a pop-up over it (account.js). Content: editorial hero with live
 * monitor & tutor demo, interactive medical mechanism plate with Pin Test, curtain Q&A,
 * dense-to-clear scroll unpacking, interactive ECG & PDF demos, flip cards, subjects,
 * honest early-stage note, real reviews only, support, and "add to home screen".
 */
import { mountMonitor } from './monitor.js';
import { mountReviews } from './review-carousel.js';
import { refreshInstallButtons } from './install.js';
import { shareButtonsHtml, initShare, wireShare } from './social-share.js';
import { USMLE_SUBJECTS, CLINICAL_SUBJECTS, CRE_SUBJECTS } from './subjects.js';
import { EXAM_MODES } from './exams.js';
import { renderStrip, annotateStrip } from './ecg-gen.js';
import { stripSvg } from './ecg-draw.js';
import { escapeHtml, safeHref } from './ui.js';
import { saveSettings } from './state.js';

export const DEMO_SLIDES = [
  {
    id: 'step1-phys',
    tab: 'Step 1 · Phys',
    badge: 'Step 1 · Physiology',
    q: 'A 24-year-old with type 1 diabetes has polyuria, fruity breath and deep, rapid breathing. Why is she breathing like that?',
    a: [
      ['h', 'Plain English first'],
      ['p', 'Without insulin, sugar stays locked outside her cells. The liver burns fat instead, spilling <b>acidic ketones</b> into the blood.'],
      ['p', 'That acid uses up blood bicarbonate → <b>metabolic acidosis</b>.'],
      ['p', 'Her brainstem fights back by blowing off CO₂ (an acid gas): deep, rapid <b>Kussmaul breathing</b> is respiratory compensation.'],
      ['k', 'Exam hook: DKA = high anion gap metabolic acidosis with appropriate respiratory compensation.'],
    ],
  },
  {
    id: 'step1-immuno',
    tab: 'Step 1 · Immuno',
    badge: 'Step 1 · Biochem / Immuno',
    q: 'Radiolabeled Antigen X is bound to Antibody A. Adding increasing unlabeled Antigen Y leaves bound radioactivity completely flat. Why?',
    a: [
      ['h', 'Picture it without jargon'],
      ['p', 'Antibodies act like <b>locks cut only for key X</b>; unlabeled Y bounces off and washes away.'],
      ['p', 'Because Y cannot push radiolabeled X off the antibody, the measured radioactivity stays <b>completely flat</b>.'],
      ['p', 'If X and Y shared a binding site, unlabeled Y would crowd X out and the radioactivity curve would drop.'],
      ['k', 'Exam hook: Flat competitive-binding RIA curve → Antigens X and Y do NOT share an epitope.'],
    ],
  },
  {
    id: 'step2-ck',
    tab: 'Step 2 CK',
    badge: 'Step 2 CK · Management',
    q: 'A 58-year-old 5 days after knee surgery has sudden dyspnea and pleuritic chest pain. How does blood pressure change the next best step?',
    a: [
      ['h', 'Stability decides the first move'],
      ['p', 'A leg clot just lodged in the lung arteries, damming blood before it can reach the left heart.'],
      ['p', '<b>Hemodynamically stable:</b> Confirm with <b>CT pulmonary angiography</b> (start anticoagulation first if probability is high).'],
      ['p', '<b>Unstable (BP &lt; 90 mmHg):</b> The right ventricle is failing now—skip CT, confirm RV strain on bedside echo, and give <b>systemic thrombolysis</b>.'],
      ['k', 'Exam hook: Massive PE with hypotension → immediate reperfusion (tPA), never delay for a CT scan.'],
    ],
  },
  {
    id: 'step3-inpatient',
    tab: 'Step 3',
    badge: 'Step 3 · Inpatient Care',
    q: 'A 66-year-old admitted with acute decompensated HFrEF (EF 30%, BP 128/78) stabilizes after IV furosemide. What cuts his long-term mortality before discharge?',
    a: [
      ['h', 'Symptom relief today vs. survival next year'],
      ['p', 'IV furosemide pulls fluid out of the lungs so he breathes easier today, but diuretics alone do <b>not</b> prolong survival.'],
      ['p', 'Once euvolemic and warm, initiate/optimize <b>4-pillar GDMT</b>: ARNI/ACEi, evidence-based β-blocker (carvedilol or metoprolol succinate), MRA, and SGLT2 inhibitor.'],
      ['p', 'Together they blunt neurohormonal overdrive (RAAS &amp; sympathetic surge), halting adverse ventricular remodeling.'],
      ['k', 'Exam hook: Loop diuretics relieve congestion; GDMT lowers mortality and 30-day heart-failure readmissions.'],
    ],
  },
];

/* Five "why" questions for the curtain showcase: question first, then the curtains part on a
   first-principles answer. Kept short, accurate and in plain words. */
export const CURTAIN_QA = [
  {
    tag: 'Renal',
    q: 'Why do people with nephrotic syndrome get swollen ankles?',
    a: 'Albumin leaks out through damaged kidney filters.',
    why: ['Albumin is the protein that holds water inside blood vessels', 'Less albumin → that pull (oncotic pressure) falls', 'Fluid seeps into the tissues → oedema'],
  },
  {
    tag: 'Pharmacology',
    q: 'Why do loop diuretics lower potassium?',
    a: 'More sodium reaches the collecting duct, and it is swapped for potassium there.',
    why: ['Blocking sodium uptake in the loop sends extra sodium downstream', 'The collecting duct reabsorbs it through sodium channels (helped by aldosterone)', 'Potassium is pushed out into the urine in exchange'],
  },
  {
    tag: 'Physiology',
    q: 'Why is carbon monoxide deadly when the arterial PO₂ is normal?',
    a: 'PO₂ measures oxygen dissolved in plasma, not oxygen carried by haemoglobin.',
    why: ['CO grips haemoglobin over 200 times more tightly than oxygen', 'Less haemoglobin is free to carry oxygen', 'What is carried is released less easily (left shift) → tissues starve'],
  },
  {
    tag: 'Cardiology',
    q: 'Why does atrial fibrillation cause strokes?',
    a: 'Quivering atria let blood sit still long enough to clot.',
    why: ['The atria quiver instead of squeezing', 'Blood pools, especially in the left atrial appendage', 'A clot forms, breaks off and travels to the brain'],
  },
  {
    tag: 'Biochemistry',
    q: 'Why does vitamin B12 deficiency damage nerves, but folate deficiency does not?',
    a: 'B12 runs a second enzyme that folate has nothing to do with.',
    why: ['Both are needed to make DNA → both cause large red cells', 'B12 alone helps methylmalonyl-CoA mutase', 'Without it, methylmalonic acid builds up and myelin is damaged (subacute combined degeneration)'],
  },
];

/* Interactive medical mechanism plate: Glomerular hemodynamics, RAAS compensation, and ACEi vs. NSAID pharmacology. */
export const PLATE_STEPS = [
  {
    id: 'normal',
    pill: 'Step 1 · Normal',
    badge: 'Baseline Physiology',
    tone: 'normal',
    title: 'Balanced arteriolar tone sets steady glomerular filtration.',
    summary:
      'Prostaglandins (PGE₂/PGI₂) keep the afferent arteriole gently open while baseline efferent resistance maintains glomerular capillary pressure (P_GC ≈ 55 mmHg), pushing protein-free filtrate across podocytes into Bowman’s space.',
    hook: 'Starling equation: GFR = K_f · (P_GC − P_BS − π_GC). About 20% of renal plasma flow is filtered each pass.',
    metrics: [
      { label: 'Glomerular P_GC', val: '55 mmHg', delta: 'Normal', state: 'normal' },
      { label: 'GFR', val: '120 mL/min', delta: 'Baseline', state: 'normal' },
      { label: 'Renal Plasma Flow', val: '600 mL/min', delta: 'Baseline', state: 'normal' },
      { label: 'Filtration Fraction', val: '~20%', delta: 'GFR / RPF', state: 'normal' },
    ],
  },
  {
    id: 'ang2',
    pill: 'Step 2 · Angiotensin II',
    badge: 'RAAS Compensation',
    tone: 'comp',
    title: 'Efferent constriction pinches the exit to defend GFR.',
    summary:
      'In volume depletion, the macula densa and JGA trigger renin → angiotensin II, which preferentially constricts the efferent arteriole (AT₁ receptors). Back-pressure (P_GC) climbs to preserve GFR even as total renal blood flow falls.',
    hook: 'Garden-hose rule: squeezing the exit nozzle raises pressure inside the tuft (↑ P_GC → preserved/↑ GFR, ↓ RPF, ↑↑ FF).',
    metrics: [
      { label: 'Glomerular P_GC', val: '↑↑ High', delta: 'Back-pressure', state: 'comp' },
      { label: 'GFR', val: 'Preserved / ↑', delta: 'Defended', state: 'normal' },
      { label: 'Renal Plasma Flow', val: '↓ Reduced', delta: 'Higher resistance', state: 'path' },
      { label: 'Filtration Fraction', val: '↑↑ >28%', delta: 'GFR / ↓RPF', state: 'comp' },
    ],
  },
  {
    id: 'drugs',
    pill: 'Step 3 · ACEi vs. NSAID',
    badge: 'Pharmacology Trap',
    tone: 'mech',
    title: 'Opposite ends of the glomerulus explain both drug effects.',
    summary:
      'ACE inhibitors/ARBs block Ang II to dilate the efferent arteriole (↓ P_GC, ↓ hyperfiltration, renoprotective in diabetes). NSAIDs block PGE₂ to constrict the afferent arteriole (↓ inflow → ↓ RPF & ↓ GFR, risking prerenal AKI).',
    hook: 'USMLE classic: avoid ACEi in bilateral renal artery stenosis (efferent tone is all that sustains GFR) and avoid NSAIDs in dry patients.',
    metrics: [
      { label: 'Glomerular P_GC', val: '↓ Lowered', delta: 'Decompressed', state: 'mech' },
      { label: 'GFR', val: '↓ Drops', delta: 'Both ACEi & NSAID', state: 'path' },
      { label: 'Renal Plasma Flow', val: '↑ ACEi · ↓ NSAID', delta: 'Opposite inflow', state: 'mech' },
      { label: 'Filtration Fraction', val: '↓ ACEi · ↔ NSAID', delta: 'Key differentiator', state: 'comp' },
    ],
  },
];

export const PLATE_PINS = [
  {
    n: 1,
    name: 'Afferent Arteriole',
    short: 'Dilated by PGE₂ · constricted by NSAIDs',
    pearl: 'Brings arterial blood into the glomerulus. Prostaglandins keep it open during low perfusion; NSAIDs block PGE₂ and clamp inflow.',
    tone: 'path',
  },
  {
    n: 2,
    name: 'Glomerular Capillary Tuft',
    short: 'Hydrostatic pressure (P_GC) drives GFR',
    pearl: 'High-pressure fenestrated capillary bed. Upstream afferent dilation or downstream efferent constriction raises P_GC.',
    tone: 'mech',
  },
  {
    n: 3,
    name: 'Podocyte Barrier & Space',
    short: 'Size + negative charge filter',
    pearl: 'Fenestrated endothelium, negatively charged GBM, and podocyte foot processes repel albumin; effacement causes nephrotic proteinuria.',
    tone: 'normal',
  },
  {
    n: 4,
    name: 'Macula Densa & JGA',
    short: 'Senses low NaCl → releases renin',
    pearl: 'Distal tubule chemoreceptors detect low NaCl delivery and signal JG cells on the afferent wall to secrete renin, activating RAAS.',
    tone: 'comp',
  },
  {
    n: 5,
    name: 'Efferent Arteriole',
    short: 'Ang II constricts · ACEi/ARB dilates',
    pearl: 'Rich in AT₁ receptors. Constriction defends GFR in hypovolemia; ACEi/ARB dilation reduces intraglomerular pressure in diabetic nephropathy.',
    tone: 'comp',
  },
  {
    n: 6,
    name: 'Proximal Tubule (PCT)',
    short: 'Receives GFR · reabsorbs 65% Na⁺/H₂O',
    pearl: 'Brush-border epithelium immediately reabsorbs all filtered glucose/amino acids and most Na⁺, HCO₃⁻, and water.',
    tone: 'normal',
  },
];

/* Dense → clear: the same facts, first as a review book crams them, then as SmartMedicineLM teaches them. */
export const DENSE = 'SIADH: ↑ADH (ectopic SCLC, CNS dz, drugs: SSRIs, carbamazepine, cyclophosphamide) → ↑H₂O reabs (V2, AQP2) → euvolemic hypoNa⁺, ↓Sosm, Uosm >100, UNa⁺ >40; Tx: fluid restrict, NaCl, demeclocycline/vaptans; rapid Na⁺ correction → ODS.';
export const CLEAR = [
  ['bi-droplet-half', 'ADH is the "save water" hormone: it tells the kidney to hold on to water.'],
  ['bi-exclamation-diamond', 'In SIADH, too much ADH is released: often by a small-cell lung cancer, a brain problem or a drug.'],
  ['bi-arrow-down-circle', 'The kidney keeps taking water back, so the blood gets diluted: sodium falls (hyponatraemia).'],
  ['bi-cup-straw', 'The urine stays concentrated, because the kidney is still holding water back.'],
  ['bi-shield-exclamation', 'Treat by limiting water. Raise sodium slowly, or the brain\'s myelin can be damaged (osmotic demyelination).'],
];

/* Flip cards: tap to test yourself (active recall in miniature). */
export const FLIPS = [
  { tag: 'Pharmacology', q: 'Why do ACE inhibitors cause a dry cough?', a: 'ACE also breaks down bradykinin. With ACE blocked, bradykinin builds up in the airways and irritates them.' },
  { tag: 'Hepatology', q: 'Why do people with cirrhosis bruise and bleed easily?', a: 'The liver makes most clotting factors; a scarred liver makes fewer. A swollen spleen also traps platelets.' },
  { tag: 'Pulmonology', q: 'Why can a pulmonary embolism lower oxygen with a clear chest X-ray?', a: 'The clot blocks blood flow, so air and blood no longer meet in the right places (V/Q mismatch). The lung tissue itself still looks normal.' },
];

const FEATURES = [
  ['bi-mortarboard', 'Lessons at your level', 'From "never heard of it" to exam week, always anchored in normal physiology first.'],
  ['bi-journal-richtext', 'Illustrated notes', 'Hand-drawn or textbook-style plates and printable pages when words are not enough.'],
  ['bi-ui-checks', 'Vignettes and questions', 'USMLE-style cases with every distractor dismantled and tied back to mechanism.'],
  ['bi-stack', 'Flashcards that adapt', 'Spaced repetition brings each card back right before it fades—even offline.'],
  ['bi-activity', 'ECG & physiology lab', 'Annotated rhythm strips, pressure–volume loops, and blood-gas drills you can manipulate.'],
  ['bi-journal-check', 'Sources you can verify', 'Every claim links to the exact page of your uploaded PDF or a trusted clinical reference.'],
];

const DISCLAIMER_ITEMS = [
  [
    'bi-puzzle',
    'A companion to your question bank, not a replacement.',
    'SmartMedicineLM is for medical students who want to really understand a topic. Its questions and cases are written by AI, so keep testing yourself with an established question bank written and checked by physicians.',
  ],
  [
    'bi-mortarboard',
    'For education only.',
    'SmartMedicineLM helps you learn and revise. It is not medical advice and must not be used to diagnose or treat real patients.',
  ],
  [
    'bi-exclamation-triangle',
    'AI can make mistakes.',
    'Answers are generated by AI and may be incomplete, out of date or wrong. Check important facts against your textbooks, guidelines and the cited sources, and use "Report an error" when you find one.',
  ],
  [
    'bi-shield-check',
    'Not affiliated.',
    'SmartMedicineLM is independent. It is not affiliated with or endorsed by the USMLE program (FSMB and NBME), UWorld or any other question bank or publisher. USMLE is a registered trademark of the FSMB and NBME.',
  ],
  [
    'bi-file-earmark-check',
    'Answers from your own sources.',
    'When it teaches from your library, answers come from your documents and show the page, so you can check every point. Mistakes are much rarer this way, but still possible. The AI can misread a passage, and a book can be out of date.',
  ],
  [
    'bi-lock',
    'Your materials stay yours.',
    'The original file stays on your device. When you are signed in, the text read from it is saved to your private account so your library works on your other devices, and only the passages needed to answer you are sent to the AI. It is never shown to other learners. Upload only content you have the right to use.',
  ],
];

function renderNephronPlateSvg() {
  return `<svg class="plate-svg step-normal" id="plateSvg" viewBox="0 0 640 486" role="img" aria-labelledby="plateSvgTitle plateSvgDesc">
    <title id="plateSvgTitle">Interactive Glomerular Hemodynamics and Nephron Filtration Plate</title>
    <desc id="plateSvgDesc">An anatomical diagram of the renal corpuscle showing the afferent arteriole, glomerular capillary tuft, Bowman's capsule and podocytes, juxtaglomerular apparatus, efferent arteriole, and proximal convoluted tubule across normal physiology, angiotensin II compensation, and ACE inhibitor versus NSAID pharmacology.</desc>
    <defs>
      <pattern id="plGrid" width="24" height="24" patternUnits="userSpaceOnUse">
        <path d="M24 0H0V24" fill="none" stroke="var(--pl-grid)" stroke-width="1"/>
      </pattern>
      <linearGradient id="plArtGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#c2456f"/>
        <stop offset="55%" stop-color="#d65a81"/>
        <stop offset="100%" stop-color="#b53860"/>
      </linearGradient>
      <linearGradient id="plEffGrad" x1="100%" y1="0%" x2="0%" y2="0%">
        <stop offset="0%" stop-color="#9b3c6c"/>
        <stop offset="100%" stop-color="#6b4498"/>
      </linearGradient>
      <radialGradient id="plBowmanGrad" cx="46%" cy="50%" r="56%">
        <stop offset="0%" stop-color="var(--pl-space-in)"/>
        <stop offset="100%" stop-color="var(--pl-space-out)"/>
      </radialGradient>
      <radialGradient id="plTuftGlow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="var(--pl-glow-c)" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="var(--pl-glow-c)" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="plPctGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="var(--pl-pct-a)"/>
        <stop offset="100%" stop-color="var(--pl-pct-b)"/>
      </linearGradient>
      <marker id="plArrowBlue" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="var(--sm-anchor)"/>
      </marker>
      <marker id="plArrowBlood" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="#fff"/>
      </marker>
    </defs>

    <!-- Archival medical plate backdrop -->
    <rect x="0" y="0" width="640" height="486" fill="var(--pl-bg)"/>
    <rect x="0" y="0" width="640" height="486" fill="url(#plGrid)" opacity="0.65"/>
    <text x="16" y="22" class="pl-plate-code">PLATE 04 · RENAL CORPUSCLE &amp; HEMODYNAMICS</text>
    <text x="624" y="22" text-anchor="end" class="pl-plate-code pl-plate-mode" id="plateSvgMode">STEP 1 · NORMAL</text>

    <!-- Subtle pressure halo behind glomerular tuft (intensifies under Ang II) -->
    <circle cx="320" cy="236" r="88" fill="url(#plTuftGlow)" class="pl-pressure-halo"/>

    <!-- ===== PROXIMAL CONVOLUTED TUBULE (Urinary Pole -> Right) ===== -->
    <g class="pl-pct-group">
      <!-- Outer tubular basement membrane & cuboidal wall -->
      <path d="M 418 208 C 460 208, 480 216, 496 242 C 510 264, 526 278, 558 278" fill="none" stroke="var(--pl-wall-stroke)" stroke-width="50" stroke-linecap="round"/>
      <path d="M 418 208 C 460 208, 480 216, 496 242 C 510 264, 526 278, 558 278" fill="none" stroke="url(#plPctGrad)" stroke-width="42" stroke-linecap="round"/>
      <!-- Brush border / filtrate lumen -->
      <path d="M 414 208 C 460 208, 480 216, 496 242 C 510 264, 526 278, 558 278" fill="none" stroke="var(--pl-space-in)" stroke-width="20" stroke-linecap="round"/>
      <!-- Animated filtrate stream -->
      <path d="M 406 220 C 446 210, 476 216, 494 242 C 510 262, 528 276, 556 278" fill="none" stroke="var(--sm-anchor)" stroke-width="2.4" stroke-dasharray="6 9" stroke-linecap="round" class="pl-flow-filtrate" marker-end="url(#plArrowBlue)"/>
      <!-- Cuboidal cell nuclei cues along PCT wall -->
      <circle cx="462" cy="196" r="2.8" fill="var(--pl-nucleus)" opacity="0.65"/>
      <circle cx="490" cy="212" r="2.8" fill="var(--pl-nucleus)" opacity="0.65"/>
      <circle cx="516" cy="244" r="2.8" fill="var(--pl-nucleus)" opacity="0.65"/>
      <circle cx="452" cy="230" r="2.8" fill="var(--pl-nucleus)" opacity="0.65"/>
      <circle cx="478" cy="256" r="2.8" fill="var(--pl-nucleus)" opacity="0.65"/>
      <circle cx="508" cy="286" r="2.8" fill="var(--pl-nucleus)" opacity="0.65"/>
    </g>

    <!-- ===== BOWMAN'S CAPSULE (Parietal Wall + Bowman's Space) ===== -->
    <g class="pl-bowman-group">
      <!-- Outer parietal epithelium shell (open on vascular pole left & urinary pole right) -->
      <path d="M 247 180 A 97 97 0 0 1 423 189 L 423 231 A 97 97 0 0 1 247 292 C 236 270, 236 202, 247 180 Z" fill="url(#plBowmanGrad)" stroke="var(--pl-wall-stroke)" stroke-width="9" stroke-linejoin="round"/>
      <!-- Inner parietal membrane hairline -->
      <path d="M 253 184 A 90 90 0 0 1 417 193" fill="none" stroke="var(--pl-wall-inner)" stroke-width="1.8" stroke-dasharray="3 5" opacity="0.7"/>
      <path d="M 418 232 A 90 90 0 0 1 253 288" fill="none" stroke="var(--pl-wall-inner)" stroke-width="1.8" stroke-dasharray="3 5" opacity="0.7"/>
      <!-- Parietal squamous nuclei -->
      <ellipse cx="296" cy="144" rx="5" ry="2" transform="rotate(-14 296 144)" fill="var(--pl-nucleus)" opacity="0.55"/>
      <ellipse cx="352" cy="141" rx="5" ry="2" transform="rotate(8 352 141)" fill="var(--pl-nucleus)" opacity="0.55"/>
      <ellipse cx="398" cy="161" rx="5" ry="2" transform="rotate(34 398 161)" fill="var(--pl-nucleus)" opacity="0.55"/>
      <ellipse cx="395" cy="312" rx="5" ry="2" transform="rotate(-34 395 312)" fill="var(--pl-nucleus)" opacity="0.55"/>
      <ellipse cx="343" cy="331" rx="5" ry="2" transform="rotate(-6 343 331)" fill="var(--pl-nucleus)" opacity="0.55"/>
      <ellipse cx="291" cy="324" rx="5" ry="2" transform="rotate(18 291 324)" fill="var(--pl-nucleus)" opacity="0.55"/>
    </g>

    <!-- ===== AFFERENT ARTERIOLE (Upper-Left Inflow) ===== -->
    <g class="pl-aff-group">
      <!-- Outer smooth-muscle vessel wall -->
      <path d="M 172 138 C 196 148, 218 166, 254 200" fill="none" stroke="var(--pl-vessel-wall)" stroke-width="26" stroke-linecap="round" class="pl-aff-wall"/>
      <!-- Arterial blood lumen (constricts visually in Step 3 NSAID highlight) -->
      <path d="M 172 138 C 196 148, 218 166, 254 200" fill="none" stroke="url(#plArtGrad)" stroke-width="17.5" stroke-linecap="round" class="pl-aff-lumen"/>
      <!-- Animated inflow direction indicator -->
      <path d="M 178 141 C 200 150, 218 166, 238 184" fill="none" stroke="rgba(255,255,255,0.85)" stroke-width="2.1" stroke-dasharray="5 8" stroke-linecap="round" class="pl-flow-blood" marker-end="url(#plArrowBlood)"/>
      <!-- Step 3 NSAID afferent clamp indicator (positioned cleanly left of vessel, zero leader crossings) -->
      <g class="pl-nsaid-badge">
        <circle cx="194" cy="149" r="16" fill="none" stroke="var(--sm-red)" stroke-width="2.4" stroke-dasharray="4 3"/>
        <line x1="124" y1="143" x2="156" y2="143" stroke="var(--sm-red)" stroke-width="1.6" stroke-dasharray="3 2.5"/>
        <rect x="18" y="132" width="106" height="22" rx="11" fill="var(--sm-red)"/>
        <text x="71" y="146.5" text-anchor="middle" class="pl-pill-txt">NSAID: ↓PGE₂</text>
      </g>
    </g>

    <!-- ===== EFFERENT ARTERIOLE (Lower-Left Outflow) ===== -->
    <g class="pl-eff-group">
      <!-- Outer smooth-muscle vessel wall -->
      <path d="M 254 272 C 222 304, 198 322, 172 332" fill="none" stroke="var(--pl-vessel-wall)" stroke-width="22" stroke-linecap="round" class="pl-eff-wall"/>
      <!-- Efferent lumen (pinches visibly in Step 2 Ang II; dilates in Step 3 ACEi) -->
      <path d="M 254 272 C 222 304, 198 322, 172 332" fill="none" stroke="url(#plEffGrad)" stroke-width="14" stroke-linecap="round" class="pl-eff-lumen"/>
      <!-- Animated outflow indicator -->
      <path d="M 239 286 C 218 307, 199 321, 180 328" fill="none" stroke="rgba(255,255,255,0.82)" stroke-width="2" stroke-dasharray="5 8" stroke-linecap="round" class="pl-flow-blood" marker-end="url(#plArrowBlood)"/>
      <!-- Step 2 Angiotensin II constriction cuff (pill parked cleanly between Pins 4 & 5 leaders) -->
      <g class="pl-ang2-cuff">
        <ellipse cx="201" cy="317" rx="16" ry="11" transform="rotate(-38 201 317)" fill="none" stroke="var(--sm-amber)" stroke-width="2.8"/>
        <line x1="186" y1="348" x2="195" y2="332" stroke="var(--sm-amber)" stroke-width="1.6" stroke-dasharray="3 2.5"/>
        <rect x="122" y="348" width="118" height="22" rx="11" fill="var(--sm-amber)"/>
        <text x="181" y="362.5" text-anchor="middle" class="pl-pill-txt">Ang II · AT₁ Pinch</text>
      </g>
      <!-- Step 3 ACEi / ARB dilation halo (pill parked cleanly between Pins 4 & 5 leaders) -->
      <g class="pl-acei-halo">
        <ellipse cx="201" cy="317" rx="20" ry="14.5" transform="rotate(-38 201 317)" fill="none" stroke="var(--sm-hema)" stroke-width="2.4" stroke-dasharray="5 3"/>
        <line x1="186" y1="348" x2="195" y2="334" stroke="var(--sm-hema)" stroke-width="1.6" stroke-dasharray="3 2.5"/>
        <rect x="120" y="348" width="122" height="22" rx="11" fill="var(--sm-hema)"/>
        <text x="181" y="362.5" text-anchor="middle" class="pl-pill-txt">ACEi/ARB · Dilates</text>
      </g>
    </g>

    <!-- ===== MACULA DENSA & JUXTAGLOMERULAR APPARATUS (Vascular Pole Cleft) ===== -->
    <g class="pl-jga-group">
      <!-- Distal tubule cross-section with tall columnar macula densa cells -->
      <rect x="180" y="214" width="44" height="44" rx="15" fill="var(--pl-jga-bg)" stroke="var(--sm-amber)" stroke-width="2"/>
      <line x1="195" y1="217" x2="195" y2="255" stroke="var(--sm-amber)" stroke-width="1.2" opacity="0.55"/>
      <line x1="209" y1="217" x2="209" y2="255" stroke="var(--sm-amber)" stroke-width="1.2" opacity="0.55"/>
      <circle cx="188" cy="236" r="2.8" fill="var(--sm-amber)"/>
      <circle cx="202" cy="236" r="2.8" fill="var(--sm-amber)"/>
      <circle cx="216" cy="236" r="2.8" fill="var(--sm-amber)"/>
      <!-- JG renin granules pulse on afferent side -->
      <circle cx="228" cy="202" r="3" fill="var(--sm-amber)" class="pl-renin-dot"/>
      <circle cx="234" cy="209" r="2.5" fill="var(--sm-amber)" class="pl-renin-dot"/>
    </g>

    <!-- ===== GLOMERULAR CAPILLARY TUFT & PODOCYTE WRAPPING ===== -->
    <g class="pl-tuft-group">
      <!-- Deep back capillary loops -->
      <path d="M 250 202 C 272 162, 338 160, 355 194 C 370 226, 348 284, 300 292 C 264 298, 250 270, 254 264" fill="none" stroke="#a63158" stroke-width="15.5" stroke-linecap="round"/>
      <!-- Mid capillary loops -->
      <path d="M 254 204 C 282 182, 322 178, 338 212 C 352 244, 318 278, 284 266 C 256 256, 262 216, 293 204 C 322 192, 362 212, 362 238 C 362 270, 312 300, 254 266" fill="none" stroke="url(#plArtGrad)" stroke-width="13.5" stroke-linecap="round" stroke-linejoin="round" class="pl-tuft-loops"/>
      <!-- Specular vascular sheen -->
      <path d="M 264 196 C 288 176, 326 174, 342 200" fill="none" stroke="rgba(255,255,255,0.34)" stroke-width="3" stroke-linecap="round"/>
      <path d="M 276 236 C 292 222, 328 220, 344 240" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="2.6" stroke-linecap="round"/>
      <!-- Podocyte visceral foot-process wrap accents -->
      <path d="M 284 166 C 316 156, 356 172, 367 206" fill="none" stroke="var(--sm-green)" stroke-width="2.8" stroke-dasharray="3 5" stroke-linecap="round" opacity="0.88"/>
      <path d="M 367 252 C 358 288, 316 304, 282 293" fill="none" stroke="var(--sm-green)" stroke-width="2.8" stroke-dasharray="3 5" stroke-linecap="round" opacity="0.88"/>

      <!-- Outward Starling Filtration Arrows (Tuft -> Bowman's Space) -->
      <g class="pl-filtrate-arrows">
        <path d="M 350 184 L 374 170" stroke="var(--sm-anchor)" stroke-width="2.3" stroke-linecap="round" marker-end="url(#plArrowBlue)"/>
        <path d="M 366 234 L 396 230" stroke="var(--sm-anchor)" stroke-width="2.3" stroke-linecap="round" marker-end="url(#plArrowBlue)"/>
        <path d="M 350 282 L 374 296" stroke="var(--sm-anchor)" stroke-width="2.3" stroke-linecap="round" marker-end="url(#plArrowBlue)"/>
      </g>

      <!-- Live Intraglomerular Pressure Chip centered in tuft -->
      <g class="pl-pgc-chip" transform="translate(310, 236)">
        <rect x="-32" y="-13" width="64" height="26" rx="13" fill="var(--pl-chip-bg)" stroke="var(--pl-chip-border)" stroke-width="1.5"/>
        <text x="0" y="4" text-anchor="middle" class="pl-pgc-txt" id="platePgcChip">P_GC 55</text>
      </g>
    </g>

    <!-- ===== PLANAR NON-OVERLAPPING LEADER LINES (zero pill or line crossings) ===== -->
    <g class="pl-leaders" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <!-- 1: Afferent Arteriole (Top-Left) -->
      <polyline points="184,88 184,116 218,168" class="pl-leader-halo"/>
      <polyline points="184,88 184,116 218,168" class="pl-leader" data-pin-line="1"/>
      <!-- 2: Glomerular Tuft (Top-Center) -->
      <polyline points="316,88 316,174" class="pl-leader-halo"/>
      <polyline points="316,88 316,174" class="pl-leader" data-pin-line="2"/>
      <!-- 3: Podocyte Barrier & Space (Top-Right) -->
      <polyline points="462,88 462,120 392,190" class="pl-leader-halo"/>
      <polyline points="462,88 462,120 392,190" class="pl-leader" data-pin-line="3"/>
      <!-- 4: Macula Densa & JGA (Bottom-Left -> clean left corridor) -->
      <polyline points="100,386 100,236 180,236" class="pl-leader-halo"/>
      <polyline points="100,386 100,236 180,236" class="pl-leader" data-pin-line="4"/>
      <!-- 5: Efferent Arteriole (Bottom-Center -> cleanly right of Ang II / ACEi pill) -->
      <polyline points="268,386 268,338 231,294" class="pl-leader-halo"/>
      <polyline points="268,386 268,338 231,294" class="pl-leader" data-pin-line="5"/>
      <!-- 6: Proximal Tubule (Bottom-Right) -->
      <polyline points="506,386 506,258" class="pl-leader-halo"/>
      <polyline points="506,386 506,258" class="pl-leader" data-pin-line="6"/>
    </g>

    <!-- ===== CALLOUT LABEL CARDS WITH NUMBERED BADGES (1–6 outside anatomy) ===== -->
    <g class="pl-labels">
      ${[
        [1, 14, 34, 'Afferent Arteriole', 'PGE₂ dilates · NSAID clamps'],
        [2, 222, 34, 'Glomerular Tuft', 'P_GC drives filtration'],
        [3, 430, 34, 'Podocyte Barrier', 'Repels albumin · filters'],
        [4, 14, 386, 'Macula Densa & JGA', 'Low NaCl → renin release'],
        [5, 222, 386, 'Efferent Arteriole', 'Ang II pinch · ACEi dilates'],
        [6, 430, 386, 'Proximal Tubule', 'Receives GFR · 65% Na⁺/H₂O'],
      ]
        .map(
          ([n, x, y, title, sub]) => `<g class="pl-label-card" data-pin-card="${n}" role="button" tabindex="0" aria-label="Pin ${n}: inspect anatomical structure" transform="translate(${x}, ${y})">
        <rect x="0" y="0" width="196" height="54" rx="12" class="pl-card-bg"/>
        <circle cx="21" cy="27" r="11" class="pl-card-badge"/>
        <text x="21" y="31" text-anchor="middle" class="pl-card-badge-num">${n}</text>
        <text x="39" y="23" class="pl-card-title">${title}</text>
        <text x="39" y="40" class="pl-card-sub">${sub}</text>
        <text x="114" y="31" text-anchor="middle" class="pl-card-mask-hint">Tap to reveal</text>
      </g>`,
        )
        .join('')}
    </g>

    <!-- ===== UNOBSTRUCTED PRECISION TARGET DOTS ON ANATOMY (r=3.5 + subtle pulse ring) ===== -->
    <g class="pl-pins">
      ${[
        [1, 218, 168],
        [2, 316, 174],
        [3, 392, 190],
        [4, 180, 236],
        [5, 231, 294],
        [6, 506, 258],
      ]
        .map(
          ([n, cx, cy]) => `<g class="pl-pin" data-pin="${n}" role="button" tabindex="0" aria-label="Pin ${n}: inspect anatomical structure" transform="translate(${cx}, ${cy})">
        <circle r="14" fill="transparent" class="pl-pin-hit"/>
        <circle r="7.5" class="pl-pin-pulse"/>
        <circle r="3.5" class="pl-pin-dot"/>
      </g>`,
        )
        .join('')}
    </g>

    <!-- Semantic legend strip along bottom edge -->
    <g transform="translate(16, 468)" class="pl-legend">
      <circle cx="5" cy="-3.5" r="3.8" fill="var(--sm-green)"/><text x="13" y="0">Normal / Barrier</text>
      <circle cx="148" cy="-3.5" r="3.8" fill="var(--sm-hema)"/><text x="156" y="0">Mechanism / ACEi</text>
      <circle cx="304" cy="-3.5" r="3.8" fill="var(--sm-amber)"/><text x="312" y="0">RAAS Compensation</text>
      <circle cx="468" cy="-3.5" r="3.8" fill="var(--sm-eosin)"/><text x="476" y="0">Vascular / Pathology</text>
    </g>
  </svg>`;
}

export function renderLanding(el, { onAuth, donate = null } = {}) {
  const safeDonate = safeHref(donate);
  el.classList.add('landing');
  el.innerHTML = `
  <header class="ld-head" id="ldHead">
    <a class="ld-brand" href="#top" aria-label="SmartMedicineLM">
      <img src="assets/icons/icon.svg" width="30" height="30" alt=""><span class="wm">SmartMedicine<span class="lm">LM</span></span></a>
    <nav class="ld-links" aria-label="Page sections">
      <a href="#modes">Exam modes</a>
      <a href="#plate">Interactive plate</a>
      <a href="#try">Try it</a>
      <a href="#why">Why</a>
      <a href="#how">How it works</a>
      <a href="#subjects">Subjects</a>
      <a href="#reviews">Reviews</a>
    </nav>
    <div class="ld-head-actions">
      <a class="ld-support ${safeDonate ? '' : 'd-none'}" data-donate href="${escapeHtml(safeDonate || '#')}" target="_blank" rel="noopener noreferrer" title="Support SmartMedicineLM"><i class="bi bi-heart-fill"></i><span>Support</span></a>
      <button class="btn btn-sm ld-ghost ld-theme-btn" type="button" id="ldThemeToggle" aria-label="Switch to dark mode" title="Switch to dark mode"><i class="bi bi-moon-stars-fill" aria-hidden="true"></i></button>
      <button class="btn btn-sm ld-ghost" type="button" data-auth="login">Sign in</button>
      <button class="btn btn-sm btn-primary ld-cta-sm" type="button" data-auth="signup">Get started</button>
    </div>
    <span class="ld-head-progress" aria-hidden="true"></span>
  </header>

  <main class="ld" id="top">
    <section class="ld-hero">
      <div class="ld-hero-copy">
        <div class="ld-eyebrow reveal">
          <span class="ld-pill"><span class="dot"></span>Early access · Built with medical students</span>
        </div>
        <h1 class="reveal">Understand it first.<br><span class="ld-grad">The memorising gets easier.</span></h1>
        <p class="ld-lead reveal">Review books squeeze a whole lecture into one line. SmartMedicineLM unpacks it from first principles—for <b>USMLE</b>, <b>Ghana MDC CRE (200 MCQs)</b>, and upcoming <b>College Primaries</b>—using <em>your</em> notes and PDFs, with interactive diagrams when words aren't enough.</p>
        <div class="ld-trust-strip reveal" aria-label="Exams and platform highlights">
          <span><i class="bi bi-mortarboard-fill"></i> USMLE Step 1 · 2 CK · 3</span>
          <span class="sep" aria-hidden="true">·</span>
          <span>CRE · MDC Ghana (200 MCQs)</span>
          <span class="sep" aria-hidden="true">·</span>
          <span>Primaries (Soon)</span>
          <span class="sep" aria-hidden="true">·</span>
          <span class="accent"><i class="bi bi-stars"></i> Free · Offline review + AI online</span>
        </div>
        <div class="ld-ctas reveal">
          <button class="btn btn-primary btn-lg" type="button" data-auth="signup">Create free account <i class="bi bi-arrow-right ms-1"></i></button>
          <button class="btn btn-lg ld-ghost" type="button" data-auth="login">Sign in</button>
          <a class="ld-jump" href="#modes">Choose your exam mode <i class="bi bi-arrow-down-short"></i></a>
        </div>
        <div class="ld-pulse" id="ldPulse" hidden aria-live="polite"></div>
        <div class="ld-meta reveal">
          <span><i class="bi bi-phone"></i> Android &amp; iPhone</span>
          <span><i class="bi bi-laptop"></i> Desktop</span>
          <span><i class="bi bi-journal-check"></i> Page-level citations</span>
          <button class="ld-install" type="button" data-install><i class="bi bi-plus-square"></i> Add to Home Screen</button>
        </div>
      </div>

      <div class="ld-hero-art reveal">
        <div class="ld-workstation">
          <div class="ld-monitor" id="ldMonitor"></div>
          <div class="ld-demo" id="ldDemoWrap" aria-label="Examples of SmartMedicineLM teaching across USMLE Steps">
            <div class="ld-demo-bar">
              <span></span><span></span><span></span>
              <b>SmartMedicineLM · First-Principles Tutor</b>
              <em id="ldDemoBadge">${DEMO_SLIDES[0].badge}</em>
            </div>
            <div class="ld-demo-tabs" role="tablist" aria-label="USMLE Step examples">
              ${DEMO_SLIDES.map(
                (s, idx) => `<button type="button" role="tab" class="ld-demo-tab${idx === 0 ? ' active' : ''}" data-demo-slide="${idx}" aria-selected="${idx === 0}">${s.tab}</button>`,
              ).join('')}
            </div>
            <div class="ld-demo-body" id="ldDemo" aria-live="polite"></div>
          </div>
        </div>
      </div>
    </section>

    <section class="ld-section ld-modes" id="modes" aria-labelledby="modesTitle">
      <div class="ld-section-head">
        <div>
          <div class="ld-kicker reveal">Three exam tracks · One active-learning engine</div>
          <h2 class="reveal wipe" id="modesTitle">Choose your <span class="ld-mark">exam mode</span>.</h2>
        </div>
        <p class="ld-section-sub reveal">The exact same first-principles teaching, concept linking, prior-case recall, and spaced repetition—tailored locally for Ghana &amp; West Africa and internationally for USMLE.</p>
      </div>
      <div class="ld-mode-grid">
        ${EXAM_MODES.map(
          (m) => `<article class="ld-mode-card mode-${escapeHtml(m.id)}${m.ready ? '' : ' is-soon'} reveal">
            <div class="ld-mode-top">
              <span class="ld-mode-badge${m.ready ? '' : ' soon'}"><i class="bi ${m.id === 'usmle' ? 'bi-mortarboard-fill' : m.id === 'cre' ? 'bi-award-fill' : 'bi-cone-striped'}"></i> ${escapeHtml(m.badge)}</span>
              <span class="ld-mode-region">${escapeHtml(m.region)}</span>
            </div>
            <h3>${escapeHtml(m.name)}</h3>
            <div class="ld-mode-sub">${escapeHtml(m.subtitle)}</div>
            <p>${escapeHtml(m.description)}</p>
            <div class="ld-mode-pillars">${m.pillars.map((p) => `<span>${escapeHtml(p)}</span>`).join('')}</div>
            <div class="ld-mode-foot">
              ${
                m.ready
                  ? `<button type="button" class="btn btn-primary w-100" data-auth="signup" data-mode-exam="${escapeHtml(m.defaultExam)}">${escapeHtml(m.cta)} <i class="bi bi-arrow-right ms-1"></i></button>`
                  : `<button type="button" class="btn ld-ghost w-100" disabled aria-disabled="true"><i class="bi bi-tools me-1"></i>${escapeHtml(m.cta)}</button>`
              }
            </div>
          </article>`
        ).join('')}
      </div>
    </section>

    <div class="ld-band">
      <section class="ld-section ld-plate" id="plate" aria-labelledby="plateTitle">
        <div class="ld-section-head">
          <div>
            <div class="ld-kicker reveal">Interactive medical plate</div>
            <h2 class="reveal wipe" id="plateTitle">See the mechanism move, then <span class="ld-mark">test yourself</span>.</h2>
          </div>
          <p class="ld-section-sub reveal">Switch states to watch intraglomerular pressure respond in real time—or hide the labels to run a 6-pin active-recall drill right on the diagram.</p>
        </div>

        <div class="plate-shell reveal" id="plateStage">
          <div class="plate-toolbar">
            <div class="plate-steps" role="tablist" aria-label="Glomerular hemodynamic states">
              ${PLATE_STEPS.map(
                (s, idx) => `<button type="button" role="tab" class="plate-step-btn${idx === 0 ? ' active' : ''}" data-plate-step="${idx}" aria-selected="${idx === 0}">${s.pill}</button>`,
              ).join('')}
            </div>
            <button type="button" class="plate-pin-toggle" id="platePinToggle" aria-pressed="false">
              <i class="bi bi-eye-slash"></i><span>Hide Labels (Pin Test)</span>
            </button>
          </div>

          <div class="plate-canvas-wrap">
            ${renderNephronPlateSvg()}
          </div>

          <div class="plate-pin-bar" id="platePinBar" aria-label="Anatomical pins">
            <div class="plate-pin-bar-head">
              <span class="plate-pin-prompt" id="platePinPrompt"><i class="bi bi-pin-map"></i> Tap any pin (1–6) on the plate or below to inspect its physiology</span>
              <span class="plate-pin-score" id="platePinScore" hidden>0 / 6 checked</span>
            </div>
            <div class="plate-pin-chips">
              ${PLATE_PINS.map(
                (p) => `<button type="button" class="plate-pin-chip" data-pin-btn="${p.n}"><span class="n">${p.n}</span><span class="lbl">${p.name}</span></button>`,
              ).join('')}
            </div>
            <div class="plate-pin-inspector" id="platePinInspector" hidden aria-live="polite"></div>
          </div>

          <div class="plate-telemetry" id="plateTelemetry" aria-live="polite">
            ${PLATE_STEPS[0].metrics
              .map(
                (m) => `<div class="plate-metric state-${m.state}"><small>${m.label}</small><b>${m.val}</b><span>${m.delta}</span></div>`,
              )
              .join('')}
          </div>

          <div class="plate-caption" id="plateCaption" aria-live="polite">
            <div class="plate-caption-main">
              <span class="plate-tone-badge tone-${PLATE_STEPS[0].tone}">${PLATE_STEPS[0].badge}</span>
              <h3>${PLATE_STEPS[0].title}</h3>
              <p>${PLATE_STEPS[0].summary}</p>
            </div>
            <div class="plate-caption-side">
              <div class="plate-hook"><i class="bi bi-lightning-charge-fill"></i><span>${PLATE_STEPS[0].hook}</span></div>
              <button type="button" class="btn btn-sm btn-primary plate-cta" data-auth="signup">Study with interactive diagrams <i class="bi bi-arrow-right ms-1"></i></button>
            </div>
          </div>
        </div>
      </section>
    </div>

    <section class="ld-section ld-qa" id="try" aria-labelledby="qaTitle">
      <div class="ld-section-head">
        <div>
          <div class="ld-kicker reveal">Try one</div>
          <h2 class="reveal wipe" id="qaTitle">Have a guess. Then we'll show you <span class="ld-mark">why</span>.</h2>
        </div>
        <p class="ld-section-sub reveal">Every answer starts with a clinical puzzle, gives your brain a moment to retrieve, and then traces the exact causal chain.</p>
      </div>
      <div class="qa-stage reveal" id="qaStage" aria-live="polite">
        <div class="qa-card">
          <div class="qa-top"><span class="qa-tag" id="qaTag"></span><span class="qa-count" id="qaCount"></span></div>
          <p class="qa-q" id="qaQ"></p>
          <div class="qa-window">
            <div class="qa-answer" id="qaA"></div>
            <div class="qa-curtain left" aria-hidden="true"></div>
            <div class="qa-curtain right" aria-hidden="true"></div>
            <div class="qa-valance" aria-hidden="true"></div>
            <div class="qa-think" id="qaThink" aria-hidden="true"><span>Have a guess…</span><i></i></div>
          </div>
          <div class="qa-controls">
            <div class="qa-dots" id="qaDots" role="tablist" aria-label="Questions"></div>
            <button type="button" class="qa-btn" id="qaReveal"><i class="bi bi-eye"></i> Show me</button>
          </div>
        </div>
      </div>
      <p class="qa-note reveal"><i class="bi bi-puzzle"></i> <b>Use it alongside your question bank.</b> Learn the mechanism here, then go test yourself under timed exam conditions.</p>
    </section>

    <div class="ld-band">
      <section class="ld-section ld-why" id="why">
        <div class="ld-section-head">
          <div>
            <div class="ld-kicker reveal">The problem</div>
            <h2 class="reveal wipe">Review books are great for revising.<br>They're hard to learn from.</h2>
          </div>
          <p class="ld-section-sub reveal">Built for the gap between dense bullet lists and genuine bedside understanding.</p>
        </div>
        <div class="ld-cards">
          <article class="ld-card reveal"><span class="ld-card-num" aria-hidden="true">01</span><i class="bi bi-layers-half"></i><h3>Brings your sources together</h3><p>Upload your notes, PDFs and review books. Ask a question and get one unified explanation drawn from all of them, with the exact page each point came from.</p></article>
          <article class="ld-card reveal"><span class="ld-card-num" aria-hidden="true">02</span><i class="bi bi-shield-check"></i><h3>You decide what it reads</h3><p>Lock it strictly to your own files, or let it check trusted medical references when your notes leave a gap. Either way, every claim shows its source.</p></article>
          <article class="ld-card reveal"><span class="ld-card-num" aria-hidden="true">03</span><i class="bi bi-diagram-3"></i><h3>Starts from the basics</h3><p>Each topic begins with normal physiology, then shows what breaks in disease. Once the causal chain clicks, high-yield facts stick without brute-force cramming.</p></article>
          <article class="ld-card reveal"><span class="ld-card-num" aria-hidden="true">04</span><i class="bi bi-lightbulb"></i><h3>Pictures for the hard topics</h3><p>Acid–base, pressure–volume loops, receptor signalling, immune cascades. The topics that are hardest to picture arrive with crisp interactive diagrams.</p></article>
        </div>
      </section>
    </div>

    <section class="ld-dense" id="dense" aria-labelledby="denseTitle">
      <div class="dense-sticky">
        <div class="ld-section dense-inner">
          <div class="ld-kicker">Same topic, two ways</div>
          <h2 id="denseTitle">One line from a review book, <span class="ld-grad">unpacked</span>.</h2>
          <div class="dense-progress" aria-hidden="true"><span>Review book cram</span><i><b></b></i><span>First-principles clarity</span></div>
          <div class="dense-stage">
            <p class="dense-block" aria-label="The same topic as a review book crams it">${DENSE}</p>
            <ol class="clear-list" aria-label="The same topic as SmartMedicineLM teaches it">${CLEAR.map(([i, t], k) => `<li style="--k:${k}"><i class="bi ${i}"></i><span>${t}</span></li>`).join('')}</ol>
          </div>
          <p class="dense-hint"><i class="bi bi-mouse"></i> Scroll down to unpack it.</p>
        </div>
      </div>
    </section>

    <div class="ld-band">
      <section class="ld-section ld-how" id="how">
        <div class="ld-section-head">
          <div>
            <div class="ld-kicker reveal">How it works</div>
            <h2 class="reveal wipe">Three steps from confusion to exam recall</h2>
          </div>
          <p class="ld-section-sub reveal">One calm workflow that moves you from first-principles understanding to durable retrieval.</p>
        </div>
        <ol class="ld-steps">
          <li class="reveal"><span class="ld-step-n">1</span><div><h3>Understand</h3><p>Ask a question or paste a vignette. You get a structured lesson from normal physiology to pathology, with diagrams and page citations.</p></div></li>
          <li class="reveal"><span class="ld-step-n">2</span><div><h3>Connect</h3><p>Your knowledge graph links mechanisms across organ systems and spotlights the exact prerequisites that still feel shaky.</p></div></li>
          <li class="reveal"><span class="ld-step-n">3</span><div><h3>Recall</h3><p>Adaptive flashcards, rapid recall drills, and USMLE-style cases resurface concepts right before you would forget them.</p></div></li>
        </ol>
        <svg class="ld-steps-line" viewBox="0 0 1000 44" preserveAspectRatio="none" aria-hidden="true"><path d="M0 28 L325 28 L345 28 L357 6 L369 40 L381 28 L655 28 L675 28 L687 6 L699 40 L711 28 L1000 28"/></svg>
      </section>
    </div>

    <section class="ld-section ld-ecgdemo" id="ecgdemo" aria-labelledby="ecgTitle">
      <div class="ld-section-head">
        <div>
          <div class="ld-kicker reveal">ECG practice</div>
          <h2 class="reveal wipe" id="ecgTitle">Tap the strip to see <span class="ld-mark">what to look for</span>.</h2>
        </div>
        <p class="ld-section-sub reveal">Every rhythm strip is synthesized for its clinical case—with teaching calipers and arrows that point straight to the diagnostic waves.</p>
      </div>
      <button type="button" class="ecgdemo-card reveal" id="ecgDemo" aria-pressed="false" aria-label="Show the teaching labels on this ECG strip">
        <span class="ecgdemo-svg" id="ecgDemoSvg"></span>
        <span class="ecgdemo-cta"><i class="bi bi-hand-index-thumb"></i> <span id="ecgDemoText">Tap to add the labels</span></span>
      </button>
    </section>

    <div class="ld-band">
      <section class="ld-section ld-pdfx" id="pdfx" aria-labelledby="pdfxTitle">
        <div class="ld-section-head">
          <div>
            <div class="ld-kicker reveal">Your PDFs</div>
            <h2 class="reveal wipe" id="pdfxTitle">Stuck on a line? <span class="ld-mark">Highlight&nbsp;it.</span></h2>
          </div>
          <p class="ld-section-sub reveal">Open any PDF in your Library, swipe through pages, and select any sentence you don't follow. The explanation stays grounded in the exact page you're reading.</p>
        </div>
        <div class="pdfx reveal" id="pdfxDemo" aria-label="Animation: a sentence in a PDF is highlighted and explained">
          <div class="pdfx-page" aria-hidden="true">
            <div class="pdfx-run">Renal physiology · p. 112</div>
            <div class="pdfx-h">Glomerular filtration</div>
            <p>Filtration depends on the pressure inside the glomerular capillaries. Two arterioles set that pressure: one bringing blood in, one taking it out.</p>
            <p><span class="pdfx-hl">Efferent arteriole constriction raises GFR but lowers renal plasma flow.</span> The filtration fraction rises.</p>
            <p class="pdfx-dim">Afferent constriction lowers both. NSAIDs and ACE inhibitors act on opposite ends of this system.</p>
            <div class="pdfx-dock"><span class="pdfx-pill"><i class="bi bi-lightbulb"></i> Explain</span><span class="pdfx-inks"><i></i><i></i><i></i></span></div>
            <span class="pdfx-finger"><i class="bi bi-hand-index-thumb-fill"></i></span>
          </div>
          <div class="pdfx-card">
            <div class="pdfx-card-h"><i class="bi bi-lightbulb"></i> Explain · Grounded in p. 112</div>
            <p class="pdfx-l">Picture the glomerulus as a hose with a tap on the way out.</p>
            <p class="pdfx-l">Tighten the exit (the efferent arteriole) and pressure builds inside, so more fluid is pushed through the filter. <b>GFR goes up.</b></p>
            <p class="pdfx-l">But less blood gets through overall, so <b>renal plasma flow falls.</b></p>
            <p class="pdfx-l pdfx-y">Exam link: angiotensin II squeezes the efferent arteriole, which is how it protects GFR when a patient is dry.</p>
          </div>
        </div>
      </section>
    </div>

    <section class="ld-section ld-flips" id="flips" aria-labelledby="flipTitle">
      <div class="ld-section-head">
        <div>
          <div class="ld-kicker reveal">Quick active recall</div>
          <h2 class="reveal wipe" id="flipTitle">Answer in your head, then <span class="ld-mark">tap to check</span>.</h2>
        </div>
        <p class="ld-section-sub reveal">Mini spaced-repetition flashcards—built around the "why" instead of bare keyword matching.</p>
      </div>
      <div class="flip-row">${FLIPS.map((f, k) => `<button type="button" class="flip reveal" aria-pressed="false" style="--k:${k}"><span class="flip-in"><span class="flip-face front"><small>${f.tag || `Question ${k + 1}`}</small><b>${f.q}</b><em><i class="bi bi-arrow-repeat"></i> Tap to flip</em></span><span class="flip-face back"><small>Mechanism</small><span>${f.a}</span><em><i class="bi bi-arrow-repeat"></i> Tap to flip back</em></span></span></button>`).join('')}</div>
    </section>

    <div class="ld-band">
      <section class="ld-section ld-inside" id="inside">
        <div class="ld-section-head">
          <div>
            <div class="ld-kicker reveal">What's inside</div>
            <h2 class="reveal wipe">Everything you need for deep study</h2>
          </div>
          <p class="ld-section-sub reveal">From your first pass through physiology to rapid exam-week consolidation.</p>
        </div>
        <div class="ld-grid">
          ${FEATURES.map(([i, t, d]) => `<div class="ld-feature reveal"><i class="bi ${i}"></i><div><h3>${t}</h3><p>${d}</p></div></div>`).join('')}
        </div>
      </section>
    </div>

    <section class="ld-section ld-subjects" id="subjects">
      <div class="ld-section-head">
        <div>
          <div class="ld-kicker reveal">Step 1, Step 2 CK, Step 3</div>
          <h2 class="reveal wipe">Whichever Step you're on</h2>
        </div>
        <p class="ld-section-sub reveal">Organised the same way your question bank groups subjects and clinical disciplines.</p>
      </div>
      <div class="ld-exams">
        <article class="ld-exam reveal"><span class="ld-exam-tag">Pre-clinical</span><b>Step 1</b><p>The basic science behind disease, by foundational subject and organ system.</p></article>
        <article class="ld-exam reveal"><span class="ld-exam-tag">Clerkships</span><b>Step 2 CK</b><p>Diagnosis, best initial test, and next-best management—tied back to mechanism.</p></article>
        <article class="ld-exam reveal"><span class="ld-exam-tag">Residency</span><b>Step 3</b><p>Longitudinal patient care, disposition, follow-up, and clinical prognosis.</p></article>
      </div>
      <div class="ld-subject-panel reveal">
        <div class="ld-subject-group"><b>USMLE Step 1 · Foundational Sciences</b><div class="ld-subject-chips">${USMLE_SUBJECTS.map((s) => `<span>${s}</span>`).join('')}</div></div>
        <div class="ld-subject-group"><b>USMLE Step 2 CK &amp; Step 3 · Clinical Disciplines</b><div class="ld-subject-chips">${CLINICAL_SUBJECTS.map((s) => `<span>${s}</span>`).join('')}</div></div>
        <div class="ld-subject-group"><b>CRE · MDC Ghana (200 MCQs) · 5 Core Clinical Pillars</b><div class="ld-subject-chips">${CRE_SUBJECTS.map((s) => `<span>${s}</span>`).join('')}</div></div>
      </div>
    </section>

    <section class="ld-section ld-early reveal">
      <div class="ld-early-card">
        <span class="ld-early-ico" aria-hidden="true"><i class="bi bi-stars"></i></span>
        <div>
          <h2>It's early days — help shape it</h2>
          <p>SmartMedicineLM is new and improves every week. We read every suggestion, bug report, and student review—and they directly decide what we build next.</p>
          <button class="btn btn-primary" type="button" data-auth="signup">Join free and tell us <i class="bi bi-arrow-right ms-1"></i></button>
        </div>
      </div>
    </section>

    <div class="ld-band">
      <section class="ld-section ld-reviews" id="reviews">
        <div class="ld-section-head">
          <div>
            <div class="ld-kicker reveal">From learners</div>
            <h2 class="reveal wipe">What students say</h2>
          </div>
          <p class="ld-section-sub reveal">Only real, verified reviews from learners using SmartMedicineLM—never invented testimonials.</p>
        </div>
        <div id="ldReviews"></div>
      </section>
    </div>

    <section class="ld-section ld-support ${safeDonate ? '' : 'd-none'}" id="support" data-donate-section>
      <div class="ld-support-card reveal">
        <span class="ld-heart" aria-hidden="true"><i class="bi bi-heart-fill"></i></span>
        <div>
          <h2>Help keep it free for every student</h2>
          <p>SmartMedicineLM is free to use. Donations cover the running costs of lessons, questions, and medical illustrations. Any amount helps, by mobile money or card.</p>
          <a class="btn btn-light" data-donate href="${escapeHtml(safeDonate || '#')}" target="_blank" rel="noopener noreferrer"><i class="bi bi-heart me-1"></i>Support SmartMedicineLM</a>
        </div>
      </div>
    </section>

    <section class="ld-section ld-final reveal">
      <div class="ld-final-card">
        <div class="ld-kicker">Start today</div>
        <h2>Stop memorising what you don't understand.</h2>
        <p class="ld-final-sub">Free account, offline flashcards, and page-grounded explanations from your own study library.</p>
        <div class="ld-ctas center">
          <button class="btn btn-primary btn-lg" type="button" data-auth="signup">Create free account <i class="bi bi-arrow-right ms-1"></i></button>
          <button class="btn btn-lg ld-ghost" type="button" data-install><i class="bi bi-plus-square me-1"></i>Add to Home Screen</button>
        </div>
        <div class="ld-share"><p>Share it with your study group</p>${shareButtonsHtml()}</div>
      </div>
    </section>

    <section class="ld-section ld-disclaimer-box reveal" id="disclaimer" aria-labelledby="disclaimerTitle">
      <div class="ld-note">
        <div class="ld-note-head">
          <i class="bi bi-info-circle"></i>
          <div>
            <h2 id="disclaimerTitle">Please read before studying</h2>
            <p>Clear boundaries on how SmartMedicineLM fits alongside your textbooks, question bank, and clinical training.</p>
          </div>
        </div>
        <ul class="ld-note-grid">
          ${DISCLAIMER_ITEMS.map(
            ([icon, title, body]) => `<li><i class="bi ${icon}" aria-hidden="true"></i><div><b>${title}</b> <span>${body}</span></div></li>`,
          ).join('')}
        </ul>
      </div>
    </section>
  </main>

  <footer class="ld-foot">
    <div><b class="wm">SmartMedicine<span class="lm">LM</span></b> · medicine, explained from the basics</div>
    <div class="ld-foot-links">
      <a href="#plate">Interactive plate</a>
      <a href="#why">Why</a>
      <a href="#how">How it works</a>
      <a data-donate class="${safeDonate ? '' : 'd-none'}" href="${escapeHtml(safeDonate || '#')}" target="_blank" rel="noopener noreferrer">Support</a>
      <button type="button" data-auth="login">Sign in</button>
    </div>
    <p class="ld-disclaimer">A study companion to use alongside your question bank. Not medical advice. AI answers can be wrong, so check them against trusted sources. Not affiliated with the USMLE program, NBME, FSMB or UWorld. <a href="#disclaimer">Full disclaimer</a></p>
    <p class="ld-copy">© <span data-year>${new Date().getFullYear()}</span> SmartMedicineLM. All rights reserved.</p>
  </footer>`;

  // actions
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-auth]');
    if (a) {
      e.preventDefault();
      if (a.dataset.modeExam) saveSettings({ exam: a.dataset.modeExam });
      onAuth?.(a.dataset.auth);
      return;
    }
    const link = e.target.closest('a[href^="#"]:not([href="#"])');
    if (link && el.contains(link) && link.getAttribute('href').length > 1 && !link.getAttribute('href').startsWith('#/')) {
      const target = el.querySelector(link.getAttribute('href') === '#top' ? '.ld' : link.getAttribute('href'));
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  });

  // light / dark ("White Mode") toggle in landing header
  const themeBtn = el.querySelector('#ldThemeToggle');
  const syncThemeBtn = () => {
    if (!themeBtn) return;
    const isDark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
    const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';
    themeBtn.setAttribute('aria-label', label);
    themeBtn.setAttribute('title', label);
    themeBtn.innerHTML = `<i class="bi ${isDark ? 'bi-sun-fill' : 'bi-moon-stars-fill'}" aria-hidden="true"></i>`;
  };
  if (themeBtn) {
    syncThemeBtn();
    themeBtn.addEventListener('click', () => {
      const isDark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
      const next = isDark ? 'light' : 'dark';
      document.documentElement.setAttribute('data-bs-theme', next);
      document.documentElement.classList.remove('night');
      const color = next === 'dark' ? '#16141f' : '#fbfbfd';
      document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', color));
      saveSettings({ theme: next });
      try {
        const prev = JSON.parse(localStorage.getItem('sm.settings') || '{}');
        localStorage.setItem('sm.settings', JSON.stringify({ ...prev, theme: next }));
      } catch { /* storage blocked */ }
      syncThemeBtn();
    });
    document.addEventListener('settings:changed', syncThemeBtn);
  }

  // header shadow + scroll progress hairline
  const head = el.querySelector('#ldHead');
  const syncHead = () => {
    head.classList.toggle('scrolled', el.scrollTop > 8);
    const max = Math.max(1, el.scrollHeight - el.clientHeight);
    head.style.setProperty('--scroll-p', Math.min(1, Math.max(0, el.scrollTop / max)).toFixed(4));
  };
  el.addEventListener('scroll', syncHead, { passive: true });
  syncHead();

  // reveal on scroll
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const items = [...el.querySelectorAll('.reveal')];
  if (still || !('IntersectionObserver' in window)) items.forEach((x) => x.classList.add('in'));
  else {
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (!e.isIntersecting) return;
          const sibs = [...e.target.parentElement.children].filter((c) => c.classList.contains('reveal'));
          e.target.style.transitionDelay = `${Math.min(5, Math.max(0, sibs.indexOf(e.target))) * 65}ms`;
          e.target.classList.add('in');
          io.unobserve(e.target);
        }),
      { root: el, threshold: 0.1, rootMargin: '0px 0px -36px 0px' },
    );
    items.forEach((x) => io.observe(x));
  }

  initShare(el);
  wireShare();
  const monitor = mountMonitor(el.querySelector('#ldMonitor'));
  // The heartbeat follows the reader: as the monitor scrolls up the screen it quickens, and
  // once it passes the middle it slips into atrial fibrillation (a teaching moment in motion);
  // scrolling back brings it home to a normal rhythm.
  if (!still && monitor?.setRate) {
    const mon = el.querySelector('#ldMonitor');
    let ticking = false;
    const steer = () => {
      ticking = false;
      const r = mon.getBoundingClientRect();
      const view = el.clientHeight || window.innerHeight;
      const p = Math.min(1, Math.max(0, (view - r.top) / (view + r.height)));
      monitor.setRate(72 + Math.round(p * 38));
      monitor.setAF(p > 0.55 && r.bottom > 0);
    };
    el.addEventListener(
      'scroll',
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(steer);
        }
      },
      { passive: true },
    );
  }
  playDemo(el.querySelector('#ldDemoWrap'), still);
  mountMedicalPlate(el.querySelector('#plateStage'));
  playCurtains(el.querySelector('#qaStage'), still);
  mountDense(el, still);
  mountEcgDemo(el.querySelector('#ecgDemo'), still);
  playPdfDemo(el.querySelector('#pdfxDemo'), el, still);
  el.querySelectorAll('.flip').forEach((f) =>
    f.addEventListener('click', () => {
      const on = !f.classList.contains('flipped');
      f.classList.toggle('flipped', on);
      f.setAttribute('aria-pressed', String(on));
    }),
  );
  showPulse(el.querySelector('#ldPulse'), still);
  refreshInstallButtons();
  fetch('/api/reviews')
    .then((r) => (r.ok ? r.json() : { reviews: [] }))
    .catch(() => ({ reviews: [] }))
    .then((j) => {
      const host = el.querySelector('#ldReviews');
      if (host) mountReviews(host, Array.isArray(j.reviews) ? j.reviews : [], { onReview: () => onAuth?.('signup') });
      host?.querySelectorAll('.reveal').forEach((x) => x.classList.add('in'));
    });
}

/** Fill in the donation link once the server settings arrive. */
export function setLandingDonate(el, url) {
  const safe = safeHref(url);
  if (!el || !safe) return;
  el.querySelectorAll('[data-donate]').forEach((a) => {
    a.href = safe;
    a.classList.remove('d-none');
  });
  el.querySelector('[data-donate-section]')?.classList.remove('d-none');
}

/* ---- interactive medical mechanism plate (3 states + 6-pin recall drill) ---- */
function mountMedicalPlate(stage) {
  if (!stage) return;
  const svg = stage.querySelector('#plateSvg');
  const svgMode = stage.querySelector('#plateSvgMode');
  const pgcChip = stage.querySelector('#platePgcChip');
  const stepBtns = [...stage.querySelectorAll('[data-plate-step]')];
  const pinToggle = stage.querySelector('#platePinToggle');
  const pinPrompt = stage.querySelector('#platePinPrompt');
  const pinScore = stage.querySelector('#platePinScore');
  const pinInspector = stage.querySelector('#platePinInspector');
  const telemetry = stage.querySelector('#plateTelemetry');
  const caption = stage.querySelector('#plateCaption');
  const pinNodes = [...stage.querySelectorAll('.pl-pin')];
  const pinBtns = [...stage.querySelectorAll('[data-pin-btn]')];
  const pinCards = [...stage.querySelectorAll('[data-pin-card]')];
  const pinLines = [...stage.querySelectorAll('[data-pin-line]')];

  let activeStep = 0;
  let pinTest = false;
  let selectedPin = null;
  const revealed = new Set();

  const PGC_LABELS = ['P_GC 55', 'P_GC ↑↑', 'P_GC ↓'];
  const MODE_LABELS = ['STEP 1 · NORMAL', 'STEP 2 · ANG II', 'STEP 3 · ACEi vs NSAID'];

  const renderStep = (idx) => {
    activeStep = Math.max(0, Math.min(PLATE_STEPS.length - 1, idx));
    const step = PLATE_STEPS[activeStep];
    svg.classList.remove('step-normal', 'step-ang2', 'step-drugs');
    svg.classList.add(`step-${step.id}`);
    if (svgMode) svgMode.textContent = MODE_LABELS[activeStep];
    if (pgcChip) pgcChip.textContent = PGC_LABELS[activeStep];
    stepBtns.forEach((b, i) => {
      b.classList.toggle('active', i === activeStep);
      b.setAttribute('aria-selected', String(i === activeStep));
    });
    telemetry.innerHTML = step.metrics
      .map((m) => `<div class="plate-metric state-${m.state}"><small>${escapeHtml(m.label)}</small><b>${escapeHtml(m.val)}</b><span>${escapeHtml(m.delta)}</span></div>`)
      .join('');
    caption.innerHTML = `<div class="plate-caption-main">
        <span class="plate-tone-badge tone-${step.tone}">${escapeHtml(step.badge)}</span>
        <h3>${escapeHtml(step.title)}</h3>
        <p>${escapeHtml(step.summary)}</p>
      </div>
      <div class="plate-caption-side">
        <div class="plate-hook"><i class="bi bi-lightning-charge-fill"></i><span>${escapeHtml(step.hook)}</span></div>
        <button type="button" class="btn btn-sm btn-primary plate-cta" data-auth="signup">Study with interactive diagrams <i class="bi bi-arrow-right ms-1"></i></button>
      </div>`;
  };

  const syncPins = () => {
    stage.classList.toggle('pin-test', pinTest);
    svg.classList.toggle('pin-test', pinTest);
    pinToggle.setAttribute('aria-pressed', String(pinTest));
    pinToggle.innerHTML = pinTest
      ? '<i class="bi bi-eye"></i><span>Show All Labels</span>'
      : '<i class="bi bi-eye-slash"></i><span>Hide Labels (Pin Test)</span>';

    if (pinScore) {
      pinScore.hidden = !pinTest;
      pinScore.textContent = `${revealed.size} / ${PLATE_PINS.length} checked`;
      pinScore.classList.toggle('done', revealed.size === PLATE_PINS.length);
    }
    if (pinPrompt) {
      pinPrompt.innerHTML = pinTest
        ? '<i class="bi bi-bullseye"></i> <b>Pin Test active:</b> recall each structure first, then tap pin 1–6 to reveal'
        : '<i class="bi bi-pin-map"></i> Tap any pin (1–6) on the plate or below to inspect its physiology';
    }

    pinCards.forEach((card) => {
      const n = Number(card.dataset.pinCard);
      const isRev = !pinTest || revealed.has(n);
      card.classList.toggle('masked', !isRev);
      card.classList.toggle('revealed', pinTest && revealed.has(n));
      card.classList.toggle('selected', selectedPin === n);
    });
    pinLines.forEach((line) => {
      const n = Number(line.dataset.pinLine);
      line.classList.toggle('selected', selectedPin === n);
    });
    pinNodes.forEach((node) => {
      const n = Number(node.dataset.pin);
      node.classList.toggle('selected', selectedPin === n);
      node.classList.toggle('revealed', pinTest && revealed.has(n));
    });
    pinBtns.forEach((btn) => {
      const n = Number(btn.dataset.pinBtn);
      const pin = PLATE_PINS.find((p) => p.n === n);
      const isRev = !pinTest || revealed.has(n);
      btn.classList.toggle('selected', selectedPin === n);
      btn.classList.toggle('revealed', pinTest && revealed.has(n));
      const lbl = btn.querySelector('.lbl');
      if (lbl && pin) lbl.textContent = isRev ? pin.name : `Reveal pin ${n}`;
    });

    if (selectedPin != null) {
      const pin = PLATE_PINS.find((p) => p.n === selectedPin);
      if (pin && pinInspector) {
        pinInspector.hidden = false;
        pinInspector.innerHTML = `<span class="plate-insp-num tone-${pin.tone}">${pin.n}</span>
          <div class="plate-insp-body">
            <div class="plate-insp-head"><b>${escapeHtml(pin.name)}</b><em>${escapeHtml(pin.short)}</em></div>
            <p>${escapeHtml(pin.pearl)}</p>
          </div>`;
      }
    } else if (pinInspector) {
      pinInspector.hidden = true;
    }
  };

  const inspectPin = (n) => {
    selectedPin = selectedPin === n && !pinTest ? null : n;
    if (pinTest) revealed.add(n);
    syncPins();
  };

  stepBtns.forEach((btn) => btn.addEventListener('click', () => renderStep(Number(btn.dataset.plateStep))));
  pinToggle.addEventListener('click', () => {
    pinTest = !pinTest;
    revealed.clear();
    selectedPin = null;
    syncPins();
  });
  const bindPinTarget = (el, n) => {
    el.addEventListener('click', () => inspectPin(n));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        inspectPin(n);
      }
    });
  };
  pinNodes.forEach((node) => bindPinTarget(node, Number(node.dataset.pin)));
  pinCards.forEach((card) => bindPinTarget(card, Number(card.dataset.pinCard)));
  pinBtns.forEach((btn) => btn.addEventListener('click', () => inspectPin(Number(btn.dataset.pinBtn))));

  renderStep(0);
  syncPins();
}

/* ---- the 4-slide USMLE typed demo conversation in the hero ---- */
function playDemo(wrap, still) {
  if (!wrap) return;
  const box = wrap.querySelector('#ldDemo') || wrap;
  const badge = wrap.querySelector('#ldDemoBadge');
  const tabs = [...wrap.querySelectorAll('[data-demo-slide]')];
  const renderLine = ([k, t]) =>
    k === 'h'
      ? `<div class="dm-h">${t}</div>`
      : k === 'k'
        ? `<div class="dm-k"><i class="bi bi-lightning-charge-fill"></i><span>${t}</span></div>`
        : `<p>${t}</p>`;

  let idx = 0;
  let runId = 0;
  let alive = true;
  let paused = false;
  let autoTimer = null;

  const syncHeader = (i) => {
    const slide = DEMO_SLIDES[i];
    if (badge) badge.textContent = slide.badge;
    tabs.forEach((t, k) => {
      const on = k === i;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
    });
  };

  const renderInstant = (i) => {
    const slide = DEMO_SLIDES[i];
    syncHeader(i);
    box.innerHTML = `<div class="dm-q">${escapeHtml(slide.q)}</div><div class="dm-a">${slide.a.map(renderLine).join('')}</div>`;
  };

  const scheduleNext = (delay = 9000) => {
    clearTimeout(autoTimer);
    if (still) return;
    autoTimer = setTimeout(() => {
      if (paused || !alive) return scheduleNext(1200);
      showSlide((idx + 1) % DEMO_SLIDES.length, { animate: true });
    }, delay);
  };

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const showSlide = async (nextIdx, { animate = true } = {}) => {
    clearTimeout(autoTimer);
    idx = (nextIdx + DEMO_SLIDES.length) % DEMO_SLIDES.length;
    const token = ++runId;
    const slide = DEMO_SLIDES[idx];
    syncHeader(idx);

    if (still || !animate) {
      renderInstant(idx);
      scheduleNext(9000);
      return;
    }

    box.innerHTML = '';
    const qEl = document.createElement('div');
    qEl.className = 'dm-q typing';
    box.appendChild(qEl);

    for (let c = 0; c < slide.q.length; c += 3) {
      if (token !== runId) return;
      qEl.textContent = slide.q.slice(0, c);
      await wait(alive ? 16 : 160);
    }
    if (token !== runId) return;
    qEl.textContent = slide.q;
    qEl.classList.remove('typing');

    const a = document.createElement('div');
    a.className = 'dm-a';
    a.innerHTML = '<span class="dm-dots"><i></i><i></i><i></i></span>';
    box.appendChild(a);
    await wait(550);
    if (token !== runId) return;

    a.innerHTML = '';
    for (const part of slide.a) {
      if (token !== runId) return;
      const line = document.createElement('div');
      line.className = 'dm-line';
      line.innerHTML = renderLine(part);
      a.appendChild(line);
      requestAnimationFrame(() => line.classList.add('in'));
      await wait(480);
    }
    if (token !== runId) return;
    scheduleNext(5400);
  };

  tabs.forEach((tab) =>
    tab.addEventListener('click', () => {
      const target = Number(tab.dataset.demoSlide);
      showSlide(target, { animate: false });
    }),
  );

  wrap.addEventListener('pointerenter', () => {
    paused = true;
    wrap.classList.add('is-paused');
  });
  wrap.addEventListener('pointerleave', () => {
    paused = false;
    wrap.classList.remove('is-paused');
  });
  wrap.addEventListener('focusin', () => {
    paused = true;
  });
  wrap.addEventListener('focusout', (e) => {
    if (!wrap.contains(e.relatedTarget)) paused = false;
  });

  if (!still && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => (alive = es.some((e) => e.isIntersecting)));
    io.observe(wrap);
  }

  showSlide(0, { animate: !still });
}

/* ---- the curtain showcase: a question, a moment to think, then the curtains part ---- */
function playCurtains(stage, still) {
  if (!stage) return;
  const $ = (id) => stage.querySelector(id);
  const dots = $('#qaDots');
  let i = 0;
  let timer = null;
  let paused = false;
  let visible = true;
  dots.innerHTML = CURTAIN_QA.map((x, k) => `<button type="button" role="tab" aria-selected="${k === 0}" aria-label="Question ${k + 1}: ${x.tag}" data-qa="${k}"></button>`).join('');
  const THINK = 3600;
  const SHOW = 6500;
  const show = (k, open = false) => {
    i = (k + CURTAIN_QA.length) % CURTAIN_QA.length;
    const it = CURTAIN_QA[i];
    stage.classList.remove('open');
    stage.classList.add('swap');
    setTimeout(
      () => {
        $('#qaTag').textContent = it.tag;
        $('#qaCount').textContent = `${i + 1} / ${CURTAIN_QA.length}`;
        $('#qaQ').textContent = it.q;
        $('#qaA').innerHTML = `<p class="qa-a-line"><i class="bi bi-check2-circle"></i> ${it.a}</p><ol class="qa-why">${it.why.map((w) => `<li>${w}</li>`).join('')}</ol>`;
        dots.querySelectorAll('button').forEach((b, n) => {
          b.classList.toggle('on', n === i);
          b.setAttribute('aria-selected', String(n === i));
        });
        stage.classList.remove('swap');
        if (open || still) stage.classList.add('open');
      },
      still ? 0 : 380,
    );
  };
  const cycle = () => {
    clearTimeout(timer);
    if (still) return;
    timer = setTimeout(
      () => {
        if (paused || !visible) return cycle();
        if (!stage.classList.contains('open')) {
          stage.classList.add('open');
          cycle();
        } else {
          show(i + 1);
          cycle();
        }
      },
      stage.classList.contains('open') ? SHOW : THINK,
    );
  };
  $('#qaReveal').addEventListener('click', () => {
    if (stage.classList.contains('open')) show(i + 1);
    else stage.classList.add('open');
    cycle();
  });
  dots.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qa]');
    if (!b) return;
    show(Number(b.dataset.qa));
    cycle();
  });
  stage.addEventListener('pointerenter', () => (paused = true));
  stage.addEventListener('pointerleave', () => (paused = false));
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => (visible = es.some((e) => e.isIntersecting))).observe(stage);
  const sync = () => ($('#qaReveal').innerHTML = stage.classList.contains('open') ? '<i class="bi bi-arrow-right"></i> Next one' : '<i class="bi bi-eye"></i> Show me');
  new MutationObserver(sync).observe(stage, { attributes: true, attributeFilter: ['class'] });
  show(0);
  cycle();
}

/* ---- dense → clear: scroll-linked untangling ---- */
function mountDense(el, still) {
  const sec = el.querySelector('#dense');
  if (!sec) return;
  const set = (p) => sec.style.setProperty('--p', p.toFixed(3));
  if (still) return set(1);
  let ticking = false;
  const update = () => {
    ticking = false;
    const r = sec.getBoundingClientRect();
    const run = Math.max(1, r.height - el.clientHeight);
    set(Math.min(1, Math.max(0, -r.top / run)));
  };
  el.addEventListener(
    'scroll',
    () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    },
    { passive: true },
  );
  update();
}

/* ---- tap the strip: teaching labels draw onto a real AF strip ---- */
function mountEcgDemo(btn, still) {
  if (!btn) return;
  const strip = renderStrip({ atrial: { kind: 'fibrillation' }, conduction: { ventricular_rate: 105 } }, 11);
  const ann = annotateStrip(strip);
  const svgHost = btn.querySelector('#ecgDemoSvg');
  const text = btn.querySelector('#ecgDemoText');
  let on = false;
  const draw = () => {
    svgHost.innerHTML = stripSvg(strip.samples, on ? ann : null, { animate: on && !still });
    text.textContent = on ? 'This is atrial fibrillation. Tap again to hide the labels' : 'Tap to add the labels';
    btn.setAttribute('aria-pressed', String(on));
  };
  btn.addEventListener('click', () => {
    on = !on;
    draw();
  });
  draw();
}

/* ---- highlight a PDF line, get it explained: a looping demo that runs while on screen ---- */
function playPdfDemo(box, root, still) {
  if (!box) return;
  if (still) return box.classList.add('p1', 'p2', 'p3', 'p4');
  const steps = [
    [0, ''],
    [700, 'p1'], // the finger arrives and sweeps
    [1900, 'p2'], // the line is highlighted
    [2700, 'p3'], // Explain appears
    [3500, 'p4'], // the explanation builds up
  ];
  let timers = [];
  let running = false;
  const page = box.querySelector('.pdfx-page');
  const hl = box.querySelector('.pdfx-hl');
  const place = () => {
    // the finger sweeps along the first line of the sentence, wherever the layout put it
    const pr = page.getBoundingClientRect();
    const r = hl.getClientRects()[0];
    if (!r) return;
    page.style.setProperty('--fx', `${r.left - pr.left - 6}px`);
    page.style.setProperty('--fy', `${r.bottom - pr.top - 6}px`);
    page.style.setProperty('--fdx', `${Math.max(40, r.width - 20)}px`);
  };
  const cycle = () => {
    box.classList.remove('p1', 'p2', 'p3', 'p4');
    place();
    timers = steps.filter(([, c]) => c).map(([t, c]) => setTimeout(() => box.classList.add(c), t));
    timers.push(setTimeout(cycle, 11000));
  };
  const io = new IntersectionObserver(
    ([e]) => {
      if (e.isIntersecting && !running) {
        running = true;
        cycle();
      } else if (!e.isIntersecting && running) {
        running = false;
        timers.forEach(clearTimeout);
      }
    },
    { root, threshold: 0.35 },
  );
  io.observe(box);
}

/* ---- a real activity counter (shown only once the numbers mean something) ---- */
function showPulse(box, still) {
  if (!box) return;
  fetch('/api/pulse')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((j) => {
      const w = j?.week;
      if (!w || w.questions + w.lessons < 30) return; // honest: no counter until there is real activity
      const items = [
        ['questions', w.questions, 'questions answered'],
        ['lessons', w.lessons, 'lessons taught'],
        ['learners', w.learners, w.learners === 1 ? 'learner' : 'learners'],
      ].filter(([, n]) => n > 0);
      box.innerHTML = `<span class="pulse-dot"></span><span>This week:</span> ${items.map(([k, n, l]) => `<b data-n="${n}">${still ? n.toLocaleString() : '0'}</b> ${l}`).join(' · ')}`;
      box.hidden = false;
      if (still) return;
      const t0 = performance.now();
      const tick = (now) => {
        const f = Math.min(1, (now - t0) / 1400);
        const ease = 1 - (1 - f) ** 3;
        box.querySelectorAll('b[data-n]').forEach((b) => (b.textContent = Math.round(Number(b.dataset.n) * ease).toLocaleString()));
        if (f < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
}
