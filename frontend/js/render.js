/*
 * Renders the teaching engine's output. The model writes Markdown with a few
 * conventions (```chain, ```mermaid, ```flashcards, > [!MEMORY] callouts, [S#] citations);
 * this module turns them into the lesson components.
 */
import { examShort } from './exams.js';
import { escapeHtml } from './ui.js';
import { validateMermaid } from './validators.js';
import { repairSvgLayout } from './svg-layout.js';
import { splitSentences, parseErrors, matchErrors, gradeSpot } from './spot-pure.js';
import { HIGHLIGHT_RE, HIGHLIGHT_COLORS, extractSvg, namespaceSvgIds, SVG_PURIFY, isExternalRef, parseRecall, isReferenceText, stripCitationMarks } from './booklet-pure.js';
import { loadMermaid } from './lazy-lib.js';

let mermaidReady = false;
let mermaidTheme = null;
let diagramSeq = 0;

export function initMermaid() {
  if (!window.mermaid) return;
  const dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
  const theme = dark ? 'dark' : 'default';
  window.mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme,
    fontFamily: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Helvetica, Arial, sans-serif',
    flowchart: { htmlLabels: true, curve: 'basis', useMaxWidth: true },
  });
  mermaidReady = true;
  mermaidTheme = theme;
}

if (globalThis.window?.marked) {
  window.marked.setOptions({ gfm: true, breaks: false });
  // Medical text uses "~" to mean "approximately" (~80%, ~10 mg). GitHub-flavoured Markdown
  // would strike through everything between two single tildes, so only "~~double~~" means
  // strikethrough here; a single tilde is always shown as written.
  window.marked.use({
    tokenizer: {
      del(src) {
        if (src[0] !== '~') return false;
        const m = /^~~(?=\S)([\s\S]*?\S)~~(?!~)/.exec(src);
        if (m) return { type: 'del', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) };
        const run = /^~+/.exec(src)[0];
        return { type: 'text', raw: run, text: run };
      },
    },
  });
  // Highlighter: ==clue== (yellow), ==g:clue== green, ==p:clue== pink, ==b:clue== blue.
  window.marked.use({
    extensions: [
      {
        name: 'highlight',
        level: 'inline',
        start: (src) => src.indexOf('=='),
        tokenizer(src) {
          const m = HIGHLIGHT_RE.exec(src);
          if (!m) return undefined;
          return { type: 'highlight', raw: m[0], color: HIGHLIGHT_COLORS[m[1] || 'y'], tokens: this.lexer.inlineTokens(m[2]) };
        },
        renderer(token) {
          return `<mark class="hl hl-${token.color}">${this.parser.parseInline(token.tokens)}</mark>`;
        },
      },
    ],
  });
}

const CALLOUTS = {
  MEMORY: { cls: 'memory', icon: 'bi-bookmark-star', title: 'Commit to memory' },
  HIGHYIELD: { cls: 'highyield', icon: 'bi-lightning-charge', get title() { return `${examShort()} high yield`; } },
  ANCHOR: { cls: 'anchor', icon: 'bi-geo-alt', title: 'Spatial anchor' },
  CLINICAL: { cls: 'clinical', icon: 'bi-heart-pulse', title: 'Clinical pearl' },
  NOTE: { cls: 'note', icon: 'bi-info-circle', title: 'Note' },
  CHECK: { cls: 'check', icon: 'bi-patch-check', title: 'Check the current guideline' },
  WARNING: { cls: 'clinical', icon: 'bi-exclamation-triangle', title: 'Caution' },
  // Illustrated notes: handwritten notebook layer and page furniture.
  MARGIN: { cls: 'margin hand', icon: 'bi-pen', title: 'Margin notes' },
  TRAP: { cls: 'trap hand', icon: 'bi-exclamation-octagon', title: 'Exam trap' },
  SYNTHESIS: { cls: 'synthesis hand', icon: 'bi-journal-text', title: 'Bedside synthesis' },
  CORRECTION: { cls: 'correction', icon: 'bi-shield-exclamation', title: 'Accuracy correction' },
  ANSWER: { cls: 'answer', icon: 'bi-check2-circle', title: 'Answer' },
  CONCEPT: { cls: 'concept', icon: 'bi-lightbulb', title: 'Foundational concept' },
  DIFFERENTIATION: { cls: 'differentiation', icon: 'bi-signpost-split', title: 'Clinical differentiation' },
  BRIDGE: { cls: 'bridge', icon: 'bi-arrow-right-circle', title: 'Bridge to the next question' },
};

/**
 * Renders `text` into `el`. While streaming (final=false) heavy components show placeholders.
 * Returns { citedTags } for the citation validator.
 */
const TRUNC_RE = /\n*(\[\[SM:TRUNCATED\]\]|> \[!NOTE\]\n> This answer reached the length limit\.[^\n]*)\s*$/;
const SPECIAL_BLOCKS = ['mermaid', 'chain', 'flashcards', 'concepts', 'svg', 'recall', 'errors', 'websources'];

/**
 * Handles answers cut off by the model's output limit: removes the marker, and
 * if the cut happened inside a code block, closes it (or drops a half-written
 * diagram/chain/deck, which cannot render) so the rest of the answer displays.
 */
