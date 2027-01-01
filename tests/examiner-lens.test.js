import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { buildQuestionRequest } from '../ai/tasks/questions.js';
import { normalizeQuestion } from '../frontend/js/question-parse.js';

const ROOT = path.resolve(import.meta.dirname, '..');

test('controller injects [!EXAMINER] lens across vignette, case, compare, standard, learn, tutorQuick, and booklet modes', () => {
  const sampleVignette =
    'A 55-year-old man with B-cell acute lymphoblastic leukemia receives CD19-directed CAR T-cell therapy. Which of the following is the most likely long-term complication?\nA. Autoimmune endocrinopathy\nB. Graft-versus-host disease\nC. Hypogammaglobulinemia\nD. Myelofibrosis\nE. Prolonged myelosuppression';

  for (const [label, body] of [
    ['vignette', { messages: [{ role: 'user', content: sampleVignette }], controls: { mode: 'auto' } }],
    ['tutorQuick', { messages: [{ role: 'user', content: sampleVignette }], controls: { mode: 'auto', tutorQuick: true } }],
    ['case', { messages: [{ role: 'user', content: 'Give me a clinical case on nephritic syndrome' }], controls: { mode: 'case' } }],
    ['compare', { messages: [{ role: 'user', content: 'Compare nephritic vs nephrotic syndrome' }], controls: { mode: 'compare' } }],
    ['standard', { messages: [{ role: 'user', content: 'Explain nephrotic syndrome pathophysiology' }], controls: { mode: 'standard' } }],
    ['learn', { messages: [{ role: 'user', content: 'Teach me CAR T-cell therapy from scratch' }], controls: { mode: 'learn' } }],
    ['booklet', { messages: [{ role: 'user', content: sampleVignette }], controls: { mode: 'booklet' } }],
  ]) {
    const req = buildTeachingRequest(body);
    assert.ok(req.system.includes('[!EXAMINER]'), `${label} mode should include [!EXAMINER] callout guidance`);
    assert.match(req.system, /micro-details/i, `${label} mode should require micro-details to keep in mind at all times`);
  }
});

test('buildQuestionRequest includes examiner_lens schema and normalizeQuestion parses it cleanly with backwards compatibility', () => {
  const qReq = buildQuestionRequest({ topics: [{ name: 'CAR T-cell therapy', system: 'Immunology' }], count: 1, exam: 'step1' });
  assert.ok(qReq.system.includes('"examiner_lens"'));
  assert.ok(qReq.system.includes('"contrast_or_similarity"'));
  assert.ok(qReq.system.includes('"must_keep_in_mind"'));

  const base = {
    concept: 'CD19 CAR T-cell therapy',
    system: 'Immunology',
    subject: 'Immunology',
    difficulty: 'medium',
    stem: 'A 14-year-old boy with relapsed B-cell acute lymphoblastic leukemia is treated with autologous CD19-directed CAR T-cell therapy. Which long-term complication is most likely?',
    options: [
      { text: 'Hypogammaglobulinemia', correct: true, explanation: 'CD19 is expressed on both malignant and normal B cells.' },
      { text: 'Graft-versus-host disease', correct: false, explanation: 'Autologous T cells do not attack host MHC.', would_be_right_if: 'allogeneic donor T cells were infused', trap: 'differential_confusion' },
      { text: 'Myelofibrosis', correct: false, explanation: 'Not caused by B-cell depletion.', would_be_right_if: 'JAK2 V617F megakaryocyte proliferation were present', trap: 'knowledge_gap' },
      { text: 'Autoimmune endocrinopathy', correct: false, explanation: 'Classic for checkpoint inhibitors (anti-PD-1/CTLA-4).', would_be_right_if: 'nivolumab or ipilimumab were given', trap: 'distractor_trap' },
      { text: 'Prolonged myelosuppression', correct: false, explanation: 'Hematopoietic stem cells lack CD19.', would_be_right_if: 'an alkylating agent were given', trap: 'mechanism_gap' },
    ],
    examiner_lens: {
      testing: 'On-target, off-tumor toxicity of CD19-directed CAR T-cell therapy',
      contrast_or_similarity: 'Similarity: both malignant B-ALL blasts and normal mature B cells express CD19 (unlike stem cells or T cells); Contrast: autologous CAR-T causes B-cell aplasia/hypogammaglobulinemia, whereas allogeneic HSCT causes GVHD.',
      must_keep_in_mind: [
        'CD19 is present on normal and malignant B cells (absent on hematopoietic stem cells)',
        'Autologous CAR-T does NOT cause GVHD; watch for cytokine release syndrome (IL-6 → tocilizumab)',
        'Treat persistent hypogammaglobulinemia with IVIG replacement',
      ],
    },
  };

  const parsed = normalizeQuestion(base, { rand: () => 0.5 });
  assert.ok(parsed);
  assert.ok(parsed.examinerLens);
  assert.equal(parsed.examinerLens.testing, base.examiner_lens.testing);
  assert.equal(parsed.examinerLens.contrastOrSimilarity, base.examiner_lens.contrast_or_similarity);
  assert.equal(parsed.examinerLens.mustKeepInMind.length, 3);

  // Legacy question without examiner_lens stays valid
  const { examiner_lens, ...legacy } = base;
  const parsedLegacy = normalizeQuestion(legacy, { rand: () => 0.5 });
  assert.ok(parsedLegacy);
  assert.equal(parsedLegacy.examinerLens, null);
});

test('render.js, questions.js, and app.css wire EXAMINER callout with light and dark theme styles', () => {
  const renderJs = fs.readFileSync(path.join(ROOT, 'frontend/js/render.js'), 'utf8');
  const questionsJs = fs.readFileSync(path.join(ROOT, 'frontend/js/questions.js'), 'utf8');
  const appCss = fs.readFileSync(path.join(ROOT, 'frontend/css/app.css'), 'utf8');

  assert.match(renderJs, /EXAMINER:\s*\{\s*cls:\s*'examiner'/);
  assert.ok(questionsJs.includes('callout-examiner'));
  assert.ok(questionsJs.includes('What the examiner is testing'));
  assert.ok(appCss.includes('.callout-examiner'));
  assert.ok(appCss.includes('[data-bs-theme="dark"] .callout-examiner'));
});
