import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ERROR_DNA_ARCHETYPES,
  extractOpenMistakes,
  classifyAttemptDna,
  routePracticeLab,
  buildDiscriminatorCards,
  buildVisualRemediationPrompt,
  analyzeErrorDna,
  renderErrorDnaCard,
  wireErrorDnaCard,
} from '../frontend/js/error-dna.js';

const NOW = 1_760_000_000_000;

test('ERROR_DNA_ARCHETYPES exposes 4 frozen root-cause archetypes with complete metadata', () => {
  assert.ok(Object.isFrozen(ERROR_DNA_ARCHETYPES));
  assert.deepEqual(Object.keys(ERROR_DNA_ARCHETYPES), [
    'mechanism_gap',
    'lookalike_confusion',
    'data_misread',
    'premature_closure',
  ]);
  for (const [id, meta] of Object.entries(ERROR_DNA_ARCHETYPES)) {
    assert.ok(Object.isFrozen(meta));
    assert.equal(meta.id, id);
    assert.ok(meta.label && meta.icon && meta.tone && meta.summary && meta.prescription);
  }
});

test('extractOpenMistakes keeps only latest attempt per questionId when still wrong, sorted newest first', () => {
  const attempts = [
    { questionId: 'q1', correct: false, at: NOW - 5000 },
    { questionId: 'q1', correct: true, at: NOW - 1000 }, // fixed later -> excluded
    { questionId: 'q2', correct: false, at: NOW - 4000 },
    { questionId: 'q3', correct: true, at: NOW - 6000 },
    { questionId: 'q3', correct: false, at: NOW - 2000 }, // regressed -> included
    { questionId: 'q2', correct: false, at: NOW - 3000 }, // newer miss on q2
  ];
  const snapshot = JSON.stringify(attempts);
  const open = extractOpenMistakes(attempts);
  assert.equal(JSON.stringify(attempts), snapshot, 'must not mutate input array');
  assert.deepEqual(
    open.map((a) => [a.questionId, a.at]),
    [
      ['q3', NOW - 2000],
      ['q2', NOW - 3000],
    ],
  );
  assert.deepEqual(extractOpenMistakes([]), []);
  assert.deepEqual(extractOpenMistakes(null), []);
});

test('classifyAttemptDna prioritizes confirmed errorType over suggestedError and maps all 8 ERROR_TYPES', () => {
  // Confirmed errorType beats suggestedError and rushing/overconfidence heuristics
  assert.equal(
    classifyAttemptDna(
      {
        correct: false,
        errorType: 'mechanism_gap',
        suggestedError: 'differential_confusion',
        confidence: 'sure',
        seconds: 5,
      },
      null,
      { rushSeconds: 20 },
    ),
    'mechanism_gap',
  );

  // All 8 ERROR_TYPES
  assert.equal(classifyAttemptDna({ errorType: 'mechanism_gap' }), 'mechanism_gap');
  assert.equal(classifyAttemptDna({ errorType: 'differential_confusion' }), 'lookalike_confusion');
  assert.equal(classifyAttemptDna({ errorType: 'calculation_error' }), 'data_misread');
  assert.equal(classifyAttemptDna({ errorType: 'distractor_trap' }), 'premature_closure');
  assert.equal(classifyAttemptDna({ errorType: 'recognition_failure' }), 'premature_closure');
  assert.equal(classifyAttemptDna({ errorType: 'misread_clue', concept: 'Asthma step therapy' }), 'premature_closure');
  assert.equal(classifyAttemptDna({ errorType: 'misread_clue', concept: 'Inferior STEMI ECG' }), 'data_misread');
  assert.equal(classifyAttemptDna({ errorType: 'knowledge_gap', concept: 'Nephron physiology' }), 'mechanism_gap');
  assert.equal(classifyAttemptDna({ errorType: 'recall_failure', concept: 'Beta-lactam resistance' }), 'mechanism_gap');
  assert.equal(classifyAttemptDna({ errorType: 'knowledge_gap', concept: 'Head CT epidural hematoma' }), 'data_misread');

  // Auto suggestedError when confirmed errorType absent
  assert.equal(classifyAttemptDna({ suggestedError: 'differential_confusion' }), 'lookalike_confusion');
  assert.equal(classifyAttemptDna({ suggestedError: 'calculation_error' }), 'data_misread');

  // Unclassified fallback heuristics
  assert.equal(
    classifyAttemptDna({ correct: false, seconds: 8, concept: 'Generic topic' }, null, { rushSeconds: 18 }),
    'premature_closure',
  );
  assert.equal(
    classifyAttemptDna({ correct: false, confidence: 'sure', concept: 'Generic topic' }),
    'premature_closure',
  );
  assert.equal(
    classifyAttemptDna({ correct: false, concept: 'Winter formula anion gap calculation' }),
    'data_misread',
  );
  assert.equal(
    classifyAttemptDna({ correct: false, concept: 'CXR pneumothorax imaging' }),
    'data_misread',
  );
  assert.equal(
    classifyAttemptDna(
      { correct: false, chosen: 'A', concept: 'Antihypertensives' },
      {
        options: [
          { id: 'A', text: 'Propranolol', correct: false },
          { id: 'B', text: 'Metoprolol', correct: true },
        ],
      },
    ),
    'lookalike_confusion',
  );
  assert.equal(
    classifyAttemptDna({ correct: false, concept: 'RAAS feedback regulation', confidence: 'unsure' }),
    'mechanism_gap',
  );
});

