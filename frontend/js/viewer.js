import { testedOnPage, testedPagesInDoc, computePdfRenderMetrics, backfillDocumentMappings, isFirstAidDoc, downloadDocumentFile, deleteTestedNote, cleanSectionLabel, isDuplicateNoteText } from './tested-notes.js';
import { generateJson } from './ai-tasks.js';
/* Document viewer (spec §10): thumbnails, navigation, zoom, search, selectable text, page actions. */
import { examShort } from './exams.js';
import { enableHighlighting } from './highlights.js';
import { state } from './state.js';
import { db } from './store.js';
import { $, $$, escapeHtml, safeImageSrc, toast, debounce, confirmDialog } from './ui.js';
import { pageText, search, searchInDocument } from './retrieval.js';
import { imageForModel } from './ingestion.js';
import { composeAndSend } from './chat.js';
import { loadPdfJs } from './lazy-lib.js';
import { openPdfBlob } from './pdf-open.js';

const cache = new Map(); // docId -> pdf proxy (keep at most 2 open)
const autoMappedDocs = new Set(); // docs already synced this session
const cur = { doc: null, pdf: null, page: 1, total: 1, zoom: 1, task: null, imgUrl: null, thumbObserver: null, notesObserver: null, mappedPages: [] };

export function initViewer() {
  $('#viewerBack').addEventListener('click', () => (history.length > 1 ? history.back() : (location.hash = '#/library')));
  $('#pgPrev').addEventListener('click', () => turn(-1));
  $('#pgNext').addEventListener('click', () => turn(1));
  $('#pgInput').addEventListener('change', (e) => go(Number(e.target.value)));
  $('#zoomIn').addEventListener('click', () => setZoom(cur.zoom * 1.2));
  $('#zoomOut').addEventListener('click', () => setZoom(cur.zoom / 1.2));
  $('#zoomFit').addEventListener('click', () => setZoom(1));
  $('#viewerSearchToggle').addEventListener('click', () => {
    const box = $('#viewerSearch');
    box.hidden = !box.hidden;
    if (!box.hidden) $('#viewerSearchInput').focus();
  });
  $('#viewerTextToggle').addEventListener('click', toggleText);
  $('#viewerDownload')?.addEventListener('click', async () => {
    if (!cur.doc) return;
    const btn = $('#viewerDownload');
    const prev = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status"></span>';
    try {
      const res = await downloadDocumentFile(cur.doc, { annotated: true });
      if (res.mode === 'annotated-pdf') toast(`Downloaded annotated PDF (${res.annotatedPages} page${res.annotatedPages === 1 ? '' : 's'} with margin notes).`, 'success', 4000);
      else if (res.mode === 'markdown') toast('Downloaded study notes file (original PDF is on the device where you uploaded it).', 'dark', 4000);
      else toast(`Downloaded "${cur.doc.title}".`, 'success', 3000);
    } catch (err) {
      toast(err?.message || 'Could not download this book.', 'danger');
    } finally {
      btn.disabled = false;
      btn.innerHTML = prev;
    }
  });
  // Full-screen reading: the page fills the screen like any PDF reader, with pins and tested questions.
  $('#viewerFull').addEventListener('click', () => setReading(true));
  $('#readerExit').addEventListener('click', () => setReading(false));
  $('#readerPrev').addEventListener('click', () => turn(-1));
  $('#readerNext').addEventListener('click', () => turn(1));
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && document.body.classList.contains('reading')) setReading(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('reading')) setReading(false);
  });
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#/viewer') && document.body.classList.contains('reading')) setReading(false);
  });
  $('#viewerSearchInput').addEventListener('input', debounce(runSearch, 220));
  $('#viewerResults').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (b) go(Number(b.dataset.page));
  });
  $('#thumbs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (b) go(Number(b.dataset.page));
  });
  $$('[data-page-action]').forEach((b) => b.addEventListener('click', () => pageAction(b.dataset.pageAction)));
  // Select words on the page and "Explain this page" becomes "Explain selection". The action row is
  // never covered by the browser's own menus, so this always works on phones.
  let clearSel;
  document.addEventListener('selectionchange', () => {
    if ($('#view-viewer').hidden) return;
    const sel = getSelection();
    const text = String(sel || '').replace(/\s+/g, ' ').trim();
    const inside = text && sel.rangeCount && $('#stage').contains(sel.getRangeAt(0).commonAncestorContainer);
    if (inside) {
      clearTimeout(clearSel);
      cur.selection = text.slice(0, 1200);
      setExplainLabel();
    } else if (cur.selection) {
      // the tap on the button itself clears the selection first, so remember it a moment longer
      clearTimeout(clearSel);
      clearSel = setTimeout(() => {
        cur.selection = '';
        setExplainLabel();
      }, 1500);
    }
  });
  document.addEventListener('keydown', (e) => {
    if ($('#view-viewer').hidden || e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') turn(1);
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') turn(-1);
  });
  // Swipe left for the next page, right for the previous one (phones and tablets).
  const stage = $('#stage');
  let touch = null;
  stage.addEventListener('touchstart', (e) => {
    touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
  }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (!touch || !cur.doc) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    const zoomedIn = stage.scrollWidth > stage.clientWidth + 4; // panning a zoomed page is not a page turn
    const selecting = String(getSelection() || '').trim().length > 0;
    const dt = Date.now() - touch.t;
    touch = null;
    if (zoomedIn || selecting || Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.6 || dt > 900) return;
    turn(dx < 0 ? 1 : -1);
  }, { passive: true });
  // Redraw only when the width changes (rotating the phone). On phones the address bar slides in
  // and out while you touch the page, which changes only the height; redrawing then would wipe
  // the text you are selecting.
  let resizeTimer;
  let lastWidth = innerWidth;
  window.addEventListener('resize', () => {
    if (innerWidth === lastWidth) return;
    lastWidth = innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => !$('#view-viewer').hidden && cur.pdf && renderPage(), 200);
  });
}