export function prepareText(raw = '') {
  let text = String(raw);
  const truncated = TRUNC_RE.test(text) || text.includes('[[SM:TRUNCATED]]');
  text = text.replace(TRUNC_RE, '').replace(/\[\[SM:(TRUNCATED|EMPTY|REFUSED)\]\]/g, '');
  let cutBlock = null;
  if (truncated) {
    const fences = [...text.matchAll(/^ {0,3}```([\w-]*)/gm)];
    if (fences.length % 2 === 1) {
      const open = fences[fences.length - 1];
      const lang = open[1].toLowerCase();
      if (SPECIAL_BLOCKS.includes(lang)) {
        text = text.slice(0, open.index).trimEnd();
        cutBlock = lang;
      } else text += '\n```';
    }
  }
  return { text, truncated, cutBlock };
}

export async function renderMessage(el, raw, { final = false, sources = [], booklet = false, spot = false } = {}) {
  const { text, truncated, cutBlock } = prepareText(raw);
  const fallback = escapeHtml(text || '').replace(/\n/g, '<br>');
  if (window.marked && window.DOMPurify) {
    const html = window.marked.parse(text || '');
    el.innerHTML = window.DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'base', 'meta', 'link'],
    });
  } else {
    el.innerHTML = fallback;
  }
  for (const a of el.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
  }

  enhanceCallouts(el);
  enhanceTables(el);
  el._chainIdx = 0; // chains are counted afresh on every render
  for (const code of el.querySelectorAll('pre > code')) {
    const lang = (code.className.match(/language-([\w-]+)/) || [])[1];
    const pre = code.parentElement;
    if (lang === 'concepts') pre.remove(); // machine-readable knowledge-graph block, not for display
    else if (lang === 'websources') {
      el._web = parseWebSources(code.textContent); // the numbered web references for [W#] markers
      pre.remove();
    } else if (lang === 'errors') {
      el._spotErrors = parseErrors(code.textContent); // the planted answers: never displayed
      pre.remove();
    }
    else if (lang === 'chain') {
      // Steps already on screen stay put; new ones draw in, one arrow at a time, as the
      // answer streams (re-renders must not replay the animation).
      const seen = (el._chainSeen ||= []);
      const k = (el._chainIdx = (el._chainIdx || 0) + 1) - 1;
      const born = (seen[k] ||= []); // when each step first appeared
      const built = buildChain(code.textContent, born);
      pre.replaceWith(built);
    }
    else if (lang === 'flashcards') pre.replaceWith(final ? buildDeck(code.textContent) : pending('Building flashcards…'));
    else if (lang === 'svg') pre.replaceWith(final ? buildIllustration(code.textContent) : pending('Illustrating…'));
    else if (lang === 'recall') pre.replaceWith(final ? buildRecall(code.textContent) : pending('Writing the recall check…'));
    else if (lang === 'mermaid') {
      if (!final) pre.replaceWith(pending('Drawing diagram…'));
      else {
        const host = document.createElement('div');
        pre.replaceWith(host);
        await renderDiagram(host, code.textContent);
      }
    }
  }
  if (booklet) paginate(el);
  if (spot && final && el._spotErrors?.length) buildSpot(el, el._spotErrors);
  const citedTags = enhanceCitations(el, sources);
  if (el._web?.length) enhanceWebCitations(el, el._web);
  if (final && truncated && cutBlock !== 'concepts') {
    const what = { mermaid: 'a diagram', chain: 'a causal chain', flashcards: 'the flashcards', svg: 'an illustration', recall: 'the recall check' }[cutBlock];
    const box = document.createElement('div');
    box.className = 'callout callout-note truncated-note';
    box.innerHTML = `<div class="callout-title"><i class="bi bi-scissors"></i>Answer cut off</div>
      <p>This lesson reached the length limit${what ? ` while writing ${what}` : ''}. Continue to get the rest.</p>
      <button class="btn btn-sm btn-primary" data-action="continue" type="button"><i class="bi bi-arrow-down-circle me-1"></i>Continue</button>`;
    el.appendChild(box);
  }
  return { citedTags, truncated };
}

function pending(label) {
  const d = document.createElement('div');
  d.className = 'diagram diagram-pending';
  d.textContent = label;
  return d;
}

function enhanceCallouts(root) {
  for (const bq of root.querySelectorAll('blockquote')) {
    const p = bq.querySelector('p');
    if (!p) continue;
    const m = p.innerHTML.match(/^\s*\[!([A-Z]+)\]\s*(<br\s*\/?>)?/i);
    if (!m) continue;
    const kind = CALLOUTS[m[1].toUpperCase()] || CALLOUTS.NOTE;
    p.innerHTML = p.innerHTML.slice(m[0].length).replace(/^\s+/, '');
    if (!p.textContent.trim() && !p.querySelector('img')) p.remove();
    const box = document.createElement('div');
    box.className = `callout callout-${kind.cls}`;
    box.innerHTML = `<div class="callout-title"><i class="bi ${kind.icon}"></i>${kind.title}</div>`;
    while (bq.firstChild) box.appendChild(bq.firstChild);
    bq.replaceWith(box);
  }
}

function enhanceTables(root) {
  for (const t of root.querySelectorAll('table')) {
    if (t.parentElement.classList.contains('table-wrap')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    t.replaceWith(wrap);
    wrap.appendChild(t);
  }
}

/* ---- causal chain ---- */
export function parseChain(src) {
  return src
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^[-*•]\s+/, '').replace(/^(→|->|⇒)\s*/, ''))
    .filter((l) => !/^[↓⬇︎|]+$/.test(l)) // lone arrows between steps
    .map((l) => {
      const [node, ...why] = l.split(/\s+::\s+|\s+—\s+why:\s+/i);
      return { node: node.trim(), why: why.join(' ').trim() };
    });
}

/**
 * Interactive causal chain (spec §73 interactive diagrams): tap a step to ask why it
 * follows from the one before; "Test me" hides the steps so the learner rebuilds the
 * chain from memory, revealing one step at a time.
 */