test('routePracticeLab deep-links ECG, Diagnostics, Calc, all 8 Visual Lab scenes, Physio, Detective, and Blitz', () => {
  assert.equal(routePracticeLab({ concept: 'Mobitz type II AV block ECG' }).href, '#/practice?tab=ecg');
  assert.equal(routePracticeLab({ concept: 'Aortic stenosis systolic murmur' }).href, '#/practice?tab=diagnostics');
  assert.equal(routePracticeLab({ concept: 'Chest X-ray tension pneumothorax' }).href, '#/practice?tab=diagnostics');
  assert.equal(routePracticeLab({ concept: 'Head CT epidural hematoma' }).href, '#/practice?tab=diagnostics');
  assert.equal(routePracticeLab({ concept: 'Abdominal X-ray free air SBO' }).href, '#/practice?tab=diagnostics');
  assert.equal(routePracticeLab({ concept: 'Anion gap metabolic acidosis formula' }).href, '#/practice?tab=calc');
  assert.equal(routePracticeLab({ concept: 'Sensitivity and specificity NNT' }).href, '#/practice?tab=calc');

  // All 8 Visual Lab scenes
  assert.equal(routePracticeLab({ concept: 'Furosemide NKCC2 loop diuretic' }).href, '#/practice?tab=visuals&scene=nephron-diuretics');
  assert.equal(routePracticeLab({ concept: 'Thiazide NCC distal convoluted tubule' }).href, '#/practice?tab=visuals&scene=nephron-diuretics');
  assert.equal(routePracticeLab({ concept: 'Cardiac cycle Wiggers isovolumetric contraction' }).href, '#/practice?tab=visuals&scene=cardiac-cycle');
  assert.equal(routePracticeLab({ concept: 'LVEDP and S1 S2 valve closure' }).href, '#/practice?tab=visuals&scene=cardiac-cycle');
  assert.equal(routePracticeLab({ concept: 'Competitive binding radioimmunoassay' }).href, '#/practice?tab=visuals&scene=competitive-binding');
  assert.equal(routePracticeLab({ concept: 'Myasthenia gravis AChR pyridostigmine' }).href, '#/practice?tab=visuals&scene=myasthenia-gravis');
  assert.equal(routePracticeLab({ concept: 'Beta-lactam penicillin clavulanate PBP' }).href, '#/practice?tab=visuals&scene=beta-lactam');
  assert.equal(routePracticeLab({ concept: 'Cardiac tamponade pulsus paradoxus' }).href, '#/practice?tab=visuals&scene=cardiac-tamponade');
  assert.equal(routePracticeLab({ concept: 'Starling forces nephrotic interstitial edema' }).href, '#/practice?tab=visuals&scene=starling-perfusion');
  assert.equal(routePracticeLab({ concept: 'Digoxin Na/K-ATPase inhibition' }).href, '#/practice?tab=visuals&scene=ion-drug-cell');

  // Physiology, archetype defaults, and generic fallback
  assert.equal(routePracticeLab({ concept: 'Frank-Starling preload hemodynamics' }).href, '#/practice?tab=physio');
  assert.equal(routePracticeLab({ concept: 'General topic', archetype: 'premature_closure' }).href, '#/practice?tab=detective');
  assert.equal(routePracticeLab({ concept: 'General topic', archetype: 'lookalike_confusion' }).href, '#/practice?tab=blitz');
  assert.equal(routePracticeLab({ concept: 'General topic' }).href, '#/practice?tab=visuals');
});

