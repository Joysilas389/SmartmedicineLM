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
  assert.match(html, /Memory Echo/);
  assert.ok(!html.includes('<script'), 'HTML is escaped');
});

test('extractBestExcerpt strips markdown fences and selects the highest-overlap sentence', () => {
  const md = '```svg\n<svg></svg>\n```\n## Heading\nUnrelated intro sentence about clinic logistics.\nCarbamazepine triggers a delayed Type IV T-cell hypersensitivity rash 1-3 weeks after starting the drug.';
  const ex = extractBestExcerpt(md, new Set(['carbamazepine', 'hypersensitivity', 'rash']));
  assert.match(ex, /Carbamazepine triggers a delayed Type IV/);
  assert.ok(!ex.includes('<svg>'));
});

test('buildTeachingRequest injects Memory Echoes and 4-way Synapse + Decoy X-Ray instructions for vignettes', () => {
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
  assert.match(req.systemStatic, /Decoy X-Ray/);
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
