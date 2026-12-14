/*
 * Practice → Rapid Blitz ("60-Second High-Yield Sprint").
 * Instant, zero-AI-cost USMLE Step 1/2/3 discriminator drill with two modes:
 *   1. 60s Timed Blitz — high-tempo countdown with live streak & speed tracking
 *   2. Untimed 10-Card Mastery — deliberate 10-card discriminator sprint
 * Ships with 54 verified offline high-yield USMLE items across 6 organ/discipline
 * buckets, automatically mixes in eligible user flashcards (or filters to
 * "My Flashcards"), supports 1-4 + Enter keyboard shortcuts, saves missed items
 * to flashcards in 1 tap, records knowledge-graph evidence, and launches a
 * targeted AI deep-dive on the learner's weakest topic.
 */
import { state } from './state.js';
import { db } from './store.js';
import { $, $$, escapeHtml, toast, uid } from './ui.js';
import { recordEvidence, resolveConcept } from './knowledge-store.js';
import { classifyCard } from './card-taxonomy.js';
import { updateDueBadge } from './flashcards.js';
import { composeAndSend } from './chat.js';
import { confetti, buzz } from './delight.js';

const BEST_STREAK_KEY = 'sm:blitz:bestStreak';
const BEST_TIMED_KEY = 'sm:blitz:bestTimed';
const TIMED_SECONDS = 60;
const MASTERY_COUNT = 10;

export const BLITZ_SYSTEMS = [
  'All',
  'Cardio',
  'Pulm/Renal',
  'Neuro/Psych',
  'GI/Endo',
  'Micro/Pharm',
  'Heme/Rheum',
];

