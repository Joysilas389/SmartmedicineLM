import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TOOL_TASKS } from '../ai/tasks/tools.js';
import { extractOfflineCardsFromPageText, inspectPdfChapters, chunkBookPages } from '../frontend/js/book-to-anki.js';
import { extractCardsFromAnkiDb } from '../frontend/js/anki-import.js';

describe('Book-to-Anki Studio & high-res card visuals', () => {
  it('registers bookcards AI tool task with zero-skip SmartMedicineLM understanding & continuation sweep', () => {
    assert.equal(typeof TOOL_TASKS.bookcards, 'function');
    const req = TOOL_TASKS.bookcards({
      bookTitle: 'MedStudy Pediatrics',
      chapter: '04 Cardiology',
      exam: 'step1',
      text: '[PAGE 112]\nTetralogy of Fallot: PROVe (Pulmonary stenosis, RVH, Overriding aorta, VSD). Squatting increases SVR and reduces right-to-left shunt.',
      alreadyCovered: ['Tetralogy of Fallot PROVe components'],
    });
    const userMsg = req.messages?.[0]?.content || '';
    assert.equal(req.maxTokens, 3600);
    assert.ok(req.system.includes('Untangle'), 'system prompt should enforce untangled atomic cards');
    assert.ok(req.system.includes('"topicsCovered"'), 'system prompt should track topicsCovered');
    assert.ok(req.system.includes('"hasMore"'), 'system prompt should support zero-skip hasMore sweep');
    assert.ok(req.system.includes('"why"'), 'system prompt should require first-principles why');
    assert.ok(req.system.includes('"check"'), 'system prompt should require Derive WHY check');
    assert.ok(userMsg.includes('MedStudy Pediatrics'));
    assert.ok(userMsg.includes('04 Cardiology'));
    assert.ok(userMsg.includes('CONTINUATION SWEEP'));
    assert.ok(userMsg.includes('Tetralogy of Fallot PROVe components'));
    assert.ok(userMsg.includes('[PAGE 112]'));
  });

  it('chunkBookPages splits ultra-dense pages cleanly without dropping text and carries active subheadings', () => {
    const denseLines = [
      'Congenital Heart Disease',
      ...Array.from({ length: 40 }, (_, i) => `Concept ${i + 1}: Detailed clinical mechanism, diagnostic criteria, and first-line management pearl number ${i + 1}.`),
    ].join('\n');
    const chunks = chunkBookPages([{ page: 112, text: denseLines }], { maxChars: 1200, maxPages: 2 });
    assert.ok(chunks.length >= 3, `expected >= 3 chunks for dense page, got ${chunks.length}`);
    assert.ok(chunks[0].text.includes('Concept 1:'));
    assert.ok(chunks[chunks.length - 1].text.includes('Concept 40:'), 'final concept on dense page must never be truncated');
    assert.ok(chunks[1].text.includes('Congenital Heart Disease'), 'active subheading should carry into continuation part');
    for (const ch of chunks) assert.deepEqual(ch.pages, [112]);
  });

  it('chunkBookPages packs two light pages together but gives dense pages dedicated chunks', () => {
    const light1 = 'A'.repeat(1000);
    const light2 = 'B'.repeat(1000);
    const dense3 = 'C'.repeat(3200);
    const chunks = chunkBookPages(
      [
        { page: 1, text: light1 },
        { page: 2, text: light2 },
        { page: 3, text: dense3 },
      ],
      { maxChars: 4200, maxPages: 2 },
    );
    assert.equal(chunks.length, 2);
    assert.deepEqual(chunks[0].pages, [1, 2]);
    assert.deepEqual(chunks[1].pages, [3]);
  });

  it('extractOfflineCardsFromPageText untangles definitions, causal arrows, and headings with page refs', () => {
    const sample = [
      'Congenital Heart Disease',
      'Tetralogy of Fallot: Right ventricular outflow obstruction with boot-shaped heart on CXR.',
      'Squatting increases SVR -> decreases right-to-left shunt and improves cyanosis.',
      '42',
    ].join('\n');

    const cards = extractOfflineCardsFromPageText(sample, {
      bookTitle: 'MedStudy Pediatrics',
      chapter: 'Cardiology',
      page: 112,
    });

    assert.equal(cards.length, 2);
    assert.equal(cards[0].section, 'Congenital Heart Disease');
    assert.ok(cards[0].q.includes('[...]'));
    assert.ok(cards[0].a.includes('Tetralogy of Fallot'));
    assert.ok(cards[0].a.includes('MedStudy Pediatrics, p. 112'));
    assert.ok(cards[1].q.includes('Squatting increases SVR'));
    assert.ok(cards[1].a.includes('decreases right-to-left shunt'));
    assert.ok(cards[1].chain.includes('→'));
  });

  it('extractOfflineCardsFromPageText falls back cleanly on dense prose paragraphs', () => {
    const prose = 'Aspirin inhibits cyclooxygenase irreversibly in platelets and prevents thromboxane A2 synthesis for the platelet lifespan.';
    const cards = extractOfflineCardsFromPageText(prose, {
      bookTitle: 'MedStudy Pediatrics',
      chapter: 'Pharmacology',
      page: 215,
    });
    assert.equal(cards.length, 1);
    assert.ok(cards[0].q.startsWith('[...] inhibits'));
    assert.ok(cards[0].a.includes('Aspirin'));
    assert.ok(cards[0].a.includes('p. 215'));
  });

  it('inspectPdfChapters builds ordered chapter ranges from PDF outline bookmarks', async () => {
    const fakePdf = {
      numPages: 120,
      async getOutline() {
        return [
          { title: '01 Neonatology', dest: [{ num: 1 }] },
          { title: '02 Cardiology', dest: 'dest-cardio' },
          { title: '03 Pulmonology', dest: [{ num: 3 }] },
        ];
      },
      async getDestination(name) {
        return name === 'dest-cardio' ? [{ num: 2 }] : null;
      },
      async getPageIndex(ref) {
        if (ref.num === 1) return 0;
        if (ref.num === 2) return 39;
        if (ref.num === 3) return 84;
        return -1;
      },
    };
    const info = await inspectPdfChapters(fakePdf, 'MedStudy Pediatrics');
    assert.equal(info.numPages, 120);
    assert.equal(info.chapters.length, 3);
    assert.deepEqual(
      info.chapters.map((c) => [c.title, c.startPage, c.endPage]),
      [
        ['01 Neonatology', 1, 39],
        ['02 Cardiology', 40, 84],
        ['03 Pulmonology', 85, 120],
      ],
    );
  });

  it('inspectPdfChapters falls back to 30-page chunks for large books without bookmarks', async () => {
    const fakePdf = {
      numPages: 610,
      async getOutline() {
        return null;
      },
    };
    const info = await inspectPdfChapters(fakePdf, 'Big Pediatric Textbook');
    assert.equal(info.chapters.length, 21); // ceil(610 / 30)
    assert.equal(info.chapters[0].startPage, 1);
    assert.equal(info.chapters[0].endPage, 30);
    assert.equal(info.chapters[20].startPage, 601);
    assert.equal(info.chapters[20].endPage, 610);
  });

  it('extractCardsFromAnkiDb captures embedded <img src> filenames for high-res .apkg visuals', () => {
    const fakeDb = {
      exec(sql) {
        if (sql.includes('FROM col')) {
          return [{ values: [[JSON.stringify({ 1: { name: 'UWorld::07 Cardiovascular' } }), '{}']] }];
        }
        if (sql.includes('FROM notes')) {
          return [{
            values: [[
              101,
              '{{c1::Tetralogy of Fallot}} shows a boot-shaped heart.\x1f<img src="tof_table_2595px.png"><br><img src="tof_diagram.webp">',
              'UWKC::High_Yield',
            ]],
          }];
        }
        if (sql.includes('FROM cards')) {
          return [{ values: [[101, 1, 0, 0, 0, 0]] }];
        }
        return [];
      },
    };

    const { cards } = extractCardsFromAnkiDb(fakeDb, 'UWorld');
    assert.equal(cards.length, 1);
    assert.deepEqual(cards[0].mediaNames, ['tof_table_2595px.png', 'tof_diagram.webp']);
    assert.equal(cards[0].type, 'cloze');
  });

  it('runPool executes tasks in parallel up to concurrency limit and stops cleanly on abort', async () => {
    const { runPool } = await import('../frontend/js/book-to-anki.js');
    let active = 0;
    let peak = 0;
    const seen = [];
    const signal = { aborted: false };
    await runPool(
      [1, 2, 3, 4, 5, 6],
      3,
      async (item) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 8));
        seen.push(item);
        active--;
        if (seen.length >= 4) signal.aborted = true;
      },
      signal,
    );
    assert.ok(peak >= 2 && peak <= 3, `expected bounded concurrency 2..3, got peak=${peak}`);
    assert.ok(seen.length >= 4 && seen.length <= 6);
  });

  it('callWithTimeout aborts stalled fetches cleanly instead of hanging forever', async () => {
    const { callWithTimeout } = await import('../frontend/js/book-to-anki.js');
    await assert.rejects(
      () =>
        callWithTimeout(
          (sig) =>
            new Promise((_res, rej) => {
              sig.addEventListener('abort', () => rej(new Error('Request timed out')));
            }),
          25,
          { aborted: false, controllers: new Set() },
        ),
      /timed out/i,
    );
  });

  it('inspectPdfChapters sanitizes raw timestamp bookmark titles like 20230822190151002', async () => {
    const fakePdf = {
      numPages: 60,
      async getOutline() {
        return [{ title: '20230822190151002', dest: [{ num: 1 }] }];
      },
      async getPageIndex() {
        return 0;
      },
    };
    const info = await inspectPdfChapters(fakePdf, 'MedStudy');
    assert.equal(info.chapters[0].title, 'Section 01 (pp. 1–60)');
  });

  it('flashcards.js, book-to-anki.js, api/_ai.js & app.js wire 5x fast AI, 45s timeout, Stop/Continue, auto-resume, and live log', () => {
    const src = fs.readFileSync(new URL('../frontend/js/flashcards.js', import.meta.url), 'utf8');
    const bookSrc = fs.readFileSync(new URL('../frontend/js/book-to-anki.js', import.meta.url), 'utf8');
    const appSrc = fs.readFileSync(new URL('../frontend/js/app.js', import.meta.url), 'utf8');
    const aiSrc = fs.readFileSync(new URL('../api/_ai.js', import.meta.url), 'utf8');
    assert.ok(aiSrc.includes("'bookcards'"), 'bookcards must be routed to FAST_TASKS for fast model speed');
    assert.ok(bookSrc.includes('openPdfBlob(pdfjsLib, file)'), 'openPdfBlob must receive (pdfjsLib, file) in exact order');
    assert.ok(bookSrc.includes('concurrency: 5'), 'background job should run 5x parallel fast AI workers');
    assert.ok(bookSrc.includes('requestTimeoutMs: 45000'), 'each AI call must have a strict 45s timeout');
    assert.ok(bookSrc.includes('beforeunload'), 'should guard accidental refresh while running');
    assert.ok(appSrc.includes('autoResumeBookJobIfNeeded'), 'app boot should auto-resume interrupted conversions after refresh');
    assert.ok(src.includes('id="openBookAnkiBtn"'), 'Book -> Anki button should be wired');
    assert.ok(src.includes('id="bookJobStopBtn"'), 'Stop button should be wired');
    assert.ok(src.includes('id="bookJobContinueBtn"'), 'Continue button should be wired');
    assert.ok(src.includes('id="bookJobLog"'), 'Live conversion log should be rendered');
    assert.ok(src.includes('d.title || d.fileName || d.name'), 'Library PDF chips should show document title/fileName');
    assert.ok(src.includes("import('./book-to-anki.js')"), 'book-to-anki.js should be lazy-imported');
    assert.ok(src.includes('mediaContext: ankiParsed.mediaContext'), 'Anki importer should pass mediaContext');
    assert.ok(src.includes('openMediaLightbox'), 'tap-to-zoom lightbox should be present');
    assert.ok(src.includes('id="reviewCardMedia"'), 'Review card should mount visuals');
    assert.ok(!/\bon(?:click|input|keydown)=/i.test(src), 'no inline event handlers allowed');
  });
});
