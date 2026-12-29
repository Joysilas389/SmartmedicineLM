import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectIntent, isPastedVignette, buildTeachingRequest } from '../ai/teacher/controller.js';
import { buildQuestionRequest } from '../ai/tasks/questions.js';
import { parseClues, markStem, parseQuestions } from '../frontend/js/question-parse.js';

const VIGNETTE =
  'A 64-year-old woman develops abdominal pain and profuse watery diarrhea after recent clindamycin use. Stool toxin assay is positive. What is the cause?';

test('a pasted vignette gets the annotated case breakdown', () => {
  assert.equal(detectIntent(VIGNETTE), 'vignette');
  assert.equal(detectIntent(`${VIGNETTE}\nA. Clostridioides difficile\nB. Salmonella\nC. Shigella`), 'vignette');
  // Not vignettes: a request for a case, a short question, a plain topic.
  assert.notEqual(detectIntent('Give me a case vignette about a 64-year-old woman with diarrhea after clindamycin, what is the cause?'), 'vignette');
  assert.notEqual(detectIntent('What causes pseudomembranous colitis?'), 'vignette');
  assert.equal(isPastedVignette('teach me c difficile from first principles please'), false);
});

test('the breakdown prompt has every booklet section and a generous budget', () => {
  const r = buildTeachingRequest({ messages: [{ role: 'user', content: VIGNETTE }], controls: {} });
  assert.equal(r.mode, 'vignette');
  for (const part of ['CASE BREAKDOWN', 'Annotated vignette', '[!MARGIN]', '[!ANSWER]', 'First-principles mechanism', '[!SYNTHESIS]', 'Why not the other options', '[!DIFFERENTIATION]', 'Therapy and pharmacologic rationale', '"recall"', 'ACCURACY FACTS'])
    assert.ok(r.system.includes(part), part);
  assert.ok(r.maxTokens >= 4500);
  // No flashcards block in a case breakdown (the recall check takes its place).
  assert.doesNotMatch(r.system, /ALWAYS end the answer with a fenced block with the language "flashcards"/);
});

test('lessons use the handwritten synthesis and highlighter conventions', () => {
  const r = buildTeachingRequest({ messages: [{ role: 'user', content: 'Teach me nephrotic syndrome from zero' }], controls: { depth: 'deep' } });
  assert.match(r.system, /> \[!SYNTHESIS\] callout/);
  assert.match(r.system, /==g:clue==/);
  const quick = buildTeachingRequest({ messages: [{ role: 'user', content: 'What is the normal pH?' }], controls: {} });
  assert.doesNotMatch(quick.system, /Annotated-notebook callouts/); // short answers stay lean
});

test('questions ask for decoded clues, synthesis, contrasts, therapy and recall', () => {
  const r = buildQuestionRequest({ topics: [{ name: 'C. difficile' }], count: 2 });
  for (const f of ['"means"', '"weight"', '"synthesis"', '"contrasts"', '"therapy"', '"recall"', 'word for word']) assert.ok(r.system.includes(f), f);
  assert.equal(r.maxTokens, 1500 + 2 * 3400);
});

test('clues parse from objects or old strings and highlight safely in the stem', () => {
  const stem = 'A 64-year-old woman has watery diarrhea after recent clindamycin use. <Stool toxin> assay is positive.';
  const clues = parseClues(
    [
      { text: 'recent clindamycin use', means: 'wipes out colonic flora', weight: 'decisive' },
      'watery diarrhea → toxin-mediated secretion',
      { text: 'not in the stem', means: 'x', weight: 'bogus' },
    ],
    stem,
  );
  assert.equal(clues.length, 3);
  assert.deepEqual(clues[1], { text: 'watery diarrhea', means: 'toxin-mediated secretion', weight: 'key', found: true });
  assert.equal(clues[2].weight, 'key');
  assert.equal(clues[2].found, false);
  const html = markStem(stem, clues);
  assert.match(html, /<mark class="qclue hl-green">recent clindamycin use<\/mark>/);
  assert.match(html, /<mark class="qclue hl-yellow">watery diarrhea<\/mark>/);
  assert.match(html, /&lt;Stool toxin&gt;/); // the rest of the stem is escaped
  assert.doesNotMatch(html, /<Stool/);
  // Overlapping clues never nest.
  assert.equal((markStem('fever and rash', [{ text: 'fever and', weight: 'key' }, { text: 'and rash', weight: 'key' }]).match(/<mark/g) || []).length, 1);
});

