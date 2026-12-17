import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { findMemoryEchoes, renderMemoryEchoesHtml, extractBestExcerpt } from '../frontend/js/memory-echo.js';
import { buildTeachingRequest, prepareMemoryEchoes } from '../ai/teacher/controller.js';

const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8');

test('findMemoryEchoes matches related earlier clinical scenarios and quotes verbatim with clickable chat/msg links', () => {
  const chats = [
    { id: 'chat_ra', title: 'Rheumatoid Arthritis — Abatacept CTLA4-Ig', subject: 'Immunology' },
    { id: 'chat_cardio', title: 'Heart Failure Loop Diuretics', subject: 'Cardiovascular' },
    { id: 'chat_cur', title: 'PPD Skin Test CD28-CD80', subject: 'Immunology' },
    { id: 'chat_arch', title: 'Archived CD28 Case', archived: true },
  ];
  const messages = [
    {
      id: 'msg_ra_1',
      chatId: 'chat_ra',
      role: 'assistant',
      concept: 'Peripheral tolerance',
      system: 'Immunology',
      createdAt: 1000,
      content:
        'T-cell activation requires two distinct handshakes. Signal 1 is TCR binding peptide-MHC II, while Signal 2 is CD28 on the T cell binding CD80/86 on the antigen-presenting cell. Abatacept (CTLA4-Ig) blocks CD80/86 so CD28 cannot deliver costimulation, driving autoreactive T cells into anergy and dropping IL-2.',
    },
    {
      id: 'msg_cardio_1',
      chatId: 'chat_cardio',
      role: 'assistant',
      concept: 'Loop diuretics',
      system: 'Cardiovascular',
      createdAt: 2000,
      content:
        'Furosemide blocks the NKCC2 cotransporter in the thick ascending limb of the loop of Henle, abolishing the lumen-positive potential and causing natriuresis and kaliuresis.',
    },
    {
      id: 'msg_cur_1',
      chatId: 'chat_cur',
      role: 'assistant',
      concept: 'Delayed-type hypersensitivity',
      system: 'Immunology',
      createdAt: 3000,
      content: 'Current chat message about CD28 and CD80 on dendritic cells should not echo itself back into the same chat.',
    },
    {
      id: 'msg_arch_1',
      chatId: 'chat_arch',
      role: 'assistant',
      concept: 'Costimulation',
      system: 'Immunology',
      createdAt: 4000,
      content: 'CD28 binds CD80 on dendritic cells to trigger T-cell costimulation and IL-2 release in delayed-type hypersensitivity.',
    },
  ];

  const query =
    'A 24-year-old nurse receives an intradermal tuberculin injection and develops 20 mm induration 2 days later. Which interaction contributes most: CD28 on T lymphocytes with CD80 on epidermal dendritic cells vs CTLA4 on T lymphocytes with CD80?';

  const echoes = findMemoryEchoes(query, { currentChatId: 'chat_cur', chats, messages, limit: 3 });
  assert.equal(echoes.length, 1);
  assert.equal(echoes[0].tag, 'M1');
  assert.equal(echoes[0].chatId, 'chat_ra');
  assert.equal(echoes[0].msgId, 'msg_ra_1');
  assert.match(echoes[0].excerpt, /CD28|CD80|CTLA4-Ig/);

  const html = renderMemoryEchoesHtml(echoes);
  assert.match(html, /href="#\/chat\/chat_ra\?msg=msg_ra_1"/);
  assert.match(html, /Prior study notes/);
  assert.ok(!html.includes('<script'), 'HTML is escaped');
});

test('extractBestExcerpt strips markdown fences and selects the highest-overlap sentence', () => {
  const md = '```svg\n<svg></svg>\n```\n## Heading\nUnrelated intro sentence about clinic logistics.\nCarbamazepine triggers a delayed Type IV T-cell hypersensitivity rash 1-3 weeks after starting the drug.';
  const ex = extractBestExcerpt(md, new Set(['carbamazepine', 'hypersensitivity', 'rash']));
  assert.match(ex, /Carbamazepine triggers a delayed Type IV/);
  assert.ok(!ex.includes('<svg>'));
});