async function loadPdf(docId) {
  if (cache.has(docId)) return cache.get(docId);
  const rec = await db.get('files', docId);
  if (!rec) throw new Error('The original file is missing from this device.');
  const pdfjsLib = await loadPdfJs();
  const pdf = await openPdfBlob(pdfjsLib, rec.blob);
  cache.set(docId, pdf);
  if (cache.size > 2) {
    const [oldId, old] = cache.entries().next().value;
    if (oldId !== docId) {
      old.destroy();
      cache.delete(oldId);
    }
  }
  return pdf;
}

export async function openViewer(docId, page = 1, find = '') {
  const doc = state.documents.find((d) => d.id === docId);
  const stage = $('#stageInner');
  if (!doc) {
    stage.innerHTML = '<div class="empty-block"><i class="bi bi-file-earmark-x"></i><p class="mb-0">This document is no longer in your library.</p></div>';
    $('#viewerTitle').textContent = 'Document not found';
    $('#thumbs').innerHTML = '';
    return;
  }
  const sameDoc = cur.doc?.id === docId;
  cur.doc = doc;
  $('#viewerTitle').textContent = doc.title;
  $('#pageText').hidden = true;
  $('#viewerResults').innerHTML = '';
  $('#viewerSearchInput').value = '';
  const isImage = doc.fileType === 'image';
  $$('.viewer-controls .btn-icon').forEach((b) => (b.disabled = isImage && !['zoomIn', 'zoomOut', 'zoomFit'].includes(b.id)));
  $('#viewerActions [data-page-action="explain"]').innerHTML = `<i class="bi bi-lightbulb me-1"></i>${isImage ? 'Explain this image' : 'Explain this page'}`;

  if (isImage) {
    cur.pdf = null;
    cur.total = 1;
    cur.page = 1;
    if (cur.imgUrl) URL.revokeObjectURL(cur.imgUrl);
    const rec = await db.get('files', docId);
    if (!rec) {
      cur.imgUrl = null;
      stage.innerHTML = `<div class="empty-block"><i class="bi bi-phone"></i><p class="mb-1 fw-semibold">This image is on another device</p><p class="mb-0">It was uploaded on a different device and synced without the image file. Upload it again here to view it.</p></div>`;
      $('#thumbs').innerHTML = '';
      updatePager();
      return;
    }
    cur.imgUrl = URL.createObjectURL(rec.blob);
    const imgSrc = safeImageSrc(cur.imgUrl);
    stage.innerHTML = imgSrc ? `<img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(doc.title)}">` : '';
    $('#thumbs').innerHTML = '';
    updatePager();
    return;
  }

  const missingOriginal = doc.fileType === 'pdf' && !(await db.get('files', docId));
  if (doc.fileType !== 'pdf' || missingOriginal) {
    // Text/DOCX documents (and PDFs synced from another device): show extracted text by page.
    cur.pdf = null;
    cur.total = doc.pageCount || 1;
    cur.page = clamp(page, 1, cur.total);
    $('#thumbs').innerHTML = '';
    cur.missingOriginal = missingOriginal;
    await renderTextPage();
    showFind(find);
    maybeAutoMapFirstAid(doc);
    return;
  }

  try {
    stage.innerHTML = '<div class="empty-block"><div class="spinner-border text-primary" role="status"></div><p class="mt-2 mb-0">Opening…</p></div>';
    cur.pdf = await loadPdf(docId);
    cur.total = cur.pdf.numPages;
    cur.page = clamp(page, 1, cur.total);
    if (!sameDoc) {
      cur.zoom = 1;
      buildThumbs();
    }
    await renderPage();
    showFind(find);
    maybeAutoMapFirstAid(doc);
    try {
      if (matchMedia('(pointer: coarse)').matches && !localStorage.getItem('sm.viewerTip')) {
        localStorage.setItem('sm.viewerTip', '1');
        toast('Swipe to turn pages. Select any words to have them explained.', 'dark', 5000);
      }
    } catch { /* storage blocked */ }
  } catch (err) {
    stage.innerHTML = `<div class="empty-block"><i class="bi bi-exclamation-triangle"></i><p class="mb-0">${escapeHtml(err.message || 'This PDF could not be opened.')}</p></div>`;
  }
}

