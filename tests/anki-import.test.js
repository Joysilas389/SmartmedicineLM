import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  readZipDirectory,
  extractZipEntry,
  cleanAnkiHtml,
  renderClozeCard,
  parseAnkiTextExport,
  extractCardsFromAnkiDb,
} from '../frontend/js/anki-import.js';
import { groupCards, buildDeckTree, cardBucket } from '../frontend/js/card-taxonomy.js';

/** Builds a minimal valid ZIP buffer in memory (supports STORE=0 and DEFLATE=8). */
function buildTestZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const { name, data, compress = false } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const comp = compress ? zlib.deflateRawSync(raw) : raw;
    const method = compress ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);

    locals.push(lfh, nameBuf, comp);
    centrals.push(cd, nameBuf);
    offset += lfh.length + nameBuf.length + comp.length;
  }

  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, cdBuf, eocd]);
}

test('readZipDirectory and extractZipEntry read both STORE and DEFLATE entries rapidly', async () => {
  const zip = buildTestZip([
    { name: 'collection.anki21', data: 'SQLite format 3\0test-payload', compress: true },
    { name: 'media', data: '{"0":"heart.png"}', compress: false },
  ]);
  const entries = readZipDirectory(zip);
  assert.equal(entries.size, 2);
  assert.ok(entries.has('collection.anki21'));
  const rawDb = await extractZipEntry(zip, entries.get('collection.anki21'));
  assert.equal(Buffer.from(rawDb).toString('utf8'), 'SQLite format 3\0test-payload');
  const media = await extractZipEntry(zip, entries.get('media'));
  assert.equal(Buffer.from(media).toString('utf8'), '{"0":"heart.png"}');
});

test('cleanAnkiHtml strips styling/sound tags and decodes medical HTML entities cleanly', () => {
  const html = '<style>.x{color:red}</style><div>Furosemide inhibits <b>NKCC2</b> &rarr; &uarr; Ca<sup>2+</sup> excretion<br><i>Loops lose calcium</i> [sound:audio.mp3]</div>';
  const clean = cleanAnkiHtml(html);
  assert.match(clean, /Furosemide inhibits NKCC2 → ↑ Ca2\+ excretion/);
  assert.match(clean, /Loops lose calcium/);
  assert.doesNotMatch(clean, /style|sound:|<b>/);
});

test('renderClozeCard accurately blanks only the active cloze ordinal and preserves hints & extra', () => {
  const note = '{{c1::Digoxin::cardiac glycoside}} inhibits {{c2::Na+/K+-ATPase}} in myocytes.';
  const c1 = renderClozeCard(note, 0, 'Increases intracellular Ca2+ via NCX.');
  assert.equal(c1.q, '[cardiac glycoside] inhibits Na+/K+-ATPase in myocytes.');
  assert.match(c1.a, /Digoxin/);
  assert.match(c1.a, /Increases intracellular Ca2\+/);

  const c2 = renderClozeCard(note, 1, '');
  assert.equal(c2.q, 'Digoxin inhibits [...] in myocytes.');
  assert.equal(c2.a, 'Na+/K+-ATPase');
});

test('extractCardsFromAnkiDb extracts Cloze, Basic, subdecks, tags, and scheduling from Anki SQLite', () => {
  const mockDb = {
    exec(sql) {
      if (sql.includes('FROM col')) {
        return [{ values: [[JSON.stringify({ 10: { name: 'AnKing::Cardiology' }, 20: { name: 'AnKing::Renal' } }), '{}']] }];
      }
      if (sql.includes('FROM notes')) {
        return [{
          values: [
            [1, '{{c1::Abatacept}} blocks CD28–CD80/86 costimulation\x1fInduces peripheral tolerance (anergy)', 'immuno pharm'],
            [2, 'What is the triad of nephrotic syndrome?\x1fProteinuria >3.5 g/d, hypoalbuminemia, edema', 'renal'],
          ],
        }];
      }
      if (sql.includes('FROM cards')) {
        return [{
          values: [
            [1, 10, 0, 14, 5, 1],
            [2, 20, 0, 0, 0, 0],
          ],
        }];
      }
      return [];
    },
  };
  const res = extractCardsFromAnkiDb(mockDb, 'Fallback');
  assert.equal(res.cards.length, 2);
  assert.equal(res.decks.length, 2);
  assert.equal(res.cards[0].deck, 'AnKing::Cardiology');
  assert.equal(res.cards[0].type, 'cloze');
  assert.equal(res.cards[0].q, '[...] blocks CD28–CD80/86 costimulation');
  assert.match(res.cards[0].a, /Abatacept/);
  assert.equal(res.cards[0].ankiIvl, 14);
  assert.equal(res.cards[1].deck, 'AnKing::Renal');
  assert.equal(res.cards[1].type, 'basic');
});