export const BLITZ_BANK = [
  /* ===================== CARDIO (9) ===================== */
  {
    id: 'bz-card-1',
    system: 'Cardio',
    graphSystem: 'Cardiovascular',
    tag: 'Heart Murmur',
    concept: 'Hypertrophic cardiomyopathy',
    prompt: 'Harsh systolic crescendo-decrescendo murmur at the LLSB that gets LOUDER with Valsalva and standing, and SOFTER with squatting.',
    choices: [
      'Valvular aortic stenosis',
      'Hypertrophic obstructive cardiomyopathy',
      'Mitral regurgitation',
      'Ventricular septal defect',
    ],
    answer: 1,
    why: 'Lower preload shrinks the LV cavity, pulling the anterior mitral leaflet against the bulging septum (SAM) and worsening outflow obstruction.',
  },
  {
    id: 'bz-card-2',
    system: 'Cardio',
    graphSystem: 'Cardiovascular',
    tag: 'Heart Murmur',
    concept: 'Congenital heart disease',
    prompt: 'Premature neonate with bounding pulses and a continuous "machine-like" murmur loudest beneath the left clavicle.',
    choices: [
      'Patent ductus arteriosus',
      'Atrial septal defect',
      'Coarctation of the aorta',
      'Tetralogy of Fallot',
    ],
    answer: 0,
    why: 'Aortic pressure exceeds pulmonary pressure throughout both systole and diastole, driving continuous left-to-right flow across the ductus.',
  },
  {
    id: 'bz-card-3',
    system: 'Cardio',
    graphSystem: 'Cardiovascular',
    tag: 'Classic Triad',
    concept: 'Pericardial disease',
    prompt: 'Hypotension, distended neck veins, muffled heart sounds (Beck triad), electrical alternans, and pulsus paradoxus >10 mmHg.',
    choices: [
      'Constrictive pericarditis',
      'Massive pulmonary embolism',
      'Cardiac tamponade',
      'Acute aortic regurgitation',
    ],
    answer: 2,
    why: 'High intrapericardial pressure collapses the right heart in diastole; inspiratory venous return bows the septum leftward, dropping LV stroke volume.',
  },
  {
    id: 'bz-card-4',
    system: 'Cardio',
    graphSystem: 'Cardiovascular',
    tag: 'Heart Murmur',
    concept: 'Congenital heart disease',
    prompt: 'Wide, FIXED splitting of S2 across inspiration and expiration with a systolic ejection murmur at the left upper sternal border.',
    choices: [
      'Ventricular septal defect',
      'Mitral stenosis',
      'Tricuspid stenosis',
      'Atrial septal defect',
    ],
    answer: 3,
    why: 'Left-to-right atrial shunting chronically volume-overloads the RV, delaying pulmonic valve closure regardless of respiratory phase.',
  },
  {
    id: 'bz-card-5',
    system: 'Cardio',
    graphSystem: 'Cardiovascular',
    tag: 'Heart Murmur',
    concept: 'Valvular heart disease',
    prompt: 'Mid-systolic click followed by a late-systolic murmur at the apex; the click moves EARLIER during standing or Valsalva.',
    choices: [
      'Mitral valve prolapse',
      'Mitral stenosis',
      'Aortic regurgitation',
      'Tricuspid regurgitation',
    ],
    answer: 0,
    why: 'Decreased LV volume relaxes chordal tension so myxomatous mitral leaflets billow into the left atrium earlier in systole.',
  },
  {
    id: 'bz-card-6',
    system: 'Cardio',
    graphSystem: 'Cardiovascular',
    tag: 'Electrolyte Emergency',
    concept: 'Hyperkalemia',
    prompt: 'Serum K+ 7.2 mEq/L with peaked T waves and widened QRS complexes: FIRST immediate IV medication to administer.',
    choices: [
      'IV regular insulin + dextrose',
      'IV calcium gluconate',
      'Oral sodium zirconium cyclosilicate',
      'IV furosemide',
    ],
    answer: 1,
    why: 'IV calcium immediately raises the cardiac action-potential threshold to stabilize membranes against VF without altering serum K+.',
  },
  {
    id: 'bz-card-7',
    system: 'Cardio',
    graphSystem: 'Pharmacology',
    tag: 'Drug Toxicity',
    concept: 'Digoxin toxicity',
    prompt: 'Heart failure patient on digoxin and furosemide develops nausea, yellow-green halos (xanthopsia), and atrial tachycardia with AV block. Why did furosemide trigger this?',
    choices: [
      'Furosemide blocks hepatic CYP3A4 metabolism of digoxin',
      'Hyperkalemia displaces digoxin from albumin',
      'Hypokalemia enhances digoxin binding to Na+/K+-ATPase',
      'Furosemide directly activates cardiac L-type Ca2+ channels',
    ],
    answer: 2,
    why: 'Digoxin competes with K+ at the extracellular K+-binding site of Na+/K+-ATPase; loop-diuretic hypokalemia lets digoxin bind avidly.',
  },
  {
    id: 'bz-card-8',
    system: 'Cardio',
    graphSystem: 'Cardiovascular',
    tag: 'Look-Alike Pair',
    concept: 'Valvular heart disease',
    prompt: 'Early-diastolic decrescendo blowing murmur at the left sternal border with wide pulse pressure (150/48 mmHg) and bounding water-hammer pulses.',
    choices: [
      'Mitral stenosis',
      'Aortic stenosis',
      'Pulmonic stenosis',
      'Aortic regurgitation',
    ],
    answer: 3,
    why: 'Diastolic regurgitant backflow into the LV lowers aortic diastolic pressure while elevating stroke volume, widening pulse pressure.',
  },
  {
    id: 'bz-card-9',
    system: 'Cardio',
    graphSystem: 'Pharmacology',
    tag: 'Drug Toxicity',
    concept: 'Antiarrhythmics',
    prompt: 'Antiarrhythmic drug classically causing interstitial pulmonary fibrosis, hypo- or hyperthyroidism, corneal microdeposits, and slate-gray skin.',
    choices: [
      'Amiodarone',
      'Procainamide',
      'Flecainide',
      'Sotalol',
    ],
    answer: 0,
    why: 'Amiodarone is a lipophilic, iodine-rich class III K+-channel blocker that accumulates in lungs, thyroid, cornea, liver, and skin.',
  },

  /* ===================== PULM / RENAL (9) ===================== */
  {
    id: 'bz-pr-1',
    system: 'Pulm/Renal',
    graphSystem: 'Renal',
    tag: 'Acid-Base',
    concept: 'Metabolic acidosis',
    prompt: 'pH 7.26, HCO3− 12 mEq/L, Na+ 140, Cl− 100, PaCO2 26 mmHg. Applying anion gap and Winter formula (1.5×HCO3 + 8 ± 2), what is the disorder?',
    choices: [
      'Compensated high-anion-gap metabolic acidosis',
      'HAGMA with concurrent respiratory acidosis',
      'Non-anion-gap metabolic acidosis',
      'Primary respiratory alkalosis',
    ],
    answer: 0,
    why: 'AG = 140 − (100 + 12) = 28 (elevated) and measured PaCO2 (26) matches Winter expected range (24–28 mmHg) for appropriate compensation.',
  },
  {
    id: 'bz-pr-2',
    system: 'Pulm/Renal',
    graphSystem: 'Renal',
    tag: 'Look-Alike Pair',
    concept: 'Nephrotic syndrome',
    prompt: '6-year-old after a viral URI has periorbital edema, normal BP, normal C3, 4+ albuminuria, and diffuse podocyte foot-process effacement on EM.',
    choices: [
      'Post-streptococcal glomerulonephritis',
      'Minimal change disease',
      'IgA nephropathy',
      'Membranous nephropathy',
    ],
    answer: 1,
    why: 'T-cell cytokines damage podocytes and abolish the glomerular negative charge barrier, causing selective steroid-responsive albuminuria.',
  },
  {
    id: 'bz-pr-3',
    system: 'Pulm/Renal',
    graphSystem: 'Renal',
    tag: 'Pathognomonic Histology',
    concept: 'Nephrotic syndrome',
    prompt: 'Adult nephrotic syndrome with anti-PLA2R antibodies, thick glomerular capillary walls, and subepithelial "spike-and-dome" deposits on EM.',
    choices: [
      'Focal segmental glomerulosclerosis',
      'Alport syndrome',
      'Membranous nephropathy',
      'Goodpasture syndrome',
    ],
    answer: 2,
    why: 'Subepithelial immune complexes provoke GBM matrix projections ("spikes") between deposits, most commonly primary anti-PLA2R disease in white adults.',
  },
  {
    id: 'bz-pr-4',
    system: 'Pulm/Renal',
    graphSystem: 'Renal',
    tag: 'Acid-Base & Electrolytes',
    concept: 'Renal tubular acidosis',
    prompt: 'Which laboratory profile specifically identifies Type 1 (distal) renal tubular acidosis rather than Type 2 or Type 4?',
    choices: [
      'Urine pH < 5.5 with Fanconi glycosuria',
      'Hyperkalemia with hypoaldosteronism',
      'Elevated serum anion gap > 20 mEq/L',
      'Urine pH > 5.5 with hypokalemia and calcium phosphate stones',
    ],
    answer: 3,
    why: 'Failure of α-intercalated cells to secrete H+ keeps urine alkaline (>5.5) and lowers urinary citrate, promoting calcium phosphate nephrolithiasis.',
  },
  {
    id: 'bz-pr-5',
    system: 'Pulm/Renal',
    graphSystem: 'Respiratory',
    tag: 'Classic Triad',
    concept: 'Primary ciliary dyskinesia',
    prompt: 'Kartagener syndrome triad (chronic sinusitis, bronchiectasis, situs inversus) plus male infertility: defective molecular structure.',
    choices: [
      'Dynein arm of motile cilia',
      'CFTR epithelial chloride channel',
      'α1-antitrypsin serine protease inhibitor',
      'Type IV collagen α5 chain',
    ],
    answer: 0,
    why: 'Missing dynein arms abolish ATP-driven microtubule sliding in respiratory cilia, sperm flagella, and embryonic left-right nodal cilia.',
  },
  {
    id: 'bz-pr-6',
    system: 'Pulm/Renal',
    graphSystem: 'Respiratory',
    tag: 'Pathognomonic Histology',
    concept: 'Pneumoconioses',
    prompt: 'Sandblaster with upper-lobe fibrotic nodules, "eggshell" calcification of hilar lymph nodes, and markedly elevated risk of pulmonary tuberculosis.',
    choices: [
      'Asbestosis',
      'Silicosis',
      'Chronic berylliosis',
      'Coal workers pneumoconiosis',
    ],
    answer: 1,
    why: 'Inhaled silica disrupts alveolar macrophage phagolysosomes, driving fibrogenic inflammation and impairing macrophage killing of M. tuberculosis.',
  },
  {
    id: 'bz-pr-7',
    system: 'Pulm/Renal',
    graphSystem: 'Renal',
    tag: 'Electrolytes',
    concept: 'SIADH',
    prompt: 'Smoker with central lung mass: euvolemic, serum Na+ 122 mEq/L, low serum osmolality, urine osmolality 520 mOsm/kg, urine Na+ 65 mEq/L.',
    choices: [
      'Central diabetes insipidus',
      'Primary polydipsia',
      'SIADH (ectopic ADH from small cell lung cancer)',
      'Cerebral salt wasting',
    ],
    answer: 2,
    why: 'Ectopic ADH inserts collecting-duct AQP2 channels to retain free water; mild volume expansion triggers ANP-mediated natriuresis (high urine Na+).',
  },
  {
    id: 'bz-pr-8',
    system: 'Pulm/Renal',
    graphSystem: 'Renal',
    tag: 'Look-Alike Pair',
    concept: 'Glomerulonephritis',
    prompt: 'Young adult with hemoptysis, rapidly progressive crescentic GN, and LINEAR IgG immunofluorescence along glomerular and alveolar basement membranes.',
    choices: [
      'Granulomatosis with polyangiitis',
      'IgA vasculitis',
      'Microscopic polyangiitis',
      'Goodpasture syndrome',
    ],
    answer: 3,
    why: 'Anti-GBM autoantibodies directly target the α3 chain of type IV collagen in both alveolar and glomerular basement membranes, yielding linear IgG.',
  },
  {
    id: 'bz-pr-9',
    system: 'Pulm/Renal',
    graphSystem: 'Respiratory',
    tag: 'V/Q Physiology',
    concept: 'Pulmonary embolism',
    prompt: 'Sudden pleuritic dyspnea 10 days post-knee surgery; clear lungs, widened A-a gradient, ABG pH 7.49, PaCO2 29, PaO2 62 mmHg.',
    choices: [
      'Pulmonary embolism (alveolar dead space)',
      'Opioid-induced hypoventilation',
      'Myasthenia gravis respiratory crisis',
      'Acute COPD exacerbation',
    ],
    answer: 0,
    why: 'Pulmonary arterial occlusion creates alveolar dead space (V/Q = ∞) and V/Q mismatch, causing hypoxemia with reflex hyperventilation.',
  },

  /* ===================== NEURO / PSYCH (9) ===================== */
  {
    id: 'bz-np-1',
    system: 'Neuro/Psych',
    graphSystem: 'Neurology',
    tag: 'Classic Triad',
    concept: 'Normal pressure hydrocephalus',
    prompt: '72-year-old with magnetic shuffling gait, urinary incontinence, and cognitive slowing ("wet, wobbly, wacky"); MRI shows ventriculomegaly without sulcal atrophy.',
    choices: [
      'Alzheimer disease',
      'Normal pressure hydrocephalus',
      'Frontotemporal dementia',
      'Vascular dementia',
    ],
    answer: 1,
    why: 'Impaired CSF resorption dilates the ventricles, stretching periventricular corona radiata fibers serving leg motor control and bladder inhibition.',
  },
  {
    id: 'bz-np-2',
    system: 'Neuro/Psych',
    graphSystem: 'Neurology',
    tag: 'Classic Triad',
    concept: 'Wernicke encephalopathy',
    prompt: 'Malnourished patient with alcohol use disorder develops acute confusion, horizontal nystagmus/CN VI palsy, and truncal ataxia.',
    choices: [
      'Hepatic encephalopathy',
      'Subacute combined degeneration',
      'Wernicke encephalopathy (thiamine deficiency)',
      'Delirium tremens',
    ],
    answer: 2,
    why: 'Thiamine (B1) deficiency impairs pyruvate dehydrogenase and transketolase, injuring mammillary bodies and periaqueductal gray; give thiamine BEFORE glucose.',
  },
  {
    id: 'bz-np-3',
    system: 'Neuro/Psych',
    graphSystem: 'Psychiatry',
    tag: 'Look-Alike Pair',
    concept: 'Neuroleptic malignant syndrome',
    prompt: 'Patient started on haloperidol develops fever 40°C, autonomic lability, CK 18,000 U/L, and diffuse "lead-pipe" rigidity without clonus.',
    choices: [
      'Serotonin syndrome',
      'Malignant hyperthermia',
      'Anticholinergic toxidrome',
      'Neuroleptic malignant syndrome',
    ],
    answer: 3,
    why: 'Central D2 blockade causes lead-pipe rigidity and bradyreflexia (treat with dantrolene/bromocriptine), whereas serotonin syndrome causes hyperreflexia and clonus.',
  },
  {
    id: 'bz-np-4',
    system: 'Neuro/Psych',
    graphSystem: 'Neurology',
    tag: 'Pathognomonic Histology',
    concept: 'Dementia with Lewy bodies',
    prompt: 'Fluctuating cognition, vivid visual hallucinations, parkinsonism, REM sleep behavior disorder, and cortical eosinophilic α-synuclein inclusions.',
    choices: [
      'Dementia with Lewy bodies',
      'Alzheimer disease',
      'Frontotemporal (Pick) dementia',
      'Huntington disease',
    ],
    answer: 0,
    why: 'Intracellular α-synuclein aggregates (Lewy bodies) in cortex and substantia nigra cause early hallucinations and severe neuroleptic sensitivity.',
  },
  {
    id: 'bz-np-5',
    system: 'Neuro/Psych',
    graphSystem: 'Neurology',
    tag: 'Brainstem Localization',
    concept: 'Brainstem stroke syndromes',
    prompt: 'Lateral medullary (Wallenberg / PICA) stroke vs lateral pontine (AICA) stroke: which deficit specifically localizes to the lateral MEDULLA?',
    choices: [
      'Ipsilateral complete facial paralysis (CN VII)',
      'Dysphagia, hoarseness, and diminished gag reflex (nucleus ambiguus)',
      'Contralateral spastic hemiparesis',
      'Ipsilateral tongue deviation on protrusion',
    ],
    answer: 1,
    why: 'Nucleus ambiguus (CN IX/X motor) lies exclusively in the lateral medulla, distinguishing PICA infarcts from AICA (CN VII/VIII) infarcts.',
  },
  {
    id: 'bz-np-6',
    system: 'Neuro/Psych',
    graphSystem: 'Neurology',
    tag: 'Look-Alike Pair',
    concept: 'Neuromuscular junction disorders',
    prompt: 'Evening-worsening bilateral ptosis and diplopia with intact deep tendon reflexes, decremental EMG response, and anti-AChR antibodies.',
    choices: [
      'Lambert-Eaton myasthenic syndrome',
      'Botulism',
      'Myasthenia gravis',
      'Guillain-Barré syndrome',
    ],
    answer: 2,
    why: 'Autoantibodies destroy postsynaptic nicotinic ACh receptors so weakness worsens with use; LEMS targets presynaptic Ca2+ channels and improves with use.',
  },
  {
    id: 'bz-np-7',
    system: 'Neuro/Psych',
    graphSystem: 'Neurology',
    tag: 'Classic Triad',
    concept: 'Intracranial hypertension',
    prompt: 'Cushing reflex signaling imminent brainstem herniation from elevated intracranial pressure: classic vital sign triad.',
    choices: [
      'Hypotension, tachycardia, and tachypnea',
      'Hypertension, tachycardia, and hyperthermia',
      'Hypotension, bradycardia, and warm skin',
      'Hypertension, bradycardia, and irregular respirations',
    ],
    answer: 3,
    why: 'Medullary ischemia triggers massive sympathetic vasoconstriction (HTN) to defend CPP, activating carotid baroreceptors to induce reflex bradycardia.',
  },
  {
    id: 'bz-np-8',
    system: 'Neuro/Psych',
    graphSystem: 'Microbiology & Infectious disease',
    tag: 'Pathognomonic Histology',
    concept: 'Viral encephalitis',
    prompt: 'Unvaccinated hiker bitten by a bat develops hydrophobia, aerophobia, and eosinophilic cytoplasmic Negri bodies in cerebellar Purkinje cells.',
    choices: [
      'Rabies virus (Lyssavirus)',
      'Herpes simplex virus 1',
      'JC polyomavirus',
      'West Nile virus',
    ],
    answer: 0,
    why: 'Rabies ascends peripheral nerves via retrograde dynein axonal transport to the CNS, forming cytoplasmic Negri bodies in hippocampus and Purkinje cells.',
  },
  {
    id: 'bz-np-9',
    system: 'Neuro/Psych',
    graphSystem: 'Pharmacology',
    tag: 'Toxicology & Antidote',
    concept: 'Tricyclic antidepressant toxicity',
    prompt: 'Amitriptyline overdose presenting with QRS 134 ms, dilated pupils, dry flushed skin, and seizures: first-line targeted IV therapy.',
    choices: [
      'IV flumazenil',
      'IV sodium bicarbonate',
      'IV physostigmine',
      'IV naloxone',
    ],
    answer: 1,
    why: 'NaHCO3 overcomes TCA blockade of fast cardiac Na+ channels via Na+ loading and alkalinizes serum to increase protein binding of the drug.',
  },

  /* ===================== GI / ENDO (9) ===================== */
  {
    id: 'bz-ge-1',
    system: 'GI/Endo',
    graphSystem: 'Gastrointestinal',
    tag: 'Classic Triad',
    concept: 'Acute cholangitis',
    prompt: 'Charcot triad (fever, RUQ pain, jaundice) PLUS hypotension and altered mental status requiring urgent antibiotics and ERCP.',
    choices: [
      'Acute calculous cholecystitis',
      'Fitz-Hugh-Curtis syndrome',
      'Reynolds pentad (acute ascending cholangitis)',
      'Mirizzi syndrome',
    ],
    answer: 2,
    why: 'Biliary duct obstruction plus bacterial infection progresses to suppurative cholangitis and septic shock — decompress urgently via ERCP.',
  },
  {
    id: 'bz-ge-2',
    system: 'GI/Endo',
    graphSystem: 'Gastrointestinal',
    tag: 'Look-Alike Pair',
    concept: 'Inflammatory bowel disease',
    prompt: 'Noncaseating transmural granulomas, skip lesions from mouth to anus, cobblestone mucosa, creeping fat, and perianal fistulas.',
    choices: [
      'Ulcerative colitis',
      'Microscopic colitis',
      'Celiac disease',
      'Crohn disease',
    ],
    answer: 3,
    why: 'Transmural Th1/Th17 inflammation causes strictures and fistulas anywhere in the GI tract, whereas UC is continuous mucosal colonic disease.',
  },
  {
    id: 'bz-ge-3',
    system: 'GI/Endo',
    graphSystem: 'Endocrine',
    tag: 'Pathognomonic Histology',
    concept: 'Thyroid neoplasms',
    prompt: 'Thyroid nodule FNA showing optically clear "Orphan Annie eye" nuclei, nuclear grooves, intranuclear pseudoinclusions, and psammoma bodies.',
    choices: [
      'Papillary thyroid carcinoma',
      'Follicular thyroid carcinoma',
      'Medullary thyroid carcinoma',
      'Anaplastic thyroid carcinoma',
    ],
    answer: 0,
    why: 'Papillary thyroid cancer (most common, lymphatic spread, BRAF/RET mutations) has pathognomonic Orphan Annie nuclei and calcified psammoma bodies.',
  },
  {
    id: 'bz-ge-4',
    system: 'GI/Endo',
    graphSystem: 'Endocrine',
    tag: 'Look-Alike Pair',
    concept: 'Thyroiditis',
    prompt: 'Tender, painful thyroid after a viral URI with elevated ESR, high free T4, low TSH, and LOW 24-hour radioactive iodine uptake.',
    choices: [
      'Graves disease',
      'Subacute granulomatous (de Quervain) thyroiditis',
      'Toxic multinodular goiter',
      'TSH-secreting pituitary adenoma',
    ],
    answer: 1,
    why: 'Follicular destruction leaks preformed hormone into serum (suppressing TSH and causing low RAIU), whereas Graves shows diffusely high RAIU.',
  },
  {
    id: 'bz-ge-5',
    system: 'GI/Endo',
    graphSystem: 'Endocrine',
    tag: 'Pharmacology Trap',
    concept: 'Pheochromocytoma',
    prompt: 'In pheochromocytoma preoperative prep, why MUST irreversible α-blockade (phenoxybenzamine) be started BEFORE β-blockade?',
    choices: [
      'Prevents severe rebound hypoglycemia',
      'Inhibits adrenal tyrosine hydroxylase directly',
      'Prevents unopposed α1 vasoconstriction and hypertensive crisis',
      'Prevents life-threatening hyperkalemia',
    ],
    answer: 2,
    why: 'Blocking β2-mediated vasodilation while excess catecholamines still stimulate α1 receptors triggers catastrophic peripheral vasoconstriction.',
  },
  {
    id: 'bz-ge-6',
    system: 'GI/Endo',
    graphSystem: 'Endocrine',
    tag: 'Acid-Base & Electrolytes',
    concept: 'Primary hyperaldosteronism',
    prompt: 'Resistant hypertension, hypokalemia (K+ 2.9), metabolic alkalosis, elevated serum aldosterone, and SUPPRESSED plasma renin activity.',
    choices: [
      'Renal artery stenosis',
      'Bartter syndrome',
      'Addison disease',
      'Primary hyperaldosteronism (Conn syndrome)',
    ],
    answer: 3,
    why: 'Autonomous adrenal aldosterone drives collecting-duct Na+ retention and K+/H+ wasting; expanded volume suppresses renin via negative feedback.',
  },
  {
    id: 'bz-ge-7',
    system: 'GI/Endo',
    graphSystem: 'Gastrointestinal',
    tag: 'Pathognomonic Histology',
    concept: 'Alcoholic liver disease',
    prompt: 'Heavy alcohol use with AST:ALT > 2:1, hepatocyte ballooning, neutrophil infiltrate, and eosinophilic intracytoplasmic cytokeratin clumps.',
    choices: [
      'Mallory-Denk bodies (alcoholic hepatitis)',
      'Councilman bodies',
      'Psammoma bodies',
      'Kayser-Fleischer rings',
    ],
    answer: 0,
    why: 'Acetaldehyde damages hepatocyte intermediate filaments into Mallory-Denk bodies; mitochondrial AST release and B6 depletion drive AST:ALT > 2.',
  },
  {
    id: 'bz-ge-8',
    system: 'GI/Endo',
    graphSystem: 'Endocrine',
    tag: 'Classic Triad',
    concept: 'Insulinoma',
    prompt: 'Whipple triad (hypoglycemic symptoms, glucose <55 mg/dL, relief with glucose) accompanied by HIGH insulin and HIGH C-peptide.',
    choices: [
      'Surreptitious exogenous insulin injection',
      'Insulinoma',
      'Glucagonoma',
      'Adrenal insufficiency',
    ],
    answer: 1,
    why: 'Endogenous pancreatic proinsulin cleavage produces equimolar insulin and C-peptide, whereas exogenous insulin suppresses C-peptide.',
  },
  {
    id: 'bz-ge-9',
    system: 'GI/Endo',
    graphSystem: 'Endocrine',
    tag: 'Look-Alike Pair',
    concept: 'Adrenal insufficiency',
    prompt: 'Hyperpigmentation of palmar creases and buccal mucosa, orthostatic hypotension, hyponatremia, and hyperkalemia.',
    choices: [
      'Secondary (pituitary) adrenal insufficiency',
      'Cushing disease',
      'Primary adrenal insufficiency (Addison disease)',
      'SIADH',
    ],
    answer: 2,
    why: 'Low cortisol drives POMC overproduction (yielding ACTH + α-MSH hyperpigmentation), while aldosterone loss causes salt-wasting hyperkalemia.',
  },

  /* ===================== MICRO / PHARM (9) ===================== */
  {
    id: 'bz-mp-1',
    system: 'Micro/Pharm',
    graphSystem: 'Microbiology & Infectious disease',
    tag: 'Microbiology Virulence',
    concept: 'Staphylococcus aureus',
    prompt: 'Staphylococcus aureus cell-wall virulence factor that binds the Fc fragment of IgG, preventing opsonization and complement activation.',
    choices: [
      'M protein',
      'IgA1 protease',
      'Polysaccharide capsule',
      'Protein A',
    ],
    answer: 3,
    why: 'Protein A binds IgG upside-down by its Fc tail, blocking complement fixation and macrophage Fc-receptor phagocytosis.',
  },
  {
    id: 'bz-mp-2',
    system: 'Micro/Pharm',
    graphSystem: 'Microbiology & Infectious disease',
    tag: 'Microbiology Virulence',
    concept: 'Bacterial exotoxins',
    prompt: 'Exotoxin that ADP-ribosylates elongation factor-2 (EF-2), halting host protein synthesis and causing a gray pharyngeal pseudomembrane + myocarditis.',
    choices: [
      'Diphtheria toxin (Corynebacterium diphtheriae)',
      'Shiga toxin',
      'Cholera toxin',
      'Tetanospasmin',
    ],
    answer: 0,
    why: 'Both Diphtheria toxin and Pseudomonas exotoxin A inactivate EF-2 via ADP-ribosylation, causing cell death in mucosa and myocardium.',
  },
  {
    id: 'bz-mp-3',
    system: 'Micro/Pharm',
    graphSystem: 'Microbiology & Infectious disease',
    tag: 'Microbiology Stains',
    concept: 'Cryptococcal meningitis',
    prompt: 'HIV patient (CD4 45) with subacute headache; CSF India ink shows narrow-based budding yeast surrounded by wide clear halos.',
    choices: [
      'Histoplasma capsulatum',
      'Cryptococcus neoformans',
      'Coccidioides immitis',
      'Aspergillus fumigatus',
    ],
    answer: 1,
    why: 'Cryptococcus has a thick polysaccharide capsule that repels India ink (halo) and stains red with mucicarmine; confirm with cryptococcal Ag.',
  },
  {
    id: 'bz-mp-4',
    system: 'Micro/Pharm',
    graphSystem: 'Microbiology & Infectious disease',
    tag: 'Microbiology Stains',
    concept: 'Opportunistic mycoses',
    prompt: 'Diabetic ketoacidosis patient with black necrotic nasal eschar; biopsy shows broad, ribbon-like NONSEPTATE hyphae branching at 90° angles.',
    choices: [
      'Aspergillus fumigatus',
      'Candida albicans',
      'Mucor / Rhizopus (mucormycosis)',
      'Sporothrix schenckii',
    ],
    answer: 2,
    why: 'Ketone-rich acidotic serum promotes angioinvasive Mucorales (broad nonseptate 90° hyphae), unlike Aspergillus (narrow septate 45° hyphae).',
  },
  {
    id: 'bz-mp-5',
    system: 'Micro/Pharm',
    graphSystem: 'Pharmacology',
    tag: 'Toxicology & Antidote',
    concept: 'Acetaminophen toxicity',
    prompt: 'Acetaminophen overdose (18 g) 6 hours ago: antidote and exact biochemical mechanism of liver protection.',
    choices: [
      'Fomepizole — inhibits alcohol dehydrogenase',
      'Deferoxamine — chelates toxic ferric ions',
      'Methylene blue — reduces methemoglobin to Hb',
      'N-acetylcysteine — replenishes hepatic glutathione to detoxify NAPQI',
    ],
    answer: 3,
    why: 'Overdose saturates normal conjugation, shunting to CYP2E1-derived hepatotoxic NAPQI; NAC restores glutathione stores to neutralize NAPQI.',
  },
  {
    id: 'bz-mp-6',
    system: 'Micro/Pharm',
    graphSystem: 'Pharmacology',
    tag: 'Toxicology & Antidote',
    concept: 'Organophosphate poisoning',
    prompt: 'Farmworker with salivation, lacrimation, pinpoint pupils, bronchorrhea, bradycardia, and muscle fasciculations: dual antidote therapy.',
    choices: [
      'Atropine (muscarinic blocker) + Pralidoxime (regenerates AChE)',
      'Physostigmine + Naloxone',
      'Flumazenil + Atropine',
      'Hydroxocobalamin + Sodium thiosulfate',
    ],
    answer: 0,
    why: 'Atropine immediately stops fatal muscarinic bronchorrhea; pralidoxime dephosphorylates AChE before "aging" to reverse nicotinic paralysis.',
  },
  {
    id: 'bz-mp-7',
    system: 'Micro/Pharm',
    graphSystem: 'Pharmacology',
    tag: 'Toxicology & Antidote',
    concept: 'Toxic alcohol poisoning',
    prompt: 'Windshield-washer-fluid ingestion causing HAGMA, high osmolar gap, and blurred "snowfield" vision: first-line antidote.',
    choices: [
      'N-acetylcysteine',
      'Fomepizole (alcohol dehydrogenase inhibitor)',
      'Sodium bicarbonate alone',
      'Deferoxamine',
    ],
    answer: 1,
    why: 'Fomepizole competitively inhibits alcohol dehydrogenase, blocking methanol conversion into optic-nerve-toxic formic acid.',
  },
  {
    id: 'bz-mp-8',
    system: 'Micro/Pharm',
    graphSystem: 'Pharmacology',
    tag: 'Drug Mechanism',
    concept: 'Cell wall antibiotics',
    prompt: 'Glycopeptide antibiotic that binds D-Ala-D-Ala of peptidoglycan precursors; resistance (VRE) occurs via D-Ala-D-Lac substitution.',
    choices: [
      'Piperacillin-tazobactam',
      'Linezolid',
      'Vancomycin',
      'Daptomycin',
    ],
    answer: 2,
    why: 'Vancomycin sterically blocks peptidoglycan polymerization by H-bonding D-Ala-D-Ala; VanA swaps D-Ala for D-Lac, breaking a key hydrogen bond.',
  },
  {
    id: 'bz-mp-9',
    system: 'Micro/Pharm',
    graphSystem: 'Microbiology & Infectious disease',
    tag: 'Microbiology Virulence',
    concept: 'Clostridial neurotoxins',
    prompt: 'Bacterial neurotoxin that cleaves SNARE proteins in spinal Renshaw interneurons, blocking GABA and glycine release to cause spastic paralysis.',
    choices: [
      'Botulinum toxin',
      'Clostridium perfringens α-toxin',
      'Anthrax lethal factor',
      'Tetanospasmin (Clostridium tetani)',
    ],
    answer: 3,
    why: 'Loss of inhibitory GABA/glycine causes trismus and opisthotonos (spastic), whereas botulinum toxin blocks presynaptic ACh causing flaccid paralysis.',
  },

  /* ===================== HEME / RHEUM (9) ===================== */
  {
    id: 'bz-hr-1',
    system: 'Heme/Rheum',
    graphSystem: 'Hematology & Oncology',
    tag: 'Pathognomonic Histology',
    concept: 'Acute myeloid leukemia',
    prompt: 'Acute leukemia with t(15;17), severe DIC, and myeloblasts packed with needle-like eosinophilic Auer rods: diagnosis & targeted therapy.',
    choices: [
      'Acute promyelocytic leukemia (APL) — treat with ATRA',
      'Acute lymphoblastic leukemia — treat with vincristine',
      'Chronic myeloid leukemia — treat with imatinib',
      'Hairy cell leukemia — treat with cladribine',
    ],
    answer: 0,
    why: 'PML-RARA fusion arrests myeloid maturation; all-trans retinoic acid (ATRA) differentiates promyelocytes and halts Auer-rod-driven DIC.',
  },
  {
    id: 'bz-hr-2',
    system: 'Heme/Rheum',
    graphSystem: 'Hematology & Oncology',
    tag: 'Look-Alike Pair',
    concept: 'Thrombotic microangiopathies',
    prompt: 'Fever, schistocytes (MAHA), thrombocytopenia, renal injury, and neurologic deficits with NORMAL PT and NORMAL aPTT.',
    choices: [
      'Disseminated intravascular coagulation',
      'Thrombotic thrombocytopenic purpura (ADAMTS13 deficiency)',
      'Immune thrombocytopenic purpura',
      'Hemophilia A',
    ],
    answer: 1,
    why: 'ADAMTS13 deficiency leaves ultra-large vWF multimers uncleaved, creating platelet microthrombi without consuming clotting factors (normal PT/aPTT).',
  },
  {
    id: 'bz-hr-3',
    system: 'Heme/Rheum',
    graphSystem: 'Hematology & Oncology',
    tag: 'Look-Alike Pair',
    concept: 'Heparin-induced thrombocytopenia',
    prompt: 'Day 7 of unfractionated heparin: platelets fall 60% and patient develops a new DVT. Mechanism and immediate management?',
    choices: [
      'Direct marrow suppression — switch to enoxaparin',
      'Platelet sequestration — transfuse platelets immediately',
      'IgG against PF4-heparin complex — stop ALL heparin, start argatroban',
      'Vitamin K deficiency — start warfarin monotherapy immediately',
    ],
    answer: 2,
    why: 'HIT type 2 IgG activates platelets via Fc receptors causing paradoxical thrombosis; stop all heparins and switch to a direct thrombin inhibitor.',
  },
  {
    id: 'bz-hr-4',
    system: 'Heme/Rheum',
    graphSystem: 'Hematology & Oncology',
    tag: 'Pathognomonic Histology',
    concept: 'Amyloidosis',
    prompt: 'Nephrotic proteinuria, macroglossia, restrictive cardiomyopathy, and apple-green birefringence under polarized Congo red stain.',
    choices: [
      'Multiple myeloma light-chain cast nephropathy alone',
      'Hereditary hemochromatosis',
      'Systemic sarcoidosis',
      'Amyloidosis (β-pleated sheet fibrils)',
    ],
    answer: 3,
    why: 'Congo red aligns linearly inside misfolded β-pleated sheet fibrils (AL light chain or AA serum amyloid A), producing apple-green birefringence.',
  },
  {
    id: 'bz-hr-5',
    system: 'Heme/Rheum',
    graphSystem: 'Reproductive & Musculoskeletal',
    tag: 'Look-Alike Pair',
    concept: 'Crystal arthropathies',
    prompt: 'Acute hot, swollen first MTP joint; synovial fluid shows needle-shaped, strongly NEGATIVELY birefringent crystals (yellow when parallel).',
    choices: [
      'Gout (monosodium urate crystals)',
      'Pseudogout (calcium pyrophosphate crystals)',
      'Gonococcal septic arthritis',
      'Reactive arthritis',
    ],
    answer: 0,
    why: 'Monosodium urate forms negatively birefringent needles, whereas CPPD (pseudogout) forms weakly positively birefringent rhomboid crystals.',
  },
  {
    id: 'bz-hr-6',
    system: 'Heme/Rheum',
    graphSystem: 'Dermatology',
    tag: 'Look-Alike Pair',
    concept: 'Autoimmune blistering diseases',
    prompt: 'Tense bullae on flexural skin, sparing oral mucosa, NEGATIVE Nikolsky sign, and LINEAR IgG along the dermal-epidermal junction.',
    choices: [
      'Pemphigus vulgaris',
      'Bullous pemphigoid (anti-hemidesmosome BP180)',
      'Dermatitis herpetiformis',
      'Erythema multiforme',
    ],
    answer: 1,
    why: 'Anti-hemidesmosome IgG splits the subepidermal junction cleanly (tense blisters, Nikolsky−); pemphigus vulgaris targets desmoglein (flaccid, oral, Nikolsky+).',
  },
  {
    id: 'bz-hr-7',
    system: 'Heme/Rheum',
    graphSystem: 'Reproductive & Musculoskeletal',
    tag: 'Rheumatology Emergency',
    concept: 'Giant cell arteritis',
    prompt: '74-year-old woman with temporal headache, jaw claudication, shoulder/hip stiffness, and ESR 108 mm/h: immediate first step.',
    choices: [
      'Await temporal artery biopsy results before starting medication',
      'Order carotid duplex ultrasound before treating',
      'Start high-dose corticosteroids immediately before biopsy',
      'Begin low-dose aspirin monotherapy and recheck ESR in 2 weeks',
    ],
    answer: 2,
    why: 'Giant cell arteritis causes irreversible blindness from ischemic optic neuropathy; start high-dose steroids immediately without delaying for biopsy.',
  },
  {
    id: 'bz-hr-8',
    system: 'Heme/Rheum',
    graphSystem: 'Reproductive & Musculoskeletal',
    tag: 'Classic Triad',
    concept: 'Seronegative spondyloarthropathies',
    prompt: 'HLA-B27-positive young adult develops reactive arthritis 3 weeks after Chlamydia urethritis: classic triad.',
    choices: [
      'Arthritis, splenomegaly, and neutropenia',
      'Oral aphthae, genital ulcers, and anterior uveitis',
      'Malar rash, discoid lesions, and photosensitivity',
      'Asymmetric oligoarthritis, conjunctivitis/uveitis, and urethritis',
    ],
    answer: 3,
    why: 'Post-infectious HLA-B27 spondyloarthropathy ("can\'t see, can\'t pee, can\'t climb a tree") presents with sterile synovial fluid and enthesitis.',
  },
  {
    id: 'bz-hr-9',
    system: 'Heme/Rheum',
    graphSystem: 'Renal',
    tag: 'Pathognomonic Histology',
    concept: 'Lupus nephritis',
    prompt: 'SLE patient with hematuria, RBC casts, low C3/C4, elevated anti-dsDNA, and "wire-loop" subendothelial thickening on renal biopsy.',
    choices: [
      'Diffuse proliferative glomerulonephritis (Class IV lupus nephritis)',
      'Minimal change disease',
      'Diabetic nodular glomerulosclerosis',
      'Thin basement membrane nephropathy',
    ],
    answer: 0,
    why: 'Heavy subendothelial immune-complex deposition thickens glomerular capillary loops into rigid "wire loops" — the most severe lupus nephritis.',
  },
];

