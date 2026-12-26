import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  findPhrase,
  topSentences,
  computePdfRenderMetrics,
  isFirstAidDoc,
  preferredFirstAidDoc,
  isFirstAidContentPage,
  looksLikeExamQuestion,
  extractPastQAPairs,
  mapQAPairToDoc,
  extractResponseSummary,
  sanitizePdfText,
  wrapPdfLines,
  cleanSectionLabel,
  isDuplicateNoteText,
  extractLessonEntities,
  pageSentencesForAI,
  readBookTopicPick,
} from '../frontend/js/tested-notes.js';
import { buildBookPickRequest } from '../ai/tasks/tools.js';

test('findPhrase matches full First Aid sentences across PDF ligatures, Greek letters, soft hyphens, and arrows', () => {
  const pdfText =
    'IMMUNOLOGY — HYPERSENSITIVITY\n' +
    '• Type IV (delayed): T-cell mediated (CD4+ Th1 cells secrete IFN-γ → macrophage activation); ' +
    'e.g., PPD skin test, contact dermatitis, drug-in\u00ADduced morbilliform rash (1–3 weeks after carbamazepine).\n' +
    '• Deﬁciency of CD18 (LFA-1 integrin) → impaired leukocyte adhesion.';

  const phrase1 = 'Type IV (delayed): T-cell mediated (CD4+ Th1 cells secrete IFN-gamma -> macrophage activation); e.g., PPD skin test, contact dermatitis, drug-induced morbilliform rash (1-3 weeks after carbamazepine).';
  const hit1 = findPhrase(pdfText, phrase1);
  assert.ok(hit1, 'should match full First Aid sentence across Greek gamma, arrow, soft hyphen, and en-dash');
  const matched1 = pdfText.slice(hit1.start, hit1.end);
  assert.ok(matched1.startsWith('Type IV'), `expected start at Type IV, got: ${matched1.slice(0, 30)}`);
  assert.ok(matched1.includes('carbamazepine'), `expected full sentence through carbamazepine, got: ${matched1}`);

  const phrase2 = 'Deficiency of CD18 (LFA-1 integrin) -> impaired leukocyte adhesion.';
  const hit2 = findPhrase(pdfText, phrase2);
  assert.ok(hit2, 'should match across fi ligature and arrow');
  const matched2 = pdfText.slice(hit2.start, hit2.end);
  assert.ok(matched2.includes('Deﬁciency') && matched2.includes('adhesion'), `expected full ligature sentence, got: ${matched2}`);
});

test('findPhrase uses head-to-tail anchor span to highlight full sentence despite mid-sentence OCR/column noise', () => {
  const pdfText =
    'PHARMACOLOGY\n' +
    'Abatacept (CTLA4-Ig fusion protein) binds CD80/CD86 [FIG 4.2] on antigen-presenting cells and blocks CD28 costimulation to induce peripheral tolerance.\n' +
    'Next topic here.';
  const phrase = 'Abatacept (CTLA4-Ig fusion protein) binds CD80/CD86 on antigen-presenting cells and blocks CD28 costimulation to induce peripheral tolerance.';
  const hit = findPhrase(pdfText, phrase);
  assert.ok(hit, 'should bridge mid-sentence figure tag via head-to-tail anchor');
  const matched = pdfText.slice(hit.start, hit.end);
  assert.ok(matched.startsWith('Abatacept'), `should start at Abatacept, got: ${matched}`);
  assert.ok(matched.endsWith('peripheral tolerance') || matched.endsWith('peripheral tolerance.'), `should end at peripheral tolerance, got: ${matched}`);
});

test('topSentences splits First Aid bulleted facts cleanly without dropping key lines', () => {
  const page =
    'T-CELL ACTIVATION • Signal 1: TCR binds peptide-MHC II on APC • Signal 2: CD28 on T cell binds CD80/86 (B7) on APC → full activation and IL-2 production • CTLA-4 competes with CD28 to inhibit T cells';
  const picks = topSentences(page, ['CD28', 'CD80', 'costimulation', 'IL-2'], 3);
  assert.ok(picks.length >= 1);
  assert.match(picks[0], /CD28 on T cell binds CD80\/86/);
  assert.ok(!picks[0].includes('•'), 'leading bullet stripped cleanly');
});