/**
 * Quietly maps any unmapped past Q&As in IndexedDB onto First Aid (continuing from where previous
 * mapping ended, never duplicating). If new mappings land, refreshes the current page or shows a jump pill.
 */
function maybeAutoMapFirstAid(doc) {
  if (!doc || doc.status !== 'ready' || !isFirstAidDoc(doc) || autoMappedDocs.has(doc.id)) return;
  autoMappedDocs.add(doc.id);
  backfillDocumentMappings(doc, { searchFn: search, verifyFn: (payload) => generateJson('bookpick', payload) })
    .then((res) => {
      if (!res?.newlyMapped || cur.doc?.id !== doc.id) return;
      cur.mappedPages = res.pages;
      toast(`Mapped ${res.newlyMapped} verified exam Q&A${res.newlyMapped === 1 ? '' : 's'} onto ${doc.title} (${res.pages.length} page${res.pages.length === 1 ? '' : 's'}).`, 'success', 4500);
      if (cur.pdf) renderPage();
      else renderTextPage();
    })
    .catch((err) => console.warn('Auto-map skipped', err));
}

/** Opened from "Study these pages": find the passage, so its words are highlighted with their page. */
function showFind(find) {
  if (!find || !find.trim()) return;
  $('#viewerSearch').hidden = false;
  $('#viewerSearchInput').value = find.trim();
  runSearch().then((n) => {
    if (!n) $('#viewerSearch').hidden = true;
  });
  history.replaceState(null, '', `#/viewer/${cur.doc.id}/${cur.page}`);
}

/**
 * "Tested here": each permanently highlighted First Aid fact on the page gets a numbered pin,
 * and the USMLE vignette that tested it sits in the side margin (desktop) or responsive drawer
 * strip (phone/tablet), joined by crisp SVG arrow pointers pointing directly to the highlighted answer.
 */