/* -------------------- Storage & helpers -------------------- */

function readIntStorage(key) {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

function writeIntStorage(key, val) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, String(Math.max(0, Math.floor(val))));
  } catch { /* ignore private-mode or quota errors */ }
}

function shuffle(arr) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function conciseChoice(text, max = 110) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const firstSentence = clean.split(/(?<=[.!?])\s+/)[0];
  if (firstSentence && firstSentence.length <= max) return firstSentence;
  return `${clean.slice(0, max - 1).trim()}…`;
}

/** Converts eligible user flashcards into 4-choice Rapid Blitz items. */
function buildFlashcardItems(cards) {
  const usable = (Array.isArray(cards) ? cards : [])
    .filter((c) => {
      const q = String(c?.q || '').trim();
      const a = String(c?.a || '').trim();
      return q.length >= 6 && q.length <= 280 && a.length >= 2;
    })
    .map((c) => ({
      id: `bz-fc-${c.id || uid('fc')}`,
      raw: c,
      prompt: String(c.q).replace(/\s+/g, ' ').trim(),
      shortAnswer: conciseChoice(c.a, 110),
      fullAnswer: String(c.a).replace(/\s+/g, ' ').trim(),
      concept: c.topic || c.deck || 'Flashcards',
      deck: c.deck || 'My Flashcards',
    }));

  if (!usable.length) return [];

  const bankAnswers = BLITZ_BANK.map((b) => b.choices[b.answer]);

  return usable.map((item) => {
    const targetLower = item.shortAnswer.toLowerCase();
    const seen = new Set([targetLower]);
    const distractors = [];

    // Prefer distractors from the same deck first, then other user flashcards
    const sameDeck = shuffle(usable.filter((o) => o.id !== item.id && o.deck === item.deck));
    const otherCards = shuffle(usable.filter((o) => o.id !== item.id && o.deck !== item.deck));

    for (const cand of [...sameDeck, ...otherCards]) {
      const key = cand.shortAnswer.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        distractors.push(cand.shortAnswer);
        if (distractors.length === 3) break;
      }
    }

    // Supplement from built-in bank if user has fewer than 4 distinct flashcards
    if (distractors.length < 3) {
      for (const fallback of shuffle(bankAnswers)) {
        const key = fallback.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          distractors.push(fallback);
          if (distractors.length === 3) break;
        }
      }
    }

    return {
      id: item.id,
      system: 'My Flashcards',
      graphSystem: item.deck,
      tag: item.deck,
      concept: item.concept,
      prompt: item.prompt,
      choices: [item.shortAnswer, ...distractors.slice(0, 3)],
      answer: 0,
      why: item.fullAnswer,
      fromFlashcard: true,
    };
  });
}