test('computePdfRenderMetrics delivers Adobe/Foxit-grade supersampling on desktop & mobile within GPU pixel budget', () => {
  // Desktop 1x monitor (previously rendered blurry at 1x)
  const desktop1x = computePdfRenderMetrics({ baseWidth: 612, baseHeight: 792, availWidth: 820, zoom: 1, dpr: 1 });
  assert.ok(desktop1x.outputScale >= 2.25, `desktop 1x must supersample >= 2.25x, got ${desktop1x.outputScale}`);
  assert.equal(desktop1x.transform.length, 6);
  assert.ok(desktop1x.canvasWidth >= desktop1x.cssWidth * 2);

  // Mobile phone (narrow screen where First Aid scale < 1)
  const phone = computePdfRenderMetrics({ baseWidth: 612, baseHeight: 792, availWidth: 360, zoom: 1, dpr: 2 });
  assert.ok(phone.outputScale >= 2.75, `mobile narrow viewport must supersample >= 2.75x, got ${phone.outputScale}`);
  assert.ok(phone.canvasWidth >= 950, `mobile backing width should be crisp >= 950px, got ${phone.canvasWidth}`);

  // High zoom retina stays safely under 16M pixel mobile GPU limit
  const zoomed = computePdfRenderMetrics({ baseWidth: 612, baseHeight: 792, availWidth: 1000, zoom: 4, dpr: 3 });
  assert.ok(zoomed.canvasWidth * zoomed.canvasHeight <= 16_500_000, 'backing canvas pixels must stay within mobile GPU limit');
});

test('isFirstAidDoc and extractPastQAPairs identify First Aid 2027 and extract chronological Q&As cleanly', () => {
  assert.equal(isFirstAidDoc({ title: 'First Aid for the USMLE Step 1 2027' }), true);
  assert.equal(isFirstAidDoc({ title: 'Pathoma Notes' }), false);

  const msgs = [
    { id: 'u0', chatId: 'c1', role: 'user', text: 'hi', createdAt: 1 },
    { id: 'a0', chatId: 'c1', role: 'assistant', text: 'Hello!', createdAt: 2 },
    {
      id: 'u1',
      chatId: 'c1',
      role: 'user',
      text: 'A 24-year-old nurse receives a tuberculin PPD skin test and develops 20 mm induration after 48 hours. Which interaction drives this reaction?',
      createdAt: 10,
    },
    {
      id: 'a1',
      chatId: 'c1',
      role: 'assistant',
      conceptName: 'Type IV Hypersensitivity',
      text: '## Delayed-Type Hypersensitivity\n> [!ANSWER]\n> **D. CD28 on T lymphocytes with CD80 on epidermal dendritic cells** — signal 2 costimulation activates memory CD4+ T cells to secrete IFN-gamma and recruit macrophages over 48-72 hours.',
      createdAt: 20,
    },
  ];
  const pairs = extractPastQAPairs(msgs);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].msgId, 'a1');
  assert.equal(pairs[0].concept, 'Type IV Hypersensitivity');
  assert.match(pairs[0].answer, /CD28 on T lymphocytes/);
});

test('mapQAPairToDoc maps a past Q&A onto First Aid 2027 using local retrieval and picks the full bullet', async () => {
  const doc = { id: 'fa2027', title: 'First Aid for the USMLE Step 1 2027', status: 'ready', pageOffset: 24 };
  const pair = {
    chatId: 'c1',
    msgId: 'a1',
    stem: 'A 65-year-old woman with rheumatoid arthritis receives CTLA4-Ig (abatacept) blocking CD28-CD80/86 and has decreased IL-2 and CRP.',
    text: 'CTLA4-Ig induces peripheral tolerance via T-cell anergy.',
    concept: 'Peripheral tolerance',
    answer: 'D. Peripheral tolerance',
    conceptPages: [],
    at: 100,
  };
  const fakeSearch = async () => [
    {
      chunk: {
        docId: 'fa2027',
        page: 142,
        text: 'IMMUNE TOLERANCE • Central tolerance: negative selection in thymus • Peripheral tolerance: mature self-reactive T cells receive signal 1 without CD28-CD80/86 costimulation resulting in anergy (mechanism of abatacept CTLA4-Ig).',
      },
    },
  ];
  const res = await mapQAPairToDoc({ pair, doc, searchFn: fakeSearch });
  assert.ok(res);
  assert.equal(res.docId, 'fa2027');
  assert.equal(res.page, 142);
  assert.match(res.phrase, /Peripheral tolerance: mature self-reactive T cells/);
  assert.equal(res.test.answer, 'D. Peripheral tolerance');
});

