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
        const rawTitle = unique[i].title;
        const isJunkTitle = !rawTitle || /^\d{6,}$/.test(rawTitle) || /^(untitled|bookmark|page\s*\d*)$/i.test(rawTitle);
        chapters.push({
          id: `ch-${i + 1}`,
          title: isJunkTitle ? `Section ${String(i + 1).padStart(2, '0')} (pp. ${start}–${Math.min(numPages, end)})` : rawTitle,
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

export const BOOK_JOB_KEY = 'sm_book_anki_job_v1';
const CACHED_PDF_KEY = 'bjob_active_pdf';

/** Bounded-concurrency async worker pool for 3x faster AI synthesis without overwhelming the server. */
export async function runPool(items, concurrency, worker, signal = { aborted: false }) {
  const limit = Math.max(1, Math.min(Number(concurrency) || 1, items.length || 1));
  let idx = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (idx < items.length) {
      if (signal?.aborted) return;
      const current = idx++;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
}

export function loadBookJobCheckpoint() {
  try {
    const raw = localStorage.getItem(BOOK_JOB_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveBookJobCheckpoint(job) {
  if (!job) return;
  try {
    const slim = {
      id: job.id,
      bookTitle: job.bookTitle,
      docId: job.docId || null,
      cachedPdfKey: job.cachedPdfKey || null,
      sizeMb: job.sizeMb || 0,
      numPages: job.numPages || 0,
      chapters: job.chapters || [],
      mode: job.mode || 'ai',
      captureVisuals: job.captureVisuals !== false,
      exam: job.exam || 'step1',
      status: job.status || 'paused', // 'running' | 'paused' | 'done' | 'error'
      completedPages: Array.isArray(job.completedPages) ? job.completedPages : [...(job.completedPages || [])],
      totalPages: job.totalPages || 0,
      cardsAdded: job.cardsAdded || 0,
      visualsCaptured: job.visualsCaptured || 0,
      topicsCovered: job.topicsCovered || 0,
      message: job.message || '',
      logs: Array.isArray(job.logs) ? job.logs.slice(-160) : [],
      updatedAt: Date.now(),
    };
    localStorage.setItem(BOOK_JOB_KEY, JSON.stringify(slim));
  } catch {
    // ignore storage quota / private mode
  }
}

export function clearBookJobCheckpoint() {
  try {
    localStorage.removeItem(BOOK_JOB_KEY);
  } catch {
    // ignore
  }
}

/** Runs an async task with a strict timeout AND instant cancellation when `jobSignal` is aborted. */
export async function callWithTimeout(fn, timeoutMs, jobSignal) {
  const ac = new AbortController();
  const abortNow = () => ac.abort(new Error('Aborted'));
  if (jobSignal?.aborted) {
    abortNow();
    throw new Error('Aborted');
  }
  if (jobSignal?.controllers) jobSignal.controllers.add(ac);
  const timer = setTimeout(() => ac.abort(new Error('Request timed out')), timeoutMs);
  try {
    return await fn(ac.signal);
  } finally {
    clearTimeout(timer);
    if (jobSignal?.controllers) jobSignal.controllers.delete(ac);
  }
}

/**
 * Synthesizes selected chapters of a PDF (including 600 MB+ books!) into flashcards + high-res
 * diagram/table visuals and saves them continuously into IndexedDB `flashcards` & `files`.
 * Uses 5x parallel fast AI workers, 3-page adaptive chunking, strict 45s per-request timeout
 * (never hangs on phone sleep), zero-skip sweeps, and per-page checkpointing.
 */
export async function synthesizeBookToAnki({
  pdf,
  pdfjsLib,
  bookTitle,
  chapters,
  mode = 'ai', // 'ai' | 'offline'
  captureVisuals = true,
  exam = 'step1',
  concurrency = 5,
  requestTimeoutMs = 45000,
  completedPages = [],
  initialCardsAdded = 0,
  initialVisualsCaptured = 0,
  initialTopicsCovered = 0,
  signal = { aborted: false },
  onProgress = () => {},
  onLog = () => {},
  onPageDone = () => {},
}) {
  const existingKeys = new Set(
    (await db.all('flashcards')).map((c) => `${String(c.deck || '').toLowerCase()}::${String(c.q || '').trim().toLowerCase()}`),
  );
  const doneSet = new Set((completedPages || []).map((n) => Number(n)));

  const totalPages = chapters.reduce((s, ch) => s + Math.max(0, ch.endPage - ch.startPage + 1), 0);
  let pagesDone = 0;
  for (const ch of chapters) {
    for (let p = ch.startPage; p <= ch.endPage; p++) {
      if (doneSet.has(p)) pagesDone++;
    }
  }
  const startPagesDone = pagesDone;
  const startedAt = Date.now();
  let cardsAdded = Number(initialCardsAdded) || 0;
  let visualsCaptured = Number(initialVisualsCaptured) || 0;
  const topicsCoveredSet = new Set();
  const baseTopics = Number(initialTopicsCovered) || 0;

  let generateJsonFn = null;
  if (mode === 'ai') {
    const mod = await import('./ai-tasks.js');
    generateJsonFn = mod.generateJson;
  }

  const log = (level, text) => onLog({ ts: Date.now(), level, text });
  const emitProgress = (msg) => {
    const elapsedMin = Math.max(0.05, (Date.now() - startedAt) / 60000);
    const doneThisRun = Math.max(0, pagesDone - startPagesDone);
    const pagesPerMin = doneThisRun >= 2 ? +(doneThisRun / elapsedMin).toFixed(1) : 0;
    const remaining = Math.max(0, totalPages - pagesDone);
    const etaMin = pagesPerMin > 0 ? Math.max(1, Math.round(remaining / pagesPerMin)) : 0;
    onProgress({
      pagesDone,
      totalPages,
      cardsAdded,
      visualsCaptured,
      topicsCovered: baseTopics + topicsCoveredSet.size,
      pagesPerMin,
      etaMin,
      completedPages: [...doneSet],
      message: msg,
      status: msg,
    });
  };

  if (pagesDone > 0) {
    log('info', `Resuming "${bookTitle}" — skipping ${pagesDone} already-converted page${pagesDone === 1 ? '' : 's'}.`);
  } else {
    log('info', `Started "${bookTitle}" (${totalPages} pages · ${mode === 'ai' ? `Fast Deep AI ${concurrency}× parallel` : 'Instant Offline'}).`);
  }

  for (const ch of chapters) {
    if (signal.aborted) break;
    const READ_WINDOW = mode === 'ai' ? Math.max(12, concurrency * 3) : 20;

    for (let pStart = ch.startPage; pStart <= ch.endPage; pStart += READ_WINDOW) {
      if (signal.aborted) break;
      const pEnd = Math.min(ch.endPage, pStart + READ_WINDOW - 1);
      const pendingPages = [];
      for (let p = pStart; p <= pEnd; p++) {
        if (!doneSet.has(p)) pendingPages.push(p);
      }
      if (!pendingPages.length) continue;

      const pageEntries = [];
      const pageMedia = new Map(); // pageNum -> mediaId
      const visualReviewCards = [];
      const now = Date.now();

      for (const p of pendingPages) {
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
        } else {
          doneSet.add(p);
          pagesDone++;
          onPageDone(p);
        }
        page.cleanup?.();
        emitProgress(`Reading ${ch.title} · p. ${p}/${ch.endPage}`);
      }

      if (signal.aborted) break;

      if (visualReviewCards.length) {
        await db.putMany('flashcards', visualReviewCards);
        cardsAdded += visualReviewCards.length;
        log('info', `Captured ${visualReviewCards.length} high-res visual${visualReviewCards.length === 1 ? '' : 's'} in ${ch.title} (pp. ${pendingPages[0]}–${pendingPages[pendingPages.length - 1]}).`);
      }

      if (pageEntries.length) {
        if (mode === 'ai' && generateJsonFn) {
          const chunks = chunkBookPages(pageEntries, { maxChars: 7500, maxPages: 3 });
          const pageChunkRemaining = new Map();
          for (const ck of chunks) {
            for (const p of ck.pages) pageChunkRemaining.set(p, (pageChunkRemaining.get(p) || 0) + 1);
          }

          emitProgress(`Fast Deep AI (${Math.min(concurrency, chunks.length)}× parallel): ${ch.title} pp. ${pendingPages[0]}–${pendingPages[pendingPages.length - 1]}…`);
          log('info', `Synthesizing ${ch.title} pp. ${pendingPages[0]}–${pendingPages[pendingPages.length - 1]} (${chunks.length} chunk${chunks.length === 1 ? '' : 's'}, ${Math.min(concurrency, chunks.length)}× parallel)…`);

          await runPool(
            chunks,
            concurrency,
            async (chunk) => {
              if (signal.aborted) return;
              const pageLabel = chunk.pages.length > 1 ? `pp. ${chunk.pages[0]}–${chunk.pages[chunk.pages.length - 1]}` : `p. ${chunk.pages[0]}`;
              const chunkCards = [];
              let swept = false;

              try {
                const alreadyCovered = [];
                for (let pass = 0; pass < 2; pass++) {
                  if (signal.aborted) return;
                  if (pass === 1) {
                    swept = true;
                    emitProgress(`Zero-skip sweep: ${ch.title} (${pageLabel})…`);
                  }
                  const res = await callWithTimeout(
                    (reqSignal) =>
                      generateJsonFn(
                        'bookcards',
                        {
                          bookTitle,
                          chapter: ch.title,
                          text: chunk.text,
                          exam,
                          maxCards: pass === 0 ? 22 : 12,
                          alreadyCovered: pass === 1 ? alreadyCovered : undefined,
                        },
                        { signal: reqSignal },
                      ),
                    requestTimeoutMs,
                    signal,
                  );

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
                      now: Date.now(),
                    });
                    if (stored) {
                      chunkCards.push(stored);
                      passAdded++;
                      if (alreadyCovered.length < 40) alreadyCovered.push(stored.q.slice(0, 90));
                    }
                  }
                  // Trigger pass 2 ONLY if AI flags remaining concepts on a genuinely dense chunk
                  if (!res?.hasMore || passAdded === 0 || chunk.text.length < 4500) break;
                }
              } catch (err) {
                if (signal.aborted) return;
                log('warn', `AI timeout/busy on ${pageLabel} (${err?.message || 'fallback'}) — extracted offline so queue keeps flying.`);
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
                      now: Date.now(),
                    });
                    if (stored) chunkCards.push(stored);
                  }
                }
              }

              if (signal.aborted) return;
              if (chunkCards.length) {
                await db.putMany('flashcards', chunkCards);
                cardsAdded += chunkCards.length;
              }
              for (const p of chunk.pages) {
                const rem = (pageChunkRemaining.get(p) || 1) - 1;
                pageChunkRemaining.set(p, rem);
                if (rem <= 0 && !doneSet.has(p)) {
                  doneSet.add(p);
                  pagesDone++;
                  onPageDone(p);
                }
              }
              log('ok', `${ch.title} ${pageLabel} — +${chunkCards.length} cards${swept ? ' (zero-skip sweep)' : ''}`);
              emitProgress(`Saved ${ch.title} ${pageLabel}`);
            },
            signal,
          );
        } else {
          const offBatch = [];
          for (const entry of pageEntries) {
            if (signal.aborted) break;
            const off = extractOfflineCardsFromPageText(entry.text, { bookTitle, chapter: ch.title, page: entry.page });
            for (const item of off) {
              const stored = buildStoredCard(item, {
                bookTitle,
                chapterTitle: ch.title,
                mediaId: pageMedia.get(entry.page) || null,
                existingKeys,
                now,
              });
              if (stored) offBatch.push(stored);
            }
            doneSet.add(entry.page);
            pagesDone++;
            onPageDone(entry.page);
          }
          if (offBatch.length) {
            await db.putMany('flashcards', offBatch);
            cardsAdded += offBatch.length;
          }
          log('ok', `${ch.title} pp. ${pendingPages[0]}–${pendingPages[pendingPages.length - 1]} — +${offBatch.length} offline cards`);
          emitProgress(`Saved ${ch.title} pp. ${pendingPages[0]}–${pendingPages[pendingPages.length - 1]}`);
        }
      }

      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return {
    pagesDone,
    totalPages,
    cardsAdded,
    visualsCaptured,
    topicsCovered: baseTopics + topicsCoveredSet.size,
    completedPages: [...doneSet],
    aborted: Boolean(signal.aborted),
  };
}

