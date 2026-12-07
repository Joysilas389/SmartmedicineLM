/*
 * Practice → Clinical Detective ("Clue-by-Clue Bayesian Reasoning").
 * Reveals a high-yield USMLE case one clinical clue at a time across 5 stages:
 *   1. Chief Complaint & Demographics
 *   2. Focused History
 *   3. Vitals & Physical Exam
 *   4. Initial Labs / Imaging
 *   5. Decisive Finding
 * Learners eliminate differentials, lock in a diagnosis early for a higher
 * Diagnostic Efficiency Score, and finish with a Bayesian likelihood breakdown,
 * first-principles teaching explanation, and mastery evidence tracking.
 * Ships with 14 richly crafted offline USMLE cases (zero AI cost by default),
 * plus an explicit "New AI Case" button when online.
 */
import { state } from './state.js';
import { db } from './store.js';
import { $, $$, escapeHtml, toast, uid } from './ui.js';
import { recordEvidence, resolveConcept } from './knowledge-store.js';
import { classifyCard } from './card-taxonomy.js';
import { updateDueBadge } from './flashcards.js';
import { composeAndSend } from './chat.js';
import { parseJsonObject } from './ai-tasks.js';
import { confetti, buzz } from './delight.js';

const STATS_KEY = 'detective:stats';

export const STAGE_META = [
  { num: 1, key: 'cc', label: 'Chief Complaint & Demographics', icon: 'bi-person-vcard', pts: 100, rank: 'Grandmaster Diagnostician' },
  { num: 2, key: 'hx', label: 'Focused History', icon: 'bi-chat-left-text', pts: 85, rank: 'Attending Instinct' },
  { num: 3, key: 'exam', label: 'Vitals & Physical Exam', icon: 'bi-heart-pulse', pts: 70, rank: 'Bedside Clinician' },
  { num: 4, key: 'labs', label: 'Initial Labs / Imaging', icon: 'bi-clipboard2-pulse', pts: 50, rank: 'Workup Driven' },
  { num: 5, key: 'decisive', label: 'Decisive Finding', icon: 'bi-bullseye', pts: 35, rank: 'Confirmatory Solve' },
];