async function showTestedNotes(sheetEl, docId, page) {
  cur.notesObserver?.disconnect();
  cur.notesObserver = null;
  $('#stage')?.querySelector('.tn-mobile-jump')?.remove();
  $('#stage')?.querySelector('.tn-mapped-bar')?.remove();

  const [notes, mappedPages] = await Promise.all([
    testedOnPage(docId, page).catch(() => []),
    testedPagesInDoc(docId).catch(() => []),
  ]);
  cur.mappedPages = mappedPages;
  if (cur.page !== page) return;
  if (!notes.length) {
    // Even on an unmapped page (e.g. cover/TOC), let the learner jump straight to their mapped First Aid pages.
    if (mappedPages.length) {
      const nextTarget = mappedPages.find((p) => p > page) || mappedPages[0];
      const bar = document.createElement('button');
      bar.type = 'button';
      bar.className = 'tn-mapped-bar';
      const printed = cur.doc?.pageOffset ? nextTarget - cur.doc.pageOffset : nextTarget;
      bar.innerHTML = `<i class="bi bi-pin-angle-fill"></i><span>${mappedPages.length} mapped page${mappedPages.length === 1 ? '' : 's'} in this book · Jump to p. ${printed >= 1 ? printed : nextTarget}</span><i class="bi bi-arrow-right-short"></i>`;
      bar.addEventListener('click', () => go(nextTarget));
      $('#stage')?.prepend(bar);
    }
    return;
  }

  const order = [...new Set(notes.map((n) => n.hlId))];
  const numOf = (id) => order.indexOf(id) + 1;
  const curIdx = mappedPages.indexOf(page);
  const prevMapped = curIdx > 0 ? mappedPages[curIdx - 1] : null;
  const nextMapped = curIdx >= 0 && curIdx < mappedPages.length - 1 ? mappedPages[curIdx + 1] : null;
  const navHtml =
    mappedPages.length > 1
      ? `<span class="tn-nav" aria-label="Jump between mapped pages">
          <button type="button" class="tn-nav-btn" data-jump="${prevMapped || ''}" ${prevMapped ? '' : 'disabled'} title="Previous mapped page" aria-label="Previous mapped page"><i class="bi bi-chevron-left"></i></button>
          <span class="tn-nav-count">${curIdx + 1}/${mappedPages.length}</span>
          <button type="button" class="tn-nav-btn" data-jump="${nextMapped || ''}" ${nextMapped ? '' : 'disabled'} title="Next mapped page" aria-label="Next mapped page"><i class="bi bi-chevron-right"></i></button>
        </span>`
      : '';

  const box = document.createElement('aside');
  box.className = 'tested-notes';
  box.setAttribute('aria-label', 'USMLE vignettes mapped to this page');
  box.innerHTML = `<div class="tn-head"><div class="tn-title"><i class="bi bi-pin-angle-fill me-1"></i>USMLE Notes (${notes.length})</div>${navHtml}</div>${notes
    .map((n) => {
      const isAdd = n.kind === 'addendum' || !n.phrase;
      const num = numOf(n.hlId);
      const preview = n.stem.length > 150 ? `${n.stem.slice(0, 150)}…` : n.stem;
      const sec = cleanSectionLabel(n.section);
      const showConcept = n.concept && !/^(why not the other|what your documents say|common misconception|the physical picture)/i.test(n.concept);
      const showResponse = isAdd && n.response && !isDuplicateNoteText(n.response, n.answer);
      return `<article class="tn-note${isAdd ? ' is-addendum' : ''}" data-hl="${escapeHtml(n.hlId)}">
        <span class="tn-num${isAdd ? ' is-addendum' : ''}" aria-hidden="true">${isAdd ? '+' : num}</span>
        ${isAdd ? `<div class="tn-add-badge">Added to First Aid${sec ? ` · ${escapeHtml(sec)}` : ''}</div>` : ''}
        ${showConcept ? `<div class="tn-concept">${escapeHtml(n.concept)}</div>` : ''}
        ${n.answer ? `<div class="tn-ans"><i class="bi bi-check-circle-fill"></i><span>${escapeHtml(n.answer)}</span></div>` : ''}
        ${n.phrase ? `<div class="tn-phrase">“${escapeHtml(n.phrase.slice(0, 260))}${n.phrase.length > 260 ? '…' : ''}”</div>` : ''}
        ${showResponse ? `<div class="tn-response">${escapeHtml(n.response)}</div>` : ''}
        ${n.why && !isAdd ? `<div class="tn-why"><i class="bi bi-stars"></i><span>${escapeHtml(n.why)}</span></div>` : ''}
        ${n.stem ? `<details class="tn-stem"><summary><span class="tn-stem-label">USMLE Vignette</span> <span class="tn-stem-preview">${escapeHtml(preview)}</span></summary><p class="tn-stem-full">${escapeHtml(n.stem)}</p></details>` : ''}
        <div class="tn-foot">
          <button type="button" class="tn-del" data-hl="${escapeHtml(n.hlId)}" data-msg="${escapeHtml(n.msgId || '')}" title="Remove this mapped note" aria-label="Remove this mapped note"><i class="bi bi-trash"></i></button>
          <a class="tn-open" href="#/chat/${encodeURIComponent(n.chatId)}?msg=${encodeURIComponent(n.msgId || '')}">Open full lesson <i class="bi bi-arrow-right"></i></a>
        </div>
      </article>`;
    })
    .join('')}`;

  const wrap = document.createElement('div');
  wrap.className = 'pdf-with-notes';
  sheetEl.replaceWith(wrap);
  wrap.append(sheetEl, box);

  // Jump between mapped First Aid pages
  box.querySelectorAll('.tn-nav-btn[data-jump]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const targetPage = Number(btn.dataset.jump);
      if (targetPage) go(targetPage);
    })
  );

  // Remove a single mapped note cleanly
  box.querySelectorAll('.tn-del').forEach((delBtn) =>
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await deleteTestedNote(delBtn.dataset.hl, delBtn.dataset.msg);
      if (cur.pdf) renderPage();
      else renderTextPage();
    })
  );

  // Numbered pins anchored in the clean outer left page margin aligned with each highlighted sentence
  // (never placed mid-line on top of textbook words), with vertical collision avoidance.
  const pins = new Map();
  const usedTops = [];
  const base = sheetEl.getBoundingClientRect();
  for (const id of order) {
    const marks = [...sheetEl.querySelectorAll(`mark.hl[data-hl-id="${CSS.escape(id)}"]`)];
    if (!marks.length) continue;
    const r = marks[0].getBoundingClientRect();
    let top = Math.max(4, r.top - base.top + r.height / 2 - 10);
    while (usedTops.some((y) => Math.abs(y - top) < 22)) top += 22;
    usedTops.push(top);
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'tn-pin';
    pin.dataset.hl = id;
    pin.textContent = String(numOf(id));
    pin.setAttribute('aria-label', `Vignette ${numOf(id)} tested this highlighted fact`);
    pin.style.left = '4px';
    pin.style.top = `${top}px`;
    pin.addEventListener('click', (e) => {
      e.stopPropagation();
      const note = box.querySelector(`.tn-note[data-hl="${CSS.escape(id)}"]`);
      if (!note) return;
      const det = note.querySelector('details.tn-stem');
      if (det && !det.open) det.open = true;
      note.scrollIntoView({ behavior: 'smooth', block: 'center' });
      note.classList.add('tn-flash');
      setActiveConnector(wrap, id);
      setTimeout(() => note.classList.remove('tn-flash'), 1600);
    });
    sheetEl.appendChild(pin);
    pins.set(id, pin);
  }

  // Interactive bidirectional link between margin vignette card and highlighted First Aid fact
  box.querySelectorAll('.tn-note').forEach((note) => {
    const id = note.dataset.hl;
    note.addEventListener('mouseenter', () => setActiveConnector(wrap, id));
    note.addEventListener('mouseleave', () => setActiveConnector(wrap, ''));
    note.addEventListener('click', (e) => {
      if (e.target.closest('a, summary, button')) return;
      const marks = sheetEl.querySelectorAll(`mark.hl[data-hl-id="${CSS.escape(id)}"]`);
      marks[0]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      marks.forEach((m) => m.classList.add('hl-pulse'));
      setActiveConnector(wrap, id);
      setTimeout(() => marks.forEach((m) => m.classList.remove('hl-pulse')), 1600);
    });
    note.querySelector('details.tn-stem')?.addEventListener('toggle', () => {
      requestAnimationFrame(() => drawLinks(wrap, sheetEl, box, pins));
    });
  });

  // On phones/tablets (< 1000px), show a quick floating jump pill ONLY while the notes box is below the fold
  if (!matchMedia('(min-width: 1000px)').matches) {
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'tn-mobile-jump';
    jump.innerHTML = `<i class="bi bi-pin-angle-fill"></i><span>${notes.length} USMLE note${notes.length === 1 ? '' : 's'} on this page</span><i class="bi bi-arrow-down-short"></i>`;
    jump.addEventListener('click', () => box.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    const stageEl = $('#stage');
    stageEl?.appendChild(jump);
    if (typeof IntersectionObserver !== 'undefined') {
      const io = new IntersectionObserver(
        (entries) => {
          jump.hidden = Boolean(entries[0]?.isIntersecting);
        },
        { root: stageEl, threshold: 0.08 }
      );
      io.observe(box);
    }
  }

  drawLinks(wrap, sheetEl, box, pins);
  if (typeof ResizeObserver !== 'undefined') {
    cur.notesObserver = new ResizeObserver(() => drawLinks(wrap, sheetEl, box, pins));
    cur.notesObserver.observe(wrap);
  }
}