/* ------------------------------------------------------------------ Persistent Background Job Runner */
let activeJob = null; // live state object shared across tab switches
let activeSignal = null;
let activePdfFile = null; // held in memory for current session (even 600 MB+ external files)
let wakeLockSentinel = null;
const jobListeners = new Set();
let unloadBound = false;

async function setWakeLock(enable) {
  try {
    if (enable && typeof navigator !== 'undefined' && navigator.wakeLock?.request) {
      if (!wakeLockSentinel) wakeLockSentinel = await navigator.wakeLock.request('screen');
    } else if (!enable && wakeLockSentinel) {
      await wakeLockSentinel.release().catch(() => {});
      wakeLockSentinel = null;
    }
  } catch {
    wakeLockSentinel = null;
  }
}

function abortActiveSignal() {
  if (!activeSignal) return;
  activeSignal.aborted = true;
  if (activeSignal.controllers) {
    for (const ac of activeSignal.controllers) {
      try { ac.abort(new Error('Stopped')); } catch { /* ignore */ }
    }
    activeSignal.controllers.clear();
  }
}

function notifyJobListeners() {
  for (const fn of jobListeners) {
    try { fn(activeJob); } catch { /* ignore */ }
  }
}

function bindUnloadGuard(enable) {
  if (typeof window === 'undefined') return;
  const handler = (e) => {
    if (activeJob?.status === 'running') {
      e.preventDefault();
      e.returnValue = '';
    }
  };
  if (enable && !unloadBound) {
    window.addEventListener('beforeunload', handler);
    unloadBound = handler;
  } else if (!enable && unloadBound) {
    window.removeEventListener('beforeunload', unloadBound);
    unloadBound = false;
  }
}

