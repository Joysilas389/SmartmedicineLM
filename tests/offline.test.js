import { test } from 'node:test';
import assert from 'node:assert/strict';
import { termsOf, sentences, bestSentences, lessonParagraphs, buildOfflineAnswer } from '../frontend/js/offline-answer.js';
import { errorFromBody, isCreditError } from '../ai/providers/base.js';

const RCOG = 'Women with a breech presentation at term should be offered external cephalic version (ECV) unless there is an absolute contraindication. They should be advised on the risks and benefits of ECV and the implications for mode of delivery. Women should be informed that planned caesarean section leads to a small reduction in perinatal mortality compared with planned vaginal breech delivery. The role of pelvimetry is unclear.';

test('credit exhaustion is recognised for each provider, and is not confused with rate limiting', () => {
  const a = errorFromBody(400, JSON.stringify({ error: { message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } }), 'Anthropic');
  assert.equal(a.code, 'NO_CREDIT');
  assert.equal(a.status, 402);
  assert.equal(errorFromBody(429, JSON.stringify({ error: { message: 'You exceeded your current quota', code: 'insufficient_quota' } }), 'OpenAI').code, 'NO_CREDIT');
  assert.equal(errorFromBody(429, JSON.stringify({ error: { message: 'Rate limited' } }), 'Anthropic').code, undefined);
  assert.ok(!isCreditError(500, 'Internal server error'));
});

test('sentence selection finds the relevant lines of a guideline and keeps their order', () => {
  assert.deepEqual(termsOf('Explain the RCOG guidelines on breech presentation and ECV in detail'), ['rcog', 'breech', 'presentation', 'ecv']);
  const split = sentences('Use a tocolytic, e.g. terbutaline, before attempting version. Then 0.25 mg is given subcutaneously before the procedure.');
  assert.equal(split.length, 2, 'does not split on "e.g." or decimals');
  assert.match(split[0], /e\.g\. terbutaline/);
  assert.match(split[1], /0\.25 mg/);
  const best = bestSentences(RCOG, termsOf('When should ECV be offered for breech presentation?'), 2);
  assert.match(best[0], /offered external cephalic version/);
  assert.ok(RCOG.indexOf(best[0]) < RCOG.indexOf(best[1] || best[0]), 'original order kept');
});

test('earlier lessons are cleaned of diagrams and markup before being quoted', () => {
  const md = '## ECV\n\n> [!MEMORY]\n> **ECV** turns the baby head-down before labour, offered at term unless contraindicated.\n\n```mermaid\nflowchart TD\nA-->B\n```\n\n| a | b |\n|---|---|';
  const paras = lessonParagraphs(md);
  assert.equal(paras.length, 1);
  assert.match(paras[0], /^ECV turns the baby head-down/);
});

test('an offline answer cites documents, quotes past lessons and the map, and never invents', () => {
  const out = buildOfflineAnswer({
    question: 'When should ECV be offered for breech presentation?',
    reason: 'Your AI credit has run out.',
    passages: [{ tag: 'S1', docName: 'RCOG breech', page: 4, text: RCOG }, { tag: 'S2', docName: 'Other', page: 1, text: 'Nothing relevant about kidneys at all here, just renal tubules.' }],
    lessons: [{ chatId: 'c1', title: 'Breech — From zero', text: '## Breech\n\nECV for a breech presentation is offered from 37 weeks and succeeds in about half of women.' }],
    concept: { name: 'Antepartum haemorrhage', system: 'Obstetrics & Gynecology', prereqs: ['Physiology of pregnancy'], relations: [{ type: 'treated_by', target: 'Delivery' }], mastery: 0.4 },
    cards: [{ q: 'Why offer ECV?', a: 'It reduces caesarean birth.' }],
  });
  assert.match(out.markdown, /Offline answer\.\*\* Your AI credit has run out/);
  assert.match(out.markdown, /offered external cephalic version.*\[S1\]/);
  assert.deepEqual(out.usedTags, ['S1'], 'irrelevant passages are left out');
  assert.match(out.markdown, /from your lesson \[Breech — From zero\]\(#\/chat\/c1\)/);
  assert.match(out.markdown, /Understand first:\*\* Physiology of pregnancy/);
  assert.match(out.markdown, /Why offer ECV\?/);
  assert.equal(out.empty, false);
  const none = buildOfflineAnswer({ question: 'Explain quantum chromodynamics', reason: 'Offline.', passages: [], lessons: [], concept: null, cards: [] });
  assert.equal(none.empty, true);
  assert.match(none.markdown, /Nothing in your library/);
});

test('from a real guideline, recommendations win over methodology, references and footers', async () => {
  const { selectAcross, termsOf } = await import('../frontend/js/offline-answer.js');
  const passages = [
    { tag: 'S1', page: 7, text: 'This guideline was developed using standard methodology for developing RCOG Green-top Guidelines. Search terms included breech, breech presentation and breech delivery. The search was limited to studies on humans and papers in the English language.' },
    { tag: 'S2', page: 2, text: 'Women with a breech presentation at term should be offered external cephalic version (ECV) unless there is an absolute contraindication. Women who have a breech presentation at term following an unsuccessful or declined offer of ECV should be counselled on the risks and benefits of planned vaginal breech delivery versus planned caesarean section.' },
    { tag: 'S3', page: 23, text: '14. Goffinet F, Carayol M, Foidart JM, et al. PREMODA Study Group. Is planned vaginal delivery for breech presentation at term still an option? Am J Obstet Gynecol 2006;194:1002–11.' },
    { tag: 'S4', page: 3, text: 'Women should be informed that a higher risk planned vaginal breech birth is expected where there are independent indications for caesarean section, for example a footling presentation or high estimated fetal weight. Downloaded from https://obgyn.onlinelibrary.wiley.com by EBMG ACCESS.' },
  ];
  const groups = selectAcross(passages, termsOf("Explain to me the RCOG guidelines of breech presentation and it's management in detail"));
  const text = groups.map((g) => g.sentences.join(' ')).join(' ');
  assert.deepEqual(groups.map((g) => g.tag), ['S2', 'S4'], 'only the recommendation passages, in page order');
  assert.match(text, /should be offered external cephalic version/);
  assert.doesNotMatch(text, /methodology|Search terms|Goffinet|Downloaded from/);
});