function setActiveConnector(wrap, hlId) {
  wrap.querySelectorAll('.tn-links path, .tn-links circle').forEach((el) => {
    el.classList.toggle('is-active', Boolean(hlId) && el.dataset.hl === hlId);
  });
}

/**
 * On wide screens (>= 1000px), draws crisp curved SVG pointer arrows from each USMLE vignette card
 * in the right margin directly to the right edge of its highlighted First Aid answer on the PDF page
 * (never crossing over the highlighted text).
 */
function drawLinks(wrap, sheetEl, box, pins) {
  wrap.querySelector('.tn-links')?.remove();
  if (!matchMedia('(min-width: 1000px)').matches || !pins.size) return;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.classList.add('tn-links');
  const w = wrap.getBoundingClientRect();
  if (!w.width || !w.height) return;
  svg.setAttribute('width', String(Math.ceil(w.width)));
  svg.setAttribute('height', String(Math.ceil(w.height)));

  const defs = document.createElementNS(ns, 'defs');
  const mkArrow = (id, cls) => {
    const marker = document.createElementNS(ns, 'marker');
    marker.setAttribute('id', id);
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '8');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '6');
    marker.setAttribute('markerHeight', '6');
    marker.setAttribute('orient', 'auto-start-reverse');
    const poly = document.createElementNS(ns, 'path');
    poly.setAttribute('d', 'M 1 1.5 L 8.5 5 L 1 8.5 z');
    poly.setAttribute('class', cls);
    marker.appendChild(poly);
    return marker;
  };
  defs.append(mkArrow('tn-arrow', 'tn-arrow-head'), mkArrow('tn-arrow-active', 'tn-arrow-head is-active'));
  svg.appendChild(defs);

  const sheetRect = sheetEl.getBoundingClientRect();
  for (const [id] of pins) {
    const note = box.querySelector(`.tn-note[data-hl="${CSS.escape(id)}"]`);
    const marks = [...sheetEl.querySelectorAll(`mark.hl[data-hl-id="${CSS.escape(id)}"]`)];
    if (!note || !marks.length) continue;

    // Anchor on the right edge of the highlighted passage (so the arrow points straight at it without crossing text)
    let targetRect = marks[0].getBoundingClientRect();
    for (const m of marks) {
      const mr = m.getBoundingClientRect();
      if (mr.right > targetRect.right) targetRect = mr;
    }
    const b = note.getBoundingClientRect();
    const xStart = b.left - w.left;
    const yStart = b.top + 20 - w.top;
    const xEnd = Math.min(sheetRect.right - w.left + 2, targetRect.right - w.left + 4);
    const yEnd = targetRect.top + targetRect.height / 2 - w.top;
    const dx = Math.max(28, Math.abs(xStart - xEnd) * 0.45);

    const path = document.createElementNS(ns, 'path');
    path.dataset.hl = id;
    path.setAttribute('d', `M${xStart} ${yStart} C${xStart - dx} ${yStart}, ${xEnd + dx} ${yEnd}, ${xEnd} ${yEnd}`);
    path.setAttribute('marker-end', 'url(#tn-arrow)');
    svg.appendChild(path);

    const dot = document.createElementNS(ns, 'circle');
    dot.dataset.hl = id;
    dot.setAttribute('cx', String(xStart));
    dot.setAttribute('cy', String(yStart));
    dot.setAttribute('r', '3.5');
    svg.appendChild(dot);
  }
  wrap.appendChild(svg);
}