test('buildDiscriminatorCards creates contrast FSRS cards, deduplicates, caps by max, and supports Map/object/array + flashcard fallback', () => {
  const q1 = {
    id: 'q1',
    concept: 'Loop vs Thiazide Diuretics',
    system: 'Renal',
    clues: 'Hypocalcemia with ototoxicity',
    options: [
      { id: 'A', text: 'Hydrochlorothiazide', correct: false, explanation: 'Inhibits NCC in DCT and causes hypercalcemia.' },
      { id: 'B', text: 'Furosemide', correct: true, explanation: 'Blocks NKCC2 in TAL, eliminating lumen-positive potential and causing Ca2+ wasting.' },
    ],
  };
  const q2 = {
    id: 'q2',
    concept: 'Myasthenia Gravis',
    system: 'Neurology',
    flashcard: {
      q: 'What distinguishes Myasthenia Gravis from Lambert-Eaton syndrome on repetitive nerve stimulation?',
      a: 'MG shows decremental response (postsynaptic AChR antibodies); LEMS shows incremental response (presynaptic Ca2+ channel antibodies).',
    },
    options: [],
  };
  const q3 = {
    id: 'q3',
    concept: 'Cardiac Tamponade',
    system: 'Cardiology',
    options: [
      { id: 'A', text: 'Constrictive pericarditis', correct: false, explanation: 'Typically shows Kussmaul sign and pericardial knock.' },
      { id: 'B', text: 'Cardiac tamponade', correct: true, explanation: 'Beck triad plus pulsus paradoxus > 10 mmHg.' },
    ],
  };

  const misses = [
    { questionId: 'q1', chosen: 'A', correct: false, concept: q1.concept, system: q1.system },
    { questionId: 'q1', chosen: 'A', correct: false, concept: q1.concept, system: q1.system }, // duplicate
    { questionId: 'q2', chosen: 'C', correct: false, concept: q2.concept, system: q2.system },
    { questionId: 'q3', chosen: 'A', correct: false, concept: q3.concept, system: q3.system },
  ];

  // Accepts Map
  const fromMap = buildDiscriminatorCards(misses, new Map([['q1', q1], ['q2', q2], ['q3', q3]]));
  assert.equal(fromMap.length, 3, 'deduplicates repeated q1 miss');
  assert.match(fromMap[0].q, /Furosemide/);
  assert.match(fromMap[0].q, /Hydrochlorothiazide/);
  assert.match(fromMap[0].a, /NKCC2/);
  assert.match(fromMap[0].a, /Why not Hydrochlorothiazide/);
  assert.equal(fromMap[0].type, 'Error-DNA discriminator');
  assert.equal(fromMap[0].concept, 'Loop vs Thiazide Diuretics');
  assert.equal(fromMap[0].system, 'Renal');

  // q2 used q.flashcard fallback
  assert.equal(fromMap[1].q, q2.flashcard.q);
  assert.equal(fromMap[1].a, q2.flashcard.a);
  assert.equal(fromMap[1].type, 'Error-DNA discriminator');

  // Accepts plain object & respects max cap
  const fromObj = buildDiscriminatorCards(misses, { q1, q2, q3 }, { max: 2 });
  assert.equal(fromObj.length, 2);

  // Accepts array of questions
  const fromArr = buildDiscriminatorCards(misses, [q1, q2, q3]);
  assert.equal(fromArr.length, 3);
  for (const c of fromArr) {
    assert.ok(typeof c.q === 'string' && c.q.length > 10);
    assert.ok(typeof c.a === 'string' && c.a.length > 10);
    assert.equal(c.type, 'Error-DNA discriminator');
  }
});