test('parseAnkiTextExport handles #deck headers, tab-separated Basic and Cloze cards', () => {
  const txt = [
    '#separator:tab',
    '#deck:USMLE Rapid Review',
    '{{c1::Auer rods}} are seen in which leukemia?\tAcute promyelocytic leukemia (APL, t(15;17))\theme_onc',
    'What is the antidote for heparin?\tProtamine sulfate\tpharm',
  ].join('\n');
  const res = parseAnkiTextExport(txt, 'sample.txt');
  assert.equal(res.cards.length, 2);
  assert.equal(res.decks[0].name, 'USMLE Rapid Review');
  assert.equal(res.cards[0].q, '[...] are seen in which leukemia?');
  assert.equal(res.cards[1].a, 'Protamine sulfate');
});

test('groupCards places imported Anki decks under out.anki without disturbing basic/clinical', () => {
  const g = groupCards([
    { id: '1', deck: 'AnKing::Cardiology', category: 'anki', source: 'anki', due: 0 },
    { id: '2', deck: 'Pharmacology', category: 'basic', due: 0 },
  ], 100);
  assert.equal(g.anki.length, 1);
  assert.equal(g.anki[0].deck, 'AnKing::Cardiology');
  assert.equal(g.basic.length, 1);
});

test('Flashcards UI, lazy-lib, and CSS cleanly wire Anki .apkg import, Read & Solve modes', () => {
  const fc = fs.readFileSync(new URL('../frontend/js/flashcards.js', import.meta.url), 'utf8');
  const ll = fs.readFileSync(new URL('../frontend/js/lazy-lib.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../frontend/css/app.css', import.meta.url), 'utf8');
  assert.match(fc, /Import Anki \(\.apkg\)/);
  assert.match(fc, /import\('\.\/anki-import\.js'\)/);
  assert.match(fc, /explainReviewCard/);
  assert.match(fc, /anki-cloze-blank/);
  assert.doesNotMatch(fc, /\sonclick=|\soninput=|\sonkeydown=/);
  assert.match(ll, /export async function loadSqlJs/);
  assert.match(ll, /export async function loadFzstd/);
  assert.match(css, /\.anki-panel/);
  assert.match(css, /\.anki-cloze-blank/);
  assert.match(css, /\.anki-tree-row/);
  assert.match(css, /\.anki-bottom-bar/);
});

test('buildDeckTree collapses :: subdecks into a natural-sorted tree with 3-color Anki counts', () => {
  const now = 1000;
  const cards = [
    { id: '1', deck: 'SBA::UWorld::2026::block 10', category: 'anki', source: 'anki', state: 'new', reps: 0, due: 500 },
    { id: '2', deck: 'SBA::UWorld::2026::Block 2', category: 'anki', source: 'anki', state: 'learning', reps: 1, due: 500 },
    { id: '3', deck: 'SBA::UWorld::2026::Block 1', category: 'anki', source: 'anki', state: 'review', reps: 3, interval: 5, due: 500 },
    { id: '4', deck: 'Pharmacology', category: 'basic', state: 'new', reps: 0, due: 500 },
  ];
  assert.equal(cardBucket(cards[0], now), 'new');
  assert.equal(cardBucket(cards[1], now), 'learn');
  assert.equal(cardBucket(cards[2], now), 'review');

  const tree = buildDeckTree(cards, now);
  assert.equal(tree.length, 2);
  const sba = tree[0];
  assert.equal(sba.name, 'SBA');
  assert.equal(sba.newCount, 1);
  assert.equal(sba.learnCount, 1);
  assert.equal(sba.reviewCount, 1);
  const blocks = sba.children[0].children[0].children;
  assert.deepEqual(
    blocks.map((b) => b.name),
    ['Block 1', 'Block 2', 'block 10'],
    'natural numeric sort places Block 2 before block 10',
  );
  assert.equal(tree[1].name, 'Foundational & basic science');
  assert.equal(tree[1].children[0].name, 'Pharmacology');
});