/** Full-screen reading on or off (browser full screen where allowed; the app's own chrome hides either way). */
function setReading(on) {
  document.body.classList.toggle('reading', on);
  try {
    if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch?.(() => {});
    if (!on && document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
  } catch { /* full screen not allowed here: the reading layout still applies */ }
  // the page is redrawn for the new width
  setTimeout(() => {
    if (cur.pdf) renderPage();
  }, 120);
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));
}

/** A page turn with a short slide in the direction of travel. */
function turn(step) {
  const next = clamp(cur.page + step, 1, cur.total);
  if (next === cur.page) return;
  cur.dir = step > 0 ? 'next' : 'prev';
  go(next);
}

function go(n) {
  if (!cur.doc) return;
  const p = clamp(n, 1, cur.total);
  if (p === cur.page && cur.pdf) return;
  history.replaceState(null, '', `#/viewer/${cur.doc.id}/${p}`);
  cur.page = p;
  cur.selection = '';
  setExplainLabel();
  if (cur.pdf) renderPage();
  else if (cur.doc.fileType !== 'image') renderTextPage();
}

function setZoom(z) {
  cur.zoom = clamp(z, 0.5, 4);
  const fitBtn = $('#zoomFit');
  if (fitBtn) fitBtn.title = `Fit width (${Math.round(cur.zoom * 100)}%)`;
  if (cur.pdf) renderPage();
  else {
    const img = $('#stageInner img');
    if (img) img.style.maxWidth = cur.zoom === 1 ? '100%' : `${cur.zoom * 100}%`;
  }
}

function updatePager() {
  $('#pgInput').value = cur.page;
  const printedNow = cur.doc?.pageOffset ? cur.page - cur.doc.pageOffset : 0;
  $('#readerPage').textContent = printedNow >= 1 ? `Book p. ${printedNow} · ${cur.page}/${cur.total}` : `${cur.page} / ${cur.total}`;
  $('#pgInput').max = cur.total;
  const printed = cur.doc?.pageOffset ? cur.page - cur.doc.pageOffset : 0;
  $('#pgTotal').textContent = printed >= 1 ? `${cur.total} · book p. ${printed}` : cur.total;
  $('#pgPrev').disabled = cur.page <= 1;
  $('#pgNext').disabled = cur.page >= cur.total;
  $$('#thumbs .thumb').forEach((t) => t.classList.toggle('active', Number(t.dataset.page) === cur.page));
  $(`#thumbs .thumb[data-page="${cur.page}"]`)?.scrollIntoView({ block: 'nearest' });
  if (!$('#pageText').hidden) fillText();
}