test('mapQAPairToDoc adds not-in-First-Aid answers as topic-page addenda when AI returns null on a matching medical content page', async () => {
  const doc = { id: 'fa2027', title: 'First Aid for the USMLE Step 1 2027', status: 'ready', pageOffset: 24, pageCount: 865 };
  const pair = {
    chatId: 'c2',
    msgId: 'a2',
    stem: 'A 40-year-old man with severe asthma starts tezepelumab, a monoclonal antibody targeting thymic stromal lymphopoietin (TSLP).',
    text: '> [!BOTTOMLINE]\n> Tezepelumab blocks epithelial TSLP upstream of Th2/ILC2 activation, reducing exacerbations across both eosinophilic and non-eosinophilic severe asthma.',
    concept: 'Asthma biologics',
    answer: 'E. Thymic stromal lymphopoietin (TSLP) blockade in severe asthma',
    response: extractResponseSummary('> [!BOTTOMLINE]\n> Tezepelumab blocks epithelial TSLP upstream of Th2/ILC2 activation, reducing exacerbations across both eosinophilic and non-eosinophilic severe asthma.'),
    conceptPages: [],
    at: 200,
  };
  const fakeSearch = async () => [
    {
      chunk: {
        docId: 'fa2027',
        page: 690,
        section: 'Respiratory Pharmacology — Asthma',
        text: 'ASTHMA BIOLOGICS FOR SEVERE ASTHMA • Omalizumab (anti-IgE) • Mepolizumab (anti-IL-5) • Dupilumab (anti-IL-4Rα) used in severe asthma.',
      },
    },
  ];
  const res = await mapQAPairToDoc({
    pair,
    doc,
    searchFn: fakeSearch,
    verifyFn: async () => ({ page: null, sentence: null, why: 'TSLP not mentioned' }),
  });
  assert.ok(res);
  assert.equal(res.kind, 'addendum');
  assert.equal(res.page, 690);
  assert.equal(res.section, 'Respiratory Pharmacology — Asthma');
  assert.equal(res.phrase, '');
  assert.match(res.test.response, /Tezepelumab blocks epithelial TSLP/);
});

test('isFirstAidContentPage and extractPastQAPairs reject Contributors, Preface, Lab Values, offline dumps, and casual chat', () => {
  const fa = { id: 'fa27', title: 'First_Aid_for_the_USMLE_Step_1_2027,_37th_Edition_9781264970261', pageCount: 865, pageOffset: 0 };
  assert.equal(isFirstAidContentPage(fa, 2, 'Resident, Department of Emergency Medicine'), false);
  assert.equal(isFirstAidContentPage(fa, 12, 'Preface With the 37th edition of First Aid...'), false);
  assert.equal(isFirstAidContentPage(fa, 19, 'Selected USMLE Laboratory Values 60-78 g/L'), false);
  assert.equal(isFirstAidContentPage(fa, 142, 'IMMUNE TOLERANCE Peripheral tolerance via anergy'), true);

  assert.equal(looksLikeExamQuestion('I am so confused right now. CD8 cell is bage selected that we all agreed on.'), false);
  assert.equal(looksLikeExamQuestion('A 62-year-old woman is brought to the emergency department due to progressive weakness and dyspnea. Which of the following is the most likely diagnosis?'), true);

  const noisy = [
    { id: 'u1', chatId: 'c1', role: 'user', text: 'I am so confused right now. CD8 cell is bage selected that we alla agreed on. A badge is not a TCR', createdAt: 1 },
    { id: 'a1', chatId: 'c1', role: 'assistant', text: '## Common misconception vs what is actually true\n' + 'x'.repeat(220), createdAt: 2 },
    { id: 'u2', chatId: 'c1', role: 'user', text: 'A 68-year-old man comes to the emergency department with fever and cough. Which cytokine recruits neutrophils?', createdAt: 10 },
    { id: 'a2', chatId: 'c1', role: 'assistant', text: 'Offline answer. The AI service could not be reached.\n## What your documents say\n' + 'y'.repeat(250), createdAt: 11 },
  ];
  assert.equal(extractPastQAPairs(noisy).length, 0, 'must skip casual confusion banter and offline document dumps');
});