export const DETECTIVE_CASES = [
  {
    id: 'cd-tamponade',
    system: 'Cardiology',
    concept: 'Pericardial disease',
    title: 'Short of Breath After a Viral Illness',
    clues: [
      'A 54-year-old man comes to the emergency department with progressive dyspnea and lightheadedness over the past 24 hours.',
      'Ten days ago he had a viral upper respiratory illness followed by sharp central chest pain that improved when leaning forward. He has no history of smoking, immobilization, or coronary artery disease.',
      'BP 84/56 mmHg, HR 122/min, RR 24/min, Temp 37.3°C, SpO2 96% on room air. Neck veins are markedly distended to the jaw; lungs are clear bilaterally; heart sounds are distant. Systolic BP drops from 84 to 66 mmHg during normal inspiration.',
      'Chest X-ray shows an enlarged, globular ("water-bottle") cardiac silhouette with clear lung fields. ECG reveals sinus tachycardia, diffuse low-voltage QRS complexes, and beat-to-beat alternation of QRS amplitude.',
      'Point-of-care echocardiography shows a large circumferential pericardial effusion with diastolic collapse of the right ventricle and right atrium.',
    ],
    differentials: [
      {
        name: 'Cardiac tamponade',
        whyOut: '',
        curve: [22, 42, 78, 92, 99],
      },
      {
        name: 'Tension pneumothorax',
        whyOut: 'Presents with obstructive shock and JVD, but causes unilateral absent breath sounds, hyperresonance, and tracheal deviation — here lungs are clear bilaterally with an enlarged cardiac silhouette.',
        curve: [20, 14, 6, 2, 0],
      },
      {
        name: 'Massive pulmonary embolism',
        whyOut: 'Causes obstructive shock and sinus tachycardia, but typically produces marked hypoxemia, clear chest X-ray without a water-bottle heart, and RV dilation rather than pericardial effusion with RV diastolic collapse.',
        curve: [22, 18, 8, 3, 0],
      },
      {
        name: 'Acute anterior STEMI',
        whyOut: 'Causes cardiogenic shock with pulmonary crackles (elevated left-sided filling pressures) and focal ST-segment elevations, not clear lungs, electrical alternans, and pulsus paradoxus.',
        curve: [20, 12, 4, 1, 0],
      },
      {
        name: 'Constrictive pericarditis',
        whyOut: 'Develops chronically over months to years with a rigid calcified pericardium and pericardial knock; it rarely presents with acute shock, water-bottle cardiomegaly, or electrical alternans.',
        curve: [16, 14, 4, 2, 1],
      },
    ],
    answer: 0,
    mechanism: 'Rapid fluid accumulation inside the non-compliant fibrous pericardium raises intrapericardial pressure above right-sided diastolic pressures, collapsing the RV/RA and preventing ventricular filling. During inspiration, increased venous return shifts the interventricular septum leftward into the LV, dropping stroke volume and systolic BP by >10 mmHg (pulsus paradoxus). Electrical alternans reflects the heart physically swinging within the fluid-filled sac.',
    pearl: 'Beck triad (hypotension, JVD, muffled heart sounds) + pulsus paradoxus (>10 mmHg) + electrical alternans = cardiac tamponade → emergent pericardiocentesis.',
  },
  {
    id: 'cd-hocm',
    system: 'Cardiology',
    concept: 'Cardiomyopathies',
    title: 'Collapsed During Basketball Practice',
    clues: [
      'A 19-year-old collegiate basketball player is brought in after fainting mid-sprint during practice.',
      'He felt brief palpitations and lightheadedness just before losing consciousness for 20 seconds without tonic-clonic activity. His paternal uncle died suddenly at age 26 while jogging.',
      'BP 118/74 mmHg, HR 68/min, SpO2 99%. A harsh 3/6 crescendo-decrescendo systolic murmur is heard at the left lower sternal border without carotid radiation. The murmur intensifies during Valsalva and standing, and softens when he squats.',
      'ECG demonstrates marked left ventricular hypertrophy with deep, narrow ("dagger-like") Q waves in the lateral leads (I, aVL, V5–V6) and deeply inverted T waves.',
      'Transthoracic echocardiography reveals severe asymmetric interventricular septal hypertrophy (22 mm) with systolic anterior motion (SAM) of the anterior mitral leaflet obstructing the LV outflow tract.',
    ],
    differentials: [
      {
        name: 'Hypertrophic obstructive cardiomyopathy',
        whyOut: '',
        curve: [25, 52, 84, 93, 99],
      },
      {
        name: 'Valvular aortic stenosis',
        whyOut: 'Produces a systolic crescendo-decrescendo murmur at the right upper sternal border radiating to the carotids that gets QUIETER (not louder) with decreased preload (Valsalva/standing).',
        curve: [20, 12, 5, 3, 0],
      },
      {
        name: 'Mitral valve prolapse',
        whyOut: 'Features a mid-systolic click followed by a late systolic murmur at the apex; while standing makes the click earlier, it does not cause severe asymmetric septal LVH or dagger Q waves.',
        curve: [18, 10, 6, 2, 0],
      },
      {
        name: 'Brugada syndrome',
        whyOut: 'Causes sudden cardiac death in young adults via SCN5A sodium channel mutation, but has a normal structural heart (no outflow murmur) and coved ST elevation in V1–V2.',
        curve: [20, 18, 3, 1, 0],
      },
      {
        name: 'Dilated cardiomyopathy',
        whyOut: 'Presents with eccentric chamber dilation, reduced ejection fraction, S3 gallop, and heart failure congestion rather than dynamic outflow obstruction with septal hypertrophy.',
        curve: [17, 8, 2, 1, 1],
      },
    ],
    answer: 0,
    mechanism: 'Autosomal dominant sarcomere mutations (most commonly β-myosin heavy chain or myosin-binding protein C) cause myofiber disarray and asymmetric septal thickening. When preload drops (Valsalva, standing), the LV cavity narrows, drawing the anterior mitral leaflet toward the bulging septum via the Venturi effect and worsening dynamic outflow obstruction.',
    pearl: 'HOCM murmur gets LOUDER when LV volume decreases (Valsalva, standing) and SOFTER when LV volume or afterload increases (squatting, passive leg raise, handgrip).',
  },
  {
    id: 'cd-sarcoidosis',
    system: 'Pulmonology',
    concept: 'Interstitial lung disease',
    title: 'Dry Cough, Painful Shins, and Blurred Vision',
    clues: [
      'A 32-year-old Black woman presents to clinic with a 4-month history of nonproductive cough and progressive shortness of breath on exertion.',
      'She also reports painful, tender red bumps on both anterior shins for the past 3 weeks and recent photophobia with blurred vision in her right eye. She has no night sweats, weight loss, or travel history.',
      'Temp 37.1°C, BP 122/76 mmHg, HR 78/min, SpO2 97%. Slit-lamp exam shows anterior uveitis. Tender, erythematous subcutaneous nodules are present over both pretibial surfaces; lungs have fine dry crackles.',
      'Chest radiograph reveals symmetric bilateral hilar lymphadenopathy. Serum calcium is 11.4 mg/dL (elevated), 1,25-(OH)2 vitamin D is elevated, PTH is suppressed, and serum ACE level is high.',
      'Transbronchial lymph node biopsy demonstrates tightly formed noncaseating epithelioid granulomas with multinucleated giant cells containing laminated basophilic Schaumann bodies; AFB and fungal stains are negative.',
    ],
    differentials: [
      {
        name: 'Sarcoidosis',
        whyOut: '',
        curve: [24, 58, 76, 93, 99],
      },
      {
        name: 'Pulmonary tuberculosis',
        whyOut: 'Can cause granulomas and erythema nodosum, but typically shows upper-lobe cavitary infiltrates, constitutional B-symptoms, caseating necrosis, and positive AFB staining.',
        curve: [22, 14, 10, 3, 0],
      },
      {
        name: 'Hodgkin lymphoma',
        whyOut: 'Causes mediastinal/hilar adenopathy and sometimes hypercalcemia, but presents with painless cervical nodes, B-symptoms, and Reed-Sternberg cells rather than noncaseating granulomas and uveitis.',
        curve: [18, 10, 6, 2, 0],
      },
      {
        name: 'Chronic berylliosis',
        whyOut: 'Histologically identical noncaseating granulomas, but requires occupational beryllium exposure (aerospace/electronics) and lacks the classic Löfgren-type uveitis and elevated calcitriol triad.',
        curve: [18, 10, 5, 2, 1],
      },
      {
        name: 'Disseminated histoplasmosis',
        whyOut: 'Causes hilar adenopathy and erythema nodosum in Ohio/Mississippi River valleys, but produces caseating granulomas with intracellular yeast on silver stain.',
        curve: [18, 8, 3, 0, 0],
      },
    ],
    answer: 0,
    mechanism: 'CD4+ Th1-driven immune activation recruits macrophages that coalesce into noncaseating granulomas in lungs, lymph nodes, eyes, and skin. Activated epithelioid macrophages express autonomous 1α-hydroxylase, converting 25-OH vitamin D into active calcitriol (1,25-(OH)2D) independently of PTH, causing hypercalcemia and suppressed PTH.',
    pearl: 'Bilateral hilar adenopathy + erythema nodosum + anterior uveitis + PTH-independent hypercalcemia (↑ 1α-hydroxylase in macrophages) = sarcoidosis.',
  },
  {
    id: 'cd-pe',
    system: 'Pulmonology',
    concept: 'Pulmonary embolism',
    title: 'Sudden Pleuritic Pain Ten Days Post-Op',
    clues: [
      'A 58-year-old woman arrives at the emergency department with sudden-onset shortness of breath and sharp right-sided chest pain that worsens when she takes a deep breath.',
      'She underwent right total knee arthroplasty 10 days ago and stopped taking her prescribed rivaroxaban 4 days ago because of mild bruising.',
      'BP 110/68 mmHg, HR 118/min, RR 28/min, Temp 37.4°C, SpO2 89% on room air. Lungs are clear to auscultation bilaterally. Her right calf is 4 cm larger in circumference than her left and tender on deep palpation.',
      'ABG on room air: pH 7.49, PaCO2 29 mmHg, PaO2 62 mmHg (widened A-a gradient). ECG shows sinus tachycardia with a prominent S wave in lead I, Q wave in lead III, and inverted T wave in lead III.',
      'CT pulmonary angiography demonstrates a large filling defect straddling the bifurcation of the main pulmonary artery (saddle embolus) with right ventricular strain.',
    ],
    differentials: [
      {
        name: 'Pulmonary embolism',
        whyOut: '',
        curve: [24, 56, 82, 92, 99],
      },
      {
        name: 'Spontaneous pneumothorax',
        whyOut: 'Causes sudden pleuritic chest pain and dyspnea, but physical exam shows unilateral diminished breath sounds and hyperresonance, not clear lungs with unilateral calf swelling.',
        curve: [22, 12, 5, 2, 0],
      },
      {
        name: 'Acute myocardial infarction',
        whyOut: 'Presents with pressure-like substernal pain rather than sharp pleuritic pain with clear lungs, unilateral calf edema, and CTPA pulmonary arterial filling defect.',
        curve: [20, 14, 6, 3, 0],
      },
      {
        name: 'Community-acquired pneumonia',
        whyOut: 'Typically develops subacutely with fever, productive cough, focal crackles/egophony, and lobar consolidation rather than abrupt post-op hypoxemia with clear lungs.',
        curve: [18, 10, 4, 2, 0],
      },
      {
        name: 'Aortic dissection',
        whyOut: 'Causes sudden tearing chest pain radiating to the back with asymmetric blood pressures and widened mediastinum, not pleuritic pain with a DVT and respiratory alkalosis.',
        curve: [16, 8, 3, 1, 1],
      },
    ],
    answer: 0,
    mechanism: 'A thrombus from deep lower-extremity veins embolizes to the pulmonary arterial tree, creating alveolar dead space (ventilation without perfusion, V/Q = ∞) and diverting flow to other alveoli (V/Q mismatch). Hypoxemia and stretch receptors stimulate tachypnea, blowing off CO2 (respiratory alkalosis) while widening the A-a gradient.',
    pearl: 'Post-op immobilization + sudden pleuritic dyspnea + clear lungs + respiratory alkalosis with widened A-a gradient = pulmonary embolism.',
  },
  {
    id: 'cd-mcd',
    system: 'Nephrology',
    concept: 'Nephrotic syndrome',
    title: 'Puffy Eyes and Frothy Urine in a 6-Year-Old',
    clues: [
      'A 6-year-old boy is brought to the pediatrician because his eyelids have been puffy every morning for the past week and his urine looks foamy.',
      'He recovered from a mild viral upper respiratory infection 2 weeks ago. His mother denies cola-colored urine, fever, rash, or sore throat with exudates.',
      'BP 96/60 mmHg (normal for age), HR 94/min. He has bilateral periorbital edema, 2+ pitting pretibial edema, and mild abdominal distension with shifting dullness.',
      'Urinalysis shows 4+ protein, oval fat bodies, and fatty casts ("Maltese cross" under polarized light) with zero RBCs or RBC casts. Serum albumin is 1.9 g/dL, total cholesterol is 340 mg/dL, Cr 0.4 mg/dL, and C3/C4 are normal.',
      'Electron microscopy of a renal biopsy (performed only if steroid-resistant) shows diffuse effacement of podocyte foot processes with completely normal light microscopy and negative immunofluorescence.',
    ],
    differentials: [
      {
        name: 'Minimal change disease',
        whyOut: '',
        curve: [28, 52, 74, 90, 99],
      },
      {
        name: 'Post-streptococcal glomerulonephritis',
        whyOut: 'A nephritic syndrome presenting with hypertension, cola-colored hematuria, RBC casts, and LOW C3 complement — here BP and C3 are normal with pure heavy proteinuria.',
        curve: [24, 16, 8, 2, 0],
      },
      {
        name: 'Focal segmental glomerulosclerosis',
        whyOut: 'More common in adults (especially HIV, heroin use, obesity, APOL1 risk), shows segmental sclerosis on light microscopy, and responds poorly to corticosteroids.',
        curve: [18, 12, 8, 4, 1],
      },
      {
        name: 'IgA nephropathy',
        whyOut: 'Presents with episodic gross hematuria 1–3 days (synpharyngitic) after a URI and mesangial IgA deposition, not isolated nephrotic-range proteinuria.',
        curve: [16, 12, 5, 2, 0],
      },
      {
        name: 'Membranous nephropathy',
        whyOut: 'The most common cause of primary nephrotic syndrome in white adults (anti-PLA2R antibodies, spike-and-dome subepithelial deposits on EM), rare in young children.',
        curve: [14, 8, 5, 2, 0],
      },
    ],
    answer: 0,
    mechanism: 'T-cell-derived cytokines damage glomerular podocyte foot processes, abolishing the negative charge barrier (heparan sulfate proteoglycans) so selective albuminuria occurs. Falling plasma oncotic pressure drives Starling fluid shift into interstitium (edema) and triggers compensatory hepatic lipoprotein synthesis (hyperlipidemia + oval fat bodies).',
    pearl: 'Child with post-URI edema, normal BP/C3, 4+ selective albuminuria, and podocyte foot-process effacement on EM = minimal change disease → treat empirically with oral corticosteroids.',
  },
  {
    id: 'cd-ain',
    system: 'Nephrology',
    concept: 'Tubulointerstitial disease',
    title: 'Rising Creatinine and a Rash on Antibiotics',
    clues: [
      'A 62-year-old man is evaluated on the inpatient ward for low-grade fever, malaise, and a rising serum creatinine.',
      'He was admitted 10 days ago for methicillin-susceptible Staphylococcus aureus (MSSA) cellulitis of the lower leg and has been receiving intravenous nafcillin. His leg erythema has completely resolved.',
      'Temp 38.2°C, BP 132/78 mmHg, HR 86/min. He has a new, symmetric, pruritic maculopapular rash over his trunk and upper extremities. Mucous membranes are moist and JVP is normal.',
      'Serum creatinine climbed from 0.9 to 2.8 mg/dL over 3 days. CBC shows 9% peripheral eosinophilia. Urinalysis reveals moderate leukocyte esterase, sterile pyuria, WBC casts, and urine eosinophils, with no muddy brown casts.',
      'Renal biopsy demonstrates patchy tubulointerstitial edema with a dense infiltrate of lymphocytes and eosinophils while the glomeruli and renal vessels appear completely spared.',
    ],
    differentials: [
      {
        name: 'Acute interstitial nephritis',
        whyOut: '',
        curve: [22, 48, 78, 94, 99],
      },
      {
        name: 'Acute tubular necrosis',
        whyOut: 'Presents after ischemia or nephrotoxins (aminoglycosides, contrast) with muddy brown granular casts and renal tubular epithelial cells — not fever, rash, eosinophilia, and WBC casts.',
        curve: [24, 22, 10, 3, 0],
      },
      {
        name: 'Prerenal azotemia',
        whyOut: 'Shows volume depletion, bland urinalysis with hyaline casts, BUN:Cr >20:1, and FENa <1% — here the patient is euvolemic with inflammatory WBC casts.',
        curve: [22, 12, 5, 1, 0],
      },
      {
        name: 'Post-infectious glomerulonephritis',
        whyOut: 'Causes nephritic hematuria with dysmorphic RBCs, RBC casts, hypertension, and glomerular hypercellularity on biopsy rather than sterile pyuria with spared glomeruli.',
        curve: [18, 12, 4, 1, 0],
      },
      {
        name: 'Atheroembolic renal disease',
        whyOut: 'Follows vascular catheterization (aortic instrumentation) and produces livedo reticularis, blue toes, Hollenhorst plaques, and needle-shaped cholesterol clefts on biopsy.',
        curve: [14, 6, 3, 1, 1],
      },
    ],
    answer: 0,
    mechanism: 'β-lactam antibiotics (especially nafcillin/methicillin), NSAIDs, PPIs, and sulfonamides act as haptens that bind tubular basement membrane proteins, triggering a Type IV (T-cell-mediated) and Type I hypersensitivity reaction inside the renal interstitium. Edema and leukocyte infiltration compress tubules and reduce GFR.',
    pearl: 'New AKI 1–2 weeks after starting a β-lactam/NSAID/PPI/sulfa drug + fever + maculopapular rash + eosinophilia + WBC casts = acute interstitial nephritis → stop the offending drug immediately.',
  },
  {
    id: 'cd-pheo',
    system: 'Endocrinology',
    concept: 'Adrenal cortex and Cushing syndrome',
    title: 'Paroxysmal Spells of Pounding Headaches',
    clues: [
      'A 41-year-old woman visits her physician for recurrent 20-minute episodes of severe pounding headache, drenching sweats, and racing heartbeats over the past 4 months.',
      'Episodes sometimes start abruptly when she bends forward to tie her shoes or tightens her seatbelt. Her older brother underwent thyroidectomy for medullary thyroid carcinoma.',
      'During an episode in the clinic, BP spikes to 210/118 mmHg, HR 128/min, and her skin is pale and diaphoretic; 30 minutes later her BP is 124/78 mmHg and exam is normal.',
      'Serum TSH and free T4 are normal; serum potassium is 4.1 mEq/L. Both plasma free metanephrines and 24-hour urinary fractionated metanephrines are elevated >5× the upper limit of normal.',
      'Abdominal CT identifies a 4.2 cm vascular right adrenal mass; pathology confirms nests ("Zellballen") of chromaffin cells staining positive for chromogranin and synaptophysin.',
    ],
    differentials: [
      {
        name: 'Pheochromocytoma',
        whyOut: '',
        curve: [24, 58, 82, 96, 99],
      },
      {
        name: 'Hyperthyroidism',
        whyOut: 'Causes sustained weight loss, heat intolerance, tremor, and suppressed TSH — here TSH/free T4 are normal and attacks are paroxysmal with severe hypertensive spikes.',
        curve: [22, 12, 6, 1, 0],
      },
      {
        name: 'Primary hyperaldosteronism',
        whyOut: 'Presents with persistent resistant hypertension, hypokalemia, and metabolic alkalosis without episodic catecholamine surges or elevated metanephrines.',
        curve: [18, 10, 5, 1, 0],
      },
      {
        name: 'Carcinoid syndrome',
        whyOut: 'Causes cutaneous FLUSHING (not pallor), secretory diarrhea, bronchospasm, and elevated 5-HIAA — not severe hypertensive crises with elevated metanephrines.',
        curve: [18, 10, 4, 1, 1],
      },
      {
        name: 'Panic disorder',
        whyOut: 'Can mimic palpitations and sweating, but does not produce systolic BP >200 mmHg triggered by abdominal compression, MEN 2A family history, or >5× elevated metanephrines.',
        curve: [18, 10, 3, 1, 0],
      },
    ],
    answer: 0,
    mechanism: 'Catecholamine-secreting neural crest (chromaffin) tumor of the adrenal medulla episodically floods circulation with epinephrine and norepinephrine, driving α1 vasoconstriction (pallor, severe HTN) and β1 tachycardia. Linked to RET mutations in MEN 2A/2B, VHL, and NF1. Always give α-blockade (phenoxybenzamine) BEFORE β-blockade to prevent unopposed α1 hypertensive crisis.',
    pearl: 'Episodic "5 Ps" (Pressure, Pain/headache, Perspiration, Palpitations, Pallor) + elevated metanephrines = pheochromocytoma → α-block FIRST, then β-block, then resect.',
  },
  {
    id: 'cd-addison',
    system: 'Endocrinology',
    concept: 'Adrenal cortex and Cushing syndrome',
    title: 'Fatigue, Salt Craving, and Darkened Palmar Creases',
    clues: [
      'A 34-year-old woman reports 6 months of progressive fatigue, 8 kg unintentional weight loss, diffuse abdominal aching, and lightheadedness when standing up.',
      'She craves salty snacks constantly and was diagnosed with Hashimoto thyroiditis 4 years ago. She takes only levothyroxine.',
      'BP 98/64 mmHg supine dropping to 80/50 mmHg standing, HR 104/min. Exam reveals diffuse bronze hyperpigmentation most prominent in her palmar creases, buccal mucosa, and an old appendectomy scar.',
      'Labs: Na+ 128 mEq/L, K+ 5.8 mEq/L, Cl- 104 mEq/L, HCO3- 18 mEq/L, fasting glucose 62 mg/dL, and mild eosinophilia.',
      'Morning serum cortisol is 2.4 µg/dL (markedly low), plasma ACTH is 420 pg/mL (markedly elevated), cortisol fails to rise after high-dose cosyntropin, and 21-hydroxylase autoantibodies are positive.',
    ],
    differentials: [
      {
        name: 'Primary adrenal insufficiency (Addison disease)',
        whyOut: '',
        curve: [22, 54, 86, 94, 99],
      },
      {
        name: 'Secondary adrenal insufficiency',
        whyOut: 'Caused by pituitary/hypothalamic ACTH deficiency: lacks hyperpigmentation (ACTH/MSH are LOW) and spares aldosterone (RAAS intact), so hyperkalemia and salt craving do not occur.',
        curve: [22, 16, 5, 2, 0],
      },
      {
        name: 'SIADH',
        whyOut: 'Causes euvolemic hyponatremia, not orthostatic hypotension, hyperkalemia, hypoglycemia, or mucocutaneous hyperpigmentation.',
        curve: [18, 10, 4, 2, 0],
      },
      {
        name: 'Type 4 renal tubular acidosis',
        whyOut: 'Produces hyperkalemia and NAGMA (hypoaldosteronism), typically in older diabetics, without cortisol deficiency, hypoglycemia, or ACTH-driven hyperpigmentation.',
        curve: [18, 10, 3, 2, 1],
      },
      {
        name: 'Hereditary hemochromatosis',
        whyOut: 'Causes bronze skin ("bronze diabetes") via iron/melanin deposition, but causes hyperglycemia (not hypoglycemia), elevated ferritin/transferrin saturation, and spares palmar/buccal ACTH feedback.',
        curve: [20, 10, 2, 0, 0],
      },
    ],
    answer: 0,
    mechanism: 'Autoimmune destruction of all three adrenal cortical zones (21-hydroxylase antibodies) eliminates both cortisol (causing hypoglycemia, hypotension, loss of negative feedback → ↑ POMC → ↑ ACTH + ↑ α-MSH → hyperpigmentation) and aldosterone (causing renal Na+ wasting, volume depletion, hyperkalemia, and H+ retention → NAGMA).',
    pearl: 'Hyperpigmentation (↑ POMC → α-MSH) + hyponatremia + hyperkalemia + hypoglycemia + orthostasis = primary adrenal insufficiency (Addison disease).',
  },
  {
    id: 'cd-mg',
    system: 'Neurology',
    concept: 'Myasthenia gravis',
    title: 'Double Vision and Drooping Eyelids Every Evening',
    clues: [
      'A 29-year-old woman presents with 2 months of intermittent double vision and drooping eyelids.',
      'Her symptoms are minimal when she wakes up but reliably worsen by late afternoon, especially while reading or chewing steak, and improve after a 30-minute nap.',
      'Pupils are equal and reactive. She has bilateral asymmetric ptosis that worsens noticeably during 45 seconds of sustained upward gaze. Deep tendon reflexes are 2+ bilaterally and sensation is intact.',
      'An ice-pack placed over her right eyelid for 2 minutes improves ptosis by 4 mm. Chest CT demonstrates a well-circumscribed anterior mediastinal mass.',
      'Serum anti-acetylcholine receptor (AChR) IgG antibodies are markedly elevated, and repetitive nerve stimulation shows a progressive decremental compound muscle action potential.',
    ],
    differentials: [
      {
        name: 'Myasthenia gravis',
        whyOut: '',
        curve: [26, 62, 86, 95, 99],
      },
      {
        name: 'Lambert-Eaton myasthenic syndrome',
        whyOut: 'Autoantibodies against presynaptic voltage-gated Ca2+ channels (often small-cell lung cancer): causes proximal leg weakness that IMPROVES with repeated use, hyporeflexia, and autonomic dry mouth.',
        curve: [22, 16, 6, 3, 0],
      },
      {
        name: 'Botulism',
        whyOut: 'Presents acutely with symmetric descending flaccid paralysis, dilated unreactive pupils (autonomic blockade), and absent reflexes rather than chronic fatigable ptosis with normal pupils.',
        curve: [18, 8, 4, 1, 0],
      },
      {
        name: 'Guillain-Barré syndrome',
        whyOut: 'Causes acute ascending symmetric weakness with AREFLEXIA following an infection (e.g., Campylobacter) and albuminocytologic dissociation on CSF, not diurnal ocular fatigue.',
        curve: [16, 6, 2, 0, 0],
      },
      {
        name: 'Multiple sclerosis',
        whyOut: 'Can cause internuclear ophthalmoplegia and diplopia, but presents with upper motor neuron signs (hyperreflexia, Babinski), sensory deficits, and periventricular plaques rather than neuromuscular fatigue.',
        curve: [18, 8, 2, 1, 1],
      },
    ],
    answer: 0,
    mechanism: 'Type II hypersensitivity autoantibodies target postsynaptic nicotinic ACh receptors at the neuromuscular junction, activating complement and accelerating receptor endocytosis. As repeated firing depletes presynaptic ACh vesicles, the reduced receptor safety margin fails to reach end-plate threshold — producing classic fatigable weakness that improves with cold (slowing AChE) or pyridostigmine.',
    pearl: 'Fatigable ocular/bulbar weakness worsening through the day + normal pupils/reflexes + thymoma = myasthenia gravis (anti-AChR) → pyridostigmine + immunosuppression/thymectomy.',
  },
  {
    id: 'cd-sah',
    system: 'Neurology',
    concept: 'Stroke syndromes',
    title: 'Thunderclap Headache While Straining',
    clues: [
      'A 48-year-old man is rushed to the emergency department with an abrupt, excruciating headache that peaked within 10 seconds ("worst headache of my life").',
      'The pain began suddenly while he was straining during a bowel movement. He has autosomal dominant polycystic kidney disease (ADPKD) and a 25-pack-year smoking history.',
      'BP 178/98 mmHg, HR 96/min, Temp 37.2°C. He is drowsy, photophobic, and has marked nuchal rigidity with a positive Kernig sign. Cranial nerves and motor strength are symmetric without focal weakness.',
      'Non-contrast head CT shows bright hyperdense blood filling the basal cisterns, suprasellar cistern, and bilateral Sylvian fissures.',
      'CT angiography confirms a ruptured 7 mm saccular ("berry") aneurysm at the junction of the anterior communicating and anterior cerebral arteries (if CT had been negative, LP would show xanthochromia).',
    ],
    differentials: [
      {
        name: 'Subarachnoid hemorrhage',
        whyOut: '',
        curve: [32, 62, 82, 97, 99],
      },
      {
        name: 'Bacterial meningitis',
        whyOut: 'Produces nuchal rigidity and photophobia, but evolves over hours to days with high fever and leukocytosis rather than instantaneous thunderclap onset with cisternal blood on CT.',
        curve: [22, 14, 10, 1, 0],
      },
      {
        name: 'Epidural hematoma',
        whyOut: 'Follows temporal bone trauma tearing the middle meningeal artery, causing a biconvex (lens-shaped) extra-axial hematoma that does not cross suture lines.',
        curve: [16, 8, 3, 1, 0],
      },
      {
        name: 'Hypertensive intracerebral hemorrhage',
        whyOut: 'Typically presents with rapid focal neurologic deficits (e.g., contralateral hemiplegia in putaminal bleed) and intraparenchymal hematoma rather than blood confined to the basal cisterns.',
        curve: [16, 10, 4, 1, 1],
      },
      {
        name: 'Acute migraine with aura',
        whyOut: 'Builds gradually over minutes to hours with unilateral throbbing pain and normal neuroimaging/CSF — never causes meningeal irritation with hyperdense basal cisterns.',
        curve: [14, 6, 1, 0, 0],
      },
    ],
    answer: 0,
    mechanism: 'Saccular (berry) aneurysms form at circle of Willis bifurcations (most commonly AComm) where tunica media is congenitally deficient, accelerated by ADPKD, hypertension, and smoking. Sudden Valsalva pressure ruptures the aneurysm into the subarachnoid space; blood irritates the meninges (nuchal rigidity) and triggers delayed vasospasm (prevented with nimodipine).',
    pearl: 'Instantaneous thunderclap headache + ADPKD/smoking + blood in basal cisterns (or LP xanthochromia) = subarachnoid hemorrhage → give nimodipine to prevent delayed ischemic vasospasm.',
  },
  {
    id: 'cd-psc',
    system: 'Gastroenterology',
    concept: 'Bilirubin metabolism and jaundice',
    title: 'Relentless Itching and Dark Urine with UC',
    clues: [
      'A 38-year-old man presents with 5 months of worsening generalized itching (especially at night), fatigue, and dark tea-colored urine.',
      'He has an 8-year history of ulcerative colitis well-controlled on oral mesalamine. He drinks 1 beer per month and takes no herbal supplements.',
      'Temp 36.9°C, BP 118/74 mmHg. Scleral icterus, linear scratch excoriations across his arms and back, and mild non-tender hepatomegaly are noted; Murphy sign is negative.',
      'Labs: Alkaline phosphatase 480 U/L, GGT 360 U/L, total bilirubin 5.2 mg/dL (direct 4.6 mg/dL), AST 68 U/L, ALT 74 U/L. Antimitochondrial antibody (AMA) is negative; p-ANCA is positive.',
      'MRCP reveals multifocal strictures and intervening saccular dilations ("beads-on-a-string") throughout both intrahepatic and extrahepatic bile ducts; biopsy shows concentric "onion-skin" periductal fibrosis.',
    ],
    differentials: [
      {
        name: 'Primary sclerosing cholangitis',
        whyOut: '',
        curve: [22, 60, 74, 91, 99],
      },
      {
        name: 'Primary biliary cholangitis',
        whyOut: 'Affects middle-aged women with positive antimitochondrial antibodies (AMA), destroys small intrahepatic ducts only (normal MRCP without extrahepatic beading), and is NOT linked to ulcerative colitis.',
        curve: [24, 16, 12, 5, 0],
      },
      {
        name: 'Choledocholithiasis',
        whyOut: 'Causes episodic RUQ biliary colic and a single distal obstructing stone on ultrasound/MRCP rather than chronic multifocal intra- and extrahepatic strictures with onion-skin fibrosis.',
        curve: [20, 10, 6, 2, 0],
      },
      {
        name: 'Autoimmune hepatitis',
        whyOut: 'Produces a hepatocellular pattern (AST/ALT in the hundreds to thousands, far exceeding Alk Phos) with ANA/anti-smooth muscle antibodies and interface lymphoplasmacytic hepatitis.',
        curve: [18, 8, 4, 1, 0],
      },
      {
        name: 'Pancreatic head adenocarcinoma',
        whyOut: 'Presents in older patients (often smokers) with painless jaundice, weight loss, a palpable nontender gallbladder (Courvoisier sign), and a focal pancreatic head mass with upstream duct dilation.',
        curve: [16, 6, 4, 1, 1],
      },
    ],
    answer: 0,
    mechanism: 'Immune-mediated obliterative fibrosis causes concentric ("onion-skin") scarring around both intrahepatic and extrahepatic bile ducts. Biliary obstruction backs up bile salts (pruritus) and conjugated bilirubin (dark urine, jaundice), raises alkaline phosphatase/GGT, and confers high lifelong risk of cholangiocarcinoma and colorectal cancer.',
    pearl: 'Man with ulcerative colitis + cholestatic LFTs + p-ANCA+ + "beads-on-a-string" MRCP + onion-skin fibrosis = primary sclerosing cholangitis (watch for cholangiocarcinoma!).',
  },
  {
    id: 'cd-ttp',
    system: 'Hematology & Oncology',
    concept: 'Hemolytic anemia',
    title: 'Confusion, Petechiae, and Schistocytes',
    clues: [
      'A 36-year-old woman is brought in by her husband for 2 days of worsening confusion, easy bruising, and dark cola-colored urine.',
      'She was previously healthy with no preceding bloody diarrhea, raw meat ingestion, sepsis, or new medications.',
      'Temp 38.4°C, BP 136/82 mmHg, HR 108/min. She is disoriented to time and place, has scleral icterus, and shows diffuse petechiae over her lower extremities.',
      'Labs: Hb 7.8 g/dL, Plt 16,000/µL, Cr 1.9 mg/dL, LDH 1450 U/L, haptoglobin undetectable, indirect bilirubin 3.4 mg/dL. PT, aPTT, and fibrinogen are completely NORMAL. Peripheral smear shows abundant schistocytes.',
      'ADAMTS13 metalloprotease activity returns <5% with a positive anti-ADAMTS13 autoantibody inhibitor.',
    ],
    differentials: [
      {
        name: 'Thrombotic thrombocytopenic purpura (TTP)',
        whyOut: '',
        curve: [24, 48, 74, 92, 99],
      },
      {
        name: 'Disseminated intravascular coagulation (DIC)',
        whyOut: 'Also causes MAHA with schistocytes and thrombocytopenia, but consumes clotting factors — prolonging PT and aPTT, lowering fibrinogen, and raising D-dimer. Here PT/aPTT/fibrinogen are normal.',
        curve: [24, 20, 14, 4, 0],
      },
      {
        name: 'Shiga toxin-mediated HUS',
        whyOut: 'Classically affects children following bloody E. coli O157:H7 diarrhea, causes dominant renal failure without prominent fever/neurologic pentad, and has NORMAL ADAMTS13 activity.',
        curve: [20, 12, 6, 3, 1],
      },
      {
        name: 'Immune thrombocytopenic purpura (ITP)',
        whyOut: 'Causes isolated thrombocytopenia with normal Hb, no schistocytes, no fever, no renal injury, and no neurologic symptoms.',
        curve: [18, 12, 4, 1, 0],
      },
      {
        name: 'Evans syndrome',
        whyOut: 'Combines autoimmune hemolytic anemia (positive Coombs test, spherocytes) and ITP — not microangiopathic schistocytes with ADAMTS13 deficiency.',
        curve: [14, 8, 2, 0, 0],
      },
    ],
    answer: 0,
    mechanism: 'Autoantibodies inhibit ADAMTS13, the metalloprotease that cleaves ultra-large von Willebrand factor (vWF) multimers. Uncut vWF strands snare platelets inside arterioles and capillaries, forming platelet-rich microthrombi that consume platelets (petechiae), shear passing RBCs into schistocytes (MAHA), and cause brain/kidney ischemia — without consuming coagulation factors (normal PT/aPTT).',
    pearl: 'MAHA (schistocytes, ↑LDH, ↓haptoglobin) + thrombocytopenia + NORMAL PT/aPTT + neurologic signs/fever = TTP → start emergent therapeutic plasma exchange (do NOT delay for ADAMTS13 results; avoid platelet transfusion).',
  },
  {
    id: 'cd-endocarditis',
    system: 'Infectious Disease',
    concept: 'Infective endocarditis',
    title: 'High Fever, Cavitary Nodules, and a Murmur',
    clues: [
      'A 31-year-old man presents to the emergency department with 4 days of high fevers, shaking chills, and pleuritic shortness of breath.',
      'He reports active intravenous heroin use, most recently injecting 5 days ago using non-sterile tap water.',
      'Temp 39.4°C, HR 116/min, BP 102/64 mmHg, SpO2 93% on room air. Needle track marks line his left antecubital fossa. Auscultation reveals a 3/6 holosystolic murmur at the left lower sternal border that gets louder with inspiration.',
      'WBC 18,400/µL (88% neutrophils). Chest X-ray demonstrates multiple bilateral peripheral nodular infiltrates, several with central cavitation.',
      'Three separate blood culture sets grow methicillin-resistant Staphylococcus aureus (MRSA), and transesophageal echocardiography reveals a 1.6 cm mobile vegetation on the tricuspid valve.',
    ],
    differentials: [
      {
        name: 'Right-sided infective endocarditis',
        whyOut: '',
        curve: [22, 58, 86, 94, 99],
      },
      {
        name: 'Community-acquired pneumonia',
        whyOut: 'Typically presents with focal lobar consolidation and productive cough, not a holosystolic murmur intensifying on inspiration (tricuspid regurgitation) and multiple bilateral cavitary septic emboli.',
        curve: [24, 14, 5, 2, 0],
      },
      {
        name: 'Pulmonary tuberculosis',
        whyOut: 'Evolves subacutely over weeks to months with upper-lobe cavitations, night sweats, and weight loss — not acute 4-day septic bacteremia with tricuspid valve vegetations.',
        curve: [20, 10, 4, 2, 0],
      },
      {
        name: 'Granulomatosis with polyangiitis',
        whyOut: 'Can produce bilateral cavitary pulmonary nodules, but also causes chronic sinusitis/saddle-nose deformity, pauci-immune crescentic GN, and c-ANCA (PR3) positivity with negative blood cultures.',
        curve: [18, 10, 3, 2, 0],
      },
      {
        name: 'Acute rheumatic fever',
        whyOut: 'Follows group A strep pharyngitis by 2–4 weeks, affects the mitral valve most commonly, and yields sterile blood cultures.',
        curve: [16, 8, 2, 0, 1],
      },
    ],
    answer: 0,
    mechanism: 'Direct venous inoculation introduces virulent skin flora (S. aureus) to the right heart, where it adheres even to previously normal tricuspid leaflets, forming friable fibrin-platelet vegetations. Leaflet destruction causes tricuspid regurgitation (holosystolic LLSB murmur louder on inspiration via Carvallo sign as right-sided venous return rises), while dislodged fragments shower the lungs as cavitary septic emboli.',
    pearl: 'IV drug use + fever + holosystolic LLSB murmur louder on inspiration + bilateral cavitary lung nodules = S. aureus tricuspid infective endocarditis → empiric IV vancomycin immediately after blood cultures.',
  },
  {
    id: 'cd-gca',
    system: 'Rheumatology',
    concept: 'Vasculitides',
    title: 'Temporal Headache, Jaw Pain, and Vision Scare',
    clues: [
      'A 72-year-old woman comes to clinic for 3 weeks of a new, throbbing right-sided headache and aching pain in her jaw whenever she chews tough food.',
      'For the past 2 months she has also had severe morning stiffness and aching in both shoulders and hips. Yesterday she experienced a 5-minute episode of painless curtain-like vision loss in her right eye.',
      'Temp 37.8°C, BP 134/78 mmHg. The right temporal artery is thickened, cord-like, tender to palpation, and has a diminished pulse. Proximal muscle strength is 5/5 despite shoulder pain.',
      'Labs: ESR 104 mm/h, CRP 82 mg/L, Hb 10.6 g/dL (normocytic anemia of chronic disease), and normal serum creatine kinase (CK 64 U/L).',
      'Right temporal artery biopsy reveals segmental granulomatous panarteritis with CD4+ T cells, macrophages, multinucleated giant cells, and fragmentation of the internal elastic lamina.',
    ],
    differentials: [
      {
        name: 'Giant cell (temporal) arteritis',
        whyOut: '',
        curve: [30, 68, 88, 95, 99],
      },
      {
        name: 'Trigeminal neuralgia',
        whyOut: 'Causes brief (<2 min) electric-shock facial pain along CN V2/V3 triggered by light touch, with normal ESR/CRP, no jaw claudication, and no vision loss.',
        curve: [20, 10, 4, 1, 0],
      },
      {
        name: 'Takayasu arteritis',
        whyOut: 'Histologically similar large-vessel granulomatous vasculitis, but classically affects women <40 years old ("pulseless disease" of the aortic arch) rather than elderly women with temporal/ophthalmic involvement.',
        curve: [18, 8, 4, 2, 1],
      },
      {
        name: 'Polyarteritis nodosa',
        whyOut: 'A medium-vessel necrotizing vasculitis (often HBV-associated) causing transmural fibrinoid necrosis, renal/mesenteric microaneurysms, and mononeuritis multiplex — sparing the temporal artery and lacking granulomas.',
        curve: [16, 8, 2, 1, 0],
      },
      {
        name: 'Cluster headache',
        whyOut: 'Produces excruciating periorbital pain with ipsilateral lacrimation/rhinorrhea/Horner syndrome in younger men — not elderly ESR >100 with jaw claudication and PMR.',
        curve: [16, 6, 2, 1, 0],
      },
    ],
    answer: 0,
    mechanism: 'Granulomatous inflammation of large/medium branches of the carotid artery (especially temporal and ophthalmic arteries) causes intimal hyperplasia and luminal narrowing, producing ischemia with chewing (jaw claudication) and anterior ischemic optic neuropathy (irreversible blindness). Because lesions are segmental ("skip lesions"), start high-dose IV/oral corticosteroids IMMEDIATELY before awaiting biopsy.',
    pearl: 'Age >50 + temporal headache + jaw claudication + PMR + ESR >100 = giant cell arteritis → give high-dose glucocorticoids IMMEDIATELY to prevent irreversible blindness (do NOT wait for biopsy).',
  },
];