function presentItem(item) {
  const order = shuffle([0, 1, 2, 3]);
  return {
    ...item,
    displayChoices: order.map((origIdx) => item.choices[origIdx]),
    displayAnswer: order.indexOf(item.answer),
  };
}

/* -------------------- Module state & lifecycle -------------------- */

let bz = {
  mode: 'timed', // 'timed' | 'mastery'
  filter: 'All',
  phase: 'ready', // 'ready' | 'playing' | 'summary'
  userCards: [],
  queue: [],
  targetCount: MASTERY_COUNT,
  index: 0,
  current: null,
  picked: -1, // -1 = awaiting answer, 0..3 = answered
  timeLeft: TIMED_SECONDS,
  startedAt: 0,
  elapsedSec: 0,
  streak: 0,
  runBestStreak: 0,
  bestStreak: 0,
  bestTimed: 0,
  newBestStreak: false,
  answered: 0,
  correct: 0,
  history: [], // [{ item, picked, correct }]
  savedMissed: false,
};

let activeHost = null;
let timerId = null;
let keyHandler = null;
let hashHandler = null;

function clearRuntimeHandles() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
  if (keyHandler && typeof document !== 'undefined') {
    document.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  if (hashHandler && typeof window !== 'undefined') {
    window.removeEventListener('hashchange', hashHandler);
    hashHandler = null;
  }
}