test('buildVisualRemediationPrompt creates a rich >18-word generative studio prompt', () => {
  const prompt = buildVisualRemediationPrompt({
    concept: 'Nephron Loop Diuretics',
    chosenText: 'Hydrochlorothiazide',
    correctText: 'Furosemide',
    archetype: 'lookalike_confusion',
  });
  const words = prompt.trim().split(/\s+/);
  assert.ok(words.length > 18, `expected >18 words, got ${words.length}`);
  assert.match(prompt, /data-mode/i);
  assert.match(prompt, /data-role="moving"/);
  assert.match(prompt, /data-role="static"/);
  assert.match(prompt, /data-legend/);
  assert.match(prompt, /plain-English/i);
  assert.match(prompt, /USMLE/i);
  assert.match(prompt, /Furosemide/);
  assert.match(prompt, /Hydrochlorothiazide/);
});

test('analyzeErrorDna handles empty zero-state and computes exact 100%-sum profile, telemetry, and prescriptions', () => {
  const empty = analyzeErrorDna({});
  assert.equal(empty.totalMisses, 0);
  assert.equal(empty.openCount, 0);
  assert.equal(empty.lostCount, 0);
  assert.equal(empty.dominant, null);
  assert.equal(empty.topConcept, null);
  assert.deepEqual(empty.prescriptions, []);
  assert.equal(empty.profile.length, 4);
  assert.equal(empty.profile.reduce((s, r) => s + r.pct, 0), 0);

  // 5 timed right answers -> median 40s -> rushThreshold = 18s
  const rightBaseline = [38, 40, 40, 42, 44].map((sec, i) => ({
    questionId: `ok${i}`,
    correct: true,
    seconds: sec,
    at: NOW - 10_000 - i * 1000,
  }));

  const qMap = [
    {
      id: 'm1',
      concept: 'Furosemide NKCC2',
      system: 'Renal',
      stem: 'Loop diuretic inhibits NKCC2 in TAL.',
      options: [
        { id: 'A', text: 'Hydrochlorothiazide', correct: false },
        { id: 'B', text: 'Furosemide', correct: true },
      ],
    },
    {
      id: 'm2',
      concept: 'Furosemide NKCC2',
      system: 'Renal',
      stem: 'Compare loop vs thiazide diuretic calcium handling.',
      options: [
        { id: 'A', text: 'Thiazide', correct: false },
        { id: 'B', text: 'Furosemide', correct: true },
      ],
    },
    {
      id: 'm3',
      concept: 'Inferior STEMI ECG',
      system: 'Cardiology',
      stem: 'ST elevation in leads II, III, aVF.',
      options: [],
    },
  ];

  const attempts = [
    ...rightBaseline,
    { questionId: 'm1', correct: false, chosen: 'A', errorType: 'mechanism_gap', confidence: 'unsure', seconds: 35, at: NOW - 3000 },
    { questionId: 'm2', correct: false, chosen: 'A', errorType: 'differential_confusion', confidence: 'sure', seconds: 9, at: NOW - 2000 },
    { questionId: 'm3', correct: false, chosen: 'B', errorType: 'calculation_error', confidence: 'sure', seconds: 10, at: NOW - 1000 },
  ];

  const dna = analyzeErrorDna({ attempts, questions: qMap, now: NOW });
  assert.equal(dna.totalMisses, 3);
  assert.equal(dna.openCount, 3);
  assert.equal(dna.rushSeconds, 18);
  assert.equal(dna.rushedCount, 2);
  assert.equal(dna.overconfidentCount, 2);
  assert.equal(dna.profile.reduce((s, r) => s + r.pct, 0), 100, '3-way tie must still sum to exactly 100%');
  assert.ok(dna.dominant && dna.dominant.count === 1);
  assert.equal(dna.topConcept?.concept, 'Furosemide NKCC2');
  assert.equal(dna.topConcept?.count, 2);

  const kinds = new Set(dna.prescriptions.map((p) => p.kind));
  assert.ok(kinds.has('visual'));
  assert.ok(kinds.has('flashcards'));
  assert.ok(kinds.has('lab'));
  assert.ok(kinds.has('retest'));
  const labRx = dna.prescriptions.find((p) => p.kind === 'lab');
  assert.equal(labRx.href, '#/practice?tab=visuals&scene=nephron-diuretics');
});

