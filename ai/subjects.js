/*
 * USMLE subjects, grouped the way major question banks (UWorld and others) list them.
 * Step 1 is organised by basic-science subject; Step 2 CK and Step 3 by clinical discipline.
 * Used for flashcard decks and to focus generated questions. Kept identical to
 * frontend/js/subjects.js (a test checks they match).
 */
export const USMLE_SUBJECTS = [
  'Anatomy',
  'Behavioral science',
  'Biochemistry',
  'Biostatistics',
  'Embryology',
  'Genetics',
  'Histology',
  'Immunology',
  'Microbiology',
  'Pathology',
  'Pathophysiology',
  'Pharmacology',
  'Physiology',
];

/** Step 2 CK and Step 3 share the same clinical disciplines. */
export const CLINICAL_SUBJECTS = ['Medicine', 'Obstetrics & Gynecology', 'Pediatrics', 'Psychiatry', 'Surgery'];

/** Ghana MDC Common Registration Exam (CRE — 200 MCQs) spans 5 core clinical pillars (MDC++). */
export const CRE_SUBJECTS = ['Internal Medicine', 'Surgery', 'Obstetrics & Gynecology', 'Pediatrics', 'Community Health'];

export const SUBJECTS_BY_EXAM = { step1: USMLE_SUBJECTS, step2ck: CLINICAL_SUBJECTS, step3: CLINICAL_SUBJECTS, cre: CRE_SUBJECTS };

/** The subject list for an exam key (Step 1 when unknown). */
export const subjectsFor = (exam) => SUBJECTS_BY_EXAM[exam] || USMLE_SUBJECTS;

/** Every subject any exam uses (for reading back saved questions). */
export const ALL_SUBJECTS = [
  ...USMLE_SUBJECTS,
  ...CLINICAL_SUBJECTS.filter((s) => !USMLE_SUBJECTS.includes(s)),
  ...CRE_SUBJECTS.filter((s) => !USMLE_SUBJECTS.includes(s) && !CLINICAL_SUBJECTS.includes(s)),
];