test('a parsed question keeps synthesis, contrasts, therapy and recall', () => {
  const raw = JSON.stringify({
    questions: [
      {
        concept: 'C. difficile',
        stem: VIGNETTE,
        options: [
          { text: 'Clostridioides difficile', correct: true, explanation: 'Toxin B.' },
          { text: 'Salmonella enteritidis', correct: false, explanation: 'x', would_be_right_if: 'eggs' },
          { text: 'Shigella sonnei', correct: false, explanation: 'x' },
          { text: 'Vibrio cholerae', correct: false, explanation: 'x' },
          { text: 'Giardia lamblia', correct: false, explanation: 'x' },
        ],
        clues: [{ text: 'recent clindamycin use', means: 'kills protective flora', weight: 'decisive' }],
        mechanism: 'antibiotic → flora loss → spores germinate → toxins',
        synthesis: 'Clindamycin + watery diarrhea = C. difficile! Remember: oral vancomycin.',
        contrasts: [{ versus: 'Salmonella', difference: 'invasive, from poultry or eggs' }],
        therapy: 'Oral vancomycin stays in the gut lumen.',
        recall: [
          { q: 'Why oral vancomycin?', a: 'Not absorbed.' },
          { q: 'How does toxin B act?', a: 'Actin depolymerisation.' },
          { q: 'What happens if alcohol gel is used?', a: 'Spores survive.' },
        ],
      },
    ],
  });
  const [q] = parseQuestions(raw);
  assert.ok(q);
  assert.equal(q.clues[0].weight, 'decisive');
  assert.match(q.synthesis, /= C\. difficile!/);
  assert.equal(q.contrasts.length, 1);
  assert.match(q.therapy, /vancomycin/);
  assert.equal(q.recall.length, 3);
});

test('non-age USMLE basic-science/research MCQs (spaced or glued options) trigger annotated vignette mode', () => {
  const spaced =
    'Highlight clues and distractions as well. Pharmacology researchers develop a novel immunotherapy to treat malignancies. In this therapy, T lymphocytes are harvested from patients with a malignancy and genetically modified to express a chimeric antigen receptor targeting CD19. Use of this treatment is most likely to have which of the following potential complications?\nA. Autoimmune endocrinopathy\nB. Graft versus host disease\nC. Hypogammaglobulinemia\nD. Myelofibrosis\nE. Prolonged myelosuppression';
  const glued =
    'Pharmacology researchers develop a novel immunotherapy to treat malignancies. In this therapy, T lymphocytes are harvested from patients and modified to express a chimeric antigen receptor targeting CD19. Use of this treatment is most likely to have which of the following potential complications? AAutoimmune endocrinopathyBGraft versus host diseaseCHypogammaglobulinemiaDMyelofibrosisEProlonged myelosuppression Submit answers QID15048';
  assert.equal(isPastedVignette(spaced), true);
  assert.equal(detectIntent(spaced), 'vignette');
  assert.equal(isPastedVignette(glued), true);
  assert.equal(detectIntent(glued), 'vignette');
});

test('cleanSearchStem strips Qbank UI boilerplate, splits glued options, and isolates stem from distractors', async () => {
  const { cleanSearchStem } = await import('../frontend/js/retrieval.js');
  const raw =
    'Highlight clues and distractions as well. Pharmacology researchers modify a chimeric antigen receptor to recognize CD19. Which complication is most likely? AAutoimmune endocrinopathyBGraft versus host diseaseCHypogammaglobulinemiaDMyelofibrosisEProlonged myelosuppression Submit answers Select all that apply. QID15048SubjectImmunology';
  const { full, stem } = cleanSearchStem(raw);
  assert.ok(!full.includes('QID15048'), 'QID boilerplate should be stripped');
  assert.ok(!full.includes('Submit answers'), 'Submit answers boilerplate should be stripped');
  assert.ok(!full.toLowerCase().includes('highlight clues'), 'leading prompt prefix should be stripped');
  assert.ok(full.includes('Hypogammaglobulinemia'), 'glued option should be separated cleanly');
  assert.ok(stem.includes('CD19') && stem.includes('chimeric antigen receptor'), 'stem must keep core medical clues');
  assert.ok(!stem.includes('Myelofibrosis'), 'wrong MCQ distractors should stay out of coverage stem');
});