function buildChain(src, born = null) {
  const steps = parseChain(src);
  const now = performance.now();
  const first = born && born.length === 0 ? 0 : null; // a whole chain appearing at once draws in sequence
  const outer = document.createElement('div');
  outer.className = 'chain-wrap';
  const tools = document.createElement('div');
  tools.className = 'chain-tools';
  tools.innerHTML = `<button type="button" class="chain-quiz-btn"><i class="bi bi-eye-slash me-1"></i>Test me</button><span class="chain-tip">Tap a step to ask why</span>`;
  const wrap = document.createElement('div');
  wrap.className = 'chain';
  wrap.setAttribute('role', 'list');
  wrap.setAttribute('aria-label', 'Causal chain');
  steps.forEach((step, i) => {
    const row = document.createElement('div');
    if (born) {
      if (born[i] == null) born[i] = now + (first != null ? i * 320 : 0);
      const age = now - born[i]; // negative = still waiting its turn
      if (age < 900) {
        row.classList.add('grow');
        row.style.setProperty('--delay', `${(-age / 1000).toFixed(3)}s`);
      }
    }
    row.classList.add('chain-step');
    row.setAttribute('role', 'listitem');
    const node = escapeHtml(step.node)
      .replace(/^(↑+)/, '<span class="dir-up" aria-label="increased">$1</span>')
      .replace(/^(↓+)/, '<span class="dir-down" aria-label="decreased">$1</span>');
    row.innerHTML = `<div class="chain-node" tabindex="0" role="button">${node}</div>${step.why ? `<div class="chain-why">${escapeHtml(step.why)}</div>` : ''}`;
    const activate = () => {
      if (wrap.classList.contains('quiz') && i > 0 && !row.classList.contains('revealed')) {
        row.classList.add('revealed');
        if ([...wrap.children].every((r, j) => j === 0 || r.classList.contains('revealed'))) tools.querySelector('.chain-tip').textContent = 'Chain complete. How did you do?';
        return;
      }
      outer.dispatchEvent(new CustomEvent('chain:step', { bubbles: true, detail: { step: step.node, prev: i > 0 ? steps[i - 1].node : null } }));
    };
    const nodeEl = row.querySelector('.chain-node');
    nodeEl.addEventListener('click', activate);
    nodeEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate();
      }
    });
    wrap.appendChild(row);
  });
  tools.querySelector('.chain-quiz-btn').addEventListener('click', (e) => {
    const on = !wrap.classList.contains('quiz');
    wrap.classList.toggle('quiz', on);
    wrap.querySelectorAll('.chain-step').forEach((r) => r.classList.remove('revealed'));
    e.currentTarget.innerHTML = on ? '<i class="bi bi-eye me-1"></i>Show all' : '<i class="bi bi-eye-slash me-1"></i>Test me';
    tools.querySelector('.chain-tip').textContent = on ? 'Say the next step out loud, then tap to check' : 'Tap a step to ask why';
  });
  if (steps.length >= 3) outer.appendChild(tools);
  outer.appendChild(wrap);
  outer._steps = steps.length;
  return outer;
}

/* ---- flashcards ---- */
export function parseFlashcards(src) {
  const cards = [];
  let cur = null;
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    const qm = line.match(/^(Q|Question|Front)\s*[:.)]\s*(.*)$/i);
    const am = line.match(/^(A|Answer|Back)\s*[:.)]\s*(.*)$/i);
    const tm = line.match(/^(Type)\s*:\s*(.*)$/i);
    if (qm) {
      if (cur?.q && cur?.a) cards.push(cur);
      cur = { q: qm[2], a: '', type: '' };
    } else if (am && cur) cur.a = am[2];
    else if (tm && cur) cur.type = tm[2];
    else if (line && cur) {
      if (cur.a) cur.a += ' ' + line;
      else cur.q += ' ' + line;
    }
  }
  if (cur?.q && cur?.a) cards.push(cur);
  return cards;
}

function buildDeck(src) {
  const cards = parseFlashcards(src);
  const deck = document.createElement('div');
  deck.className = 'fc-deck';
  if (!cards.length) {
    deck.innerHTML = `<pre>${escapeHtml(src)}</pre>`;
    return deck;
  }
  deck._cards = cards;
  deck.innerHTML = `<div class="fc-deck-head"><strong><i class="bi bi-stack me-1"></i>${cards.length} flashcards · tap a card to flip</strong>
    <button class="btn btn-sm btn-outline-primary" data-action="save-cards" type="button"><i class="bi bi-plus-lg me-1"></i>Add to my deck</button></div>
    <div class="fc-grid"></div>`;
  const grid = deck.querySelector('.fc-grid');
  cards.forEach((c, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fc';
    b.setAttribute('aria-label', `Flashcard ${i + 1}. Tap to flip.`);
    b.innerHTML = `<div class="fc-inner"><div class="fc-face fc-front"><small>Card ${i + 1}${c.type ? ' · ' + escapeHtml(c.type) : ''}</small>${escapeHtml(c.q)}</div><div class="fc-face fc-back"><small>Answer</small>${escapeHtml(c.a)}</div></div>`;
    b.addEventListener('click', () => b.classList.toggle('flipped'));
    grid.appendChild(b);
  });
  return deck;
}