test('sanitizePdfText and wrapPdfLines produce WinAnsi-safe wrapped lines for annotated PDF export', () => {
  const clean = sanitizePdfText('IFN-γ → ↑ macrophage activation • ≥ 20 mm “induration” (deﬁcient)');
  assert.equal(clean, 'IFN-gamma -> up macrophage activation - >= 20 mm "induration" (deficient)');
  const lines = wrapPdfLines('This is a long USMLE margin explanation that should wrap neatly into multiple short lines inside the side panel.', 30, 3);
  assert.equal(lines.length, 3);
  assert.ok(lines.every((l) => l.length <= 30));
});

test('cleanSectionLabel strips raw First Aid running-header artifacts and isDuplicateNoteText suppresses duplicate answer boxes', () => {
  assert.equal(
    cleanSectionLabel('IMMUNOLOGY ` IMMUNOLOGY—CELLULAR COMPONENTSSECTION II98'),
    'IMMUNOLOGY — CELLULAR COMPONENTS'
  );
  assert.equal(
    cleanSectionLabel('IMMUNOLOGY — CELLULAR COMPONENTSSEC TION II98'),
    'IMMUNOLOGY — CELLULAR COMPONENTS'
  );
  assert.equal(
    isDuplicateNoteText(
      'B. Cytotoxic T cell activation by MHC class I molecules — TAP1 loads cytosolic peptides onto MHC class I',
      'B. Cytotoxic T cell activation by MHC class I molecules — TAP1 loads cytosolic peptides onto MHC class I in the endoplasmic reticulum.'
    ),
    true
  );
  assert.equal(isDuplicateNoteText('B. MHC class I', 'TAP1 transports peptides into the ER lumen.'), false);
});

test('conceptual AI mapping: entity extraction, synonym-safe sentences, topicPage addenda, and conceptual prompt', async () => {
  // 1. Canonical medical entities extracted from lesson even when vignette used roundabout wording
  const entities = extractLessonEntities('**Clinical pearl** **Rituximab** (anti-CD20) depletes B cells, while **Abatacept** blocks **CD80/CD86**.');
  assert.ok(entities.includes('Rituximab'));
  assert.ok(entities.includes('Abatacept'));
  assert.ok(!entities.includes('Clinical pearl'), 'meta headings must be excluded');

  // 2. pageSentencesForAI still surfaces substantive First Aid facts even with ZERO literal word overlap
  const faPage = 'Bare lymphocyte syndrome Type I: TAP mutation causes impaired MHC class I expression and decreased CD8+ T cells. Autosomal recessive immunodeficiency.';
  const sentences = pageSentencesForAI(faPage, ['cytotoxic', 'endoplasmic', 'reticulum'], 4);
  assert.ok(sentences.length >= 1, 'must surface First Aid sentences for AI conceptual reading even with 0 exact word matches');
  assert.match(sentences[0], /TAP mutation/);

  // 3. readBookTopicPick validates 0-based index and printed label
  const pages = [{ label: '690', sentences: ['Omalizumab binds IgE.'] }];
  assert.deepEqual(readBookTopicPick({ topicPage: 0, why: 'Same asthma biologics section' }, pages), { page: 0, why: 'Same asthma biologics section' });
  assert.deepEqual(readBookTopicPick({ topicPage: '690', why: 'Label match' }, pages), { page: 0, why: 'Label match' });
  assert.equal(readBookTopicPick({ topicPage: null }, pages), null);

  // 4. buildBookPickRequest explicitly instructs conceptual equivalence & topicPage while keeping maxTokens=160
  const req = buildBookPickRequest({
    stem: 'A 65-year-old woman receives CTLA4-Ig fusion protein for rheumatoid arthritis.',
    concept: 'Peripheral tolerance',
    answer: 'D. Peripheral tolerance',
    response: 'Abatacept blocks CD80/86 costimulation, driving mature autoreactive T cells into anergy.',
    pages: [{ label: '112', section: 'Immunology — Tolerance', sentences: ['Abatacept (CTLA4-Ig) blocks B7 on APCs to prevent T-cell activation.'] }],
  });
  assert.equal(req.maxTokens, 160);
  assert.match(req.system, /MEDICAL CONCEPT AND MECHANISM/i);
  assert.match(req.system, /topicPage/);
  assert.match(req.messages[0].content, /Key mechanism: Abatacept/);

  // 5. mapQAPairToDoc respects AI explicit rejection ({ page: null, topicPage: null })
  const doc = { id: 'fa27', title: 'First Aid 2027', status: 'ready', pageCount: 865, pageOffset: 24 };
  const rejected = await mapQAPairToDoc({
    pair: { chatId: 'c1', msgId: 'm1', stem: 'Unrelated clinical scenario with novel enzyme X.', text: 'Novel enzyme X explanation.', concept: 'Novel enzyme', answer: 'Novel enzyme', conceptPages: [], at: 1 },
    doc,
    searchFn: async () => [{ chunk: { docId: 'fa27', page: 200, text: 'Some unrelated First Aid biochemistry pathway with novel enzyme mention.' } }],
    verifyFn: async () => ({ page: null, sentence: null, topicPage: null, why: '' }),
  });
  assert.equal(rejected, null, 'must respect AI rejecting unrelated pages when both page and topicPage are null');
});

