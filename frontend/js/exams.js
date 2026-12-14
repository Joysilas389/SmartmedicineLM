/* Target exams (mirrors ai/teacher/modules.js EXAMS). */
import { state } from './state.js';

export const EXAMS = {
  step1: { label: 'USMLE Step 1', short: 'Step 1', mode: 'usmle', hint: 'Mechanisms and basic science applied to disease' },
  step2ck: { label: 'USMLE Step 2 CK', short: 'Step 2 CK', mode: 'usmle', hint: 'Diagnosis, next best step and management' },
  step3: { label: 'USMLE Step 3', short: 'Step 3', mode: 'usmle', hint: 'Management over time, prevention, ethics and biostatistics' },
  cre: { label: 'CRE · MDC Ghana (200 MCQs)', short: 'CRE (MDC)', mode: 'cre', hint: 'Ghana MDC Common Registration Exam: Internal Medicine, Surgery, Obs & Gynae, Paediatrics & Community Health' },
};

export const EXAM_MODES = [
  {
    id: 'usmle',
    defaultExam: 'step1',
    name: 'USMLE Mode',
    badge: 'Live · Full Suite',
    region: 'International · US Licensing',
    subtitle: 'Step 1 · Step 2 CK · Step 3',
    description: 'Comprehensive basic-science mechanisms, clinical decision-making, inpatient CCS simulations, ECG & Visual Labs, and active-recall study tools.',
    pillars: ['Step 1 Basic Science', 'Step 2 CK Clinical', 'Step 3 CCS & Outpatient'],
    ready: true,
    cta: 'Enter USMLE Mode',
  },
  {
    id: 'cre',
    defaultExam: 'cre',
    name: 'CRE Mode',
    badge: 'Live · New 200-MCQ Format',
    region: 'Ghana · Medical & Dental Council (MDC)',
    subtitle: 'Common Registration Exam (200 MCQs)',
    description: 'Built for medical graduates after Final Part 1 & Part 2 preparing for the inaugural 200-MCQ CRE — powered by the 5-pillar MDC++ curriculum and the exact same first-principles & active-learning engine.',
    pillars: ['Internal Medicine', 'Surgery', 'Obs & Gynae', 'Paediatrics', 'Community Health'],
    ready: true,
    cta: 'Enter CRE Mode',
  },
  {
    id: 'primaries',
    defaultExam: null,
    name: 'PRIMARIES Mode',
    badge: 'Under Construction',
    region: 'Ghana & West Africa · GCPS / WACP / WACS',
    subtitle: 'College Fellowship Primaries',
    description: 'Applied basic sciences & postgraduate fellowship primaries for the Ghana College and West African Colleges of Physicians & Surgeons. Database currently being curated.',
    pillars: ['GCPS Primaries', 'WACP / WACS', 'Applied Basic Sciences'],
    ready: false,
    cta: 'Under construction · Coming soon',
  },
];

export const examKey = (e) => (EXAMS[e] ? e : 'step1');
export const currentExam = () => examKey(state.settings.exam);
export const examShort = (e = currentExam()) => EXAMS[examKey(e)].short;
export const examLabel = (e = currentExam()) => EXAMS[examKey(e)].label;

export const EXAM_TRACK_LABELS = {
  all: 'All exams',
  usmle: 'USMLE',
  cre: 'CRE · MDC',
  primaries: 'Primaries',
};

/** Maps an exam key (step1/step2ck/step3/cre/primaries) to its top-level exam track. */
export function examTrackOf(exam = currentExam()) {
  const k = String(exam || '').toLowerCase();
  if (k === 'cre') return 'cre';
  if (k === 'primaries') return 'primaries';
  return 'usmle';
}

const USMLE_DOC_RE = /\b(usmle|first\s*aid|fa\s*cpr|fa\s*step|mehlman|uworld|nbme|pathoma|sketchy|boards\s*&?\s*beyond|bnb|amboss|kaplan|step\s*[123]|comlex)\b/i;
const CRE_DOC_RE = /\b(cre|mdc\+*|ghana|stg|standard\s+treatment\s+guidelines|korle|komfo|obs\s*&?\s*gynae|paediatrics|community\s+health|house\s*officer)\b/i;
const PRIMARIES_DOC_RE = /\b(primaries|wacs|wacp|gcps|west\s+africa\s+college)\b/i;

/** Infers or returns a document's exam track ('usmle' | 'cre' | 'primaries' | 'all'). */
export function docExamTrack(doc) {
  if (doc?.examTrack && EXAM_TRACK_LABELS[doc.examTrack]) return doc.examTrack;
  const hay = `${doc?.title || ''} ${doc?.fileName || ''}`;
  if (CRE_DOC_RE.test(hay)) return 'cre';
  if (PRIMARIES_DOC_RE.test(hay)) return 'primaries';
  if (USMLE_DOC_RE.test(hay)) return 'usmle';
  return 'all';
}

/** Filters library documents to those matching the active exam track (plus shared 'all' textbooks). */
export function docsForExam(docs = [], exam = currentExam()) {
  const active = examTrackOf(exam);
  return (Array.isArray(docs) ? docs : []).filter((d) => {
    const t = docExamTrack(d);
    return t === 'all' || t === active;
  });
}
