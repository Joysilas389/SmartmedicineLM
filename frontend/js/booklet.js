/*
 * Illustrated notes & study booklets (UI): the setup form, the progress bar under each
 * booklet answer, and printing / saving as PDF.
 *
 * One page: pick "Illustrated notes" in the composer's Mode menu and send anything.
 * A booklet: the setup form (Learn page, or Mode menu → "Make a booklet…") creates a chat that
 * remembers the topic and size; each batch is one request, "Next" writes the following batch.
 */
import { escapeHtml, toast } from './ui.js';
import { nextRange } from './booklet-pure.js';
import { repairSvgLayout } from './svg-layout.js';

export const BOOKLET_OPTION_LABELS = [
  ['illustrate', 'Shaded illustration on every page', 'A hand-drawn, labelled mechanism picture'],
  ['handwritten', 'Handwritten notes and highlighter', 'Margin notes, exam traps and a bedside synthesis'],
  ['spellOut', 'Spell out every abbreviation', 'Staphylococcus aureus, not S. aureus'],
  ['noTables', 'No tables', 'Differentials as bedside contrasts instead'],
  ['audit', 'Accuracy audit', 'Flags and corrects errors or outdated standards'],
];

let modal = null;

function ensureModal() {
  if (modal) return modal;
  const el = document.createElement('div');
  el.className = 'modal fade';
  el.id = 'bookletModal';
  el.tabIndex = -1;
  el.setAttribute('aria-labelledby', 'bookletTitle');
  el.innerHTML = `<div class="modal-dialog modal-dialog-scrollable"><div class="modal-content">
    <div class="modal-header"><h2 class="modal-title fs-5" id="bookletTitle"><i class="bi bi-journal-richtext me-2"></i>Illustrated notes</h2>
      <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button></div>
    <div class="modal-body">
      <label class="form-label" for="bkTopic">Topic, or paste a question</label>
      <textarea class="form-control mb-3" id="bkTopic" rows="3" placeholder="e.g. Staphylococcus and Streptococcus skin infections"></textarea>
      <div class="row g-2 mb-3">
        <div class="col-7"><label class="form-label small" for="bkTotal">How many questions</label>
          <select class="form-select form-select-sm" id="bkTotal">
            <option value="1">1 page</option><option value="3">3 questions</option><option value="5">5 questions</option>
            <option value="10">10 questions</option><option value="20">20 questions</option><option value="custom">Other…</option></select>
          <input class="form-control form-control-sm mt-1" id="bkTotalCustom" type="number" min="1" max="150" placeholder="1–150" hidden></div>
        <div class="col-5"><label class="form-label small" for="bkPer">Per batch</label>
          <select class="form-select form-select-sm" id="bkPer"><option value="1">1</option><option value="2" selected>2</option><option value="3">3</option></select></div>
      </div>
      <label class="form-label small" for="bkStyle">Illustration style</label>
      <select class="form-select form-select-sm mb-3" id="bkStyle">
        <option value="netter" selected>Clinical atlas — crisp modern vector (recommended)</option>
        <option value="sketch">Visual sketch-note (coloured pencil)</option></select>
      <div class="small text-body-secondary mb-2">Questions are written a batch at a time; tap <b>Next</b> for the following batch. Each page uses about as much AI credit as a full lesson.</div>
      <div id="bkOpts">${BOOKLET_OPTION_LABELS.map(
        ([k, label, hint]) => `<label class="bk-opt"><input class="form-check-input mt-1" type="checkbox" data-opt="${k}" checked><span>${label}<small>${hint}</small></span></label>`,
      ).join('')}</div>
    </div>
    <div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancel</button>
      <button type="button" class="btn btn-primary" id="bkStart"><i class="bi bi-brush me-1"></i>Create</button></div>
  </div></div>`;
  document.body.appendChild(el);
  const total = el.querySelector('#bkTotal');
  const custom = el.querySelector('#bkTotalCustom');
  total.addEventListener('change', () => {
    custom.hidden = total.value !== 'custom';
    if (!custom.hidden) custom.focus();
  });
  modal = { el, instance: bootstrap.Modal.getOrCreateInstance(el), onStart: null };
  el.querySelector('#bkStart').addEventListener('click', () => {
    const topic = el.querySelector('#bkTopic').value.trim();
    if (!topic) return el.querySelector('#bkTopic').focus();
    const n = total.value === 'custom' ? Number(custom.value) : Number(total.value);
    const cfg = {
      topic: topic.slice(0, 4000),
      total: Math.min(150, Math.max(1, Math.round(n) || 1)),
      perBatch: Number(el.querySelector('#bkPer').value) || 2,
      style: el.querySelector('#bkStyle').value === 'netter' ? 'netter' : 'sketch',
      options: Object.fromEntries([...el.querySelectorAll('[data-opt]')].map((i) => [i.dataset.opt, i.checked])),
    };
    modal.instance.hide();
    modal.onStart?.(cfg);
  });
  return modal;
}