const SYSTEMS_LIST = ['All', ...Array.from(new Set(DETECTIVE_CASES.map((c) => c.system)))];

/** Pure efficiency score calculation based on stage solved and wrong locks. */
export function scoreEfficiency(stageNum, wrongCount = 0) {
  const base = STAGE_META[Math.max(0, Math.min(4, stageNum - 1))]?.pts ?? 35;
  return Math.max(10, base - wrongCount * 15);
}

/** Validates an AI-generated 5-clue Clinical Detective case. Pure & unit-testable. */
export function validateDetectiveCase(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const s = (v, max = 500) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const clues = (Array.isArray(obj.clues) ? obj.clues : []).map((c) => s(c, 500)).filter(Boolean);
  if (clues.length !== 5) return null;
  const diffs = (Array.isArray(obj.differentials) ? obj.differentials : [])
    .map((d) => {
      if (typeof d === 'string') return { name: s(d, 100), whyOut: '', curve: [20, 20, 20, 20, 20] };
      const rawCurve = Array.isArray(d?.curve) && d.curve.length === 5 ? d.curve.map((n) => Math.max(0, Math.min(99, Math.round(Number(n) || 0)))) : null;
      return { name: s(d?.name, 100), whyOut: s(d?.why_out ?? d?.whyOut, 320), curve: rawCurve };
    })
    .filter((d) => d.name)
    .slice(0, 5);
  const answer = Math.round(Number(obj.answer));
  if (diffs.length < 4 || !Number.isInteger(answer) || answer < 0 || answer >= diffs.length) return null;
  if (new Set(diffs.map((d) => d.name.toLowerCase())).size !== diffs.length) return null;
  // Ensure every differential has a realistic 5-point Bayesian likelihood curve if omitted
  diffs.forEach((d, idx) => {
    if (!d.curve) {
      d.curve = idx === answer ? [24, 50, 76, 92, 99] : [20, 14, 7, 3, 0];
    }
    if (idx !== answer && !d.whyOut) {
      d.whyOut = 'Less consistent with the full constellation of exam, laboratory, and confirmatory findings.';
    }
  });
  const mechanism = s(obj.mechanism, 900);
  const pearl = s(obj.pearl, 320);
  if (!mechanism) return null;
  return {
    id: `cd-ai-${Date.now().toString(36)}`,
    system: s(obj.system, 60) || 'General Medicine',
    concept: s(obj.concept, 80) || diffs[answer].name,
    title: s(obj.title, 120) || 'Custom Clinical Case',
    clues,
    differentials: diffs,
    answer,
    mechanism,
    pearl: pearl || `${diffs[answer].name}: integrate history, exam, and confirmatory findings.`,
    aiGenerated: true,
  };
}