/* ---- Mermaid diagrams ---- */
async function renderDiagram(host, code) {
  host.className = 'diagram';
  host.innerHTML = `<div class="diagram-bar"><span><i class="bi bi-diagram-2 me-1"></i>Diagram</span>
    <span><button class="btn-icon" type="button" data-diagram="expand" aria-label="Expand diagram"><i class="bi bi-arrows-fullscreen"></i></button>
    <button class="btn-icon" type="button" data-diagram="code" aria-label="Show diagram source"><i class="bi bi-code-slash"></i></button>
    <button class="btn-icon" type="button" data-diagram="collapse" aria-label="Collapse diagram"><i class="bi bi-chevron-up"></i></button></span></div>
    <div class="diagram-body"><div class="diagram-pending">Drawing diagram…</div></div>`;
  const body = host.querySelector('.diagram-body');
  host._source = code;
  try {
    await loadMermaid();
  } catch { /* offline before first diagram load */ }
  const wantedTheme = document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'dark' : 'default';
  if (!mermaidReady || mermaidTheme !== wantedTheme) initMermaid();
  const v = await validateMermaid(code);
  if (!v.ok) {
    body.innerHTML = `<div class="diagram-pending">This diagram couldn't be drawn automatically. Its source is below.</div><pre class="text-start">${escapeHtml(code)}</pre>`;
    return;
  }
  const id = `smd${Date.now().toString(36)}${diagramSeq++}`;
  try {
    const { svg } = await window.mermaid.render(id, v.source);
    body.innerHTML = svg;
    fitDiagram(body);
    makeNodesInteractive(host, body);
    host._source = v.source;
    if (v.repaired) host.querySelector('.diagram-bar span').insertAdjacentHTML('beforeend', ' <small class="ms-1">(auto-repaired)</small>');
  } catch {
    body.innerHTML = `<div class="diagram-pending">This diagram couldn't be drawn automatically. Its source is below.</div><pre class="text-start">${escapeHtml(code)}</pre>`;
  } finally {
    // Remove only Mermaid's temporary render nodes. The finished SVG carries the
    // same id, so never delete an element that now lives inside the diagram.
    for (const tmpId of [id, 'd' + id]) {
      const tmp = document.getElementById(tmpId);
      if (tmp && !body.contains(tmp)) tmp.remove();
    }
  }
}

/** Tap or press Enter on a box to ask about it (the page decides what "ask" means). */
function makeNodesInteractive(host, body) {
  const nodes = body.querySelectorAll('g.node');
  if (!nodes.length) return;
  nodes.forEach((n) => {
    const label = n.textContent.replace(/\s+/g, ' ').trim();
    n.classList.add('node-ask');
    n.setAttribute('tabindex', '0');
    n.setAttribute('role', 'button');
    n.setAttribute('aria-label', `Ask about ${label}`);
    const fire = () => host.dispatchEvent(new CustomEvent('diagram:node', { bubbles: true, detail: { label } }));
    n.addEventListener('click', fire);
    n.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fire();
      }
    });
  });
  host.querySelector('.diagram-bar > span')?.insertAdjacentHTML('beforeend', ' <small class="ms-1 diagram-tip">· tap a box to ask about it</small>');
}

/**
 * Mermaid scales wide diagrams down to the container, which makes labels
 * unreadable on phones. Keep text at >= ~70% size and let the box scroll sideways.
 */
function fitDiagram(body) {
  const svg = body.querySelector('svg');
  const vb = svg?.viewBox?.baseVal;
  if (!vb || !vb.width) return;
  const readable = vb.width * 0.7;
  const avail = body.clientWidth || 320;
  if (readable > avail) {
    svg.style.maxWidth = 'none';
    svg.style.width = `${Math.round(readable)}px`;
    svg.style.height = 'auto';
    body.classList.add('diagram-scroll');
    requestAnimationFrame(() => (body.scrollLeft = (body.scrollWidth - body.clientWidth) / 2));
    body.insertAdjacentHTML('afterend', '<div class="diagram-hint"><i class="bi bi-arrows"></i> Swipe to explore, or tap <i class="bi bi-arrows-fullscreen"></i> for full screen</div>');
  }
}

/** Diagram toolbar actions (event delegation from the thread). */
export function handleDiagramAction(btn) {
  const host = btn.closest('.diagram');
  const action = btn.dataset.diagram;
  if (action === 'collapse') {
    host.classList.toggle('collapsed');
    btn.querySelector('i').className = host.classList.contains('collapsed') ? 'bi bi-chevron-down' : 'bi bi-chevron-up';
  } else if (action === 'code') {
    const body = host.querySelector('.diagram-body');
    const existing = body.querySelector('pre.diagram-src');
    if (existing) existing.remove();
    else body.insertAdjacentHTML('beforeend', `<pre class="diagram-src text-start mt-2">${escapeHtml(host._source || '')}</pre>`);
  } else if (action === 'expand') {
    const svg = host.querySelector('.diagram-body svg');
    if (!svg) return;
    const full = document.getElementById('diagramFull');
    full.innerHTML = '';
    const clone = svg.cloneNode(true);
    clone.removeAttribute('style');
    clone.style.maxWidth = 'none';
    clone.style.minWidth = 'min(1100px, 100%)';
    full.appendChild(clone);
    bootstrap.Modal.getOrCreateInstance(document.getElementById('diagramModal')).show();
  }
}

/* ---- citations ---- */
const CITE_RE = /\[(S\d{1,2}(?:\s*[,;]\s*S\d{1,2})*)\]/g;
const CITE_TEST = /\[S\d{1,2}(?:\s*[,;]\s*S\d{1,2})*\]/;

function enhanceCitations(root, sources) {
  const known = new Map(sources.map((s) => [s.tag, s]));
  const cited = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.parentElement.closest('pre, code, svg')
        ? NodeFilter.FILTER_REJECT
        : CITE_TEST.test(n.nodeValue)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    CITE_RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let m;
    const text = node.nodeValue;
    while ((m = CITE_RE.exec(text))) {
      frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      for (const tag of m[1].split(/\s*[,;]\s*/)) {
        cited.push(tag);
        const s = known.get(tag);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = s ? 'cite' : 'cite cite-invalid';
        b.textContent = tag.slice(1);
        b.dataset.tag = tag;
        b.title = s ? `${s.docName}${s.page ? ', p. ' + s.page : ''}` : 'This citation does not match any retrieved source';
        b.setAttribute('aria-label', s ? `Source ${tag}: ${b.title}` : `Unverified citation ${tag}`);
        frag.appendChild(b);
      }
      last = m.index + m[0].length;
    }
    frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  }
  CITE_RE.lastIndex = 0;
  return cited;
}