async function renderPage() {
  const pdf = cur.pdf;
  if (!pdf) return;
  if (cur.task) {
    try { cur.task.cancel(); } catch { /* ignore */ }
  }
  const page = await pdf.getPage(cur.page);
  const stage = $('#stage');
  const base = page.getViewport({ scale: 1 });
  // On a wide screen, a page with mapped USMLE vignettes reserves room beside it for the side margin.
  const wide = matchMedia('(min-width: 1000px)').matches;
  const noteRoom = wide && (await testedOnPage(cur.doc.id, cur.page).catch(() => [])).length ? 350 : 0;
  const avail = Math.max(200, stage.clientWidth - (wide ? 36 : 16) - noteRoom);
  const m = computePdfRenderMetrics({
    baseWidth: base.width,
    baseHeight: base.height,
    availWidth: avail,
    zoom: cur.zoom,
    dpr: window.devicePixelRatio || 1,
  });
  const viewport = page.getViewport({ scale: m.scale });
  const canvas = document.createElement('canvas');
  canvas.width = m.canvasWidth;
  canvas.height = m.canvasHeight;
  canvas.style.width = `${m.cssWidth}px`;
  canvas.style.height = `${m.cssHeight}px`;
  canvas.setAttribute('aria-label', `Page ${cur.page} of ${cur.total}`);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  cur.task = page.render({ canvasContext: ctx, viewport, transform: m.transform, intent: 'display' });
  try {
    await cur.task.promise;
    // The page plus an invisible text layer on top, so words can be selected, highlighted and explained.
    const sheetEl = document.createElement('div');
    sheetEl.className = 'pdf-page';
    sheetEl.style.width = `${m.cssWidth}px`;
    sheetEl.style.height = `${m.cssHeight}px`;
    sheetEl.appendChild(canvas);
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    sheetEl.appendChild(layer);
    sheetEl.addEventListener('dblclick', (e) => {
      if (e.target.closest('.tn-pin, mark.hl, a, button')) return;
      setZoom(cur.zoom > 1.15 ? 1 : 1.6);
    });
    const inner = $('#stageInner');
    inner.innerHTML = '';
    inner.appendChild(sheetEl);
    if (cur.dir) {
      sheetEl.classList.add(`turn-${cur.dir}`);
      cur.dir = null;
    }
    stage.scrollTop = 0;
    const shown = cur.page;
    try {
      layer.style.setProperty('--scale-factor', String(m.scale));
      const pdfjsLib = await loadPdfJs();
      await pdfjsLib.renderTextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport }).promise;
      if (shown === cur.page) {
        await enableHighlighting(layer, `pdf:${cur.doc.id}:${shown}`);
        showTestedNotes(sheetEl, cur.doc.id, shown);
      }
    } catch { /* no text layer (scanned page): the page still shows */ }
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') console.warn(err);
  }
  updatePager();
}

async function renderTextPage() {
  const text = await pageText(cur.doc.id, cur.page);
  const attach = cur.missingOriginal
    ? `<div class="attach-pdf"><i class="bi bi-file-earmark-pdf"></i><div><b>See the real pages</b><p>This PDF was added on another device, so only its text came across. Open the same file on this device once and it will show exactly as printed, with swipe and highlight.</p>
        <label class="btn btn-sm btn-primary mb-0"><i class="bi bi-folder2-open me-1"></i>Open the PDF on this device<input type="file" id="attachPdf" accept=".pdf,application/pdf" hidden></label></div></div>`
    : '';
  $('#stageInner').innerHTML = `<div class="text-page-wrap">${attach}<div class="page-text text-page">${escapeHtml(text || 'No text on this page.')}</div></div>`;
  $('#attachPdf')?.addEventListener('change', (e) => attachOriginal(e.target.files[0]));
  const textEl = $('#stageInner .page-text');
  const wrapEl = $('#stageInner .text-page-wrap');
  await enableHighlighting(textEl, `pdf:${cur.doc.id}:${cur.page}`);
  if (wrapEl) showTestedNotes(wrapEl, cur.doc.id, cur.page);
  updatePager();
}

/** Keeps the real PDF on this device for a document that synced without it, then shows its pages. */
async function attachOriginal(file) {
  if (!file || !cur.doc) return;
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...head) !== '%PDF-') return toast('That file is not a PDF.', 'warning');
  const doc = cur.doc;
  const pdfjsLib = await loadPdfJs();
  const pages = await openPdfBlob(pdfjsLib, file).then((p) => p.numPages).catch(() => 0);
  if (!pages) return toast('That PDF could not be opened.', 'warning');
  if (doc.pageCount && pages !== doc.pageCount && !(await confirmDialog('Different page count', `This file has ${pages} pages but “${doc.title}” has ${doc.pageCount}. Use it anyway?`, 'Use it'))) return;
  await db.put('files', { id: doc.id, blob: file });
  cur.missingOriginal = false;
  cache.delete(doc.id);
  toast('Saved on this device. Showing the real pages.', 'success');
  openViewer(doc.id, cur.page);
}

function setExplainLabel() {
  const b = $('#viewerActions [data-page-action="explain"]');
  if (!b || cur.doc?.fileType === 'image') return;
  b.classList.toggle('btn-primary', Boolean(cur.selection));
  b.classList.toggle('btn-outline-primary', !cur.selection);
  b.innerHTML = `<i class="bi bi-lightbulb me-1"></i>${cur.selection ? 'Explain selection' : 'Explain this page'}`;
}