/** Public cleanup so Practice tab switches / navigation immediately stop intervals & listeners. */
export function stopRapidBlitz() {
  clearRuntimeHandles();
  if (bz.phase === 'playing') {
    bz.phase = 'ready';
  }
  activeHost = null;
}

function poolFor(filter) {
  if (filter === 'My Flashcards') {
    return bz.userCards.slice();
  }
  if (filter === 'All') {
    const bank = shuffle(BLITZ_BANK);
    if (!bz.userCards.length) return bank;
    // Automatically mix in up to ~20% eligible user flashcards across the sprint
    const mixCount = Math.min(bz.userCards.length, Math.max(2, Math.round(bank.length * 0.2)));
    return shuffle([...bank, ...shuffle(bz.userCards).slice(0, mixCount)]);
  }
  return shuffle(BLITZ_BANK.filter((x) => x.system === filter));
}

function nextCardFromQueue() {
  if (!bz.queue.length) {
    bz.queue = poolFor(bz.filter);
    bz.index = 0;
  }
  if (bz.index >= bz.queue.length) {
    bz.queue = shuffle(bz.queue);
    bz.index = 0;
  }
  const raw = bz.queue[bz.index++];
  return presentItem(raw);
}

function updateTimerDisplay(host) {
  const numEl = $('#bzTimeNum', host);
  const barEl = $('#bzTimeFill', host);
  const pillEl = $('#bzTimerPill', host);
  const isWarn = bz.timeLeft <= 20 && bz.timeLeft > 10;
  const isUrgent = bz.timeLeft <= 10;
  if (numEl) numEl.textContent = formatClock(bz.timeLeft);
  if (barEl) {
    barEl.style.width = `${Math.max(0, Math.min(100, (bz.timeLeft / TIMED_SECONDS) * 100))}%`;
    barEl.classList.toggle('warn', isWarn);
    barEl.classList.toggle('urgent', isUrgent);
  }
  if (pillEl) {
    pillEl.classList.toggle('warn', isWarn);
    pillEl.classList.toggle('urgent', isUrgent);
  }
}

function formatClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function finishRound(host) {
  clearRuntimeHandles();
  bz.phase = 'summary';
  bz.elapsedSec = Math.max(1, Math.round((Date.now() - bz.startedAt) / 1000));
  if (bz.mode === 'timed' && bz.correct > bz.bestTimed) {
    bz.bestTimed = bz.correct;
    writeIntStorage(BEST_TIMED_KEY, bz.bestTimed);
  }
  const acc = bz.answered ? Math.round((bz.correct / bz.answered) * 100) : 0;
  if ((acc >= 80 && bz.answered >= 5) || bz.newBestStreak) {
    confetti({ pieces: 85, ms: 1800 });
    buzz('streak', state.settings.haptics !== false);
  }
  paint(host);
}

function startRound(host) {
  clearRuntimeHandles();
  const pool = poolFor(bz.filter);
  if (!pool.length) {
    toast('No items available in this filter yet.', 'warning', 2200);
    return;
  }
  bz.phase = 'playing';
  bz.queue = pool;
  bz.targetCount = Math.min(MASTERY_COUNT, pool.length);
  bz.index = 0;
  bz.current = nextCardFromQueue();
  bz.picked = -1;
  bz.timeLeft = TIMED_SECONDS;
  bz.startedAt = Date.now();
  bz.elapsedSec = 0;
  bz.streak = 0;
  bz.runBestStreak = 0;
  bz.newBestStreak = false;
  bz.answered = 0;
  bz.correct = 0;
  bz.history = [];
  bz.savedMissed = false;
  activeHost = host;

  if (bz.mode === 'timed') {
    timerId = setInterval(() => {
      if (!activeHost || !activeHost.isConnected || bz.phase !== 'playing') {
        clearRuntimeHandles();
        return;
      }
      bz.timeLeft -= 1;
      if (bz.timeLeft <= 0) {
        bz.timeLeft = 0;
        finishRound(activeHost);
        return;
      }
      updateTimerDisplay(activeHost);
    }, 1000);
  }

  attachRuntimeListeners(host);
  paint(host);
}