/** Reads the hidden ```concepts JSON block a lesson ends with (null if absent or invalid). */
export function extractConceptBlock(text = '') {
  const m = String(text).match(/```concepts\s*\n([\s\S]*?)```/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[1].trim());
    return obj && typeof obj.concept === 'string' ? obj : null;
  } catch {
    return null;
  }
}


/* ---- illustrated notes ---- */
let svgSeq = 0;

/** A model-drawn illustration, sanitised: shapes, gradients and text only, nothing external. */
function buildIllustration(src) {
  const host = document.createElement('div');
  host.className = 'diagram netter';
  const fail = (why) => {
    host.innerHTML = `<div class="diagram-pending">${why}</div>`;
    return host;
  };
  // References belong in the text, never across a drawing: drop [W#]/[S#] markers here.
  const raw = stripCitationMarks(extractSvg(src) || '');
  if (!raw) return fail('This illustration could not be drawn.');
  const prefix = `il${Date.now().toString(36)}${svgSeq++}`;
  const clean = window.DOMPurify ? window.DOMPurify.sanitize(namespaceSvgIds(raw, prefix), SVG_PURIFY) : '';
  const tmp = document.createElement('div');
  tmp.innerHTML = clean;
  const svg = tmp.querySelector('svg');
  if (!svg) return fail('This illustration could not be drawn.');
  for (const n of svg.querySelectorAll('*')) for (const a of [...n.attributes]) if (isExternalRef(a.value)) n.removeAttribute(a.name);
  // …and a label that is really a source (a URL, an article title with PMC or DOI) is removed.
  for (const t of svg.querySelectorAll('text')) if (isReferenceText(t.textContent)) t.remove();
  if (!svg.getAttribute('viewBox')) {
    const w = parseFloat(svg.getAttribute('width')) || 800;
    const h = parseFloat(svg.getAttribute('height')) || 520;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  svg.removeAttribute('width');
  svg.removeAttribute('height');
  const caption = svg.querySelector('title')?.textContent.trim() || 'Illustration';
  // Sketch-notes (handwritten labels) sit on a spiral notebook page, with a gentle pencil wobble.
  const sketch = /caveat/i.test(raw);
  if (sketch) {
    host.classList.add('sketch');
    const NS = 'http://www.w3.org/2000/svg';
    const defs = document.createElementNS(NS, 'defs');
    defs.innerHTML = `<filter id="${prefix}-pencil" x="-2%" y="-2%" width="104%" height="104%"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="1.8" xChannelSelector="R" yChannelSelector="G"/></filter>`;
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('filter', `url(#${prefix}-pencil)`);
    for (const child of [...svg.childNodes]) if (child.nodeName !== 'title' && child.nodeName !== 'defs') g.appendChild(child);
    svg.appendChild(defs);
    svg.appendChild(g);
  }
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', caption);
  host.innerHTML = `<div class="diagram-bar"><span><i class="bi bi-brush me-1"></i>${sketch ? 'Visual sketch-note' : 'Illustration'}</span>
    <span><button class="btn-icon" type="button" data-diagram="expand" aria-label="Expand illustration"><i class="bi bi-arrows-fullscreen"></i></button></span></div>
    <div class="diagram-body"></div><div class="diagram-hint netter-hint"><i class="bi bi-arrows"></i> Swipe to see the whole drawing, or tap <i class="bi bi-arrows-fullscreen"></i></div><div class="netter-caption"></div>`;
  host.querySelector('.diagram-body').appendChild(svg);
  host.querySelector('.netter-caption').textContent = caption;
  host._source = raw;
  addStepControls(host, svg);
  scheduleRepair(svg, sketch ? '#fffdf6' : '#fbf6ec');
  return host;
}

/**
 * Step-through: a drawing whose stages are wrapped in <g data-step="n" data-label="…"> can be
 * revealed one stage at a time ("Step through"), or as a self-test ("Test me": say what happens
 * next, then tap to check). Steps are hidden with visibility, not removed, so measurements and
 * printing still see the whole drawing.
 */
function addStepControls(host, svg) {
  const steps = [...svg.querySelectorAll('g[data-step]')]
    .map((g) => ({ g, n: parseFloat(g.getAttribute('data-step')), label: (g.getAttribute('data-label') || '').trim() }))
    .filter((x) => Number.isFinite(x.n))
    .sort((a, b) => a.n - b.n);
  if (steps.length < 2) return;
  const bar = document.createElement('div');
  bar.className = 'step-bar';
  bar.innerHTML = `<button type="button" class="btn btn-sm btn-primary" data-step-act="play"><i class="bi bi-play-fill me-1"></i>Play</button>
    <button type="button" class="btn btn-sm btn-outline-primary" data-step-act="walk"><i class="bi bi-skip-forward me-1"></i>Step through</button>
    <button type="button" class="btn btn-sm btn-outline-secondary" data-step-act="test"><i class="bi bi-eye-slash me-1"></i>Test me</button>
    <span class="step-nav" hidden><button type="button" class="btn-icon" data-step-act="prev" aria-label="Previous step"><i class="bi bi-chevron-left"></i></button>
      <span class="step-count" aria-live="polite"></span>
      <button type="button" class="btn-icon" data-step-act="next" aria-label="Next step"><i class="bi bi-chevron-right"></i></button>
      <button type="button" class="btn btn-sm btn-link" data-step-act="all">Show all</button></span>
    <div class="step-caption" aria-live="polite" hidden></div>`;
  host.querySelector('.diagram-body').after(bar);
  const st = { mode: null, shown: 0, asked: false, timer: null };
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const playBtn = bar.querySelector('[data-step-act="play"]');
  // A newly revealed step draws itself in: its lines and outlines are traced, its shapes fade up.
  const drawIn = (g) => {
    if (still) return;
    for (const el of g.querySelectorAll('path, line, polyline, polygon, circle, ellipse, rect')) {
      const fill = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
      const stroked = (el.getAttribute('stroke') ?? el.closest('[stroke]')?.getAttribute('stroke')) && (el.getAttribute('stroke') || el.closest('[stroke]')?.getAttribute('stroke')) !== 'none';
      if (!stroked || typeof el.getTotalLength !== 'function') continue;
      let len = 0;
      try {
        len = el.getTotalLength();
      } catch {
        continue;
      }
      if (!len || len > 4000) continue;
      el.style.strokeDasharray = `${len}`;
      el.style.strokeDashoffset = `${len}`;
      // the arrowhead waits until its line has been drawn to it
      const head = el.getAttribute('marker-end');
      if (head) {
        el.removeAttribute('marker-end');
        setTimeout(() => el.setAttribute('marker-end', head), 850);
      }
      if (fill && fill !== 'none') el.style.fillOpacity = '0';
      el.getBoundingClientRect(); // start from the hidden state
      el.style.transition = 'stroke-dashoffset .9s ease, fill-opacity .6s ease .5s';
      el.style.strokeDashoffset = '0';
      el.style.fillOpacity = '';
      setTimeout(() => {
        el.style.strokeDasharray = '';
        el.style.strokeDashoffset = '';
        el.style.transition = '';
      }, 1500);
    }
  };
  const stopPlay = (label = 'Play') => {
    clearInterval(st.timer);
    st.timer = null;
    playBtn.innerHTML = `<i class="bi bi-${label === 'Replay' ? 'arrow-counterclockwise' : 'play-fill'} me-1"></i>${label}`;
  };
  const play = () => {
    if (st.timer) return stopPlay('Play'); // pause
    if (st.mode !== 'walk' || st.shown >= steps.length) {
      st.mode = 'walk';
      st.shown = 1;
      st.asked = false;
      paint();
      drawIn(steps[0].g);
    }
    playBtn.innerHTML = '<i class="bi bi-pause-fill me-1"></i>Pause';
    st.timer = setInterval(() => {
      if (!host.isConnected) return stopPlay();
      if (st.shown >= steps.length) return stopPlay('Replay');
      st.shown++;
      paint();
      drawIn(steps[st.shown - 1].g);
      if (st.shown >= steps.length) stopPlay('Replay');
    }, still ? 2200 : 2800);
  };
  const nav = bar.querySelector('.step-nav');
  const cap = bar.querySelector('.step-caption');
  const paint = () => {
    steps.forEach((s, i) => {
      const on = !st.mode || i < st.shown;
      s.g.setAttribute('visibility', on ? 'visible' : 'hidden');
      s.g.classList.toggle('step-new', Boolean(st.mode) && i === st.shown - 1);
    });
    nav.hidden = !st.mode;
    cap.hidden = !st.mode;
    if (!st.mode) return;
    bar.querySelector('.step-count').textContent = `Step ${st.shown} of ${steps.length}`;
    const cur = steps[st.shown - 1];
    if (st.mode === 'test' && st.asked) cap.innerHTML = `<i class="bi bi-question-circle me-1"></i>What happens next? Say it out loud, then tap <b>›</b> to check.`;
    else cap.textContent = st.shown ? (cur.label ? `${st.shown}. ${cur.label}` : `Step ${st.shown}`) : '';
    if (st.shown >= steps.length && !st.asked) cap.insertAdjacentHTML('beforeend', ' <span class="text-success ms-1">· complete</span>');
  };
  const start = (mode) => {
    st.mode = mode;
    st.shown = 1;
    st.asked = false; // in Test me, each › first asks what comes next, the next › reveals it
    paint();
  };
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step-act]');
    if (!b) return;
    const act = b.dataset.stepAct;
    if (act === 'play') return play();
    if (st.timer) stopPlay('Play'); // any manual control takes over from the player
    if (act === 'walk' || act === 'test') start(act);
    else if (act === 'all') {
      st.mode = null;
      paint();
    } else if (act === 'prev') {
      st.asked = false;
      st.shown = Math.max(1, st.shown - 1);
      paint();
    } else if (act === 'next') {
      if (st.mode === 'test' && st.asked) {
        st.asked = false;
        st.shown = Math.min(steps.length, st.shown + 1);
      } else if (st.shown < steps.length) {
        if (st.mode === 'test') st.asked = true;
        else st.shown++;
      }
      paint();
      if (!st.asked) drawIn(steps[st.shown - 1].g);
    }
  });
}