let cd = {
  filter: 'All',
  caseIndex: 0,
  customCase: null,
  stage: 1, // 1..5 clues revealed
  order: null, // shuffled display indices into activeCase().differentials
  orderCaseId: null,
  crossed: new Set(), // learner-marked manual strikethroughs
  wrongPicks: new Map(), // diffIdx -> reason
  selected: -1, // currently highlighted differential to lock in
  outcome: null, // null | { solved: boolean, stage: number, score: number, rank: string }
  savedCard: false,
  aiOpen: false,
  aiLoading: false,
  aiTopic: '',
  stats: null, // { solved, attempted, totalClues, totalScore, streak, completedIds: [] }
};

function ensureDiffOrder(c) {
  const n = c.differentials.length;
  if (cd.orderCaseId === c.id && Array.isArray(cd.order) && cd.order.length === n) return cd.order;
  const arr = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  cd.order = arr;
  cd.orderCaseId = c.id;
  return arr;
}

function filteredCases() {
  return cd.filter === 'All' ? DETECTIVE_CASES : DETECTIVE_CASES.filter((c) => c.system === cd.filter);
}

function activeCase() {
  if (cd.customCase) return cd.customCase;
  const list = filteredCases();
  if (!list.length) return DETECTIVE_CASES[0];
  return list[((cd.caseIndex % list.length) + list.length) % list.length];
}