test('renderErrorDnaCard strictly escapes XSS payloads, emits zero inline handlers, and wireErrorDnaCard dispatches actions', () => {
  const xss = '<img src=x onerror=alert(1)>';
  const dna = analyzeErrorDna({
    attempts: [{ questionId: 'x1', correct: false, chosen: 'A', concept: xss, errorType: 'mechanism_gap', at: NOW }],
    questions: [{ id: 'x1', concept: xss, system: 'Renal', stem: 'Mechanism test', options: [] }],
    now: NOW,
  });

  const html = renderErrorDnaCard(dna, { title: `Coach ${xss}` });
  assert.ok(!html.includes('<img src=x'), 'raw XSS tag must never appear in HTML');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), 'XSS string must be HTML-escaped');
  assert.doesNotMatch(html, /\bonclick\s*=/i);
  assert.doesNotMatch(html, /\boninput\s*=/i);
  assert.match(html, /class="edna-card"/);
  assert.match(html, /data-edna-action="visual"/);
  assert.match(html, /data-edna-action="cards"/);
  assert.match(html, /data-edna-action="retest"/);
  assert.match(html, /data-edna-action="lab"/);

  // Empty state renders cleanly without inline handlers
  const emptyHtml = renderErrorDnaCard(analyzeErrorDna({}), { compact: true });
  assert.match(emptyHtml, /edna-compact/);
  assert.doesNotMatch(emptyHtml, /\bonclick\s*=/i);

  // Verify wireErrorDnaCard dispatches all 4 action callbacks via addEventListener
  const fired = [];
  const makeBtn = (action, idx, href = '') => {
    let handler = null;
    return {
      dataset: { ednaAction: action, ednaIndex: String(idx), ednaHref: href },
      addEventListener(ev, fn) {
        if (ev === 'click') handler = fn;
      },
      click() {
        handler?.();
      },
    };
  };
  const buttons = dna.prescriptions.map((rx, idx) => makeBtn(rx.action, idx, rx.href || ''));
  const mockContainer = { querySelectorAll: () => buttons };
  wireErrorDnaCard(mockContainer, dna, {
    onVisual: (prompt) => fired.push(['visual', Boolean(prompt)]),
    onMakeCards: () => fired.push(['cards', true]),
    onRetest: () => fired.push(['retest', true]),
    onNavigate: (href) => fired.push(['lab', href]),
  });
  for (const b of buttons) b.click();
  assert.ok(fired.some(([k, v]) => k === 'visual' && v === true));
  assert.ok(fired.some(([k, v]) => k === 'cards' && v === true));
  assert.ok(fired.some(([k, v]) => k === 'retest' && v === true));
  assert.ok(fired.some(([k, v]) => k === 'lab' && typeof v === 'string' && v.startsWith('#/practice')));
});