test('isFirstAidDoc and preferredFirstAidDoc match underscore First Aid 2027 titles and prefer 2027 over 2026', () => {
  const fa2027 = { id: 'd27', status: 'ready', title: 'First_Aid_for_the_USMLE_Step_1_2027,_37th_Edition_9781264970261' };
  const fa2026 = { id: 'd26', status: 'ready', title: 'USMLE First Aid Step 1 2026' };
  assert.equal(isFirstAidDoc(fa2027), true);
  assert.equal(isFirstAidDoc(fa2026), true);
  assert.equal(isFirstAidDoc({ title: 'Pathoma Notes' }), false);
  assert.equal(preferredFirstAidDoc([fa2026, fa2027])?.id, 'd27');
  const testedSrc = fs.readFileSync(new URL('../frontend/js/tested-notes.js', import.meta.url), 'utf8');
  assert.equal(/\bdb\.getAll\s*\(/.test(testedSrc), false, 'tested-notes.js must use db.all(), never db.getAll()');
});

test('viewer, highlights, library, chat, lazy-lib, index.html, and CSS wire addenda and book downloads', () => {
  const viewerSrc = fs.readFileSync(new URL('../frontend/js/viewer.js', import.meta.url), 'utf8');
  const hlSrc = fs.readFileSync(new URL('../frontend/js/highlights.js', import.meta.url), 'utf8');
  const chatSrc = fs.readFileSync(new URL('../frontend/js/chat.js', import.meta.url), 'utf8');
  const libSrc = fs.readFileSync(new URL('../frontend/js/library.js', import.meta.url), 'utf8');
  const lazySrc = fs.readFileSync(new URL('../frontend/js/lazy-lib.js', import.meta.url), 'utf8');
  const htmlSrc = fs.readFileSync(new URL('../frontend/index.html', import.meta.url), 'utf8');
  const cssSrc = fs.readFileSync(new URL('../frontend/css/app.css', import.meta.url), 'utf8');

  assert.match(viewerSrc, /computePdfRenderMetrics/);
  assert.match(viewerSrc, /transform:\s*m\.transform/);
  assert.match(viewerSrc, /intent:\s*'display'/);
  assert.match(viewerSrc, /tn-arrow/);
  assert.match(viewerSrc, /tn-mobile-jump/);
  assert.match(viewerSrc, /maybeAutoMapFirstAid/);
  assert.match(viewerSrc, /tn-mapped-bar/);
  assert.match(viewerSrc, /downloadDocumentFile/);
  assert.match(viewerSrc, /tn-add-badge/);
  assert.match(hlSrc, /hl-tested/);
  assert.match(hlSrc, /h\.kind === 'addendum'/);
  assert.match(chatSrc, /stem:\s*stem\.slice\(0,\s*1600\)/);
  assert.match(chatSrc, /isFirstAidDoc/);
  assert.match(chatSrc, /extractResponseSummary/);
  assert.match(libSrc, /backfillDocumentMappings/);
  assert.match(libSrc, /data-doc-act="map-qa"/);
  assert.match(libSrc, /data-doc-act="download-annotated"/);
  assert.match(libSrc, /data-doc-act="download-original"/);
  assert.match(lazySrc, /export async function loadPdfLib/);
  assert.match(htmlSrc, /id="viewerDownload"/);
  assert.match(cssSrc, /\.textLayer mark\.hl\.hl-tested/);
  assert.match(cssSrc, /\.tn-note\.is-addendum/);
  assert.match(cssSrc, /\.tn-mapped-bar/);
});