function resetCaseState() {
  cd.stage = 1;
  cd.order = null;
  cd.orderCaseId = null;
  cd.crossed = new Set();
  cd.wrongPicks = new Map();
  cd.selected = -1;
  cd.outcome = null;
  cd.savedCard = false;
}

async function loadStats() {
  if (cd.stats) return cd.stats;
  const saved = await db.get('meta', STATS_KEY).catch(() => null);
  cd.stats = saved?.value || { solved: 0, attempted: 0, totalClues: 0, totalScore: 0, streak: 0, completedIds: [] };
  return cd.stats;
}

async function saveStats() {
  if (!cd.stats) return;
  await db.put('meta', { id: STATS_KEY, value: cd.stats }).catch(() => {});
}

async function generateAiCase(host, topic) {
  if (cd.aiLoading) return;
  if (state.settings?.answerMode === 'offline') {
    toast('You are in Save credits (offline) mode. Switch back to AI tutor in Settings to generate AI cases.', 'warning', 4500);
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    toast('You are offline. Reconnect to generate a custom AI case, or enjoy the 14 offline cases!', 'warning', 4000);
    return;
  }
  cd.aiLoading = true;
  cd.aiTopic = topic;
  paint(host);
  try {
    const prompt = `Create ONE high-yield USMLE Clinical Detective case${topic ? ` focused on: ${topic}` : ' on a classic high-yield internal medicine or neurology diagnosis'}.
Output ONLY a single valid JSON object (no markdown fences, no commentary) with this exact shape:
{
  "system": "Cardiology | Pulmonology | Nephrology | Endocrinology | Neurology | Gastroenterology | Hematology & Oncology | Infectious Disease | Rheumatology",
  "concept": "Core medical concept name",
  "title": "Short intriguing neutral case title without giving away the diagnosis",
  "clues": [
    "Stage 1 (Chief Complaint & Demographics): 1-2 sentences, broad enough that all 5 differentials remain plausible",
    "Stage 2 (Focused History): 1-2 sentences narrowing the differential",
    "Stage 3 (Vitals & Physical Exam): realistic vitals + key exam findings",
    "Stage 4 (Initial Labs / Imaging): initial diagnostic workup",
    "Stage 5 (Decisive Finding): pathognomonic or confirmatory finding that seals the diagnosis"
  ],
  "differentials": [
    {"name": "Diagnosis A", "why_out": "1 sentence explaining why ruled out (empty string for the true diagnosis)", "curve": [24, 48, 76, 92, 99]},
    {"name": "Diagnosis B", "why_out": "1 sentence explaining why ruled out", "curve": [20, 16, 10, 4, 0]},
    {"name": "Diagnosis C", "why_out": "1 sentence explaining why ruled out", "curve": [20, 14, 7, 2, 0]},
    {"name": "Diagnosis D", "why_out": "1 sentence explaining why ruled out", "curve": [18, 12, 4, 1, 1]},
    {"name": "Diagnosis E", "why_out": "1 sentence explaining why ruled out", "curve": [18, 10, 3, 1, 0]}
  ],
  "answer": 0,
  "mechanism": "3-4 sentences explaining the first-principles pathophysiology linking the clues to the decisive finding.",
  "pearl": "One punchy USMLE exam takeaway sentence."
}
Rules: Medically accurate, randomize which index (0-4) is "answer", ensure every distractor is clinically realistic, and ensure the 5 curves sum roughly to 100 at each stage.`;

    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(state.settings.accessCode ? { 'x-access-code': state.settings.accessCode } : {}),
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: prompt }],
        controls: {
          mode: 'standard',
          depth: 'concise',
          knowledgeMode: 'general',
          exam: state.settings.exam || 'step1',
          webMode: 'off',
        },
      }),
    });
    if (!res.ok) {
      let msg = `AI request failed (${res.status}).`;
      try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
      throw new Error(msg);
    }
    const raw = await res.text();
    const parsed = parseJsonObject(raw);
    const validated = validateDetectiveCase(parsed);
    if (!validated) {
      throw new Error('Could not build a complete AI case (connect an AI provider in Settings, or try again).');
    }
    cd.customCase = validated;
    cd.aiOpen = false;
    resetCaseState();
    toast(`Fresh AI case ready: ${validated.title}`, 'success', 2500);
  } catch (err) {
    toast(err.message || 'Could not generate AI case right now.', 'warning', 4500);
  }
  cd.aiLoading = false;
  paint(host);
}