test('buildTeachingRequest injects Memory Echoes and 4-way concept linking + distractor analysis instructions for vignettes', () => {
  const echoes = prepareMemoryEchoes([
    {
      tag: 'M1',
      chatTitle: 'RA Abatacept Case',
      concept: 'Peripheral tolerance',
      system: 'Immunology',
      excerpt: 'CD28 binds CD80/86 to deliver Signal 2 costimulation.',
    },
  ]);
  assert.equal(echoes.length, 1);

  const req = buildTeachingRequest({
    memoryEchoes: echoes,
    messages: [
      {
        role: 'user',
        content:
          'A 24-year-old nurse comes to the office for tuberculosis screening. Two days after intradermal tuberculin injection, he has 20 mm induration. Which of the following interactions contributes most? A. CD14 B. CD16 C. CD18 D. CD28 with CD80 E. CTLA4 with CD80',
      },
    ],
    controls: { exam: 'step1', knowledgeMode: 'general' },
  });

  assert.equal(req.mode, 'vignette');
  assert.match(req.systemDynamic, /<memory_echoes>/);
  assert.match(req.systemDynamic, /\[M1\]/);
  assert.match(req.systemStatic, /Distractor analysis/);
  assert.match(req.systemStatic, /```synapse/);
  assert.match(req.systemStatic, /In-concept/);
  assert.match(req.systemStatic, /Cross-subject/);
});

test('frontend wires Synapse 4-way renderer, [M#] clickable links, ?msg= deep-link, and 5 Synapse Method toolbar tools', () => {
  const renderSrc = read('frontend/js/render.js');
  const chatSrc = read('frontend/js/chat.js');
  const appSrc = read('frontend/js/app.js');
  const css = read('frontend/css/app.css');

  assert.match(renderSrc, /export function buildSynapse/);
  assert.match(renderSrc, /function enhanceMemoryCitations/);
  assert.match(renderSrc, /cite cite-mem/);
  assert.match(appSrc, /openChat\(a, \{ focusMsgId: params\.msg \|\| null \}\)/);
  assert.match(appSrc, /scrollToMessage\(params\.msg\)/);
  for (const act of ['synapse-ask', 'synapse-flip', 'synapse-rewind', 'synapse-timelapse', 'synapse-phantom', 'synapse-xray']) {
    assert.ok(chatSrc.includes(`'${act}'`), `chat.js handles ${act}`);
  }
  assert.ok(!/\bon(?:click|input)\s*=/i.test(read('frontend/js/memory-echo.js')), 'memory-echo.js has zero inline handlers');
  assert.match(css, /\.mem-echo-card/);
  assert.match(css, /\.synapse-pill/);
});

test('Memory Echo rejects generic "From zero / Syndrome" false positives and renders compact collapsible details', () => {
  const chats = [
    { id: 'c_lesch', title: 'Lesch-Nyhan Syndrome — From zero', subject: 'Biochemistry' },
    { id: 'c_neph', title: 'Nephrotic syndrome — From zero', subject: 'Renal' },
    { id: 'c_boy', title: 'A 10-month-old boy is hospitalized for…', subject: 'Pediatrics' },
    { id: 'c_acs', title: 'ST-elevation myocardial infarction ECG leads', subject: 'Cardiovascular' },
  ];
  const messages = [
    {
      id: 'm_lesch',
      chatId: 'c_lesch',
      role: 'assistant',
      concept: 'Lesch-Nyhan Syndrome',
      system: 'Biochemistry',
      createdAt: 1000,
      content: 'Let us start from absolute zero. Lesch-Nyhan syndrome is an X-linked deficiency of HGPRT causing hyperuricemia, gout, and self-mutilation in boys.',
    },
    {
      id: 'm_neph',
      chatId: 'c_neph',
      role: 'assistant',
      concept: 'Nephrotic syndrome',
      system: 'Renal',
      createdAt: 2000,
      content: 'Start from absolute zero: Nephrotic syndrome damages the glomerular filtration barrier causing massive proteinuria, hypoalbuminemia, edema, and hyperlipidemia.',
    },
    {
      id: 'm_boy',
      chatId: 'c_boy',
      role: 'assistant',
      concept: 'Acute febrile illness',
      system: 'Pediatrics',
      createdAt: 3000,
      content: 'Let us start from absolute zero with this acute presentation in a 10-month-old boy with fever, rash, and systemic syndrome features.',
    },
    {
      id: 'm_acs',
      chatId: 'c_acs',
      role: 'assistant',
      concept: 'Acute coronary syndrome',
      system: 'Cardiovascular',
      createdAt: 4000,
      content: 'In acute coronary syndrome, plaque rupture causes coronary thrombus occlusion; ECG shows ST-segment elevation in contiguous territorial leads reflecting transmural ischemia.',
    },
  ];

  const echoes = findMemoryEchoes('Teach me Acute coronary syndrome & ECG from absolute zero.', {
    currentChatId: 'c_new',
    chats,
    messages,
    limit: 3,
  });
  assert.equal(echoes.length, 1, 'only genuine ACS/ECG scenario should match');
  assert.equal(echoes[0].chatId, 'c_acs');

  const html = renderMemoryEchoesHtml(echoes);
  assert.match(html, /^<details class="mem-echo-box"/);
  assert.match(html, /<summary class="mem-echo-head">/);
  assert.ok(!html.includes(' open'), 'collapsed by default so mobile answer stays in view');
});

test('Speed performance: foundational learn skips slow web search unless guidelines are asked, and server recovers from web EMPTY_MARK', async () => {
  const { wantsWeb } = await import('../ai/teacher/web.js');
  const { streamWithContinuation } = await import('../api/_continue.js');
  const { EMPTY_MARK, streamToString } = await import('../ai/providers/base.js');

  // Foundational "from absolute zero" skips slow web search in fallback mode
  assert.equal(wantsWeb({}, 'hybrid', [], 'learn', 'Teach me Acute coronary syndrome & ECG from absolute zero.'), true); // books have nothing: reputable web, not memory
  assert.equal(wantsWeb({}, 'hybrid', [{ tag: 'S1' }], 'learn', 'Teach me Acute coronary syndrome & ECG from absolute zero.'), false); // books cover it: no web pause
  // Explicit guideline/latest request or webMode=always still uses web search
  assert.equal(wantsWeb({}, 'hybrid', [], 'learn', 'What are the latest 2026 ACC/AHA guidelines for acute coronary syndrome?'), true);
  assert.equal(wantsWeb({ webMode: 'always' }, 'hybrid', [], 'learn', 'Teach me Acute coronary syndrome & ECG from absolute zero.'), true);

  // Server-side recovery when web search hits pause_turn / EMPTY_MARK on round 0
  const enc = new TextEncoder();
  const streamOf = (s) => new ReadableStream({ start(c) { c.enqueue(enc.encode(s)); c.close(); } });
  let retriedArgs = null;
  const provider = {
    maxOutput: 8000,
    async stream(args) {
      retriedArgs = args;
      return streamOf('Acute coronary syndrome starts with unstable plaque rupture.');
    },
  };
  const out = streamWithContinuation({
    initialStream: streamOf(EMPTY_MARK),
    provider,
    originalBody: { messages: [{ role: 'user', content: 'Teach me ACS' }], controls: { exam: 'cre' } },
    teaching: { mode: 'learn', depth: 'standard' },
    retryWithoutWeb: true,
  });
  const text = await streamToString(out);
  assert.equal(text, 'Acute coronary syndrome starts with unstable plaque rupture.');
  assert.equal(retriedArgs.web, false, 'server recovery disables web search');
});

test('Clinical Reasoning Discovery methodology is prioritized in teaching prompts and Study tools, and generic prompts produce 0 echoes', () => {
  const req = buildTeachingRequest({
    messages: [{ role: 'user', content: 'Teach me Acute coronary syndrome from absolute zero.' }],
    controls: { exam: 'cre', knowledgeMode: 'general' },
  });
  assert.match(req.systemStatic, /CLINICAL REASONING METHODOLOGY/);
  assert.match(req.systemStatic, /Problem representation/);
  assert.match(req.systemStatic, /Pivot clue/);

  const chatSrc = read('frontend/js/chat.js');
  assert.match(chatSrc, /data-action="synapse-reason"/);
  assert.match(chatSrc, /Clinical reasoning/);

  // Generic prompt ("Explain this from absolute zero") must return 0 echoes (zero wasted tokens)
  const chats = [
    { id: 'c1', title: 'Nephrotic syndrome — From zero', subject: 'Renal' },
    { id: 'c2', title: 'Lesch-Nyhan Syndrome — From zero', subject: 'Biochemistry' },
  ];
  const messages = [
    {
      id: 'm1',
      chatId: 'c1',
      role: 'assistant',
      concept: 'Nephrotic syndrome',
      content: 'Explain this from absolute zero. Nephrotic syndrome causes heavy proteinuria, hypoalbuminemia, and edema due to podocyte effacement.',
    },
    {
      id: 'm2',
      chatId: 'c2',
      role: 'assistant',
      concept: 'Lesch-Nyhan Syndrome',
      content: 'Explain this from absolute zero. Lesch-Nyhan syndrome is an X-linked HGPRT deficiency causing hyperuricemia and self-mutilation.',
    },
  ];
  assert.deepEqual(findMemoryEchoes('Explain this from absolute zero', { currentChatId: 'c_new', chats, messages }), []);
  assert.deepEqual(findMemoryEchoes('Teach me Asthma from absolute zero', { currentChatId: 'c_new', chats, messages }), []);
  assert.equal(prepareMemoryEchoes([{ excerpt: 'a'.repeat(300) }, { excerpt: 'b'.repeat(300) }, { excerpt: 'c'.repeat(300) }]).length, 2);
});

test('Automated live inline annotations parse ==g:clue | note== cleanly and wire Tap-to-Decode + Hide clues toggle', async () => {
  const { HIGHLIGHT_RE, parseHighlightContent } = await import('../frontend/js/booklet-pure.js');

  const m1 = HIGHLIGHT_RE.exec('==g:ST elevation in II, III, aVF | Inferior STEMI (RCA) -> activate reperfusion==');
  assert.ok(m1, 'HIGHLIGHT_RE matches inline annotated green pivot clue');
  assert.equal(m1[1], 'g');
  assert.deepEqual(parseHighlightContent(m1[2]), {
    text: 'ST elevation in II, III, aVF',
    note: 'Inferior STEMI (RCA) -> activate reperfusion',
  });

  const m2 = HIGHLIGHT_RE.exec('==plain highlight without note==');
  assert.ok(m2);
  assert.deepEqual(parseHighlightContent(m2[2]), { text: 'plain highlight without note', note: '' });

  const renderSrc = read('frontend/js/render.js');
  const css = read('frontend/css/app.css');
  assert.match(renderSrc, /function enhanceAnnotations/);
  assert.match(renderSrc, /data-ann-note=/);
  assert.match(renderSrc, /clues-hidden/);
  assert.match(css, /\.ann-card/);
  assert.match(css, /\.ann-toggle/);
  assert.match(css, /\.clues-hidden mark\.hl/);
});