export function getActiveBookJob() {
  if (activeJob) return activeJob;
  const saved = loadBookJobCheckpoint();
  if (saved) activeJob = saved;
  return activeJob;
}

export function subscribeBookJob(fn) {
  jobListeners.add(fn);
  return () => jobListeners.delete(fn);
}

export function stopBookJob() {
  abortActiveSignal();
  setWakeLock(false);
  if (activeJob && activeJob.status === 'running') {
    activeJob.status = 'paused';
    activeJob.message = `Paused at ${activeJob.completedPages?.length || 0}/${activeJob.totalPages} pages — click Continue anytime.`;
    activeJob.logs = [...(activeJob.logs || []), { ts: Date.now(), level: 'warn', text: activeJob.message }].slice(-160);
    saveBookJobCheckpoint(activeJob);
    bindUnloadGuard(false);
    notifyJobListeners();
  }
}

export async function discardBookJob() {
  abortActiveSignal();
  activeSignal = null;
  activeJob = null;
  activePdfFile = null;
  setWakeLock(false);
  bindUnloadGuard(false);
  clearBookJobCheckpoint();
  await db.del('files', CACHED_PDF_KEY).catch(() => {});
  notifyJobListeners();
}

/**
 * Starts a new conversion OR continues a paused/refreshed conversion from the exact next page.
 * Runs at module scope so switching tabs inside SmartMedicineLM never interrupts it.
 */
