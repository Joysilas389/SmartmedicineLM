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
    description: 'Comprehensive basic-science mechanisms, clinical decision-making, inpatient CCS simulations, ECG & Visual Labs, and Synapse Method recall.',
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
    description: 'Built for medical graduates after Final Part 1 & Part 2 preparing for the inaugural 200-MCQ CRE — powered by the 5-pillar MDC++ curriculum and the exact same first-principles & Synapse engine.',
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