/**
 * Label repairs need real measurements, so they run the first time the drawing is on screen
 * (and its fonts have loaded): overlapping labels move apart, overflowing box text shrinks.
 */
let repairObserver = null;
function scheduleRepair(svg, paper) {
  svg._paper = paper;
  if (!('IntersectionObserver' in window)) return requestAnimationFrame(() => repairSvgLayout(svg, { paper }));
  repairObserver ||= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      repairObserver.unobserve(e.target);
      const run = () => {
        try {
          repairSvgLayout(e.target, { paper: e.target._paper });
        } catch (err) {
          console.warn('Illustration layout repair failed', err);
        }
      };
      (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => requestAnimationFrame(run));
    }
  });
  repairObserver.observe(svg);
}

/** Three mechanism questions with their answers hidden until tapped (shown when printed). */
function buildRecall(src) {
  const cards = parseRecall(src);
  const box = document.createElement('div');
  box.className = 'recall-box';
  if (!cards.length) {
    box.innerHTML = `<pre>${escapeHtml(src)}</pre>`;
    return box;
  }
  box._cards = cards.map((c) => ({ q: c.q, a: c.a, type: 'Mechanism' }));
  box.innerHTML = `<div class="recall-head"><span class="hand"><i class="bi bi-lightbulb me-1"></i>Active recall check</span>
      <button class="btn btn-sm btn-outline-primary" data-action="save-cards" type="button"><i class="bi bi-plus-lg me-1"></i>Add to my deck</button></div>
    <ol class="recall-qs">${cards.map((c) => `<li>${escapeHtml(c.q)}</li>`).join('')}</ol>
    <details class="recall-answers"><summary>Answers</summary><ol>${cards.map((c) => `<li>${escapeHtml(c.a)}</li>`).join('')}</ol></details>`;
  return box;
}