test('extractCardsFromAnkiDb handles JAnki-style notes where field 0 is a numeric Note ID and field 1 has Cloze text', () => {
  const mockDb = {
    exec(sql) {
      if (sql.includes('FROM col')) {
        return [{ values: [[JSON.stringify({ 1: { name: 'JAnki Step 1::Biochemistry::Genetics::Other' } }), '{}']] }];
      }
      if (sql.includes('FROM notes')) {
        return [{
          values: [[
            99,
            '1401319221991\x1f{{c1::Hereditary Hemorrhagic Telangiectasia}} is an {{c2::autosomal dominant}} vascular disorder.\x1fInvolves telangiectasia, recurrent epistaxis, AVMs.',
            'genetics',
          ]],
        }];
      }
      if (sql.includes('FROM cards')) {
        return [{
          values: [
            [99, 1, 0, 0, 0, 0],
            [99, 1, 1, 0, 0, 0],
          ],
        }];
      }
      return [];
    },
  };
  const res = extractCardsFromAnkiDb(mockDb, 'JAnki');
  assert.equal(res.cards.length, 2);
  assert.equal(res.cards[0].type, 'cloze');
  assert.equal(res.cards[0].q, '[...] is an autosomal dominant vascular disorder.');
  assert.doesNotMatch(res.cards[0].q, /\{\{c\d::/);
  assert.doesNotMatch(res.cards[0].a, /1401319221991/);
  assert.match(res.cards[0].a, /Hereditary Hemorrhagic Telangiectasia/);
  assert.match(res.cards[0].a, /recurrent epistaxis/);
  assert.equal(res.cards[1].q, 'Hereditary Hemorrhagic Telangiectasia is an [...] vascular disorder.');
  assert.match(res.cards[1].a, /autosomal dominant/);
});

test('flashcards.js supports touch swipe next/prev and per-deck resume persistence', () => {
  const fc = fs.readFileSync(new URL('../frontend/js/flashcards.js', import.meta.url), 'utf8');
  assert.match(fc, /sm_anki_resume_v1/);
  assert.match(fc, /buildResumedQueue/);
  assert.match(fc, /saveResumeCard/);
  assert.match(fc, /touchstart/);
  assert.match(fc, /goNextCard/);
  assert.match(fc, /goPrevCard/);
});

test('TOOL_TASKS.cardwhy builds a low-token first-principles WHY anchor request and UI wires Spaced Understanding', async () => {
  const { TOOL_TASKS, buildCardWhyRequest } = await import('../ai/tasks/tools.js');
  assert.equal(TOOL_TASKS.cardwhy, buildCardWhyRequest);
  assert.ok(buildCardWhyRequest({}).error);
  const req = buildCardWhyRequest({ q: 'Goodpasture is type [...] hypersensitivity', a: 'Type II', deck: 'Immunology' });
  assert.ok(req.maxTokens <= 400);
  assert.match(req.system, /first principles/i);
  assert.match(req.messages[0].content, /Goodpasture/);
  const fc = fs.readFileSync(new URL('../frontend/js/flashcards.js', import.meta.url), 'utf8');
  assert.match(fc, /buildWhyBtn/);
  assert.match(fc, /deriveModeBtn/);
  assert.match(fc, /WHY — First-Principles Derivation/);
  assert.match(fc, /openCardChatBtn/);
  assert.match(fc, /onChatCreated/);
  const chatJs = fs.readFileSync(new URL('../frontend/js/chat.js', import.meta.url), 'utf8');
  assert.match(chatJs, /renderCardReturnBar/);
  assert.match(chatJs, /onChatCreated/);
});

test('extractCardsFromAnkiDb maps named Anki models (Front/Back/Why/Bedside, Past Question, Read, Cloze) cleanly', () => {
  const models = {
    10: { name: 'AnaesPrim Card', flds: ['Key', 'Topic', 'Kind', 'KindId', 'Front', 'FrontImages', 'Back', 'Why', 'Bedside', 'Note', 'Images', 'Source'].map((name) => ({ name })) },
    20: { name: 'AnaesPrim Past Question', flds: ['Key', 'Topic', 'Kind', 'KindId', 'Stem', 'Options', 'Answered', 'Explain', 'Papers', 'Source'].map((name) => ({ name })) },
  };
  const mockDb = {
    exec(sql) {
      if (sql.includes('FROM col')) {
        return [{ values: [[JSON.stringify({ 1: { name: 'Anaesthesia Primaries::01 Pharmacology' } }), JSON.stringify(models)]] }];
      }
      if (sql.includes('FROM notes')) {
        return [{
          values: [
            [1001, 10, ['21|K|propofol', 'IV Drugs', 'Key concept', 'kc', 'Why does propofol drop BP?', '', 'Vasodilation + myocardial depression.', 'Reduces SVR via direct smooth-muscle relaxation and blunts baroreflex.', 'Titrate slowly in elderly.', '', '<img src="propofol_bp.png">', 'Update in Anaesthesia'].join('\x1f'), 'core'],
            [1002, 20, ['v|glyco', 'Pharmacology', 'Past question', 'past', '<p>Which antimuscarinic avoids CNS confusion?</p>', '<ol type="A"><li>Atropine</li><li>Glycopyrronium</li></ol>', '', '<p><b>Answer: B.</b> Quaternary amine cannot cross BBB.</p>', 'GCPS Mar 2025', 'Recalled'].join('\x1f'), 'past'],
          ],
        }];
      }
      if (sql.includes('FROM cards')) {
        return [{ values: [[1001, 1, 0, 0, 0, 0], [1002, 1, 0, 0, 0, 0]] }];
      }
      return [];
    },
  };
  const { cards } = extractCardsFromAnkiDb(mockDb, 'Primaries');
  assert.equal(cards.length, 2);
  assert.equal(cards[0].q, 'Why does propofol drop BP?');
  assert.ok(!cards[0].q.includes('21|K|'), 'Key metadata must never leak into Question');
  assert.match(cards[0].why, /baroreflex/);
  assert.match(cards[0].a, /Bedside: Titrate slowly/);
  assert.deepEqual(cards[0].mediaNames, ['propofol_bp.png']);
  assert.match(cards[1].q, /A\. Atropine/);
  assert.match(cards[1].q, /B\. Glycopyrronium/);
  assert.match(cards[1].a, /Quaternary amine/);
  assert.match(cards[1].a, /GCPS Mar 2025/);
});

