/*
 * Book-to-Anki Studio (600 MB+ / 1 GB+ PDF Ready) for SmartMedicineLM.
 *
 * Streams arbitrarily large medical textbooks (MedStudy, First Aid, Pathoma, Robbins, etc.)
 * 100% locally via PDF.js PDFDataRangeTransport (1 MB byte-range chunks — ZERO server upload,
 * tiny RAM footprint), detects real chapters from PDF bookmarks, preserves high-resolution
 * diagrams/tables/clinical images in local IndexedDB (`files` store), synthesizes untangled
 * Cloze + Q&A cards (AI mode OR 0-token instant offline mode), and adds them directly into
 * SmartMedicineLM Flashcards under `<Book>::<Chapter>` + `<Book>::Visual Review`.
 */
import { loadPdfJs } from './lazy-lib.js';
import { openPdfBlob } from './pdf-open.js';
import { db } from './store.js';
import { uid } from './ui.js';
import { renderClozeCard } from './anki-import.js';

/**
 * Splits a page's extracted text into structured offline flashcards (0 tokens, instant).
 * Handles definitions ("Term: explanation"), numbered/bulleted facts, and high-yield sentences.
 */
export function extractOfflineCardsFromPageText(rawText, { bookTitle = 'Book', chapter = 'Chapter', page = 1 } = {}) {
  const text = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (text.length < 30) return [];

  const lines = text
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 12 && !/^\d{1,4}$/.test(l) && !/^page\s+\d+/i.test(l));

  const cards = [];
  let currentSection = chapter;
  const seenQ = new Set();

  for (let i = 0; i < lines.length && cards.length < 14; i++) {
    const line = lines[i];
    // Detect short section headings (Title Case or ALL CAPS without ending period)
    if (line.length <= 68 && !/[.!?;]$/.test(line) && !line.includes(':') && /^[A-Z0-9]/.test(line) && line.split(' ').length <= 8) {
      currentSection = line;
      continue;
    }

    // Pattern 1: "Term: definition / explanation" or "Term — explanation"
    const defMatch = line.match(/^([A-Za-z0-9α-ωΑ-Ω\s/+()'-]{3,58}?)\s*(?::|—|–)\s+(.{18,})$/);
    if (defMatch) {
      const term = defMatch[1].replace(/^[•\-*▪►]\s*/, '').trim();
      const body = defMatch[2].trim();
      if (term.length >= 3 && body.length >= 16) {
        const q = `[...] — ${body}`;
        const key = q.toLowerCase().slice(0, 120);
        if (!seenQ.has(key)) {
          seenQ.add(key);
          cards.push({
            q,
            a: `${term}\n\n${body}\n\nRef: ${bookTitle}, p. ${page}`,
            type: 'cloze',
            section: currentSection,
            page,
            yield: 'medium',
            why: '',
            chain: '',
            tags: [chapter.replace(/\s+/g, '_'), `p${page}`],
          });
        }
        continue;
      }
    }

    // Pattern 2: Bullet or clinical statement with an arrow ("→" / "->") or causal cue
    const cleanLine = line.replace(/^[•\-*▪►]\s*/, '').trim();
    const arrowMatch = cleanLine.match(/^(.{12,110}?)\s*(?:→|->|=>|causes|leads to|results in|characterized by|presents with|treated with)\s+(.{10,})$/i);
    if (arrowMatch) {
      const lhs = arrowMatch[1].trim();
      const rhs = arrowMatch[2].trim();
      const q = `${lhs} → [...]`;
      const key = q.toLowerCase().slice(0, 120);
      if (!seenQ.has(key)) {
        seenQ.add(key);
        cards.push({
          q,
          a: `${rhs}\n\n${cleanLine}\n\nRef: ${bookTitle}, p. ${page}`,
          type: 'cloze',
          section: currentSection,
          page,
          yield: 'medium',
          why: '',
          chain: `${lhs} → ${rhs}`.slice(0, 110),
          tags: [chapter.replace(/\s+/g, '_'), `p${page}`],
        });
      }
    }
  }

  // Fallback: if dense prose had no colons/arrows, synthesize up to 3 clean summary cards from paragraphs
  if (!cards.length && text.length >= 80) {
    const sentences = text
      .replace(/\s+/g, ' ')
      .split(/(?<=[.!?])\s+/)
      .filter((s) => s.length >= 35 && s.length <= 260)
      .slice(0, 4);
    for (const s of sentences) {
      const m = s.match(/^([A-Z][A-Za-z0-9\s/-]{2,42}?)\s+(is|are|causes|inhibits|blocks|activates|presents|occurs|produces)\s+(.+)$/);
      if (m) {
        cards.push({
          q: `[...] ${m[2]} ${m[3]}`,
          a: `${m[1]}\n\n${s}\n\nRef: ${bookTitle}, p. ${page}`,
          type: 'cloze',
          section: currentSection,
          page,
          yield: 'medium',
          why: '',
          chain: '',
          tags: [chapter.replace(/\s+/g, '_'), `p${page}`],
        });
      }
    }
  }

  return cards;
}

/**
 * Resolves a PDF's outline (bookmarks) into ordered chapter ranges `{ title, startPage, endPage }`.
 * Falls back to clean 25-page chapters when the PDF has no outline.
 */
export async function inspectPdfChapters(pdf, bookTitle = 'Book') {
  const numPages = pdf.numPages || 0;
  let chapters = [];

  try {
    const outline = await pdf.getOutline();
    if (Array.isArray(outline) && outline.length) {
      const resolved = [];
      for (const item of outline) {
        let dest = item.dest;
        if (typeof dest === 'string') dest = await pdf.getDestination(dest).catch(() => null);
        if (!Array.isArray(dest) || !dest[0]) continue;
        const pageIdx = await pdf.getPageIndex(dest[0]).catch(() => -1);
        if (pageIdx >= 0) {
          resolved.push({
            title: String(item.title || '').replace(/\s+/g, ' ').trim() || `Section ${resolved.length + 1}`,
            startPage: pageIdx + 1,
          });
        }
      }
      // Sort by startPage and deduplicate identical start pages
      resolved.sort((a, b) => a.startPage - b.startPage);
      const unique = [];
      for (const r of resolved) {
        if (!unique.length || unique[unique.length - 1].startPage !== r.startPage) unique.push(r);
      }
      for (let i = 0; i < unique.length; i++) {
        const start = unique[i].startPage;
        const end = i + 1 < unique.length ? Math.max(start, unique[i + 1].startPage - 1) : numPages;
        chapters.push({
          id: `ch-${i + 1}`,
          title: unique[i].title,
          startPage: start,
          endPage: Math.min(numPages, end),
        });
      }
    }
  } catch {
    // Outline unavailable — fall back to fixed page blocks
  }

  if (!chapters.length && numPages > 0) {
    const step = numPages > 200 ? 30 : 20;
    for (let p = 1, idx = 1; p <= numPages; p += step, idx++) {
      const end = Math.min(numPages, p + step - 1);
      chapters.push({
        id: `ch-${idx}`,
        title: `Part ${String(idx).padStart(2, '0')} (pp. ${p}–${end})`,
        startPage: p,
        endPage: end,
      });
    }
  }

  return { bookTitle, numPages, chapters };
}

/**
 * Inspects a PDF file (even 600 MB–1 GB+) using streaming byte-range chunks without loading it into RAM.
 */
export async function inspectBookPdf(file) {
  const pdfjsLib = await loadPdfJs();
  const pdf = await openPdfBlob(pdfjsLib, file);
  const bookTitle = String(file.name || 'Medical Book').replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
  const info = await inspectPdfChapters(pdf, bookTitle);
  return { ...info, pdf, pdfjsLib, sizeMb: +(file.size / 1048576).toFixed(1) };
}

/** Extracts clean line-rebuilt text from a single PDF.js page. */
async function extractPageText(page) {
  const tc = await page.getTextContent();
  let lastY = null;
  let out = '';
  for (const it of tc.items || []) {
    const str = String(it.str || '');
    if (!str) continue;
    const y = it.transform?.[5];
    if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 4) out += '\n';
    else if (out && !out.endsWith(' ') && !out.endsWith('\n')) out += ' ';
    out += str;
    lastY = y;
  }
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

/**
 * Detects whether a PDF page contains embedded images, diagrams, flowcharts, or tables.
 */
async function detectPageVisuals(page, pdfjsLib) {
  try {
    const ops = await page.getOperatorList();
    const OPS = pdfjsLib.OPS || {};
    let imgOps = 0;
    let drawOps = 0;
    for (const fn of ops.fnArray || []) {
      if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintJpegXObject ||
        fn === OPS.paintImageMaskXObject
      ) {
        imgOps++;
      } else if (fn === OPS.constructPath || fn === OPS.rectangle || fn === OPS.stroke || fn === OPS.fill) {
        drawOps++;
      }
    }
    return { hasImage: imgOps > 0, hasDiagramOrTable: drawOps >= 45, imgOps, drawOps };
  } catch {
    return { hasImage: false, hasDiagramOrTable: false, imgOps: 0, drawOps: 0 };
  }
}

/**
 * Renders a PDF page at crisp high resolution (up to ~1800px wide) as a compact WebP/JPEG Blob
 * so tables, diagrams, flowcharts, and clinical photographs stay sharp and zoomable on phones.
 */
async function renderPageVisualBlob(page) {
  const baseVp = page.getViewport({ scale: 1 });
  const targetWidth = 1700;
  const scale = Math.min(2.4, Math.max(1.5, targetWidth / Math.max(1, baseVp.width)));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const blob = await new Promise((resolve) => {
    canvas.toBlob(
      (b) => {
        if (b) return resolve(b);
        canvas.toBlob(resolve, 'image/jpeg', 0.86);
      },
      'image/webp',
      0.86,
    );
  });
  // Release canvas backing store immediately to keep RAM flat across 800-page books!
  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

/**
 * Adaptively chunks extracted pages by character budget so dense textbook pages are NEVER
 * silently truncated. Any single page exceeding `maxChars` is split cleanly on line boundaries
 * (carrying forward its `[PAGE N]` marker and active subheading) so zero concepts are dropped.
 */
export function chunkBookPages(pageEntries, { maxChars = 4200, maxPages = 2 } = {}) {
  const chunks = [];
  let curText = '';
  let curPages = [];

  const flush = () => {
    if (curText.trim()) {
      chunks.push({ text: curText.trim(), pages: curPages.slice() });
    }
    curText = '';
    curPages = [];
  };

  for (const entry of pageEntries || []) {
    const p = Number(entry?.page) || 1;
    const body = String(entry?.text || '').trim();
    if (body.length < 25) continue;

    const tagged = `[PAGE ${p}]\n${body}`;
    if (tagged.length > maxChars) {
      // Flush any accumulated pages first, then split this dense page cleanly along line boundaries
      flush();
      const lines = body.split('\n');
      let part = '';
      let activeHeading = '';
      let partNum = 1;
      for (const ln of lines) {
        const trimmed = ln.trim();
        if (trimmed.length >= 4 && trimmed.length <= 72 && !/[.!?;]$/.test(trimmed) && /^[A-Z0-9]/.test(trimmed)) {
          activeHeading = trimmed;
        }
        const candidate = part ? `${part}\n${ln}` : ln;
        if (candidate.length + 32 > maxChars && part.length >= 200) {
          chunks.push({ text: `[PAGE ${p} (part ${partNum})]\n${part.trim()}`, pages: [p] });
          partNum++;
          part = activeHeading && !ln.includes(activeHeading) ? `${activeHeading}\n${ln}` : ln;
        } else {
          part = candidate;
        }
      }
      if (part.trim()) {
        chunks.push({ text: `[PAGE ${p}${partNum > 1 ? ` (part ${partNum})` : ''}]\n${part.trim()}`, pages: [p] });
      }
      continue;
    }

    if (curPages.length >= maxPages || (curText && curText.length + tagged.length + 2 > maxChars)) {
      flush();
    }
    curText = curText ? `${curText}\n\n${tagged}` : tagged;
    curPages.push(p);
  }
  flush();
  return chunks;
}

/** Normalizes an AI or offline card into a ready-to-store SmartMedicineLM flashcard. */
function buildStoredCard(raw, { bookTitle, chapterTitle, mediaId = null, existingKeys, now }) {
  let q = String(raw.q || '').trim();
  let a = String(raw.a || '').trim();
  let type = raw.type === 'cloze' ? 'cloze' : 'basic';

  // Render {{c1::...}} syntax cleanly if AI emitted Anki Cloze markup
  if (/\{\{c\d+::/.test(q)) {
    const rendered = renderClozeCard(q, 0, a);
    if (rendered?.q && rendered?.a) {
      q = rendered.q;
      a = rendered.a;
      type = 'cloze';
    }
  }
  if (!q || !a) return null;

  const pageNum = Number(raw.page) || 1;
  if (!a.includes(`p. ${pageNum}`)) a = `${a}\n\nRef: ${bookTitle}, p. ${pageNum}`;

  const sec = String(raw.section || '').trim();
  const deckParts = [bookTitle, chapterTitle];
  if (sec && sec.toLowerCase() !== chapterTitle.toLowerCase()) deckParts.push(sec);
  const deck = deckParts.join('::');

  const key = `${deck.toLowerCase()}::${q.toLowerCase()}`;
  if (existingKeys.has(key)) return null;
  existingKeys.add(key);

  const customCheck = String(raw.check || '').trim();
  return {
    id: uid('bookcard'),
    q,
    a,
    type,
    why: String(raw.why || '').trim(),
    whyChain: String(raw.chain || '').trim(),
    whyCheck: customCheck || (raw.why ? `Why is this true? Derive the mechanism (p. ${pageNum}).` : ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8) : [],
    deck,
    category: 'anki',
    topic: deck,
    bookTitle,
    page: pageNum,
    mediaId: mediaId || null,
    conceptId: null,
    source: 'anki',
    chatId: null,
    createdAt: now,
    due: now,
    interval: 0,
    state: 'new',
    reps: 0,
    lapses: 0,
    successes: 0,
    failures: 0,
  };
}

/**
 * Synthesizes selected chapters of a PDF (including 600 MB+ books!) into flashcards + high-res
 * diagram/table visuals and saves them continuously into IndexedDB `flashcards` & `files`.
 * Uses adaptive character-budgeted chunking + automatic zero-skip continuation sweeps so dense
 * textbooks never lose concepts or topics.
 */
export async function synthesizeBookToAnki({
  pdf,
  pdfjsLib,
  bookTitle,
  chapters,
  mode = 'ai', // 'ai' | 'offline'
  captureVisuals = true,
  exam = 'step1',
  signal = { aborted: false },
  onProgress = () => {},
}) {
  const existingKeys = new Set(
    (await db.all('flashcards')).map((c) => `${String(c.deck || '').toLowerCase()}::${String(c.q || '').trim().toLowerCase()}`),
  );

  const totalPages = chapters.reduce((s, ch) => s + Math.max(0, ch.endPage - ch.startPage + 1), 0);
  let pagesDone = 0;
  let cardsAdded = 0;
  let visualsCaptured = 0;
  const topicsCoveredSet = new Set();
  let generateJsonFn = null;
  if (mode === 'ai') {
    const mod = await import('./ai-tasks.js');
    generateJsonFn = mod.generateJson;
  }

  const emitProgress = (msg) =>
    onProgress({
      pagesDone,
      totalPages,
      cardsAdded,
      visualsCaptured,
      topicsCovered: topicsCoveredSet.size,
      message: msg,
      status: msg,
    });

  for (const ch of chapters) {
    if (signal.aborted) break;
    const READ_WINDOW = mode === 'ai' ? 2 : 6;

    for (let pStart = ch.startPage; pStart <= ch.endPage; pStart += READ_WINDOW) {
      if (signal.aborted) break;
      const pEnd = Math.min(ch.endPage, pStart + READ_WINDOW - 1);
      const pageEntries = [];
      const pageMedia = new Map(); // pageNum -> mediaId
      const visualReviewCards = [];
      const now = Date.now();

      for (let p = pStart; p <= pEnd; p++) {
        if (signal.aborted) break;
        const page = await pdf.getPage(p);
        const pageText = await extractPageText(page);
        const vis = captureVisuals ? await detectPageVisuals(page, pdfjsLib) : { hasImage: false, hasDiagramOrTable: false };
        const isScanned = pageText.length < 60;

        let mediaId = null;
        if (captureVisuals && (vis.hasImage || vis.hasDiagramOrTable || isScanned)) {
          const blob = await renderPageVisualBlob(page);
          if (blob) {
            mediaId = uid('bvis');
            await db.put('files', { id: mediaId, blob, mime: blob.type || 'image/webp', bookTitle, page: p });
            pageMedia.set(p, mediaId);
            visualsCaptured++;

            // Create a dedicated Visual Review card for diagrams/tables/scanned pages!
            const firstHeading = pageText.split('\n').map((x) => x.trim()).find((x) => x.length >= 6 && x.length <= 80) || ch.title;
            const visCard = buildStoredCard(
              {
                q: `Visual Review (${ch.title}, p. ${p}): Recall the key table, diagram, or clinical findings for "${firstHeading}"`,
                a: `Inspect the high-resolution figure/table from ${bookTitle}, p. ${p} below (tap image to zoom).`,
                type: 'basic',
                section: 'Visual Review',
                page: p,
                tags: ['Visual_Review', `p${p}`],
              },
              { bookTitle, chapterTitle: ch.title, mediaId, existingKeys, now },
            );
            if (visCard) visualReviewCards.push(visCard);
          }
        }

        if (pageText.length >= 25) {
          pageEntries.push({ page: p, text: pageText });
        }
        page.cleanup?.();
        pagesDone++;
        emitProgress(`Reading ${ch.title} · p. ${p}/${ch.endPage}`);
      }

      if (signal.aborted) break;

      const batchCards = [...visualReviewCards];
      if (pageEntries.length) {
        if (mode === 'ai' && generateJsonFn) {
          // Adaptive chunking guarantees dense pages are never truncated & get full dedicated attention
          const chunks = chunkBookPages(pageEntries, { maxChars: 4200, maxPages: 2 });
          for (let ci = 0; ci < chunks.length; ci++) {
            if (signal.aborted) break;
            const chunk = chunks[ci];
            const pageLabel = chunk.pages.length > 1 ? `pp. ${chunk.pages[0]}–${chunk.pages[chunk.pages.length - 1]}` : `p. ${chunk.pages[0]}`;
            emitProgress(`Deep AI synthesis: ${ch.title} (${pageLabel}${chunks.length > 1 ? `, part ${ci + 1}/${chunks.length}` : ''})…`);

            try {
              const alreadyCovered = [];
              // Pass 1: Exhaustive SmartMedicineLM synthesis; Pass 2 (only if AI reports hasMore=true): zero-skip sweep
              for (let pass = 0; pass < 2; pass++) {
                if (signal.aborted) break;
                if (pass === 1) {
                  emitProgress(`Zero-skip completeness sweep: ${ch.title} (${pageLabel})…`);
                }
                const res = await generateJsonFn('bookcards', {
                  bookTitle,
                  chapter: ch.title,
                  text: chunk.text,
                  exam,
                  maxCards: pass === 0 ? 20 : 14,
                  alreadyCovered: pass === 1 ? alreadyCovered : undefined,
                });

                for (const t of res?.topicsCovered || []) {
                  const cleanT = String(t || '').trim();
                  if (cleanT) {
                    topicsCoveredSet.add(cleanT.toLowerCase());
                    alreadyCovered.push(cleanT);
                  }
                }

                let passAdded = 0;
                for (const item of res?.cards || []) {
                  const pNum = Number(item.page) || chunk.pages[0] || pStart;
                  const stored = buildStoredCard(item, {
                    bookTitle,
                    chapterTitle: ch.title,
                    mediaId: pageMedia.get(pNum) || pageMedia.values().next().value || null,
                    existingKeys,
                    now,
                  });
                  if (stored) {
                    batchCards.push(stored);
                    passAdded++;
                    if (alreadyCovered.length < 40) alreadyCovered.push(stored.q.slice(0, 90));
                  }
                }

                // Only trigger pass 2 when the AI explicitly flags remaining concepts and pass 1 produced cards
                if (!res?.hasMore || passAdded === 0) break;
              }
            } catch {
              // Graceful fallback to offline extractor for this chunk so progress is NEVER lost!
              for (const p of chunk.pages) {
                const entry = pageEntries.find((e) => e.page === p);
                if (!entry) continue;
                const off = extractOfflineCardsFromPageText(entry.text, { bookTitle, chapter: ch.title, page: p });
                for (const item of off) {
                  const stored = buildStoredCard(item, {
                    bookTitle,
                    chapterTitle: ch.title,
                    mediaId: pageMedia.get(p) || null,
                    existingKeys,
                    now,
                  });
                  if (stored) batchCards.push(stored);
                }
              }
            }
          }
        } else {
          for (const entry of pageEntries) {
            const off = extractOfflineCardsFromPageText(entry.text, { bookTitle, chapter: ch.title, page: entry.page });
            for (const item of off) {
              const stored = buildStoredCard(item, {
                bookTitle,
                chapterTitle: ch.title,
                mediaId: pageMedia.get(entry.page) || null,
                existingKeys,
                now,
              });
              if (stored) batchCards.push(stored);
            }
          }
        }
      }

      if (batchCards.length) {
        await db.putMany('flashcards', batchCards);
        cardsAdded += batchCards.length;
      }

      emitProgress(`Saved ${ch.title} pp. ${pStart}–${pEnd}`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return {
    pagesDone,
    totalPages,
    cardsAdded,
    visualsCaptured,
    topicsCovered: topicsCoveredSet.size,
    aborted: Boolean(signal.aborted),
  };
}