async function finishCase(c, solved) {
  const wrongCount = cd.wrongPicks.size;
  const score = solved ? scoreEfficiency(cd.stage, wrongCount) : 0;
  const rank = solved ? STAGE_META[cd.stage - 1].rank : 'Case Reviewed';
  cd.outcome = { solved, stage: cd.stage, score, rank };

  const stats = await loadStats();
  stats.attempted += 1;
  if (solved) {
    stats.solved += 1;
    stats.totalClues += cd.stage;
    stats.totalScore += score;
    stats.streak += 1;
    if (!c.aiGenerated && !stats.completedIds.includes(c.id)) stats.completedIds.push(c.id);
    buzz(cd.stage <= 2 ? 'streak' : 'ok');
    if (cd.stage <= 2) confetti({ pieces: 80, ms: 1800 });
  } else {
    stats.streak = 0;
    buzz('bad');
  }
  await saveStats();
  recordEvidence(c.concept, { kind: 'question', correct: solved, confidence: solved && cd.stage <= 3 ? 'sure' : 'unsure' }, c.system).catch(() => {});
}

async function savePearlCard(c) {
  const q = `Clinical Detective (${c.system}): What diagnosis explains ${c.clues[4]}`;
  const a = `${c.differentials[c.answer].name}. ${c.pearl}`;
  const existing = (await db.all('flashcards').catch(() => [])).some((x) => String(x.q || '').trim().toLowerCase() === q.trim().toLowerCase());
  if (existing) {
    cd.savedCard = true;
    toast('Already saved in your flashcards.', 'info', 2200);
    return;
  }
  const now = Date.now();
  const node = resolveConcept(c.concept, c.system);
  const card = {
    id: uid('card'),
    q,
    a,
    type: 'Clinical Detective',
    topic: node?.name || c.concept,
    conceptId: node?.id || null,
    source: 'detective',
    chatId: null,
    ...classifyCard({ q, a, topic: node?.name || c.concept, type: 'Clinical Detective' }, node),
    createdAt: now,
    due: now,
    state: 'new',
    reps: 0,
    lapses: 0,
    successes: 0,
    failures: 0,
  };
  await db.put('flashcards', card);
  await updateDueBadge().catch(() => {});
  cd.savedCard = true;
  toast('Saved to your flashcards!', 'success', 2200);
}