/** A page heading: "Question 3 · …", "Q3.", "Question 3:" as a level 1–3 heading (or a bold first line). */
const PAGE_HEAD_RE = /^\s*(?:Question|Q)\s*\.?\s*(\d+)\s*[·:.)\-–—]?\s*(.*)$/i;
const isPageHead = (n) => n.nodeType === 1 && /^H[1-3]$/.test(n.tagName) && PAGE_HEAD_RE.test(n.textContent);

/** Splits a booklet answer into one page per question heading; with no heading, the whole answer is one page. */
export function paginate(root) {
  const nodes = [...root.childNodes];
  if (!nodes.some(isPageHead)) {
    if (!root.textContent.trim()) return;
    const page = document.createElement('section');
    page.className = 'booklet-page';
    root.insertBefore(page, root.firstChild);
    for (const n of nodes) page.appendChild(n);
  } else {
    let page = null;
    for (const n of nodes) {
      if (isPageHead(n)) {
        page = document.createElement('section');
        page.className = 'booklet-page';
        root.insertBefore(page, n);
        const m = n.textContent.match(PAGE_HEAD_RE);
        const parts = (m[2] || '').split(/\s+[·|]\s+|\s+[—–]\s+/).filter(Boolean);
        const h = document.createElement('h2');
        h.className = 'page-head';
        h.innerHTML = `<span class="page-num">${m[1]}</span><span class="page-titles">${parts.map((p, i) => `<span class="${i ? 'page-sub-title' : 'page-title'}">${escapeHtml(p)}</span>`).join('') || `<span class="page-title">Question ${m[1]}</span>`}</span>`;
        n.replaceWith(h);
        page.appendChild(h);
        continue;
      }
      if (page) page.appendChild(n);
    }
  }
  // section headings inside a page are h3 (some answers use h2 or h4)
  for (const h of root.querySelectorAll('.booklet-page > h2:not(.page-head), .booklet-page > h4')) {
    const h3 = document.createElement('h3');
    h3.innerHTML = h.innerHTML;
    h.replaceWith(h3);
  }
  // The vignette (and its margin notes) sits in a box, as in an annotated question book.
  for (const h of root.querySelectorAll('.booklet-page > h3')) {
    if (!/vignette/i.test(h.textContent)) continue;
    const box = document.createElement('div');
    box.className = 'vignette-box';
    let n = h.nextSibling;
    while (n && !(n.nodeType === 1 && (n.tagName === 'H3' || n.tagName === 'H2'))) {
      const next = n.nextSibling;
      box.appendChild(n);
      n = next;
    }
    h.after(box);
    // margin notes float at the top of the box, beside the stem they decode
    const note = box.querySelector('.callout-margin');
    if (note) box.prepend(note);
  }
  // Margin notes sit beside the vignette they decode: move each one up to just after its section heading.
  for (const note of root.querySelectorAll('.booklet-page .callout-margin')) {
    let prev = note.previousElementSibling;
    while (prev && prev.tagName !== 'H3' && !prev.classList.contains('page-head')) prev = prev.previousElementSibling;
    if (prev) prev.after(note);
  }
}


/* ---- spot the error ---- */
/**
 * Turns the explanation's sentences into tappable flags. "Check" marks the attempt here in the
 * browser against the planted errors: found, missed (with the correction and why) and false alarms.
 */