export async function startOrResumeBookJob({
  file = null,
  docId = null,
  bookTitle = 'Medical Book',
  chapters = [],
  mode = 'ai',
  captureVisuals = true,
  exam = 'step1',
  resume = false,
  onComplete = null,
} = {}) {
  if (activeJob?.status === 'running') return activeJob;

  const existing = resume ? getActiveBookJob() : null;
  const targetDocId = docId || existing?.docId || null;
  let pdfBlob = file || activePdfFile || null;

  if (!pdfBlob && targetDocId) {
    const rec = await db.get('files', targetDocId).catch(() => null);
    if (rec?.blob) pdfBlob = rec.blob;
  }
  if (!pdfBlob && existing?.cachedPdfKey) {
    const rec = await db.get('files', existing.cachedPdfKey).catch(() => null);
    if (rec?.blob) pdfBlob = rec.blob;
  }
  if (!pdfBlob) {
    throw new Error('NEED_PDF_REATTACH');
  }

  activePdfFile = pdfBlob;
  let cachedPdfKey = existing?.cachedPdfKey || null;
  // Cache external PDFs in local IndexedDB when under 150 MB so even a full browser refresh auto-resumes hands-free
  if (!targetDocId && !cachedPdfKey && pdfBlob.size && pdfBlob.size <= 150 * 1024 * 1024) {
    try {
      await db.put('files', { id: CACHED_PDF_KEY, blob: pdfBlob, name: bookTitle });
      cachedPdfKey = CACHED_PDF_KEY;
    } catch {
      cachedPdfKey = null;
    }
  }

  const jobChapters = existing?.chapters?.length ? existing.chapters : chapters;
  const totalPages = jobChapters.reduce((s, ch) => s + Math.max(0, ch.endPage - ch.startPage + 1), 0);

  activeJob = {
    id: existing?.id || uid('bjob'),
    bookTitle: existing?.bookTitle || bookTitle,
    docId: targetDocId,
    cachedPdfKey,
    sizeMb: existing?.sizeMb || +(pdfBlob.size / 1048576).toFixed(1),
    numPages: existing?.numPages || totalPages,
    chapters: jobChapters,
    mode: existing?.mode || mode,
    captureVisuals: existing ? existing.captureVisuals !== false : captureVisuals,
    exam: existing?.exam || exam,
    status: 'running',
    completedPages: Array.isArray(existing?.completedPages) ? existing.completedPages.slice() : [],
    totalPages,
    pagesDone: Array.isArray(existing?.completedPages) ? existing.completedPages.length : 0,
    cardsAdded: existing?.cardsAdded || 0,
    visualsCaptured: existing?.visualsCaptured || 0,
    topicsCovered: existing?.topicsCovered || 0,
    pagesPerMin: 0,
    etaMin: 0,
    message: resume ? 'Resuming conversion…' : 'Opening PDF locally…',
    logs: Array.isArray(existing?.logs) ? existing.logs.slice(-160) : [],
  };

  activeSignal = { aborted: false, controllers: new Set() };
  bindUnloadGuard(true);
  setWakeLock(true);
  saveBookJobCheckpoint(activeJob);
  notifyJobListeners();

  // Run asynchronously in module background so UI navigation never cancels it
  (async () => {
    let pdf = null;
    try {
      const pdfjsLib = await loadPdfJs();
      pdf = await openPdfBlob(pdfjsLib, pdfBlob);
      const res = await synthesizeBookToAnki({
        pdf,
        pdfjsLib,
        bookTitle: activeJob.bookTitle,
        chapters: activeJob.chapters,
        mode: activeJob.mode,
        captureVisuals: activeJob.captureVisuals,
        exam: activeJob.exam,
        concurrency: 5,
        requestTimeoutMs: 45000,
        completedPages: activeJob.completedPages,
        initialCardsAdded: activeJob.cardsAdded,
        initialVisualsCaptured: activeJob.visualsCaptured,
        initialTopicsCovered: activeJob.topicsCovered,
        signal: activeSignal,
        onLog: (entry) => {
          if (!activeJob) return;
          activeJob.logs = [...(activeJob.logs || []), entry].slice(-160);
          saveBookJobCheckpoint(activeJob);
          notifyJobListeners();
        },
        onProgress: (p) => {
          if (!activeJob) return;
          activeJob.pagesDone = p.pagesDone;
          activeJob.totalPages = p.totalPages;
          activeJob.cardsAdded = p.cardsAdded;
          activeJob.visualsCaptured = p.visualsCaptured;
          activeJob.topicsCovered = p.topicsCovered;
          activeJob.pagesPerMin = p.pagesPerMin || 0;
          activeJob.etaMin = p.etaMin || 0;
          activeJob.completedPages = p.completedPages;
          activeJob.message = p.message;
          saveBookJobCheckpoint(activeJob);
          notifyJobListeners();
        },
      });

      if (!activeJob) return;
      activeJob.pagesDone = res.pagesDone;
      activeJob.cardsAdded = res.cardsAdded;
      activeJob.visualsCaptured = res.visualsCaptured;
      activeJob.topicsCovered = res.topicsCovered;
      activeJob.completedPages = res.completedPages;
      activeJob.status = res.aborted ? 'paused' : 'done';
      activeJob.message = res.aborted
        ? `Paused at ${res.pagesDone}/${res.totalPages} pages (${res.cardsAdded} cards saved). Click Continue to resume.`
        : `Completed ${res.pagesDone}/${res.totalPages} pages — ${res.cardsAdded} cards across ${res.topicsCovered} topics & ${res.visualsCaptured} visuals!`;
      activeJob.logs = [
        ...(activeJob.logs || []),
        { ts: Date.now(), level: res.aborted ? 'warn' : 'ok', text: activeJob.message },
      ].slice(-160);

      if (res.aborted) {
        saveBookJobCheckpoint(activeJob);
      } else {
        clearBookJobCheckpoint();
        await db.del('files', CACHED_PDF_KEY).catch(() => {});
      }
      setWakeLock(false);
      bindUnloadGuard(false);
      notifyJobListeners();
      if (typeof onComplete === 'function') onComplete(res);
    } catch (err) {
      if (activeJob) {
        activeJob.status = 'paused';
        activeJob.message = `Paused after error: ${err?.message || 'Conversion interrupted'} — click Continue to retry.`;
        activeJob.logs = [...(activeJob.logs || []), { ts: Date.now(), level: 'error', text: activeJob.message }].slice(-160);
        saveBookJobCheckpoint(activeJob);
        setWakeLock(false);
        bindUnloadGuard(false);
        notifyJobListeners();
      }
    } finally {
      pdf?.destroy?.().catch(() => {});
    }
  })();

  return activeJob;
}

/**
 * Called on app boot / Flashcards load: if a job was running when the page refreshed and its PDF
 * is stored in IndexedDB (Library book or cached PDF), automatically resumes it from the exact page!
 */
export async function autoResumeBookJobIfNeeded(onComplete = null) {
  const saved = getActiveBookJob();
  if (!saved || saved.status !== 'running' || activeSignal) return false;
  if (!saved.docId && !saved.cachedPdfKey) {
    // External 600 MB+ file wasn't cached in IndexedDB quota — mark paused so user gets 1-tap Continue prompt
    saved.status = 'paused';
    saved.message = `Refresh detected at ${saved.completedPages?.length || 0}/${saved.totalPages} pages (${saved.cardsAdded} cards saved). Re-select your PDF to continue right where it left off.`;
    saveBookJobCheckpoint(saved);
    notifyJobListeners();
    return false;
  }
  try {
    await startOrResumeBookJob({ resume: true, onComplete });
    return true;
  } catch {
    saved.status = 'paused';
    saveBookJobCheckpoint(saved);
    notifyJobListeners();
    return false;
  }
}