function pickNextCase() {
  cd.customCase = null;
  const list = filteredCases();
  const done = new Set(cd.stats?.completedIds || []);
  const nextUnsolved = list.findIndex((x, i) => i > cd.caseIndex && !done.has(x.id));
  if (nextUnsolved >= 0) {
    cd.caseIndex = nextUnsolved;
  } else {
    const anyUnsolved = list.findIndex((x) => !done.has(x.id) && x.id !== list[cd.caseIndex]?.id);
    cd.caseIndex = anyUnsolved >= 0 ? anyUnsolved : (cd.caseIndex + 1) % list.length;
  }
  resetCaseState();
}

function paint(host) {
  const c = activeCase();
  const list = filteredCases();
  const stats = cd.stats || { solved: 0, attempted: 0, totalClues: 0, totalScore: 0, streak: 0, completedIds: [] };
  const solvedCount = stats.completedIds.length;
  const avgClues = stats.solved ? (stats.totalClues / stats.solved).toFixed(1) : '—';
  const currentPts = scoreEfficiency(cd.stage, cd.wrongPicks.size);
  const activeDiffs = c.differentials.length - cd.crossed.size - cd.wrongPicks.size;
  const finished = Boolean(cd.outcome);
  const visibleClues = finished ? 5 : cd.stage;

  host.innerHTML = `
    <div class="cd-shell">
      <div class="cd-top">
        <div>
          <div class="cd-eyebrow"><i class="bi bi-search-heart me-1"></i>Clinical Detective · Clue-by-Clue Bayesian Reasoning</div>
          <p class="small text-body-secondary mb-0">Uncover clues one stage at a time. Eliminate look-alikes and lock in your diagnosis early for a higher Diagnostic Efficiency Score.</p>
        </div>
        <div class="cd-stats-pills">
          <span class="cd-pill" title="Offline cases solved"><i class="bi bi-check2-circle"></i> ${solvedCount}/${DETECTIVE_CASES.length}</span>
          <span class="cd-pill" title="Average clues needed to solve"><i class="bi bi-bullseye"></i> Avg ${avgClues} clues</span>
          ${stats.streak ? `<span class="cd-pill cd-pill-hot"><i class="bi bi-fire"></i> ${stats.streak} streak</span>` : ''}
        </div>
      </div>

      <div class="cd-bar">
        <div class="cd-filters" role="group" aria-label="Filter cases by system">
          ${SYSTEMS_LIST.map((sys) => `<button type="button" class="cd-chip ${!cd.customCase && cd.filter === sys ? 'on' : ''}" data-cd-sys="${escapeHtml(sys)}">${escapeHtml(sys)}</button>`).join('')}
        </div>
        <div class="cd-bar-actions">
          <button type="button" class="btn btn-sm btn-outline-primary" id="cdToggleAi"><i class="bi bi-stars me-1"></i>New AI Case</button>
          <button type="button" class="btn btn-sm btn-light" id="cdNextTop"><i class="bi bi-shuffle me-1"></i>Next Case</button>
        </div>
      </div>

      ${cd.aiOpen ? `
        <div class="cd-ai-panel">
          <div class="small fw-semibold mb-1"><i class="bi bi-stars me-1"></i>Generate a custom 5-clue AI detective case</div>
          <div class="sim-ask-row">
            <input type="text" class="form-control form-control-sm" id="cdAiInput" maxlength="140" placeholder="Optional topic (e.g. Renal tubular acidosis, Kawasaki disease, DKA…)" value="${escapeHtml(cd.aiTopic)}" ${cd.aiLoading ? 'disabled' : ''}>
            <button type="button" class="btn btn-sm btn-primary text-nowrap" id="cdAiGo" ${cd.aiLoading ? 'disabled' : ''}>${cd.aiLoading ? '<span class="spinner-border spinner-border-sm me-1"></span>Writing…' : 'Generate'}</button>
            <button type="button" class="btn btn-sm btn-light" id="cdAiCancel" ${cd.aiLoading ? 'disabled' : ''}>Cancel</button>
          </div>
        </div>` : ''}

      <article class="q-card cd-case-card">
        <div class="cd-case-head">
          <div>
            <span class="cd-sys-badge">${escapeHtml(c.system)}</span>
            ${c.aiGenerated ? '<span class="cd-ai-badge"><i class="bi bi-stars"></i> AI Case</span>' : `<span class="small text-body-secondary ms-1">Case ${list.indexOf(c) + 1} of ${list.length} · Offline</span>`}
            <h3 class="h5 mt-1 mb-0">${escapeHtml(c.title)}</h3>
          </div>
          <div class="cd-eff-box ${finished ? (cd.outcome.solved ? 'ok' : 'bad') : ''}">
            <small>${finished ? 'Efficiency Score' : 'Potential Score'}</small>
            <b>${finished ? cd.outcome.score : currentPts} pts</b>
            <span>${finished ? escapeHtml(cd.outcome.rank) : `Stage ${cd.stage}/5`}</span>
          </div>
        </div>

        <div class="cd-stepper" role="list" aria-label="Investigation stages">
          ${STAGE_META.map((st) => {
            const stateCls = st.num < visibleClues ? 'done' : st.num === visibleClues ? 'now' : 'locked';
            return `<div class="cd-step ${stateCls}" role="listitem">
              <span class="cd-step-dot">${st.num < visibleClues ? '<i class="bi bi-check"></i>' : st.num}</span>
              <span class="cd-step-lbl">${escapeHtml(st.label.split('&')[0].trim())}</span>
              <small>${st.pts}p</small>
            </div>`;
          }).join('')}
        </div>

        <div class="cd-grid">
          <div class="cd-clues">
            <div class="cd-subhead"><span><i class="bi bi-folder2-open me-1"></i>Clinical Evidence File (${visibleClues}/5 Clues)</span></div>
            ${c.clues.slice(0, visibleClues).map((txt, idx) => {
              const meta = STAGE_META[idx];
              const isNew = !finished && idx === cd.stage - 1;
              return `<section class="cd-clue ${isNew ? 'cd-clue-new' : ''} ${idx === 4 ? 'cd-clue-decisive' : ''}">
                <div class="cd-clue-tag"><i class="bi ${meta.icon}"></i><span>Stage ${meta.num} · ${escapeHtml(meta.label)}</span></div>
                <p class="mb-0">${escapeHtml(txt)}</p>
              </section>`;
            }).join('')}

            ${!finished ? `
              <div class="cd-clue-actions">
                ${cd.stage < 5
                  ? `<button type="button" class="btn btn-outline-primary" id="cdMoreClue"><i class="bi bi-plus-circle me-1"></i>Request Clue ${cd.stage + 1}: ${escapeHtml(STAGE_META[cd.stage].label)}</button>`
                  : `<span class="small text-body-secondary"><i class="bi bi-bullseye me-1"></i>All 5 clues revealed — lock in your final diagnosis!</span>`}
                <button type="button" class="btn btn-sm btn-link text-body-secondary" id="cdGiveUp">Reveal answer</button>
              </div>` : ''}
          </div>

          <aside class="cd-tracker">
            <div class="cd-subhead">
              <span><i class="bi bi-funnel me-1"></i>Differential Tracker</span>
              <small class="text-body-secondary">${finished ? 'Bayesian probability shift' : `${Math.max(0, activeDiffs)} active`}</small>
            </div>
            <div class="cd-diff-list">
              ${ensureDiffOrder(c).map((idx, dispPos) => {
                const d = c.differentials[idx];
                const isWrong = cd.wrongPicks.has(idx);
                const isCrossed = cd.crossed.has(idx);
                const isSelected = cd.selected === idx;
                const isAnswer = finished && idx === c.answer;
                const pct = finished ? (d.curve?.[4] ?? (idx === c.answer ? 99 : 1)) : null;
                return `<div class="cd-diff ${isSelected && !finished ? 'selected' : ''} ${isWrong ? 'wrong' : ''} ${isCrossed && !finished ? 'crossed' : ''} ${isAnswer ? 'correct' : ''}" data-cd-diff="${idx}">
                  <div class="cd-diff-row">
                    <button type="button" class="cd-diff-pick" data-cd-pick="${idx}" ${finished || isWrong ? 'disabled' : ''}>
                      <span class="cd-diff-letter">${String.fromCharCode(65 + dispPos)}</span>
                      <span class="cd-diff-name">${escapeHtml(d.name)}</span>
                    </button>
                    ${!finished && !isWrong
                      ? `<button type="button" class="cd-strike-btn ${isCrossed ? 'on' : ''}" data-cd-strike="${idx}" title="${isCrossed ? 'Restore differential' : 'Cross out differential'}" aria-label="${isCrossed ? 'Restore' : 'Cross out'} ${escapeHtml(d.name)}"><i class="bi ${isCrossed ? 'bi-arrow-counterclockwise' : 'bi-slash-circle'}"></i></button>`
                      : isAnswer
                        ? '<span class="cd-badge-ok"><i class="bi bi-check-circle-fill"></i> Diagnosis</span>'
                        : isWrong
                          ? '<span class="cd-badge-bad"><i class="bi bi-x-circle-fill"></i> Ruled out</span>'
                          : ''}
                  </div>
                  ${isWrong ? `<div class="cd-wrong-note">${escapeHtml(cd.wrongPicks.get(idx))}</div>` : ''}
                  ${finished && d.curve ? `
                    <div class="cd-bayes" aria-label="Bayesian likelihood progression across 5 clues">
                      <div class="cd-bayes-bars">${d.curve.map((v, si) => `<span class="cd-bayes-bar ${idx === c.answer ? 'ok' : ''}" style="height:${Math.max(8, Math.round(v * 0.32))}px" title="Stage ${si + 1}: ${v}%"></span>`).join('')}</div>
                      <span class="cd-bayes-pct">${pct}%</span>
                    </div>` : ''}
                </div>`;
              }).join('')}
            </div>

            ${!finished ? `
              <div class="cd-lock-box">
                <button type="button" class="btn btn-primary w-100" id="cdLockBtn" ${cd.selected < 0 ? 'disabled' : ''}>
                  <i class="bi bi-lock-fill me-1"></i>${cd.selected >= 0 ? `Lock in: ${escapeHtml(c.differentials[cd.selected].name)}` : 'Select a diagnosis to lock in'}
                </button>
                <div class="small text-body-secondary mt-1 text-center">Use <i class="bi bi-slash-circle"></i> to rule out look-alikes · Wrong lock = −15 pts</div>
              </div>` : ''}
          </aside>
        </div>

        ${finished ? `
          <div class="cd-debrief">
            <div class="verdict ${cd.outcome.solved ? 'ok' : 'bad'} mt-3 mb-3">
              <i class="bi ${cd.outcome.solved ? 'bi-trophy-fill' : 'bi-info-circle-fill'}"></i>
              <div>
                <b>${cd.outcome.solved ? `Solved at Stage ${cd.outcome.stage}/5 — ${cd.outcome.score} pts (${escapeHtml(cd.outcome.rank)})` : `Diagnosis: ${escapeHtml(c.differentials[c.answer].name)}`}</b>
                <div class="small">${cd.outcome.solved ? `You nailed <b>${escapeHtml(c.differentials[c.answer].name)}</b>${cd.wrongPicks.size ? ` with ${cd.wrongPicks.size} wrong lock${cd.wrongPicks.size === 1 ? '' : 's'}` : ' cleanly'}.` : 'Review the decisive pivot and runner-up rule-outs below.'}</div>
              </div>
            </div>

            <div class="cd-breakdown">
              <div class="cd-teach-card">
                <div class="cd-teach-h"><i class="bi bi-diagram-3 me-1"></i>First-Principles Mechanism</div>
                <p class="mb-2">${escapeHtml(c.mechanism)}</p>
                <div class="cd-pearl"><i class="bi bi-lightbulb-fill me-1"></i><b>Exam Anchor:</b> ${escapeHtml(c.pearl)}</div>
              </div>

              <div class="cd-ruleouts">
                <div class="cd-teach-h"><i class="bi bi-shield-x me-1"></i>Why Each Runner-Up Is Ruled Out</div>
                <ul>
                  ${c.differentials.map((d, idx) => idx === c.answer ? '' : `<li><b>${escapeHtml(d.name)}:</b> ${escapeHtml(d.whyOut)}</li>`).join('')}
                </ul>
              </div>
            </div>

            <div class="d-flex flex-wrap gap-2 mt-3">
              <button type="button" class="btn btn-primary btn-sm" id="cdNextDone"><i class="bi bi-arrow-right-circle me-1"></i>Next Detective Case</button>
              <button type="button" class="btn btn-outline-primary btn-sm" id="cdTeachBtn"><i class="bi bi-mortarboard me-1"></i>Teach me this mechanism</button>
              <button type="button" class="btn btn-outline-secondary btn-sm" id="cdSaveCardBtn" ${cd.savedCard ? 'disabled' : ''}><i class="bi ${cd.savedCard ? 'bi-check2' : 'bi-stack'} me-1"></i>${cd.savedCard ? 'Saved to flashcards' : 'Save pearl as flashcard'}</button>
            </div>
          </div>` : ''}
      </article>
    </div>`;

  // Wire system filter chips
  $$('[data-cd-sys]', host).forEach((btn) =>
    btn.addEventListener('click', () => {
      cd.filter = btn.dataset.cdSys;
      cd.customCase = null;
      cd.caseIndex = 0;
      resetCaseState();
      paint(host);
    })
  );

  $('#cdToggleAi', host)?.addEventListener('click', () => {
    cd.aiOpen = !cd.aiOpen;
    paint(host);
    if (cd.aiOpen) $('#cdAiInput', host)?.focus();
  });

  $('#cdAiCancel', host)?.addEventListener('click', () => {
    cd.aiOpen = false;
    paint(host);
  });

  const runAi = () => generateAiCase(host, ($('#cdAiInput', host)?.value || '').trim());
  $('#cdAiGo', host)?.addEventListener('click', runAi);
  $('#cdAiInput', host)?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runAi();
    }
  });

  $('#cdNextTop', host)?.addEventListener('click', () => {
    pickNextCase();
    paint(host);
  });

  $('#cdNextDone', host)?.addEventListener('click', () => {
    pickNextCase();
    paint(host);
  });

  $('#cdMoreClue', host)?.addEventListener('click', () => {
    if (cd.stage < 5) {
      cd.stage += 1;
      paint(host);
      host.querySelector('.cd-clue-new')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });

  $('#cdGiveUp', host)?.addEventListener('click', async () => {
    await finishCase(c, false);
    paint(host);
  });

  $$('[data-cd-pick]', host).forEach((btn) =>
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.cdPick);
      if (cd.wrongPicks.has(idx) || finished) return;
      cd.crossed.delete(idx);
      cd.selected = cd.selected === idx ? -1 : idx;
      paint(host);
    })
  );

  $$('[data-cd-strike]', host).forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.cdStrike);
      if (cd.crossed.has(idx)) {
        cd.crossed.delete(idx);
      } else {
        cd.crossed.add(idx);
        if (cd.selected === idx) cd.selected = -1;
      }
      paint(host);
    })
  );

  $('#cdLockBtn', host)?.addEventListener('click', async () => {
    if (cd.selected < 0 || finished) return;
    const pick = cd.selected;
    if (pick === c.answer) {
      await finishCase(c, true);
      paint(host);
      return;
    }
    const d = c.differentials[pick];
    cd.wrongPicks.set(pick, d.whyOut || 'Does not fit all clinical clues.');
    cd.selected = -1;
    buzz('bad');
    if (cd.wrongPicks.size >= 2 || cd.stage >= 5) {
      await finishCase(c, false);
    } else {
      toast(`Not ${d.name} (−15 pts). Request another clue or refine your differential!`, 'warning', 3200);
    }
    paint(host);
  });

  $('#cdTeachBtn', host)?.addEventListener('click', () => {
    const dx = c.differentials[c.answer].name;
    const runners = c.differentials.filter((_, i) => i !== c.answer).map((d) => d.name).join(', ');
    composeAndSend(
      `Teach me ${dx} from first principles: trace the pathophysiology behind its decisive clinical findings, explain how to distinguish it from ${runners}, and highlight the top USMLE exam traps.`
    );
  });

  $('#cdSaveCardBtn', host)?.addEventListener('click', async () => {
    await savePearlCard(c);
    paint(host);
  });
}

export async function renderClueDetective(host) {
  await loadStats();
  paint(host);
}