function buildThumbs() {
  const box = $('#thumbs');
  cur.thumbObserver?.disconnect();
  box.innerHTML = Array.from({ length: cur.total }, (_, i) => `<button class="thumb" type="button" data-page="${i + 1}" aria-label="Go to page ${i + 1}"><canvas></canvas>${i + 1}</button>`).join('');
  const pdf = cur.pdf;
  cur.thumbObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting || e.target.dataset.done) continue;
        e.target.dataset.done = '1';
        cur.thumbObserver.unobserve(e.target);
        const n = Number(e.target.dataset.page);
        pdf.getPage(n).then((page) => {
          const canvas = e.target.querySelector('canvas');
          const vp = page.getViewport({ scale: 220 / page.getViewport({ scale: 1 }).width });
          canvas.width = vp.width;
          canvas.height = vp.height;
          return page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        }).catch(() => {});
      }
    },
    { root: box, rootMargin: '300px' }
  );
  box.querySelectorAll('.thumb').forEach((t) => cur.thumbObserver.observe(t));
}

async function fillText() {
  const t = await pageText(cur.doc.id, cur.page);
  $('#pageText').textContent = t || (cur.doc.status === 'needs-ocr' ? 'This page has no text layer (it is probably scanned). OCR support is planned for a later phase; meanwhile "Explain this page" sends the page as an image.' : 'No text on this page.');
}

function toggleText() {
  if (!cur.pdf) return;
  const box = $('#pageText');
  box.hidden = !box.hidden;
  const stage = $('#stage');
  stage.classList.toggle('text-on', !box.hidden);
  $('#viewerTextToggle').classList.toggle('active', !box.hidden);
  if (!box.hidden) {
    stage.scrollTop = 0; // the text view sits at the top of the page area
    box.scrollTop = 0;
    fillText();
  }
}

async function runSearch() {
  const term = $('#viewerSearchInput').value;
  const out = $('#viewerResults');
  if (!cur.doc || term.trim().length < 2) {
    out.innerHTML = '';
    return;
  }
  const hits = await searchInDocument(cur.doc.id, term);
  out.innerHTML = hits.length
    ? hits.map((h) => `<button type="button" data-page="${h.page}"><strong>p. ${h.page}</strong> · …${escapeHtml(h.before)}<mark>${escapeHtml(h.match)}</mark>${escapeHtml(h.after)}…</button>`).join('')
    : '<div class="small text-body-secondary px-2">No matches.</div>';
  return hits.length;
}

/** Renders the current PDF page to an image, for scanned pages with no text layer. */
async function currentPageAsImage() {
  const page = await cur.pdf.getPage(cur.page);
  const vp = page.getViewport({ scale: 1568 / Math.max(page.getViewport({ scale: 1 }).width, page.getViewport({ scale: 1 }).height) });
  const canvas = document.createElement('canvas');
  canvas.width = vp.width;
  canvas.height = vp.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
  return { ...(await imageForModel(blob)), name: `${cur.doc.title} p. ${cur.page}` };
}

export async function imageFromLibrary(doc) {
  const rec = await db.get('files', doc.id);
  if (!rec?.blob) throw new Error('This image is not stored on this device. Open it from the device where you added it, or upload it again.');
  return { ...(await imageForModel(rec.blob)), name: doc.title };
}

const PROMPTS = {
  explain: 'Explain this page to me from first principles.',
  teach: 'Teach me the topic on this page from absolute zero.',
  get questions() { return `Write 3 USMLE ${examShort()}-style questions based on this page. Give each as a clinical vignette with options A–E. Do not reveal the answers until I reply with mine.`; },
  flashcards: 'Create 6–8 mechanism-based flashcards from this page.',
};
const IMAGE_PROMPTS = {
  explain: 'Explain this image from absolute zero.',
  teach: 'Teach me the concept shown in this image from absolute zero.',
  get questions() { return `Write 3 USMLE ${examShort()}-style questions based on this image. Do not reveal the answers until I reply with mine.`; },
  flashcards: 'Create 6–8 mechanism-based flashcards from this image.',
};

async function pageAction(action) {
  const doc = cur.doc;
  if (!doc) return;
  if (action === 'explain' && cur.selection) {
    const text = cur.selection;
    cur.selection = '';
    setExplainLabel();
    getSelection().removeAllRanges();
    const { openExplain } = await import('./explain-sheet.js');
    return openExplain({ text, docId: doc.id, page: cur.page });
  }
  try {
    if (doc.fileType === 'image') {
      composeAndSend(IMAGE_PROMPTS[action], { images: [await imageFromLibrary(doc)] });
      return;
    }
    const pinned = { docId: doc.id, page: cur.page, title: doc.title };
    if (doc.status === 'needs-ocr' && cur.pdf) {
      toast('This page has no text layer, so I’m sending it as an image.', 'dark');
      composeAndSend(PROMPTS[action], { pinned, images: [await currentPageAsImage()] });
      return;
    }
    composeAndSend(PROMPTS[action], { pinned, docIds: [doc.id] });
  } catch (err) {
    toast(err.message || 'That action failed.', 'danger');
  }
}