function attachRuntimeListeners(host) {
  if (typeof document !== 'undefined') {
    keyHandler = (e) => {
      if (!activeHost || !activeHost.isConnected || bz.phase !== 'playing') {
        clearRuntimeHandles();
        return;
      }
      const view = document.getElementById('view-practice');
      if (view && view.hidden) {
        stopRapidBlitz();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;

      if (bz.picked < 0 && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        answerCurrent(activeHost, Number(e.key) - 1);
      } else if (bz.picked >= 0 && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        advanceCard(activeHost);
      }
    };
    document.addEventListener('keydown', keyHandler);
  }

  if (typeof window !== 'undefined') {
    hashHandler = () => {
      if (!location.hash.startsWith('#/practice')) {
        stopRapidBlitz();
      }
    };
    window.addEventListener('hashchange', hashHandler);
  }
}

function answerCurrent(host, choiceIdx) {
  if (bz.phase !== 'playing' || bz.picked >= 0 || !bz.current) return;
  if (choiceIdx < 0 || choiceIdx >= bz.current.displayChoices.length) return;

  bz.picked = choiceIdx;
  const isRight = choiceIdx === bz.current.displayAnswer;
  bz.answered += 1;
  if (isRight) {
    bz.correct += 1;
    bz.streak += 1;
    if (bz.streak > bz.runBestStreak) bz.runBestStreak = bz.streak;
    if (bz.streak > bz.bestStreak) {
      bz.bestStreak = bz.streak;
      bz.newBestStreak = true;
      writeIntStorage(BEST_STREAK_KEY, bz.bestStreak);
    }
    buzz(bz.streak > 0 && bz.streak % 5 === 0 ? 'streak' : 'ok', state.settings.haptics !== false);
  } else {
    bz.streak = 0;
    buzz('bad', state.settings.haptics !== false);
  }

  bz.history.push({
    item: bz.current,
    picked: choiceIdx,
    correct: isRight,
  });

  recordEvidence(
    bz.current.concept,
    { kind: 'question', correct: isRight, confidence: isRight ? 'sure' : 'unsure' },
    bz.current.graphSystem || bz.current.system
  ).catch(() => {});

  paint(host);
}

function advanceCard(host) {
  if (bz.phase !== 'playing') return;
  if (bz.mode === 'mastery' && bz.answered >= bz.targetCount) {
    finishRound(host);
    return;
  }
  bz.picked = -1;
  bz.current = nextCardFromQueue();
  paint(host);
}

function computeSummary() {
  const missed = bz.history.filter((h) => !h.correct);
  const bySystem = new Map();
  const byConcept = new Map();

  for (const h of bz.history) {
    const sys = h.item.system || 'General';
    const sRec = bySystem.get(sys) || { name: sys, total: 0, right: 0 };
    sRec.total += 1;
    if (h.correct) sRec.right += 1;
    bySystem.set(sys, sRec);

    const cName = h.item.concept || sys;
    const cRec = byConcept.get(cName) || { name: cName, system: sys, total: 0, missed: 0 };
    cRec.total += 1;
    if (!h.correct) cRec.missed += 1;
    byConcept.set(cName, cRec);
  }

  const systems = [...bySystem.values()]
    .map((s) => ({ ...s, pct: Math.round((s.right / s.total) * 100) }))
    .sort((a, b) => a.pct - b.pct || b.total - a.total);

  const weakestConcept = [...byConcept.values()]
    .sort((a, b) => b.missed - a.missed || a.total - b.total)[0] || null;

  return { missed, systems, weakestConcept };
}

async function saveMissedToFlashcards(host, missed) {
  if (!missed.length || bz.savedMissed) return;
  const existing = new Set(
    (await db.all('flashcards').catch(() => [])).map((c) => String(c.q || '').trim().toLowerCase())
  );
  const now = Date.now();
  let added = 0;

  for (const entry of missed) {
    const it = entry.item;
    if (it.fromFlashcard) continue;
    const q = `Rapid Blitz (${it.system} · ${it.tag}): ${it.prompt}`;
    const a = `${it.displayChoices[it.displayAnswer]}. ${it.why}`;
    if (existing.has(q.trim().toLowerCase())) continue;
    existing.add(q.trim().toLowerCase());
    const node = resolveConcept(it.concept, it.graphSystem || it.system);
    const card = {
      id: uid('card'),
      q,
      a,
      type: 'Rapid Blitz',
      topic: node?.name || it.concept,
      conceptId: node?.id || null,
      source: 'blitz',
      chatId: null,
      ...classifyCard({ q, a, topic: node?.name || it.concept, type: 'Rapid Blitz' }, node),
      createdAt: now,
      due: now,
      state: 'new',
      reps: 0,
      lapses: 0,
      successes: 0,
      failures: 0,
    };
    await db.put('flashcards', card);
    added += 1;
  }

  await updateDueBadge().catch(() => {});
  bz.savedMissed = true;
  if (added > 0) {
    toast(`Saved ${added} missed item${added === 1 ? '' : 's'} to your flashcards!`, 'success', 2600);
  } else {
    toast('All missed items are already in your flashcards.', 'info', 2400);
  }
  paint(host);
}

/* -------------------- Rendering -------------------- */

function availableFilters() {
  const filters = BLITZ_SYSTEMS.slice();
  if (bz.userCards.length > 0) filters.push('My Flashcards');
  return filters;
}

function paint(host) {
  if (!host) return;
  const filters = availableFilters();
  if (!filters.includes(bz.filter)) bz.filter = 'All';

  const poolSize = poolFor(bz.filter).length;
  const accPct = bz.answered ? Math.round((bz.correct / bz.answered) * 100) : 100;

  let bodyHtml = '';

  if (bz.phase === 'ready') {
    const isTimed = bz.mode === 'timed';
    const deckCount = isTimed ? poolSize : Math.min(MASTERY_COUNT, poolSize);
    bodyHtml = `
      <article class="q-card bz-launch">
        <div class="bz-launch-hero">
          <div class="bz-launch-icon"><i class="bi ${isTimed ? 'bi-lightning-charge-fill' : 'bi-bullseye'}"></i></div>
          <div>
            <h3 class="h5 mb-1">${isTimed ? '60-Second High-Yield Blitz' : 'Untimed 10-Card Mastery Sprint'}</h3>
            <p class="small text-body-secondary mb-0">
              ${isTimed
                ? `Race the clock on ${poolSize} high-yield USMLE discriminators. Instant mechanism feedback on every tap — chase a new personal streak.`
                : `Work deliberately through ${deckCount} curated USMLE discriminators with zero clock pressure and instant mechanism takeaways.`}
            </p>
          </div>
        </div>

        <div class="bz-launch-meta">
          <div class="bz-meta-tile">
            <small>Deck</small>
            <b>${escapeHtml(bz.filter)}</b>
            <span>${poolSize} item${poolSize === 1 ? '' : 's'} ready${bz.filter === 'All' && bz.userCards.length ? ` (incl. ${bz.userCards.length} of your cards)` : ''}</span>
          </div>
          <div class="bz-meta-tile">
            <small>Best Streak</small>
            <b>${bz.bestStreak || '—'}</b>
            <span>all-time record</span>
          </div>
          <div class="bz-meta-tile">
            <small>Best 60s Score</small>
            <b>${bz.bestTimed || '—'}</b>
            <span>correct in 60s</span>
          </div>
        </div>

        <div class="bz-launch-actions">
          <button type="button" class="btn btn-primary bz-start-btn" id="bzStartBtn">
            <i class="bi bi-play-fill me-1"></i>${isTimed ? 'Start 60-Second Blitz' : `Start ${deckCount}-Card Mastery`}
          </button>
          <span class="bz-kbd-hint"><kbd>1</kbd>–<kbd>4</kbd> answer · <kbd>Enter</kbd> next · 100% offline</span>
        </div>
      </article>`;
  } else if (bz.phase === 'playing' && bz.current) {
    const cur = bz.current;
    const isAnswered = bz.picked >= 0;
    const isRight = isAnswered && bz.picked === cur.displayAnswer;
    const isLastMastery = bz.mode === 'mastery' && bz.answered >= bz.targetCount;
    const progressPct = bz.mode === 'timed'
      ? Math.max(0, Math.min(100, (bz.timeLeft / TIMED_SECONDS) * 100))
      : Math.max(0, Math.min(100, ((bz.answered + (isAnswered ? 0 : 0.01)) / Math.max(1, bz.targetCount)) * 100));
    const timerTone = bz.mode === 'timed' ? (bz.timeLeft <= 10 ? 'urgent' : bz.timeLeft <= 20 ? 'warn' : '') : '';

    bodyHtml = `
      <article class="q-card bz-play-card">
        <div class="bz-hud">
          <div class="bz-hud-left">
            <span class="bz-timer-pill ${timerTone}" id="bzTimerPill">
              <i class="bi ${bz.mode === 'timed' ? 'bi-stopwatch' : 'bi-card-checklist'}"></i>
              <span id="bzTimeNum">${bz.mode === 'timed' ? formatClock(bz.timeLeft) : `${Math.min(bz.answered + (isAnswered ? 0 : 1), bz.targetCount)} / ${bz.targetCount}`}</span>
            </span>
            <span class="bz-hud-pill ${bz.streak >= 3 ? 'hot' : ''}" title="Current streak">
              <i class="bi bi-fire"></i> ${bz.streak}
            </span>
            <span class="bz-hud-pill" title="Accuracy this round">
              <i class="bi bi-check2-circle"></i> ${bz.answered ? `${accPct}% (${bz.correct}/${bz.answered})` : '—'}
            </span>
          </div>
          <button type="button" class="btn btn-sm btn-light" id="bzEndEarly">Finish</button>
        </div>

        <div class="bz-progress-track" aria-hidden="true">
          <div class="bz-progress-fill ${timerTone}" id="bzTimeFill" style="width:${progressPct}%"></div>
        </div>

        <div class="bz-card-tags">
          <span class="bz-sys-badge">${escapeHtml(cur.system)}</span>
          <span class="bz-tag-badge">${escapeHtml(cur.tag)}</span>
          ${cur.fromFlashcard ? '<span class="bz-fc-badge"><i class="bi bi-stack me-1"></i>Your Card</span>' : ''}
        </div>

        <p class="bz-prompt">${escapeHtml(cur.prompt)}</p>

        <div class="bz-choices" role="group" aria-label="Answer choices">
          ${cur.displayChoices.map((txt, idx) => {
            let cls = '';
            if (isAnswered) {
              if (idx === cur.displayAnswer) cls = 'ok';
              else if (idx === bz.picked) cls = 'bad';
              else cls = 'dim';
            }
            return `<button type="button" class="bz-choice ${cls}" data-bz-choice="${idx}" ${isAnswered ? 'disabled' : ''}>
              <span class="bz-keycap">${idx + 1}</span>
              <span class="bz-choice-txt">${escapeHtml(txt)}</span>
              ${isAnswered && idx === cur.displayAnswer ? '<i class="bi bi-check-circle-fill bz-mark"></i>' : ''}
              ${isAnswered && idx === bz.picked && idx !== cur.displayAnswer ? '<i class="bi bi-x-circle-fill bz-mark"></i>' : ''}
            </button>`;
          }).join('')}
        </div>

        ${isAnswered ? `
          <div class="bz-feedback ${isRight ? 'ok' : 'bad'}" role="status">
            <div class="bz-feedback-text">
              <b><i class="bi ${isRight ? 'bi-check-circle-fill' : 'bi-x-circle-fill'} me-1"></i>${isRight ? (bz.streak >= 3 ? `Locked in! ${bz.streak} in a row` : 'Correct') : `Answer: ${escapeHtml(cur.displayChoices[cur.displayAnswer])}`}</b>
              <p class="mb-0">${escapeHtml(cur.why)}</p>
            </div>
            <button type="button" class="btn btn-primary btn-sm text-nowrap" id="bzNextBtn">
              ${isLastMastery ? 'See Results' : 'Next'} <kbd class="bz-btn-kbd">↵</kbd>
            </button>
          </div>` : ''}
      </article>`;
  } else {
    const { missed, systems, weakestConcept } = computeSummary();
    const saveableMissed = missed.filter((m) => !m.item.fromFlashcard);
    const pace = bz.answered && bz.elapsedSec
      ? bz.mode === 'timed'
        ? `${bz.answered} cards / ${Math.min(bz.elapsedSec, TIMED_SECONDS)}s`
        : `${(bz.elapsedSec / bz.answered).toFixed(1)}s / card`
      : '—';
    const weakestLabel = weakestConcept
      ? weakestConcept.name
      : (systems[0]?.name || 'High-yield medicine');

    bodyHtml = `
      <article class="q-card bz-summary">
        <div class="bz-sum-head">
          <div>
            <span class="bz-sys-badge">${bz.mode === 'timed' ? '60s Blitz Complete' : 'Mastery Sprint Complete'}</span>
            ${bz.newBestStreak ? '<span class="bz-record-badge"><i class="bi bi-trophy-fill me-1"></i>New Best Streak!</span>' : ''}
            <h3 class="h4 mt-2 mb-0">${bz.correct} of ${bz.answered} correct (${bz.answered ? `${accPct}%` : '0%'})</h3>
          </div>
          <div class="bz-sum-actions-top">
            <button type="button" class="btn btn-primary btn-sm" id="bzAgainBtn"><i class="bi bi-arrow-repeat me-1"></i>Run Again</button>
            <button type="button" class="btn btn-outline-secondary btn-sm" id="bzSetupBtn">Change Mode</button>
          </div>
        </div>

        <div class="bz-sum-stats">
          <div class="bz-stat-box"><small>Accuracy</small><b>${bz.answered ? `${accPct}%` : '—'}</b></div>
          <div class="bz-stat-box"><small>Best Run Streak</small><b>${bz.runBestStreak}</b></div>
          <div class="bz-stat-box"><small>All-Time Streak</small><b>${bz.bestStreak}</b></div>
          <div class="bz-stat-box"><small>Pace</small><b>${escapeHtml(pace)}</b></div>
        </div>

        ${systems.length ? `
          <div class="bz-breakdown">
            <div class="bz-subhead"><i class="bi bi-bar-chart-line me-1"></i>Performance by System</div>
            <div class="bz-sys-bars">
              ${systems.map((s) => `
                <div class="bz-sys-row">
                  <div class="bz-sys-row-h">
                    <span>${escapeHtml(s.name)}</span>
                    <b>${s.right}/${s.total} (${s.pct}%)</b>
                  </div>
                  <div class="bz-sys-track"><span class="bz-sys-fill ${s.pct >= 80 ? 'ok' : s.pct >= 50 ? 'mid' : 'bad'}" style="width:${s.pct}%"></span></div>
                </div>`).join('')}
            </div>
          </div>` : ''}

        <div class="bz-sum-ctas">
          ${saveableMissed.length ? `
            <button type="button" class="btn btn-outline-primary btn-sm" id="bzSaveMissedBtn" ${bz.savedMissed ? 'disabled' : ''}>
              <i class="bi ${bz.savedMissed ? 'bi-check2' : 'bi-stack'} me-1"></i>${bz.savedMissed ? `Saved ${saveableMissed.length} to flashcards` : `Save ${saveableMissed.length} missed to flashcards`}
            </button>` : ''}
          <button type="button" class="btn btn-outline-secondary btn-sm" id="bzDeepDiveBtn">
            <i class="bi bi-mortarboard me-1"></i>Deep-dive weakest topic: ${escapeHtml(weakestLabel)}
          </button>
        </div>

        ${missed.length ? `
          <div class="bz-missed-list">
            <div class="bz-subhead"><i class="bi bi-x-octagon me-1"></i>Missed Discriminators (${missed.length})</div>
            ${missed.map((m) => `
              <div class="bz-missed-item">
                <div class="bz-missed-meta">
                  <span class="bz-sys-badge">${escapeHtml(m.item.system)}</span>
                  <span class="bz-tag-badge">${escapeHtml(m.item.tag)}</span>
                </div>
                <p class="bz-missed-q mb-1">${escapeHtml(m.item.prompt)}</p>
                <div class="bz-missed-ans">
                  <span class="bad"><i class="bi bi-x-circle me-1"></i>Your pick: ${escapeHtml(m.item.displayChoices[m.picked])}</span>
                  <span class="ok"><i class="bi bi-check-circle me-1"></i>Correct: ${escapeHtml(m.item.displayChoices[m.item.displayAnswer])}</span>
                </div>
                <p class="small text-body-secondary mb-0 mt-1">${escapeHtml(m.item.why)}</p>
              </div>`).join('')}
          </div>` : `<div class="verdict ok mt-3"><i class="bi bi-patch-check-fill"></i><div><b>Flawless run!</b><div class="small">Zero missed discriminators in this sprint.</div></div></div>`}
      </article>`;
  }

  host.innerHTML = `
    <div class="bz-shell">
      <div class="bz-top">
        <div>
          <div class="bz-eyebrow"><i class="bi bi-lightning-charge-fill me-1"></i>Rapid Blitz · High-Yield USMLE Discriminator Sprint</div>
          <p class="small text-body-secondary mb-0">54 verified offline triads, murmurs, toxicities, stains, and look-alike traps — instant zero-cost reflex training.</p>
        </div>
        <div class="bz-top-pills">
          <span class="bz-pill ${bz.bestStreak ? 'hot' : ''}" title="All-time best streak"><i class="bi bi-fire"></i> Best ${bz.bestStreak}</span>
          ${bz.bestTimed ? `<span class="bz-pill" title="Best 60-second score"><i class="bi bi-trophy"></i> 60s: ${bz.bestTimed}</span>` : ''}
        </div>
      </div>

      ${bz.phase !== 'playing' ? `
        <div class="bz-controls">
          <div class="bz-mode-toggle" role="group" aria-label="Sprint mode">
            <button type="button" class="bz-mode-btn ${bz.mode === 'timed' ? 'on' : ''}" data-bz-mode="timed"><i class="bi bi-stopwatch me-1"></i>60s Timed Blitz</button>
            <button type="button" class="bz-mode-btn ${bz.mode === 'mastery' ? 'on' : ''}" data-bz-mode="mastery"><i class="bi bi-bullseye me-1"></i>Untimed 10-Card Mastery</button>
          </div>
          <div class="bz-filters" role="group" aria-label="Filter by system">
            ${filters.map((f) => `<button type="button" class="bz-chip ${bz.filter === f ? 'on' : ''}" data-bz-filter="${escapeHtml(f)}">${escapeHtml(f)}${f === 'My Flashcards' ? ` (${bz.userCards.length})` : ''}</button>`).join('')}
          </div>
        </div>` : ''}

      ${bodyHtml}
    </div>`;

  // Wire controls
  $$('[data-bz-mode]', host).forEach((btn) =>
    btn.addEventListener('click', () => {
      bz.mode = btn.dataset.bzMode === 'mastery' ? 'mastery' : 'timed';
      bz.phase = 'ready';
      paint(host);
    })
  );

  $$('[data-bz-filter]', host).forEach((btn) =>
    btn.addEventListener('click', () => {
      bz.filter = btn.dataset.bzFilter;
      bz.phase = 'ready';
      paint(host);
    })
  );

  $('#bzStartBtn', host)?.addEventListener('click', () => startRound(host));

  $$('[data-bz-choice]', host).forEach((btn) =>
    btn.addEventListener('click', () => answerCurrent(host, Number(btn.dataset.bzChoice)))
  );

  $('#bzNextBtn', host)?.addEventListener('click', () => advanceCard(host));

  $('#bzEndEarly', host)?.addEventListener('click', () => finishRound(host));

  $('#bzAgainBtn', host)?.addEventListener('click', () => startRound(host));

  $('#bzSetupBtn', host)?.addEventListener('click', () => {
    clearRuntimeHandles();
    bz.phase = 'ready';
    paint(host);
  });

  $('#bzSaveMissedBtn', host)?.addEventListener('click', () => {
    const { missed } = computeSummary();
    saveMissedToFlashcards(host, missed);
  });

  $('#bzDeepDiveBtn', host)?.addEventListener('click', () => {
    const { missed, systems, weakestConcept } = computeSummary();
    const target = weakestConcept?.name || systems[0]?.name || 'high-yield USMLE discriminators';
    const missedSnippets = missed
      .slice(0, 3)
      .map((m) => m.item.displayChoices[m.item.displayAnswer])
      .join(', ');
    const prompt = missedSnippets
      ? `Deep-dive on ${target} from first principles: I just missed ${missedSnippets} in Rapid Blitz. Explain the causal pathophysiology, the decisive exam discriminators against their top look-alikes, and test me with one 2nd-order USMLE question.`
      : `Give me an advanced first-principles USMLE deep-dive on ${target}, focusing on classic look-alike traps and one 2nd-order question.`;
    composeAndSend(prompt);
  });
}

export async function renderRapidBlitz(host) {
  clearRuntimeHandles();
  activeHost = host;
  bz.bestStreak = readIntStorage(BEST_STREAK_KEY);
  bz.bestTimed = readIntStorage(BEST_TIMED_KEY);
  if (bz.phase === 'playing') bz.phase = 'ready';
  try {
    const cards = await db.all('flashcards');
    bz.userCards = buildFlashcardItems(cards);
  } catch {
    bz.userCards = [];
  }
  paint(host);
}