/** Opens the setup form; onStart(cfg) receives { topic, total, perBatch, options }. */
export function openBookletSetup({ topic = '', onStart }) {
  const m = ensureModal();
  m.onStart = onStart;
  m.el.querySelector('#bkTopic').value = topic;
  m.instance.show();
  setTimeout(() => m.el.querySelector('#bkTopic').focus(), 300);
}

/** The first request's text for a new booklet. */
export function bookletOpening(cfg) {
  const first = nextRange(cfg.total, 0, cfg.perBatch);
  if (cfg.total === 1) return cfg.topic;
  return `Study booklet: ${cfg.topic}\n\nWrite questions ${first.start}–${first.end} of ${cfg.total}.`;
}

/** Progress, Next and Print under a booklet answer. */
export function bookletBarHtml({ total = 1, done = 0, perBatch = 2, isLast = true, busy = false }) {
  const multi = total > 1;
  const next = multi ? nextRange(total, done, perBatch) : null;
  const pct = multi ? Math.round((Math.min(done, total) / total) * 100) : 100;
  return `<div class="booklet-bar">
    ${multi ? `<div class="d-flex justify-content-between small mb-1"><b>Progress: ${Math.min(done, total)} / ${total} questions</b><span>${pct}%</span></div>
      <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Booklet progress"><div class="progress-bar" style="width:${pct}%"></div></div>` : ''}
    <div class="bar-row">
      ${next && isLast ? `<button class="btn btn-sm btn-primary" data-action="booklet-next" type="button" ${busy ? 'disabled' : ''}><i class="bi bi-arrow-right-circle me-1"></i>Next: question${next.end > next.start ? `s ${next.start}–${next.end}` : ` ${next.start}`}</button>` : ''}
      ${multi && !next ? '<span class="small text-success"><i class="bi bi-check2-circle me-1"></i>Booklet complete</span>' : ''}
      <button class="btn btn-sm btn-outline-secondary" data-action="booklet-print" type="button"><i class="bi bi-printer me-1"></i>${multi ? 'Print / save booklet as PDF' : 'Print / save as PDF'}</button>
      ${multi && done > 1 ? '<button class="btn btn-sm btn-outline-secondary" data-action="booklet-map" type="button"><i class="bi bi-signpost-2 me-1"></i>Story map</button>' : ''}
    </div><div class="story-host"></div></div>`;
}

/**
 * The on-screen pages stay in the document (hidden) while printing, and Chrome will not paint a
 * gradient or filter whose element is hidden, so the printed copies get their own ids.
 */
let printSeq = 0;
function renameSvgIds(root) {
  const tag = `pr${printSeq++}-`;
  for (const svg of root.querySelectorAll('svg')) {
    const ids = new Set([...svg.querySelectorAll('[id]')].map((n) => n.id));
    if (!ids.size) continue;
    for (const n of svg.querySelectorAll('[id]')) n.id = tag + n.id;
    for (const n of svg.querySelectorAll('*'))
      for (const a of [...n.attributes])
        if (a.value.includes('#')) n.setAttribute(a.name, a.value.replace(/url\(#([^)]+)\)/g, (m, id) => (ids.has(id) ? `url(#${tag}${id})` : m)));
  }
}

/**
 * Prints the given pages (already rendered and sanitised) from this page itself, so every
 * style and font, including the handwriting, is already loaded: everything else is hidden
 * while printing. The browser's print dialog offers "Save as PDF".
 */