test('error-dna.js, progress.js, and notebook.js wire Error-DNA cleanly with zero inline onclick=/oninput=', () => {
  const ednaSrc = fs.readFileSync('frontend/js/error-dna.js', 'utf8');
  const progressSrc = fs.readFileSync('frontend/js/progress.js', 'utf8');
  const notebookSrc = fs.readFileSync('frontend/js/notebook.js', 'utf8');

  for (const [name, src] of [
    ['frontend/js/error-dna.js', ednaSrc],
    ['frontend/js/progress.js', progressSrc],
    ['frontend/js/notebook.js', notebookSrc],
  ]) {
    assert.doesNotMatch(src, /\bonclick\s*=/i, `${name} must not contain inline onclick=`);
    assert.doesNotMatch(src, /\boninput\s*=/i, `${name} must not contain inline oninput=`);
  }

  assert.match(progressSrc, /from\s+['"]\.\/error-dna\.js['"]/);
  assert.match(progressSrc, /id="errorDnaSection"/);
  assert.match(progressSrc, /renderErrorDnaCard/);
  assert.match(progressSrc, /wireErrorDnaCard/);
  assert.match(progressSrc, /source:\s*'error-dna'/);

  assert.match(notebookSrc, /from\s+['"]\.\/error-dna\.js['"]/);
  assert.match(notebookSrc, /renderErrorDnaCard/);
  assert.match(notebookSrc, /wireErrorDnaCard/);
  assert.match(notebookSrc, /data-edna-cards/);
  assert.match(notebookSrc, /data-edna-item-visual/);
  assert.match(notebookSrc, /source:\s*'error-dna'/);
});

test('Wave 3 regression guards: null opts, numeric questionId matching, MVP/plural/Frank Starling routing, and numeric HTML escaping', () => {
  assert.doesNotThrow(() => analyzeErrorDna(null));
  assert.doesNotThrow(() => routePracticeLab(null));
  assert.doesNotThrow(() => classifyAttemptDna(null, null, null));

  // Numeric questionId matches plain-object question keys
  const numQuestions = {
    42: {
      id: 42,
      concept: 'Loop Diuretics',
      system: 'Renal',
      stem: 'A patient receives furosemide blocking NKCC2.',
      options: [
        { id: 'A', text: 'Furosemide', correct: true, explanation: 'Blocks NKCC2 in TAL.' },
        { id: 'B', text: 'Thiazide', correct: false, explanation: 'Blocks NCC in DCT.' },
      ],
    },
  };
  const numAttempt = [{ questionId: 42, correct: false, chosen: 'B', at: NOW }];
  const dnaNum = analyzeErrorDna({ attempts: numAttempt, questions: numQuestions, now: NOW });
  assert.equal(dnaNum.topConcept?.concept, 'Loop Diuretics');
  const numCards = buildDiscriminatorCards(numAttempt, numQuestions);
  assert.equal(numCards.length, 1);
  assert.match(numCards[0].q, /Furosemide/);

  // Routing edge cases
  assert.equal(routePracticeLab({ concept: 'MVP' }).kind, 'diagnostics');
  assert.equal(routePracticeLab({ concept: 'Mitral Valve Prolapse' }).kind, 'diagnostics');
  assert.equal(routePracticeLab({ concept: 'Systolic murmurs' }).kind, 'diagnostics');
  assert.equal(routePracticeLab({ concept: 'Adventitious lung sounds' }).kind, 'diagnostics');
  assert.equal(routePracticeLab({ concept: 'Frank Starling curve' }).kind, 'physio');

  // Escapes crafted non-numeric payload in renderErrorDnaCard
  const craftedHtml = renderErrorDnaCard({
    ...dnaNum,
    openCount: '<svg onload=alert(1)>',
    lostCount: '<script>x</script>',
  });
  assert.ok(!craftedHtml.includes('<svg onload=alert(1)>'));
  assert.ok(!craftedHtml.includes('<script>x</script>'));
});