function buildSpot(root, errors) {
  const paras = [...root.children].filter((n) => n.tagName === 'P' && !(n.children.length === 1 && n.firstElementChild?.tagName === 'EM' && n.textContent.trim() === n.firstElementChild.textContent.trim()));
  const sentences = [];
  for (const p of paras) {
    const parts = splitSentences(p.textContent);
    p.innerHTML = '';
    p.classList.add('spot-para');
    for (const t of parts) {
      const b = document.createElement('span');
      b.className = 'spot-s';
      b.tabIndex = 0;
      b.setAttribute('role', 'checkbox');
      b.setAttribute('aria-checked', 'false');
      b.dataset.i = String(sentences.length);
      b.textContent = t;
      p.append(b, ' ');
      sentences.push(t);
    }
  }
  const errorAt = matchErrors(sentences, errors);
  const flags = new Set();
  const panel = document.createElement('div');
  panel.className = 'spot-panel';
  panel.innerHTML = `<span class="spot-count">0 flagged · ${errors.length} hidden</span>
    <button type="button" class="btn btn-sm btn-primary" data-spot="check"><i class="bi bi-check2-square me-1"></i>Check</button>
    <button type="button" class="btn btn-sm btn-link" data-spot="reveal">Show the errors</button>
    <div class="spot-result" hidden></div>`;
  (paras.at(-1) || root.lastChild)?.after(panel);
  let marked = false;
  const toggle = (span) => {
    if (marked) return;
    const i = Number(span.dataset.i);
    if (flags.has(i)) flags.delete(i);
    else flags.add(i);
    span.classList.toggle('flagged', flags.has(i));
    span.setAttribute('aria-checked', String(flags.has(i)));
    panel.querySelector('.spot-count').textContent = `${flags.size} flagged · ${errors.length} hidden`;
  };
  root.addEventListener('click', (e) => {
    const s = e.target.closest('.spot-s');
    if (s && root.contains(s)) toggle(s);
  });
  root.addEventListener('keydown', (e) => {
    const s = e.target.closest?.('.spot-s');
    if (s && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      toggle(s);
    }
  });
  const mark = (revealOnly) => {
    marked = true;
    const g = gradeSpot(revealOnly ? new Set() : flags, errorAt);
    const spans = root.querySelectorAll('.spot-s');
    errorAt.forEach((i, k) => {
      if (i < 0) return;
      const span = spans[i];
      span.classList.add(g.found.includes(i) ? 'spot-found' : 'spot-missed');
      const fix = document.createElement('span');
      fix.className = 'spot-fix hand';
      fix.textContent = ` ✎ ${errors[k].correct}`;
      span.after(fix);
    });
    for (const i of g.falseFlags) spans[i].classList.add('spot-false');
    const unmatched = errors.filter((e, k) => errorAt[k] < 0);
    const res = panel.querySelector('.spot-result');
    res.hidden = false;
    res.innerHTML = `${revealOnly ? '' : `<div class="spot-score"><b>Found ${g.found.length} of ${errors.length}</b>${g.falseFlags.length ? ` · ${g.falseFlags.length} sentence${g.falseFlags.length === 1 ? ' was' : 's were'} actually correct` : ''}</div>`}
      <ol class="spot-list">${errors.map((e) => `<li><span class="spot-wrong">${escapeHtml(e.wrong)}</span><span class="spot-right"><b>Correct:</b> ${escapeHtml(e.correct)}</span>${e.why ? `<span class="spot-why">${escapeHtml(e.why)}</span>` : ''}</li>`).join('')}</ol>
      ${unmatched.length ? '<div class="small text-body-secondary">One error could not be pinned to a sentence, so it is listed here only.</div>' : ''}`;
    const cards = errors.map((e) => ({ q: `True or false, and why: "${e.wrong}"`, a: `False. ${e.correct}${e.why ? ` ${e.why}` : ''}`, type: 'Error spotting' }));
    const box = document.createElement('div');
    box.className = 'recall-box spot-cards';
    box._cards = cards;
    box.innerHTML = `<div class="recall-head"><span class="small text-body-secondary">Turn the corrections into flashcards so the trap never catches you again.</span>
      <button class="btn btn-sm btn-outline-primary" data-action="save-cards" type="button"><i class="bi bi-plus-lg me-1"></i>Add ${cards.length} to my deck</button></div>`;
    res.appendChild(box);
    panel.querySelectorAll('[data-spot]').forEach((b) => b.remove());
    panel.querySelector('.spot-count').remove();
  };
  panel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-spot]');
    if (!b) return;
    if (b.dataset.spot === 'check' && !flags.size) return panel.querySelector('.spot-count').classList.add('text-danger');
    mark(b.dataset.spot === 'reveal');
  });
}


/* ---- web evidence ---- */
/** The provider's numbered web references: [{ n, url, title }], http(s) only. */
export function parseWebSources(src = '') {
  try {
    const list = JSON.parse(String(src).trim());
    return (Array.isArray(list) ? list : [])
      .filter((x) => x && Number.isFinite(Number(x.n)) && /^https?:\/\//i.test(String(x.url || '')))
      .map((x) => ({ n: Number(x.n), url: String(x.url), title: String(x.title || x.url).slice(0, 200) }))
      .slice(0, 40);
  } catch {
    return [];
  }
}

const WEB_RE = /\[(W\d{1,2}(?:\s*,\s*W\d{1,2})*)\]/g;

/** Turns [W#] markers into links and appends the list of web sources. */
function enhanceWebCitations(root, list) {
  const byN = new Map(list.map((x) => [x.n, x]));
  const host = (u) => {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('pre, code, a, svg') ? NodeFilter.FILTER_REJECT : /\[W\d/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const frag = document.createDocumentFragment();
    let last = 0;
    const text = node.nodeValue;
    WEB_RE.lastIndex = 0;
    let m;
    while ((m = WEB_RE.exec(text))) {
      frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      for (const tag of m[1].split(/\s*,\s*/)) {
        const src = byN.get(Number(tag.slice(1)));
        if (!src) continue;
        const a = document.createElement('a');
        a.className = 'cite cite-web';
        a.href = src.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = tag;
        a.title = `${src.title} (${host(src.url)})`;
        frag.appendChild(a);
      }
      last = m.index + m[0].length;
    }
    frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  }
  const box = document.createElement('div');
  box.className = 'web-sources';
  box.innerHTML = `<div class="ws-title"><i class="bi bi-globe2 me-1"></i>Web sources <small>reputable medical sites searched for this answer</small></div><ol></ol>`;
  const ol = box.querySelector('ol');
  for (const x of list) {
    const li = document.createElement('li');
    li.value = x.n;
    const a = document.createElement('a');
    a.href = x.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = x.title;
    const small = document.createElement('small');
    small.textContent = ` · ${host(x.url)}`;
    li.append(a, small);
    ol.appendChild(li);
  }
  root.appendChild(box);
}