export function printPages(pages, { title = 'SmartMedicineLM notes', subtitle = '' } = {}) {
  if (!pages.length) return toast('There are no finished pages to print yet.', 'warning');
  document.getElementById('bookletPrint')?.remove();
  const root = document.createElement('div');
  root.id = 'bookletPrint';
  if (pages.length > 1)
    root.innerHTML = `<div class="print-cover"><h1>${escapeHtml(title)}</h1><div class="hand">${escapeHtml(subtitle)}</div><div class="meta">${pages.length} pages · SmartMedicineLM · ${new Date().toLocaleDateString()}</div></div>`;
  const map = pages.length > 1 ? buildStoryMap(pages, { interactive: false }) : null;
  if (map) {
    map.classList.add('print-map');
    root.appendChild(map);
  }
  for (const p of pages) {
    p.querySelectorAll('.diagram.netter svg').forEach((svg) => {
      try {
        repairSvgLayout(svg, { paper: svg._paper });
      } catch { /* print as drawn */ }
    });
    const c = p.cloneNode(true);
    c.querySelectorAll('button, .sec-dial, .chain-tools, .diagram-hint, .diagram-tip').forEach((n) => n.remove());
    c.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''));
    c.querySelectorAll('g[data-step]').forEach((g) => g.setAttribute('visibility', 'visible'));
    c.querySelectorAll('.step-bar').forEach((n) => n.remove());
    renameSvgIds(c);
    root.appendChild(c);
  }
  document.body.appendChild(root);
  document.body.classList.add('print-booklet');
  const prevTitle = document.title;
  const html = document.documentElement;
  const prevTheme = html.getAttribute('data-bs-theme');
  const hadNight = html.classList.contains('night');
  html.setAttribute('data-bs-theme', 'light'); // paper is white whatever the screen theme
  html.classList.remove('night');
  document.title = title; // becomes the suggested PDF file name
  const done = () => {
    document.body.classList.remove('print-booklet');
    root.remove();
    document.title = prevTitle;
    if (prevTheme) html.setAttribute('data-bs-theme', prevTheme);
    if (hadNight) html.classList.add('night');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  const go = () => {
    window.print();
    setTimeout(() => document.body.classList.contains('print-booklet') && !matchMedia('print').matches && done(), 60000);
  };
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => setTimeout(go, 150));
}


/**
 * Story map: the booklet's questions as one connected path. Each stop shows the question's
 * diagnosis and organism; the bridge sentence that ends each page labels the way to the next.
 * Built from the rendered pages, so it costs nothing and always matches what was written.
 */
export function storyStops(pages) {
  return pages
    .map((p) => {
      const num = p.querySelector('.page-num')?.textContent.trim() || '';
      const title = p.querySelector('.page-title')?.textContent.trim() || '';
      const sub = p.querySelector('.page-sub-title')?.textContent.trim() || '';
      const domain = p.querySelector('.page-head + p > em:only-child')?.textContent.trim() || '';
      const bridge = p.querySelector('.callout-bridge p, .callout-bridge')?.textContent.replace(/^\s*Bridge to the next question\s*/i, '').trim() || '';
      return { num, title, sub, domain, bridge, page: p };
    })
    .filter((s) => s.num && s.title);
}

export function buildStoryMap(pages, { interactive = true } = {}) {
  const stops = storyStops(pages);
  if (stops.length < 2) return null;
  const el = document.createElement('div');
  el.className = 'story-map';
  el.innerHTML = `<div class="story-head"><i class="bi bi-signpost-2 me-1"></i>Story map <small>${stops.length} questions, one clinical story</small></div>
    <ol class="story-path">${stops
      .map(
        (s, i) => `<li class="story-stop">
          <${interactive ? 'button type="button"' : 'div'} class="story-node" data-stop="${i}"><span class="page-num">${escapeHtml(s.num)}</span>
            <span><b>${escapeHtml(s.title)}</b>${s.sub ? `<i>${escapeHtml(s.sub)}</i>` : ''}${s.domain ? `<small>${escapeHtml(s.domain)}</small>` : ''}</span></${interactive ? 'button' : 'div'}>
          ${i < stops.length - 1 ? `<div class="story-link"><i class="bi bi-arrow-down"></i><span class="hand">${escapeHtml(s.bridge || 'Next question')}</span></div>` : ''}
        </li>`,
      )
      .join('')}</ol>`;
  if (interactive)
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-stop]');
      if (!b) return;
      const page = stops[Number(b.dataset.stop)]?.page;
      page?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      page?.classList.add('page-flash');
      setTimeout(() => page?.classList.remove('page-flash'), 1200);
    });
  return el;
}
