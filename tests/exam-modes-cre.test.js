import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EXAM_MODES, EXAMS } from '../frontend/js/exams.js';
import { CRE_FOLDERS, CRE_BLUEPRINT, CRE_DRIVE_URL } from '../frontend/js/cre-curriculum.js';
import { CRE_SUBJECTS as AI_CRE_SUBJECTS, subjectsFor as aiSubjectsFor } from '../ai/subjects.js';
import { CRE_SUBJECTS as FE_CRE_SUBJECTS, subjectsFor as feSubjectsFor } from '../frontend/js/subjects.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { buildQuestionRequest } from '../ai/tasks/questions.js';

const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8');

test('EXAM_MODES exposes USMLE (live), CRE MDC Ghana (live), and PRIMARIES (under construction)', () => {
  assert.deepEqual(EXAM_MODES.map((m) => m.id), ['usmle', 'cre', 'primaries']);
  const usmle = EXAM_MODES.find((m) => m.id === 'usmle');
  const cre = EXAM_MODES.find((m) => m.id === 'cre');
  const primaries = EXAM_MODES.find((m) => m.id === 'primaries');

  assert.equal(usmle.ready, true);
  assert.equal(cre.ready, true);
  assert.equal(cre.defaultExam, 'cre');
  assert.equal(primaries.ready, false);
  assert.match(primaries.badge, /under construction/i);
  assert.ok(EXAMS.cre, 'EXAMS includes cre');
});

test('CRE_SUBJECTS and CRE_FOLDERS mirror the 5 MDC++ Drive folders (170 resources, 200 MCQs)', () => {
  assert.deepEqual(AI_CRE_SUBJECTS, FE_CRE_SUBJECTS);
  assert.deepEqual(aiSubjectsFor('cre'), feSubjectsFor('cre'));
  assert.equal(CRE_FOLDERS.length, 5);
  assert.deepEqual(
    CRE_FOLDERS.map((f) => f.driveFolder),
    ['internal medicine', 'surgery', 'obsgynae', 'pediatrics', 'comm. health'],
  );
  const total = CRE_FOLDERS.reduce((sum, f) => sum + f.resourceCount, 0);
  assert.equal(total, 170);
  assert.equal(CRE_BLUEPRINT.totalMcqs, 200);
  assert.match(CRE_DRIVE_URL, /11RmcwwOSc0cX3wN9Vp28XpfLvWvY8p52/);
});

test('AI teacher and Question Engine support CRE (MDC Ghana 200-MCQ) mode', () => {
  const teach = buildTeachingRequest({
    messages: [{ role: 'user', content: 'Teach me septic abortion management from absolute zero.' }],
    controls: { exam: 'cre', knowledgeMode: 'general' },
  });
  assert.equal(teach.exam, 'cre');
  assert.match(teach.systemStatic, /Common Registration Examination \(CRE/);
  assert.match(teach.systemStatic, /GAM/);
  assert.match(teach.systemStatic, /GCM/);

  const qReq = buildQuestionRequest({
    exam: 'cre',
    subject: 'Community Health',
    count: 3,
    topics: [{ name: 'Outbreak attack rate & typhoid prevention', system: 'Biostatistics, Ethics & Prevention' }],
  });
  assert.ok(!qReq.error, qReq.error);
  assert.match(qReq.system, /200 single-best-answer MCQs/i);
  assert.match(qReq.system, /Community Health/);
});

test('landing.js and learn.js wire all 3 modes cleanly with zero inline handlers', () => {
  const landing = read('frontend/js/landing.js');
  const learn = read('frontend/js/learn.js');
  assert.match(landing, /id="modes"/);
  assert.match(landing, /data-mode-exam/);
  assert.match(landing, /if \(a\.dataset\.modeExam\) saveSettings\(\{ exam: a\.dataset\.modeExam \}\)/);
  assert.match(learn, /CRE_FOLDERS/);
  assert.match(learn, /PRIMARIES · Under construction/);
  assert.ok(!/\bon(?:click|input)\s*=/i.test(read('frontend/js/cre-curriculum.js')));
  assert.ok(!/\bon(?:click|input)\s*=/i.test(learn));
});

test('docExamTrack and docsForExam keep USMLE sources (e.g. FA CPR Biochemistry, Mehlman) out of CRE retrieval', async () => {
  const { docExamTrack, docsForExam } = await import('../frontend/js/exams.js');
  const docs = [
    { id: 'd_fa', title: 'FA CPR Biochemistry', status: 'ready' },
    { id: 'd_mehlman', title: 'Mehlman Immunology PDF', status: 'ready' },
    { id: 'd_firstaid', title: 'First Aid for the USMLE Step 1', status: 'ready' },
    { id: 'd_mdc', title: 'MDC++ Obstetrics & Gynaecology Notes', status: 'ready' },
    { id: 'd_stg', title: 'Ghana Standard Treatment Guidelines', status: 'ready' },
    { id: 'd_harrison', title: 'Harrisons Principles of Internal Medicine', status: 'ready' },
  ];

  assert.equal(docExamTrack(docs[0]), 'usmle');
  assert.equal(docExamTrack(docs[1]), 'usmle');
  assert.equal(docExamTrack(docs[2]), 'usmle');
  assert.equal(docExamTrack(docs[3]), 'cre');
  assert.equal(docExamTrack(docs[4]), 'cre');
  assert.equal(docExamTrack(docs[5]), 'all');

  const creIds = docsForExam(docs, 'cre').map((d) => d.id);
  assert.deepEqual(creIds, ['d_mdc', 'd_stg', 'd_harrison'], 'CRE mode excludes USMLE-only books');

  const usmleIds = docsForExam(docs, 'step1').map((d) => d.id);
  assert.deepEqual(usmleIds, ['d_fa', 'd_mehlman', 'd_firstaid', 'd_harrison'], 'USMLE mode excludes CRE-only books');

  // Explicit override on a doc is respected
  assert.equal(docExamTrack({ title: 'FA CPR Biochemistry', examTrack: 'all' }), 'all');
});
