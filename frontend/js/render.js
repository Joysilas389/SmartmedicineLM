/*
 * Renders the teaching engine's output. The model writes Markdown with a few
 * conventions (```chain, ```mermaid, ```flashcards, > [!MEMORY] callouts, [S#] citations);
 * this module turns them into the lesson components.
 */
import { examShort } from './exams.js';
import { escapeHtml } from './ui.js';
import { validateMermaid } from './validators.js';
import { repairSvgLayout, repairSvgContrast, classifyPinLabels, syncLabels } from './svg-layout.js';
import { splitSentences, parseErrors, matchErrors, gradeSpot } from './spot-pure.js';
import { HIGHLIGHT_RE, HIGHLIGHT_COLORS, parseHighlightContent, clueKindFromNote, cleanNote, extractSvg, namespaceSvgIds, SVG_PURIFY, isExternalRef, parseRecall, isReferenceText, stripCitationMarks, normalizeMotion, parseDockFrom, ILLUSTRATION_SPEEDS, normalizeRole, normalizeModeTone, normalizeSpeed, looksCutOffMidSentence, detectDisjointSideBySideModes } from './booklet-pure.js';
import { loadMermaid } from './lazy-lib.js';
import { renderMedScene } from './medscene.js';
import { replaceTexMath } from './math-text.js';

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
  // Highlighter + inline automated annotations:
  // ==clue== (yellow), ==g:clue== (green pivot), ==p:clue== (pink distractor/red flag), ==b:clue== (blue mechanism)
  // Optional inline note: ==g:clue | plain meaning → medical term → clinical reasoning==
  window.marked.use({
    extensions: [
      {
        name: 'highlight',
        level: 'inline',
        start: (src) => src.indexOf('=='),
        tokenizer(src) {
          const m = HIGHLIGHT_RE.exec(src);
          if (!m) return undefined;
          const { text, note: rawNote } = parseHighlightContent(m[2]);
          const note = cleanNote(rawNote);
          return {
            type: 'highlight',
            raw: m[0],
            // No colour prefix: read the clue's role from its note, so traps are pink and pivots green.
            // The prefix sets the colour; a plain or yellow clue whose note plainly calls it a trap or the
            // decisive pivot is shown pink or green, so the reader still sees which clue matters.
            color: (() => {
              const given = m[1] ? HIGHLIGHT_COLORS[m[1].toLowerCase()] : '';
              if (given && given !== 'yellow') return given;
              const read = note ? clueKindFromNote(note) : 'yellow';
              return read === 'blue' && given === 'yellow' ? 'yellow' : read;
            })(),
            note,
            tokens: this.lexer.inlineTokens(text),
          };
        },
        renderer(token) {
          const inner = this.parser.parseInline(token.tokens);
          if (token.note) {
            return `<mark class="hl hl-${token.color} hl-annotated" data-ann-note="${escapeHtml(token.note)}" data-ann-kind="${token.color}" tabindex="0" role="button" aria-expanded="false">${inner}</mark>`;
          }
          return `<mark class="hl hl-${token.color}">${inner}</mark>`;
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
  EXAMINER: { cls: 'examiner', icon: 'bi-eye', title: 'What the examiner is testing' },
  CONCEPT: { cls: 'concept', icon: 'bi-lightbulb', title: 'Foundational concept' },
  DIFFERENTIATION: { cls: 'differentiation', icon: 'bi-signpost-split', title: 'Clinical differentiation' },
  BRIDGE: { cls: 'bridge', icon: 'bi-arrow-right-circle', title: 'Bridge to the next question' },
  BOTTOMLINE: { cls: 'bottomline', icon: 'bi-bullseye', get title() { return `${examShort()} bottom line`; } },
};

/**
 * Renders `text` into `el`. While streaming (final=false) heavy components show placeholders.
 * Returns { citedTags } for the citation validator.
 */
const TRUNC_RE = /\n*(\[\[SM:TRUNCATED\]\]|> \[!NOTE\]\n> This answer reached the length limit\.[^\n]*)\s*$/;
const SPECIAL_BLOCKS = ['mermaid', 'ecg', 'chain', 'flashcards', 'concepts', 'svg', 'medscene', 'recall', 'errors', 'websources', 'synapse'];

/**
 * Handles answers cut off by the model's output limit: removes the marker, and
 * if the cut happened inside a code block, closes it (or drops a half-written
 * diagram/chain/deck, which cannot render) so the rest of the answer displays.
 */
export function prepareText(raw = '', { booklet = false, final = false, mode = '' } = {}) {
  let text = String(raw);
  const explicitTrunc = TRUNC_RE.test(text) || text.includes('[[SM:TRUNCATED]]');
  text = text.replace(TRUNC_RE, '').replace(/\[\[SM:(TRUNCATED|EMPTY|REFUSED)\]\]/g, '');
  const truncated = explicitTrunc || (final && looksCutOffMidSentence(text, { booklet, mode }));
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

export async function renderMessage(el, raw, { final = false, sources = [], echoes = [], booklet = false, spot = false } = {}) {
  const { text, truncated, cutBlock } = prepareText(raw, { booklet, final, mode: spot ? 'spoterror' : '' });
  const fallback = escapeHtml(text || '').replace(/\n/g, '<br>');
  if (window.marked && window.DOMPurify) {
    const html = window.marked.parse(replaceTexMath(text || ''));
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
  enhanceAnnotations(el, { final });
  enhanceTables(el);
  el._chainIdx = 0; // chains are counted afresh on every render
  el._web = null;
  el._spotErrors = null;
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
    else if (lang === 'svg') pre.replaceWith(final ? withOrigin(buildIllustration(code.textContent), code.textContent) : pending('Illustrating…'));
    else if (lang === 'medscene') {
      if (!final) pre.replaceWith(pending('Illustrating…'));
      else {
        const compiled = renderMedScene(code.textContent);
        pre.replaceWith(compiled ? withOrigin(buildIllustration(compiled), code.textContent) : pending('Illustration spec could not be rendered.'));
      }
    }
    else if (lang === 'synapse') pre.replaceWith(final ? buildSynapse(code.textContent) : pending('Building concept connections…'));
    else if (lang === 'recall') pre.replaceWith(final ? buildRecall(code.textContent) : pending('Writing the recall check…'));
    else if (lang === 'ecg') {
      if (!final) pre.replaceWith(pending('Drawing the ECG strip…'));
      else await buildEcgStrip(pre, code.textContent);
    }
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
  if (echoes?.length) enhanceMemoryCitations(el, echoes);
  if (final && truncated && cutBlock !== 'concepts') {
    const what = { mermaid: 'a diagram', chain: 'a causal chain', flashcards: 'the flashcards', svg: 'an illustration', medscene: 'an illustration', recall: 'the recall check', synapse: 'the concept connections' }[cutBlock];
    const box = document.createElement('div');
    box.className = 'callout callout-note truncated-note';
    box.innerHTML = `<div class="callout-title"><i class="bi bi-scissors"></i>Answer cut off</div>
      <p>This lesson reached the length limit${what ? ` while writing ${what}` : ''}. Continue to get the rest.</p>
      <button class="btn btn-sm btn-primary" data-action="continue" type="button"><i class="bi bi-arrow-down-circle me-1"></i>Continue</button>`;
    el.appendChild(box);
  }
  if (!final && text.trim()) {
    const caret = document.createElement('span');
    caret.className = 'stream-cursor';
    caret.setAttribute('aria-hidden', 'true');
    const blocks = el.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, blockquote, td');
    const target = blocks.length ? blocks[blocks.length - 1] : el;
    target.appendChild(caret);
  }
  return { citedTags, truncated };
}

/**
 * A ```ecg block: one JSON rhythm description (the same format the ECG section uses), drawn as a
 * real 10-second lead II strip with the ECG section's own engine, with labelled waves.
 * Anything that is not valid JSON is left as written.
 */
async function buildEcgStrip(pre, raw) {
  let spec;
  try {
    spec = JSON.parse(String(raw).trim().replace(/^[^{]*/, '').replace(/[^}]*$/, ''));
  } catch {
    return;
  }
  if (!spec || typeof spec !== 'object') return;
  try {
    const [{ renderStrip, annotateStrip }, { stripSvg }] = await Promise.all([import('./ecg-gen.js'), import('./ecg-draw.js')]);
    const strip = renderStrip(spec, 3);
    let ann = null;
    try {
      ann = annotateStrip(strip);
    } catch {
      ann = null;
    }
    const fig = document.createElement('figure');
    fig.className = 'chat-ecg';
    fig.innerHTML = `<div class="ecg-wrap">${stripSvg(strip.samples, ann)}</div>
      <figcaption><i class="bi bi-activity me-1"></i>${escapeHtml(String(spec.caption || 'Rhythm strip').slice(0, 140))} <span>· lead II, 10 s, 25 mm/s</span></figcaption>`;
    pre.replaceWith(fig);
  } catch {
    /* leave the block as written */
  }
}

function pending(label) {
  const d = document.createElement('div');
  d.className = 'diagram diagram-pending';
  d.textContent = label;
  return d;
}

const ANN_META = {
  green: { label: 'Decisive pivot', cls: 'ann-green' },
  yellow: { label: 'Supporting clue', cls: 'ann-yellow' },
  pink: { label: 'Distractor / red flag', cls: 'ann-pink' },
  blue: { label: 'Key mechanism', cls: 'ann-blue' },
};

/**
 * Wires live Tap-to-Decode inline annotation cards + a collapsible clue summary & Hide-clues
 * self-test toggle whenever the model emits inline `==g:clue | note==` highlights.
 */
/** Positions a clue card directly below the tapped mark's last line, inside the message. */
function placeCard(card, mark, root) {
  const rects = mark.getClientRects();
  const r = rects[rects.length - 1] || mark.getBoundingClientRect();
  const host = root.getBoundingClientRect();
  const width = Math.min(host.width, 420);
  card.style.width = `${width}px`;
  card.style.top = `${r.bottom - host.top + 6}px`;
  card.style.left = `${Math.max(0, Math.min(r.left - host.left, host.width - width))}px`;
  const below = card.getBoundingClientRect().bottom - (window.innerHeight - 150);
  if (below > 0) window.scrollBy({ top: below, behavior: 'smooth' });
}

/** A clue the model wrote right after the same words ("levothyroxine ==levothyroxine | …==") is shown once. */
function dropRepeatedWords(mark) {
  const prev = mark.previousSibling;
  if (!prev || prev.nodeType !== 3) return;
  const phrase = mark.textContent.trim();
  if (phrase.length < 3) return;
  const t = prev.nodeValue;
  const at = t.toLowerCase().trimEnd().lastIndexOf(phrase.toLowerCase());
  if (at >= 0 && t.slice(at + phrase.length).trim() === '') prev.nodeValue = t.slice(0, at);
}

function enhanceAnnotations(root, { final = false } = {}) {
  const marks = [...root.querySelectorAll('mark.hl-annotated[data-ann-note]')];
  if (!marks.length) return;
  marks.forEach(dropRepeatedWords);

  const closeOpenCard = () => {
    root.querySelectorAll('.ann-card').forEach((c) => c.remove());
    marks.forEach((m) => {
      m.classList.remove('is-open');
      m.setAttribute('aria-expanded', 'false');
    });
  };

  const openFor = (mark) => {
    const alreadyOpen = mark.classList.contains('is-open');
    closeOpenCard();
    if (alreadyOpen) return;
    const kind = mark.dataset.annKind || 'yellow';
    const meta = ANN_META[kind] || ANN_META.yellow;
    const note = mark.dataset.annNote || '';
    const phrase = mark.textContent.trim();
    const card = document.createElement('div');
    card.className = `ann-card ${meta.cls}`;
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', meta.label);
    card.innerHTML = `<div class="ann-card-head">
        <span class="ann-pill ${meta.cls}">${escapeHtml(meta.label)}</span>
        <b class="ann-phrase">${escapeHtml(phrase)}</b>
        <button type="button" class="ann-close" aria-label="Close annotation"><i class="bi bi-x-lg"></i></button>
      </div>
      <div class="ann-card-body">${escapeHtml(note)}</div>`;
    card.querySelector('.ann-close').addEventListener('click', (e) => {
      e.stopPropagation();
      closeOpenCard();
    });
    // The card opens just under the tapped words (not after the whole paragraph).
    root.classList.add('ann-host');
    root.appendChild(card);
    placeCard(card, mark, root);
    mark.classList.add('is-open');
    mark.setAttribute('aria-expanded', 'true');
  };

  if (!document._smAnnOutside) {
    document._smAnnOutside = true;
    // Single delegated listener: tapping anywhere outside closes open clue cards without leaking detached roots.
    document.addEventListener('click', (e) => {
      if (e.target.closest('.ann-card, mark.hl-annotated')) return;
      document.querySelectorAll('.ann-card').forEach((c) => c.remove());
      document.querySelectorAll('mark.hl-annotated.is-open').forEach((m) => {
        m.classList.remove('is-open');
        m.setAttribute('aria-expanded', 'false');
      });
    });
  }
  for (const mark of marks) {
    mark.addEventListener('click', (e) => {
      if (root.classList.contains('clues-hidden')) return;
      e.stopPropagation();
      openFor(mark);
    });
    mark.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!root.classList.contains('clues-hidden')) openFor(mark);
      }
    });
  }

  if (!final) return;

  // Insert one compact bar (collapsible clue list + 1-tap Hide clues self-test toggle) after the last annotated block.
  const lastMark = marks[marks.length - 1];
  let anchor = lastMark.closest('p, li, blockquote, ul, ol') || lastMark.parentElement;
  // A clue inside a bullet list: put the bar after the whole (outermost) list, not inside it,
  // so it gets the full width instead of being indented and squeezed.
  let list = lastMark.closest('li') ? lastMark.closest('ul, ol') : null;
  while (list && list.parentElement && list.parentElement !== root && list.parentElement.closest('ul, ol') && root.contains(list.parentElement.closest('ul, ol'))) {
    list = list.parentElement.closest('ul, ol');
  }
  if (list && root.contains(list)) anchor = list;
  const bar = document.createElement('div');
  bar.className = 'ann-bar';
  const countLabel = marks.length === 1 ? '1 decoded clue' : `${marks.length} decoded clues`;
  const rowsHtml = marks
    .map((m, i) => {
      const kind = m.dataset.annKind || 'yellow';
      const meta = ANN_META[kind] || ANN_META.yellow;
      return `<div class="ann-row">
        <span class="ann-pill ${meta.cls}">${i + 1} · ${escapeHtml(meta.label)}</span>
        <div class="ann-row-text"><b>${escapeHtml(m.textContent.trim())}:</b> ${escapeHtml(m.dataset.annNote || '')}</div>
      </div>`;
    })
    .join('');
  bar.innerHTML = `<details class="ann-summary">
      <summary class="ann-summary-head" title="Annotated clues · ${escapeHtml(countLabel)}"><i class="bi bi-highlighter"></i><span>Annotated clues · ${marks.length}</span><i class="bi bi-chevron-down ann-chev" aria-hidden="true"></i></summary>
      <div class="ann-summary-list">${rowsHtml}</div>
    </details>
    <button type="button" class="ann-toggle" aria-pressed="false" title="Hide highlights to test yourself on the raw vignette"><i class="bi bi-eye-slash"></i><span>Hide clues</span></button>`;
  const toggleBtn = bar.querySelector('.ann-toggle');
  toggleBtn.addEventListener('click', () => {
    const hidden = root.classList.toggle('clues-hidden');
    if (hidden) closeOpenCard();
    toggleBtn.setAttribute('aria-pressed', String(hidden));
    toggleBtn.innerHTML = hidden
      ? '<i class="bi bi-eye"></i><span>Show clues</span>'
      : '<i class="bi bi-eye-slash"></i><span>Hide clues</span>';
  });
  anchor.insertAdjacentElement('afterend', bar);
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
    full.classList.toggle('has-motion', host.classList.contains('has-motion'));
    full.classList.toggle('motion-paused', host.classList.contains('motion-paused'));
    full.classList.toggle('motion-user-play', host.classList.contains('motion-user-play'));
    full.classList.toggle('illust-spotlight-moving', host.classList.contains('illust-spotlight-moving'));
    const spd = host.style.getPropertyValue('--illust-speed');
    if (spd) full.style.setProperty('--illust-speed', spd);
    else full.style.removeProperty('--illust-speed');
    const clone = svg.cloneNode(true);
    stripIllustrationOverlays(clone);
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
        b.title = s ? `${s.docName}${s.page ? ', p. ' + (s.label || s.page) : ''}` : 'This citation does not match any retrieved source';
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
const SVG_NS = 'http://www.w3.org/2000/svg';
const ILLUSTRATION_STATE_CLASSES = [
  'svg-pin-hidden',
  'svg-pin-revealed',
  'svg-spot-target',
  'svg-spot-leader',
  'svg-spot-label',
  'svg-spot-interactive',
  'svg-spot-targetable',
  'step-new',
];

/** Strips transient interactive overlays/classes from a cloned illustration SVG (for fullscreen or export). */
function stripIllustrationOverlays(svgEl) {
  if (!svgEl) return;
  svgEl.querySelectorAll('.svg-pin-layer').forEach((n) => n.remove());
  svgEl.classList.remove('svg-has-spot');
  for (const el of svgEl.querySelectorAll('[class]')) {
    el.classList.remove(...ILLUSTRATION_STATE_CLASSES);
    if (!el.getAttribute('class')?.trim()) el.removeAttribute('class');
  }
  svgEl.querySelectorAll('g[data-step]').forEach((g) => g.setAttribute('visibility', 'visible'));
}

/** Measures an element's bounding box in the SVG's own viewBox coordinate system. */
function svgUserBox(svg, el) {
  try {
    const r = el.getBoundingClientRect();
    const inv = svg.getScreenCTM()?.inverse();
    if (inv && (r.width || r.height)) {
      const pt = (x, y) => {
        const p = svg.createSVGPoint();
        p.x = x;
        p.y = y;
        return p.matrixTransform(inv);
      };
      const a = pt(r.left, r.top);
      const b = pt(r.right, r.bottom);
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    }
  } catch { /* fall through to getBBox */ }
  try {
    const b = el.getBBox();
    return b && (b.width || b.height) ? { x: b.x, y: b.y, w: b.width, h: b.height } : null;
  } catch {
    return null;
  }
}

/** Converts an element-local coordinate pair into SVG viewBox coordinates. */
function svgToCanvas(svg, el, x, y) {
  try {
    const sc = svg.getScreenCTM();
    const ec = el.getScreenCTM();
    if (sc && ec) {
      const p = svg.createSVGPoint();
      p.x = x;
      p.y = y;
      return p.matrixTransform(sc.inverse().multiply(ec));
    }
  } catch { /* fall back to local coords */ }
  return { x, y };
}

/** Returns start/end points of a leader line/polyline/path in SVG viewBox coordinates. */
function leaderEndpoints(svg, el) {
  const tag = el.nodeName.toLowerCase();
  if (tag === 'line') {
    const n = (k) => parseFloat(el.getAttribute(k)) || 0;
    return { a: svgToCanvas(svg, el, n('x1'), n('y1')), b: svgToCanvas(svg, el, n('x2'), n('y2')) };
  }
  if (typeof el.getTotalLength === 'function') {
    try {
      const len = el.getTotalLength();
      if (len > 0) {
        const p0 = el.getPointAtLength(0);
        const p1 = el.getPointAtLength(len);
        return { a: svgToCanvas(svg, el, p0.x, p0.y), b: svgToCanvas(svg, el, p1.x, p1.y) };
      }
    } catch { /* fall through */ }
  }
  if (tag === 'polyline') {
    const nums = (el.getAttribute('points') || '').match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number) || [];
    if (nums.length >= 4) {
      return {
        a: svgToCanvas(svg, el, nums[0], nums[1]),
        b: svgToCanvas(svg, el, nums[nums.length - 2], nums[nums.length - 1]),
      };
    }
  }
  return null;
}

/** Euclidean distance from a point to a box (0 when inside). */
function distPointToBox(pt, box) {
  const dx = Math.max(box.x - pt.x, 0, pt.x - (box.x + box.w));
  const dy = Math.max(box.y - pt.y, 0, pt.y - (box.y + box.h));
  return Math.hypot(dx, dy);
}

/** Collects endpoints of stroked leader lines/paths across the SVG (excluding filled shapes and defs). */
function findLeaderEndpoints(svg) {
  const out = [];
  for (const el of svg.querySelectorAll('line, path, polyline')) {
    if (el.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden')) continue;
    if (el.nodeName.toLowerCase() !== 'line') {
      const fill = el.getAttribute('fill') ?? el.closest('[fill]')?.getAttribute('fill');
      if (fill && fill !== 'none' && fill !== 'transparent') continue;
    }
    const ends = leaderEndpoints(svg, el);
    if (ends) out.push({ el, ...ends });
  }
  return out;
}

/**
 * Label <-> Structure hover spotlighting: links leader lines carrying data-for="<id>", their
 * nearest <text> labels, and the matching #<id> anatomical structure so hovering or keyboard-focusing
 * any of them subtly highlights the corresponding structure and callout.
 */
function wireIllustrationSpotlight(svg, { force = false } = {}) {
  if (!svg || (svg.dataset.spotWired && !force)) return;
  svg._clearSpotlight?.();
  svg.dataset.spotWired = '1';
  const labeled = [...svg.querySelectorAll('[data-for]')].filter((el) => !el.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden'));
  if (!labeled.length) {
    svg._spotByEl = new Map();
    return;
  }

  const byId = new Map();
  for (const node of svg.querySelectorAll('[id]')) {
    if (!node.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden')) byId.set(node.id, node);
  }
  const textInfos = [...svg.querySelectorAll('text')]
    .filter((t) => !t.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden') && t.textContent.trim())
    .map((t) => ({ t, box: svgUserBox(svg, t) }))
    .filter((x) => x.box);
  const pinDots = [...svg.querySelectorAll('circle')]
    .filter((c) => !c.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden') && (parseFloat(c.getAttribute('r')) || 0) <= 6.5)
    .map((c) => ({ c, box: svgUserBox(svg, c) }))
    .filter((x) => x.box);

  const byTarget = new Map();
  const entryFor = (id, target) => {
    let e = byTarget.get(target);
    if (!e) {
      e = { id, target, leaders: new Set(), labels: new Set() };
      byTarget.set(target, e);
    }
    return e;
  };

  for (const el of labeled) {
    const id = el.getAttribute('data-for');
    if (!id) continue;
    const target = byId.get(id);
    if (!target) continue;
    const entry = entryFor(id, target);
    const tag = el.nodeName.toLowerCase();
    if (tag === 'text') {
      entry.labels.add(el);
      continue;
    }
    entry.leaders.add(el);
    if (tag === 'g') {
      for (const t of el.querySelectorAll('text')) if (t.textContent.trim()) entry.labels.add(t);
    }
    const tb = svgUserBox(svg, target);
    const tc = tb ? { x: tb.x + tb.w / 2, y: tb.y + tb.h / 2 } : null;
    const strokes = /^(line|path|polyline)$/.test(tag) ? [el] : [...el.querySelectorAll('line, path, polyline')];
    for (const s of strokes) {
      const ends = leaderEndpoints(svg, s);
      if (!ends) continue;
      let labelEnd = ends.a;
      let targetEnd = ends.b;
      if (tc) {
        const da = Math.hypot(ends.a.x - tc.x, ends.a.y - tc.y);
        const db = Math.hypot(ends.b.x - tc.x, ends.b.y - tc.y);
        if (db > da) {
          labelEnd = ends.b;
          targetEnd = ends.a;
        }
      }
      // Attach any small pin dot sitting on the target end so it glows with the leader.
      for (const dot of pinDots) {
        const dc = { x: dot.box.x + dot.box.w / 2, y: dot.box.y + dot.box.h / 2 };
        if (Math.hypot(dc.x - targetEnd.x, dc.y - targetEnd.y) <= 12) entry.leaders.add(dot.c);
      }
      // Attach the nearest <text> label to the label end of the leader.
      let best = null;
      for (const ti of textInfos) {
        const ownFor = ti.t.getAttribute('data-for');
        if (ownFor && ownFor !== id) continue;
        const d = distPointToBox(labelEnd, ti.box);
        if (d <= 36 && (!best || d < best.d)) best = { d, t: ti.t };
      }
      if (best) entry.labels.add(best.t);
    }
  }

  const spotByEl = new Map();
  for (const entry of byTarget.values()) {
    entry.target.classList.add('svg-spot-targetable');
    spotByEl.set(entry.target, entry);
    for (const l of entry.leaders) {
      l.classList.add('svg-spot-interactive');
      spotByEl.set(l, entry);
    }
    for (const t of entry.labels) {
      t.classList.add('svg-spot-interactive');
      if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '0');
      spotByEl.set(t, entry);
    }
  }
  svg._spotByEl = spotByEl;

  if (svg.dataset.spotListeners) return;
  svg.dataset.spotListeners = '1';

  let active = null;
  const clear = () => {
    if (!active) return;
    active.target.classList.remove('svg-spot-target');
    for (const l of active.leaders) l.classList.remove('svg-spot-leader');
    for (const t of active.labels) {
      t.classList.remove('svg-spot-label');
      t._pinMask?.classList.remove('svg-pin-spotlight');
    }
    svg.classList.remove('svg-has-spot');
    active = null;
  };
  const activate = (entry) => {
    if (entry === active) return;
    clear();
    if (!entry) return;
    active = entry;
    svg.classList.add('svg-has-spot');
    entry.target.classList.add('svg-spot-target');
    for (const l of entry.leaders) l.classList.add('svg-spot-leader');
    for (const t of entry.labels) {
      if (t.classList.contains('svg-pin-hidden')) t._pinMask?.classList.add('svg-pin-spotlight');
      else t.classList.add('svg-spot-label');
    }
  };

  svg._setSpotlight = activate;
  svg._clearSpotlight = clear;

  const resolve = (node) => {
    const map = svg._spotByEl;
    if (!map) return null;
    let cur = node;
    while (cur && cur !== svg) {
      if (cur.classList?.contains('svg-pin-mask') && cur._spotEntry) return cur._spotEntry;
      if (map.has(cur)) return map.get(cur);
      cur = cur.parentNode;
    }
    return null;
  };

  svg.addEventListener('pointerover', (e) => {
    const entry = resolve(e.target);
    if (entry) activate(entry);
    else clear();
  });
  svg.addEventListener('pointerleave', clear);
  svg.addEventListener('focusin', (e) => {
    const entry = resolve(e.target);
    if (entry) activate(entry);
  });
  svg.addEventListener('focusout', (e) => {
    if (!resolve(e.relatedTarget)) clear();
  });
}

function slugifyCaption(caption = '') {
  return (
    String(caption || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'medical-illustration'
  );
}

function serializeCleanSvg(svg, paper) {
  if (!svg.dataset.laidOut) {
    try {
      repairSvgLayout(svg, { paper });
    } catch { /* export as drawn */ }
  }
  const clone = svg.cloneNode(true);
  stripIllustrationOverlays(clone);
  // Standalone SVG/PNG exports lack page CSS, so bake .svg-mode-hidden as SVG display="none".
  clone.querySelectorAll('.svg-mode-hidden').forEach((g) => g.setAttribute('display', 'none'));
  const vb = svg.viewBox?.baseVal;
  const x = vb?.width ? vb.x : 0;
  const y = vb?.width ? vb.y : 0;
  const w = vb?.width || 800;
  const h = vb?.height || 520;
  clone.setAttribute('xmlns', SVG_NS);
  clone.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  clone.setAttribute('width', String(Math.round(w)));
  clone.setAttribute('height', String(Math.round(h)));
  // Ensure exported plates always carry a warm archival backdrop rather than transparent ink-on-dark.
  const hasBackdrop = [...clone.querySelectorAll('rect')].some((r) => {
    if (r.closest('defs, marker')) return false;
    const f = r.getAttribute('fill');
    if (!f || f === 'none' || f === 'transparent') return false;
    const rw = parseFloat(r.getAttribute('width')) || 0;
    const rh = parseFloat(r.getAttribute('height')) || 0;
    return (rw >= w * 0.9 || r.getAttribute('width') === '100%') && (rh >= h * 0.9 || r.getAttribute('height') === '100%');
  });
  if (!hasBackdrop) {
    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('x', String(x));
    bg.setAttribute('y', String(y));
    bg.setAttribute('width', String(w));
    bg.setAttribute('height', String(h));
    bg.setAttribute('fill', paper || '#fbf6ec');
    const anchor = [...clone.children].find((c) => !/^(title|defs|desc|metadata)$/i.test(c.nodeName));
    clone.insertBefore(bg, anchor || null);
  }
  const markup = new XMLSerializer().serializeToString(clone);
  return { markup, w, h };
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function flashButtonCheck(btn) {
  const icon = btn?.querySelector('i');
  if (!icon) return;
  const prev = icon.className;
  icon.className = 'bi bi-check2';
  btn.classList.add('is-saved');
  setTimeout(() => {
    icon.className = prev;
    btn.classList.remove('is-saved');
  }, 1400);
}

/** Exports an illustration as crisp 2x PNG (with automatic clean SVG fallback) or directly as SVG. */
function exportIllustration(svg, caption, paper, format, btn) {
  const slug = slugifyCaption(caption);
  const { markup, w, h } = serializeCleanSvg(svg, paper);
  const downloadSvg = () => {
    triggerBlobDownload(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }), `${slug}.svg`);
    flashButtonCheck(btn);
  };
  if (format === 'svg' || typeof document.createElement('canvas').getContext !== 'function') {
    downloadSvg();
    return;
  }
  const scale = Math.min(2, 3200 / Math.max(w, h, 1));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const svgUrl = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }));
  const img = new Image();
  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = paper || '#fbf6ec';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);
      canvas.toBlob((blob) => {
        URL.revokeObjectURL(svgUrl);
        if (blob) {
          triggerBlobDownload(blob, `${slug}.png`);
          flashButtonCheck(btn);
        } else {
          downloadSvg();
        }
      }, 'image/png');
    } catch {
      URL.revokeObjectURL(svgUrl);
      downloadSvg();
    }
  };
  img.onerror = () => {
    URL.revokeObjectURL(svgUrl);
    downloadSvg();
  };
  img.src = svgUrl;
}

function humanizeModeId(id = '') {
  const s = String(id || '').replace(/[-_]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'State';
}

/** Collects toggleable <g data-mode="..."> states in first-seen DOM order. */
function collectIllustrationModes(svg) {
  const map = new Map();
  for (const g of svg.querySelectorAll('g[data-mode]')) {
    if (g.closest('defs, marker, .svg-pin-layer')) continue;
    const rawId = String(g.getAttribute('data-mode') || '').trim();
    if (!rawId) continue;
    const id = rawId.toLowerCase();
    let entry = map.get(id);
    if (!entry) {
      entry = {
        id,
        label: (g.getAttribute('data-mode-label') || '').trim() || humanizeModeId(rawId),
        tone: normalizeModeTone(g.getAttribute('data-mode-tone')),
        groups: [],
      };
      map.set(id, entry);
    } else {
      if (!g.getAttribute('data-mode-label') && !entry.label) entry.label = humanizeModeId(rawId);
      if (entry.tone === 'neutral' && g.getAttribute('data-mode-tone')) {
        entry.tone = normalizeModeTone(g.getAttribute('data-mode-tone'));
      }
    }
    entry.groups.push(g);
  }
  return [...map.values()];
}

/** Reads visible [data-metric][data-value] telemetry chips from active mode + shared root. */
function extractTelemetryMetrics(svg) {
  const out = [];
  const seen = new Set();
  for (const el of svg.querySelectorAll('[data-metric][data-value]')) {
    if (el.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden')) continue;
    const metric = (el.getAttribute('data-metric') || '').trim();
    const value = (el.getAttribute('data-value') || '').trim();
    if (!metric || !value) continue;
    const key = metric.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ metric, value });
    if (out.length >= 6) break;
  }
  return out;
}

function renderTelemetryHtml(metrics) {
  if (!metrics.length) return '';
  return metrics
    .map((m) => `<span class="illust-metric-chip"><span>${escapeHtml(m.metric)}</span><b>${escapeHtml(m.value)}</b></span>`)
    .join('');
}

function sanitizeSwatchColor(color = '', fallback = '#4a3f8f') {
  const c = String(color || '').trim();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c)) return c;
  if (/^rgba?\(\s*[\d.,%\s/]+\)$/i.test(c)) return c;
  if (/^[a-z]{3,20}$/i.test(c) && c.toLowerCase() !== 'none' && c.toLowerCase() !== 'transparent') return c;
  return fallback;
}

function resolveGradientMidColor(svg, paint = '') {
  const m = /^url\(\s*["']?#([^"')\s]+)["']?\s*\)$/i.exec(String(paint || '').trim());
  if (!m) return '';
  const grad = [...svg.querySelectorAll('linearGradient, radialGradient')].find((g) => g.id === m[1]);
  if (!grad) return '';
  const stops = [...grad.querySelectorAll('stop')];
  if (!stops.length) return '';
  const mid = stops[Math.floor(stops.length / 2)];
  return (mid?.getAttribute('stop-color') || stops[0]?.getAttribute('stop-color') || '').trim();
}

function resolveLegendSwatch(svg, el, role) {
  const fallback = role === 'moving' ? '#15803d' : '#4a3f8f';
  const inspectPaint = (node) => {
    for (const attr of ['fill', 'stroke']) {
      const raw = (node.getAttribute?.(attr) || '').trim();
      if (!raw || raw.toLowerCase() === 'none' || raw.toLowerCase() === 'transparent') continue;
      if (raw.startsWith('url(')) {
        const stopCol = resolveGradientMidColor(svg, raw);
        if (stopCol) return stopCol;
        continue;
      }
      if (/^#(fff|ffffff|faf9fd|fffdf6|fbf6ec)$/i.test(raw) && attr === 'fill') continue;
      return raw;
    }
    return '';
  };
  let found = inspectPaint(el);
  if (!found) {
    for (const child of el.querySelectorAll('circle, ellipse, rect, path, polygon, line, polyline')) {
      found = inspectPaint(child);
      if (found) break;
    }
  }
  return sanitizeSwatchColor(found, fallback);
}

/** Parses visible Moving vs Static visual-key entries from data-role / data-legend / data-motion. */
function extractLegendEntries(svg) {
  const moving = [];
  const statics = [];
  const seen = new Set();

  const addEntry = (role, rawLabel, el) => {
    const label = String(rawLabel || '').replace(/\s+/g, ' ').trim();
    if (!label || label.length > 48) return;
    const key = label.toLowerCase();
    if (seen.has(key)) return;
    const bucket = role === 'moving' ? moving : statics;
    if (bucket.length >= 6) return;
    seen.add(key);
    bucket.push({ label, color: resolveLegendSwatch(svg, el, role) });
  };

  for (const el of svg.querySelectorAll('[data-role], [data-legend]')) {
    if (el.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden')) continue;
    const explicitRole = normalizeRole(el.getAttribute('data-role'));
    const role = explicitRole || (el.hasAttribute('data-motion') ? 'moving' : 'static');
    const label =
      el.getAttribute('data-legend') ||
      el.getAttribute('data-label') ||
      el.getAttribute('aria-label') ||
      '';
    if (label) addEntry(role, label, el);
  }

  for (const el of svg.querySelectorAll('[data-motion]')) {
    if (el.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden')) continue;
    const label =
      el.getAttribute('data-legend') ||
      el.getAttribute('data-label') ||
      el.getAttribute('aria-label') ||
      (() => {
        const txt = el.querySelector('text')?.textContent?.trim() || '';
        return txt.length >= 2 && txt.length <= 28 ? txt : '';
      })();
    if (label) addEntry('moving', label, el);
  }

  return { moving, static: statics };
}

function renderLegendCardHtml(entries, spotlightOn = false) {
  const { moving, static: statics } = entries;
  if (!moving.length && statics.length < 2) return '';
  const spotlightBtn = moving.length
    ? `<button type="button" class="illust-spotlight-btn${spotlightOn ? ' active' : ''}" data-illust="spotlight-moving" aria-pressed="${spotlightOn ? 'true' : 'false'}" title="Dim static anatomy to spotlight moving actors"><i class="bi bi-bullseye" aria-hidden="true"></i><span>Spotlight moving</span></button>`
    : '';
  const movingCol = moving.length
    ? `<div class="illust-legend-group moving">
        <div class="illust-legend-col-head"><span class="illust-swatch-moving" aria-hidden="true"></span>Moving / active</div>
        <div class="illust-legend-list">${moving
          .map(
            (it) =>
              `<span class="illust-legend-item"><span class="illust-swatch-moving" style="background:${escapeHtml(it.color)}" aria-hidden="true"></span><span class="illust-legend-label">${escapeHtml(it.label)}</span></span>`,
          )
          .join('')}</div>
      </div>`
    : '';
  const staticCol = statics.length
    ? `<div class="illust-legend-group static">
        <div class="illust-legend-col-head"><span class="illust-swatch-static" aria-hidden="true"></span>Static / fixed</div>
        <div class="illust-legend-list">${statics
          .map(
            (it) =>
              `<span class="illust-legend-item"><span class="illust-swatch-static" style="background:${escapeHtml(it.color)}" aria-hidden="true"></span><span class="illust-legend-label">${escapeHtml(it.label)}</span></span>`,
          )
          .join('')}</div>
      </div>`
    : '';
  return `<div class="illust-legend-head">
      <span class="illust-legend-title"><i class="bi bi-palette2" aria-hidden="true"></i>Visual key</span>
      ${spotlightBtn}
    </div>
    <div class="illust-legend-groups">${movingCol}${staticCol}</div>`;
}

function renderSpeedBarHtml(activeSpeed = 1) {
  const btns = ILLUSTRATION_SPEEDS.map((s) => {
    const on = s === activeSpeed;
    return `<button type="button" class="illust-speed-btn${on ? ' active' : ''}" data-illust-speed="${s}" aria-pressed="${on ? 'true' : 'false'}">${s}×</button>`;
  }).join('');
  return `<span class="illust-speed-label"><i class="bi bi-speedometer2" aria-hidden="true"></i>Speed</span><div class="illust-speed-pills" role="group" aria-label="Playback speed">${btns}</div>`;
}

/** Wires Pin Test, Mode Switcher, Speed Regulator, Visual Key/Spotlight, Enhance Visual, and PNG/SVG export on a .diagram.netter plate. */
function attachIllustrationStudio(host, svg, caption, paper, studioMeta = {}) {
  const { modes = [], hasMotion = false } = studioMeta;
  const pinBtn = host.querySelector('[data-illust="pin-test"]');
  const hud = host.querySelector('.illust-pin-hud');
  const progressEl = hud?.querySelector('.illust-pin-progress');
  const fillEl = hud?.querySelector('.illust-pin-fill');
  const tipEl = hud?.querySelector('.illust-pin-tip');
  const revealBtn = hud?.querySelector('[data-illust="pin-reveal"]');
  const telemetryEl = host.querySelector('.illust-telemetry');
  const legendHost = host.querySelector('.illust-legend-card');
  let pinState = null;
  let activeModeId = modes.length >= 2 ? modes[0].id : null;
  let sideBySide = false;
  let modeBoxes = new Map();
  const origViewBox = svg.getAttribute('viewBox') || '';
  const laidOutModes = new Set(activeModeId ? [activeModeId] : []);

  const parseVb = (str) => {
    const nums = String(str || '').trim().split(/[\s,]+/).map(Number);
    return nums.length === 4 && nums.every(Number.isFinite) ? { x: nums[0], y: nums[1], w: nums[2], h: nums[3] } : null;
  };

  const measureGroupBox = (groups) => {
    const inv = svg.getScreenCTM?.()?.inverse();
    if (!inv) return null;
    const toSvg = (x, y) => {
      const pt = svg.createSVGPoint();
      pt.x = x;
      pt.y = y;
      return pt.matrixTransform(inv);
    };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const g of groups) {
      const r = g.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const a = toSvg(r.left, r.top);
      const b = toSvg(r.right, r.bottom);
      minX = Math.min(minX, a.x, b.x);
      minY = Math.min(minY, a.y, b.y);
      maxX = Math.max(maxX, a.x, b.x);
      maxY = Math.max(maxY, a.y, b.y);
    }
    if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  };

  const refreshLegend = () => {
    if (!legendHost) return;
    const entries = extractLegendEntries(svg);
    if (!entries.moving.length) host.classList.remove('illust-spotlight-moving');
    const html = renderLegendCardHtml(entries, host.classList.contains('illust-spotlight-moving'));
    legendHost.innerHTML = html;
    legendHost.hidden = !html;
  };

  const refreshTelemetry = () => {
    if (!telemetryEl) return;
    const html = renderTelemetryHtml(extractTelemetryMetrics(svg));
    telemetryEl.innerHTML = html;
    telemetryEl.hidden = !html;
  };

  const setSpeed = (rawSpeed) => {
    const speed = normalizeSpeed(rawSpeed);
    host._illustSpeed = speed;
    host.style.setProperty('--illust-speed', String(speed));
    for (const btn of host.querySelectorAll('[data-illust-speed]')) {
      const on = normalizeSpeed(btn.dataset.illustSpeed) === speed;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  };

  const configureSideBySideModes = () => {
    if (modes.length < 2) return;
    // Temporarily reveal all mode groups to measure true horizontal layout
    for (const m of modes) for (const g of m.groups) g.classList.remove('svg-mode-hidden');
    const measured = new Map();
    for (const m of modes) {
      const box = measureGroupBox(m.groups);
      if (box) measured.set(m.id, box);
    }
    if (detectDisjointSideBySideModes([...measured.values()])) {
      sideBySide = true;
      modeBoxes = measured;
      activeModeId = '__all__';
      for (const m of modes) {
        laidOutModes.add(m.id);
        for (const g of m.groups) g.classList.remove('svg-mode-hidden', 'svg-mode-dimmed');
      }
      laidOutModes.add('__all__');
      const pillsWrap = host.querySelector('.illust-mode-pills');
      if (pillsWrap && !pillsWrap.querySelector('[data-illust-mode="__all__"]')) {
        for (const btn of pillsWrap.querySelectorAll('[data-illust-mode]')) {
          btn.classList.remove('active');
          btn.setAttribute('aria-pressed', 'false');
        }
        const allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = 'illust-mode-btn tone-neutral active';
        allBtn.dataset.illustMode = '__all__';
        allBtn.setAttribute('aria-pressed', 'true');
        allBtn.textContent = 'All panels';
        pillsWrap.prepend(allBtn);
      }
      refreshTelemetry();
      refreshLegend();
    } else {
      // Stacked single-stage modes: hide inactive modes before layout repair
      for (const m of modes) {
        const hide = m.id !== activeModeId;
        for (const g of m.groups) g.classList.toggle('svg-mode-hidden', hide);
      }
    }
  };
  svg._beforeRepair = configureSideBySideModes;

  const switchMode = (nextId) => {
    if (!modes.length || nextId === activeModeId) return;
    if (nextId !== '__all__' && !modes.some((m) => m.id === nextId)) return;
    exitPinTest();
    activeModeId = nextId;
    if (sideBySide) {
      const baseVb = parseVb(origViewBox);
      if (activeModeId === '__all__') {
        for (const m of modes) for (const g of m.groups) g.classList.remove('svg-mode-hidden', 'svg-mode-dimmed');
        if (origViewBox) svg.setAttribute('viewBox', origViewBox);
      } else {
        for (const m of modes) {
          const dim = m.id !== activeModeId;
          for (const g of m.groups) {
            g.classList.remove('svg-mode-hidden');
            g.classList.toggle('svg-mode-dimmed', dim);
          }
        }
        const focus = modeBoxes.get(activeModeId);
        if (focus && baseVb) {
          const padX = 28;
          const padY = 34;
          const fx = Math.max(baseVb.x, focus.x - padX);
          const fy = Math.max(baseVb.y, focus.y - padY);
          const fw = Math.min(baseVb.x + baseVb.w - fx, focus.w + padX * 2);
          const fh = Math.min(baseVb.y + baseVb.h - fy, focus.h + padY * 2);
          if (fw > 80 && fh > 80) svg.setAttribute('viewBox', `${fx.toFixed(1)} ${fy.toFixed(1)} ${fw.toFixed(1)} ${fh.toFixed(1)}`);
        }
      }
    } else {
      for (const m of modes) {
        const hide = m.id !== activeModeId;
        for (const g of m.groups) g.classList.toggle('svg-mode-hidden', hide);
      }
    }
    for (const btn of host.querySelectorAll('[data-illust-mode]')) {
      const on = btn.dataset.illustMode === activeModeId;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    refreshTelemetry();
    refreshLegend();
    const needsLayout = !sideBySide && !laidOutModes.has(activeModeId);
    laidOutModes.add(activeModeId);
    const runRefresh = () => {
      try {
        if (needsLayout) repairSvgLayout(svg, { paper, force: true });
        else repairSvgContrast(svg, { paper });
      } catch (err) {
        console.warn('Mode contrast/layout refresh failed', err);
      }
      try {
        wireIllustrationSpotlight(svg, { force: true });
      } catch (err) {
        console.warn('Mode spotlight refresh failed', err);
      }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(runRefresh);
    else runRefresh();
  };

  const updateHud = () => {
    if (!pinState || !hud) return;
    const { revealed, total } = pinState;
    const done = total > 0 && revealed >= total;
    hud.classList.toggle('is-complete', done);
    if (progressEl) progressEl.textContent = done ? `${total}/${total} revealed ✓` : `${revealed}/${total} revealed`;
    if (fillEl) fillEl.style.width = `${total ? Math.round((revealed / total) * 100) : 0}%`;
    if (tipEl) tipEl.textContent = done ? 'All labels revealed — test yourself again!' : 'Tap any numbered pin to reveal · hover to spotlight';
    if (revealBtn) revealBtn.textContent = done ? 'Hide again' : 'Reveal all';
    if (pinBtn) {
      pinBtn.innerHTML = `<i class="bi bi-pin-angle-fill"></i><span>Pin test</span><span class="illust-pin-chip">${revealed}/${total}</span>`;
    }
  };

  const exitPinTest = () => {
    if (!pinState) return;
    svg._clearSpotlight?.();
    pinState.layer?.remove();
    for (const rec of pinState.items) {
      if (rec.legendLi) {
        rec.legendLi.classList.remove('pin-masked', 'pin-revealed');
        rec.legendLi.removeAttribute('role');
        rec.legendLi.removeAttribute('tabindex');
        if (rec.handleTap) rec.legendLi.removeEventListener('click', rec.handleTap);
        if (rec.handleKey) rec.legendLi.removeEventListener('keydown', rec.handleKey);
      } else {
        rec.t.classList.remove('svg-pin-hidden', 'svg-pin-revealed');
        delete rec.t._pinMask;
      }
    }
    pinState = null;
    host.classList.remove('pin-test-active');
    if (hud) {
      hud.hidden = true;
      hud.classList.remove('is-complete');
    }
    if (pinBtn) {
      pinBtn.classList.remove('active');
      pinBtn.setAttribute('aria-pressed', 'false');
      pinBtn.innerHTML = '<i class="bi bi-pin-angle"></i><span>Pin test</span>';
    }
  };

  const revealItem = (rec) => {
    if (!pinState || rec.revealed) return;
    rec.revealed = true;
    pinState.revealed++;
    if (rec.legendLi) {
      rec.legendLi.classList.remove('pin-masked');
      rec.legendLi.classList.add('pin-revealed');
    } else {
      rec.t.classList.remove('svg-pin-hidden');
      rec.t.classList.add('svg-pin-revealed');
      rec.mask.classList.add('revealed');
      rec.mask.classList.remove('svg-pin-spotlight');
      rec.mask.setAttribute('aria-hidden', 'true');
      rec.mask.removeAttribute('tabindex');
    }
    updateHud();
  };

  const resetAllPins = () => {
    if (!pinState) return;
    pinState.revealed = 0;
    for (const rec of pinState.items) {
      rec.revealed = false;
      if (rec.legendLi) {
        rec.legendLi.classList.remove('pin-revealed');
        rec.legendLi.classList.add('pin-masked');
      } else {
        rec.t.classList.remove('svg-pin-revealed');
        rec.t.classList.add('svg-pin-hidden');
        rec.mask.classList.remove('revealed', 'svg-pin-spotlight');
        rec.mask.removeAttribute('aria-hidden');
        rec.mask.setAttribute('tabindex', '0');
      }
    }
    updateHud();
  };

  const startPinTest = () => {
    if (!svg.dataset.laidOut) {
      try {
        repairSvgLayout(svg, { paper });
      } catch { /* measure as drawn */ }
    }
    wireIllustrationSpotlight(svg);

    // Phone layout places numbered pins on the diagram and lists their names in <ol class="sm-legend">.
    // Quiz those legend items directly when present so Pin test works seamlessly on narrow screens.
    const legendLis = [...host.querySelectorAll('.sm-legend li')].filter((li) => !li.hidden);
    if (legendLis.length) {
      if (revealBtn) revealBtn.hidden = false;
      const items = legendLis.map((li) => {
        li.classList.remove('pin-revealed');
        li.classList.add('pin-masked');
        li.setAttribute('role', 'button');
        li.setAttribute('tabindex', '0');
        const rec = { legendLi: li, revealed: false, handleTap: null, handleKey: null };
        rec.handleTap = () => revealItem(rec);
        rec.handleKey = (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            revealItem(rec);
          }
        };
        li.addEventListener('click', rec.handleTap);
        li.addEventListener('keydown', rec.handleKey);
        return rec;
      });
      pinState = { layer: null, items, revealed: 0, total: items.length };
      host.classList.add('pin-test-active');
      if (hud) hud.hidden = false;
      if (pinBtn) {
        pinBtn.classList.add('active');
        pinBtn.setAttribute('aria-pressed', 'true');
      }
      updateHud();
      return;
    }

    const vb = svg.viewBox?.baseVal;
    const bounds = vb?.width ? { x: vb.x, y: vb.y, w: vb.width, h: vb.height } : { x: 0, y: 0, w: 800, h: 520 };
    const leaderEnds = findLeaderEndpoints(svg);
    const candidates = [...svg.querySelectorAll('text')]
      .filter((t) => !t.closest('defs, marker, .svg-pin-layer, .svg-mode-hidden') && t.textContent.trim() && !t.closest('[visibility="hidden"]') && t.getAttribute('display') !== 'none')
      .map((t) => {
        const box = svgUserBox(svg, t);
        if (!box || (!box.w && !box.h)) return null;
        const cs = typeof getComputedStyle === 'function' ? getComputedStyle(t) : {};
        const fontSize = parseFloat(t.getAttribute('font-size') || cs.fontSize) || 16;
        const fw = t.getAttribute('font-weight') || cs.fontWeight || '';
        const bold = fw === 'bold' || fw === 'bolder' || Number(fw) >= 600;
        const hasLeader = Boolean(svg._spotByEl?.has(t) || leaderEnds.some((L) => distPointToBox(L.a, box) <= 28 || distPointToBox(L.b, box) <= 28));
        return { t, text: t.textContent.trim(), box, fontSize, bold, hasLeader };
      })
      .filter(Boolean);

    const flags = classifyPinLabels(candidates, bounds);
    const masked = candidates
      .filter((_, i) => flags[i])
      .sort((a, b) => Math.round(a.box.y / 36) - Math.round(b.box.y / 36) || a.box.x - b.box.x);

    if (!masked.length) {
      if (hud && progressEl && tipEl) {
        hud.hidden = false;
        progressEl.textContent = '0/0 labels';
        if (fillEl) fillEl.style.width = '0%';
        tipEl.textContent = 'No anatomical labels detected to mask on this plate.';
        if (revealBtn) revealBtn.hidden = true;
      }
      return;
    }
    if (revealBtn) revealBtn.hidden = false;

    const layer = document.createElementNS(SVG_NS, 'g');
    layer.setAttribute('class', 'svg-pin-layer');
    layer.setAttribute('aria-label', 'Pin test label masks');
    const items = [];

    masked.forEach((it, idx) => {
      const padX = Math.max(6, it.fontSize * 0.42);
      const padY = Math.max(3, it.fontSize * 0.22);
      const w = Math.max(it.box.w + padX * 2, Math.max(34, it.fontSize * 2.1));
      const h = Math.max(it.box.h + padY * 2, Math.max(20, it.fontSize * 1.3));
      const cx0 = it.box.x + it.box.w / 2;
      const cy0 = it.box.y + it.box.h / 2;
      const x = Math.min(Math.max(cx0 - w / 2, bounds.x + 3), bounds.x + bounds.w - w - 3);
      const y = Math.min(Math.max(cy0 - h / 2, bounds.y + 3), bounds.y + bounds.h - h - 3);
      const rx = Math.min(11, h / 2);

      const g = document.createElementNS(SVG_NS, 'g');
      g.setAttribute('class', 'svg-pin-mask');
      g.setAttribute('role', 'button');
      g.setAttribute('tabindex', '0');
      g.setAttribute('data-pin-idx', String(idx));
      g.setAttribute('aria-label', `Reveal label ${idx + 1}`);

      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('class', 'svg-pin-pill');
      rect.setAttribute('x', x.toFixed(1));
      rect.setAttribute('y', y.toFixed(1));
      rect.setAttribute('width', w.toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      rect.setAttribute('rx', rx.toFixed(1));
      rect.setAttribute('ry', rx.toFixed(1));

      const num = document.createElementNS(SVG_NS, 'text');
      num.setAttribute('class', 'svg-pin-num');
      num.setAttribute('x', (x + w / 2).toFixed(1));
      num.setAttribute('y', (y + h / 2).toFixed(1));
      num.setAttribute('text-anchor', 'middle');
      num.setAttribute('dominant-baseline', 'central');
      num.setAttribute('font-size', Math.max(10, Math.min(13.5, h * 0.56)).toFixed(1));
      num.textContent = String(idx + 1);

      g.append(rect, num);
      g._spotEntry = svg._spotByEl?.get(it.t) || null;
      it.t._pinMask = g;
      it.t.classList.add('svg-pin-hidden');
      it.t.classList.remove('svg-pin-revealed');
      layer.appendChild(g);
      items.push({ t: it.t, mask: g, revealed: false });
    });

    svg.appendChild(layer);
    pinState = { layer, items, total: items.length, revealed: 0 };
    host.classList.add('pin-test-active');
    if (hud) hud.hidden = false;
    if (pinBtn) {
      pinBtn.classList.add('active');
      pinBtn.setAttribute('aria-pressed', 'true');
    }
    updateHud();

    layer.addEventListener('click', (e) => {
      const m = e.target.closest('.svg-pin-mask');
      if (!m || !pinState) return;
      const rec = pinState.items[Number(m.dataset.pinIdx)];
      if (rec) revealItem(rec);
    });
    layer.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const m = e.target.closest?.('.svg-pin-mask');
      if (!m || !pinState) return;
      e.preventDefault();
      const rec = pinState.items[Number(m.dataset.pinIdx)];
      if (rec) revealItem(rec);
    });
  };

  host.addEventListener('click', (e) => {
    const modeBtn = e.target.closest('[data-illust-mode]');
    if (modeBtn && host.contains(modeBtn)) {
      switchMode(modeBtn.dataset.illustMode);
      return;
    }
    const speedBtn = e.target.closest('[data-illust-speed]');
    if (speedBtn && host.contains(speedBtn)) {
      setSpeed(speedBtn.dataset.illustSpeed);
      return;
    }
    const b = e.target.closest('[data-illust]');
    if (!b || !host.contains(b)) return;
    const act = b.dataset.illust;
    if (act === 'pin-test') {
      if (pinState) exitPinTest();
      else startPinTest();
    } else if (act === 'pin-exit') {
      if (pinState) exitPinTest();
      else if (hud) hud.hidden = true;
    } else if (act === 'pin-reveal') {
      if (!pinState) return;
      if (pinState.revealed >= pinState.total) resetAllPins();
      else for (const rec of pinState.items) revealItem(rec);
    } else if (act === 'motion') {
      const paused = host.classList.toggle('motion-paused');
      host.classList.toggle('motion-user-play', !paused);
      b.classList.toggle('active', !paused);
      b.setAttribute('aria-pressed', String(!paused));
      b.title = paused ? 'Play motion animation' : 'Pause motion animation';
      b.innerHTML = paused
        ? '<i class="bi bi-play-fill"></i><span>Play motion</span>'
        : '<i class="bi bi-pause-fill"></i><span>Pause motion</span>';
    } else if (act === 'spotlight-moving') {
      const on = host.classList.toggle('illust-spotlight-moving');
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    } else if (act === 'enhance') {
      redrawInPlace(host, svg, caption, b);
    } else if (act === 'download') {
      exportIllustration(svg, caption, paper, e.shiftKey ? 'svg' : 'png', b);
    } else if (act === 'download-svg') {
      exportIllustration(svg, caption, paper, 'svg', b);
    }
  });
}

/** Classifies and validates semantic [data-motion] attributes on a sanitised SVG illustration. */
function prepareMotionIllustration(svg) {
  const isFlowStroke = (node) => {
    const tag = node.nodeName.toLowerCase();
    if (!/^(path|line|polyline)$/.test(tag)) return false;
    if (tag === 'line') return true;
    const fill = (node.getAttribute('fill') ?? node.closest('[fill]')?.getAttribute('fill') ?? '').trim().toLowerCase();
    return !fill || fill === 'none' || fill === 'transparent';
  };
  let count = 0;
  for (const el of svg.querySelectorAll('[data-motion]')) {
    const m = normalizeMotion(el.getAttribute('data-motion'));
    if (!m) {
      el.removeAttribute('data-motion');
      continue;
    }
    el.setAttribute('data-motion', m);
    count++;
    // CSS animation replaces an element's own transform attribute, so a placed actor would jump to
    // the drawing's corner. Move the motion onto a wrapper group; the actor keeps its placement.
    const needsWrap = m === 'dock' || (el.hasAttribute('transform') && !isFlowStroke(el));
    if (needsWrap && el.parentNode) {
      const wrap = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      for (const a of ['data-motion', 'data-role', 'data-legend', 'data-step', 'data-label']) {
        if (el.hasAttribute(a)) {
          wrap.setAttribute(a, el.getAttribute(a));
          if (a === 'data-motion') el.removeAttribute(a);
        }
      }
      if (m === 'dock') {
        const { dx, dy } = parseDockFrom(el.getAttribute('data-from'));
        wrap.style.setProperty('--dock-dx', `${dx}px`);
        wrap.style.setProperty('--dock-dy', `${dy}px`);
      }
      wrap.classList.add('sm-motion-wrap');
      el.parentNode.insertBefore(wrap, el);
      wrap.appendChild(el);
    }
    if (m === 'flow') {
      if (isFlowStroke(el)) {
        el.classList.add('sm-flow-line');
      } else if (el.nodeName.toLowerCase() === 'g') {
        const shapes = [...el.querySelectorAll('path, line, polyline, circle, ellipse, rect, polygon')];
        if (shapes.length && shapes.every(isFlowStroke)) {
          for (const s of shapes) s.classList.add('sm-flow-line');
          el.classList.add('sm-flow-group');
        }
      }
    }
  }
  return count > 0;
}

/** Remembers the fenced source a plate was drawn from, so a redraw can replace it in the saved message. */
function withOrigin(host, code) {
  host._origin = String(code || '');
  return host;
}

/**
 * Enhance visual: asks for a more accurate drawing of the same plate and swaps it in where it stands.
 * The lesson does not restart and nothing is typed into the chat; the old plate stays (dimmed) until
 * the new one is ready, and comes back untouched if the redraw fails.
 */
async function redrawInPlace(host, svg, caption, btn) {
  if (host._redrawing) return;
  host._redrawing = true;
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span><span>Redrawing…</span>';
  host.classList.add('illust-redrawing');
  host.setAttribute('aria-busy', 'true');
  try {
    const labels = [...svg.querySelectorAll('text')].map((t) => t.textContent.trim()).filter(Boolean).slice(0, 40).join(' | ');
    const context = (host.closest('.msg')?.querySelector('.prose')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
    const [{ generateText }, { state }] = await Promise.all([import('./ai-tasks.js'), import('./state.js')]);
    const raw = await generateText('visual', { caption, labels, context, exam: state.settings?.exam }, { accessCode: state.settings?.accessCode });
    const next = extractSvg(raw);
    if (!next) throw new Error('The redraw came back without a drawing. Tap Enhance visual to try again.');
    const plate = withOrigin(buildIllustration(next), next);
    if (!plate.querySelector('svg')) throw new Error('The redraw could not be drawn. Tap Enhance visual to try again.');
    host.replaceWith(plate);
    plate.dispatchEvent(new CustomEvent('illust:replaced', { bubbles: true, detail: { old: host._origin || '', code: next } }));
  } catch (err) {
    const { toast } = await import('./ui.js');
    toast(err.message || 'The redraw failed. Try again.', 'warning', 5000);
    btn.disabled = false;
    btn.innerHTML = label;
    host.classList.remove('illust-redrawing');
    host.removeAttribute('aria-busy');
  }
  host._redrawing = false;
}

/** A model-drawn illustration, sanitised: shapes, gradients and text only, nothing external. */
function buildIllustration(src) {
  const host = document.createElement('div');
  host.className = 'diagram netter';
  host._illustSpeed = 1;
  host.style.setProperty('--illust-speed', '1');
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
  const sketch = /font-family\s*=\s*["'][^"']*caveat/i.test(raw);
  const paper = sketch ? '#fffdf6' : '#fbf6ec';
  if (sketch) host.classList.add('sketch');
  const hasMotion = prepareMotionIllustration(svg);
  const prefersReduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (hasMotion) {
    host.classList.add('has-motion');
    if (prefersReduced) host.classList.add('motion-paused');
  }
  // Hide inactive data-mode layers BEFORE initial layout repair so states never collide.
  const modes = collectIllustrationModes(svg);
  if (modes.length >= 2) {
    modes.forEach((m, idx) => {
      if (idx > 0) for (const g of m.groups) g.classList.add('svg-mode-hidden');
    });
  }
  const telemetryHtml = modes.length >= 2 ? renderTelemetryHtml(extractTelemetryMetrics(svg)) : '';
  const modeBarHtml =
    modes.length >= 2
      ? `<div class="illust-mode-bar" role="region" aria-label="Interactive state modes">
          <div class="illust-mode-pills" role="group" aria-label="Switch physiological or drug state">${modes
            .map(
              (m, i) =>
                `<button type="button" class="illust-mode-btn tone-${escapeHtml(m.tone)}${i === 0 ? ' active' : ''}" data-illust-mode="${escapeHtml(m.id)}" aria-pressed="${i === 0 ? 'true' : 'false'}">${escapeHtml(m.label)}</button>`,
            )
            .join('')}</div>
          <div class="illust-telemetry" aria-live="polite"${telemetryHtml ? '' : ' hidden'}>${telemetryHtml}</div>
        </div>`
      : '';
  const legendEntries = extractLegendEntries(svg);
  const legendHtml = renderLegendCardHtml(legendEntries, false);

  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', caption);
  const motionBadge = hasMotion
    ? '<span class="illust-motion-pill" title="Live semantic motion illustration"><i class="bi bi-activity" aria-hidden="true"></i>Motion</span>'
    : '';
  const motionBtn = hasMotion
    ? `<button class="illust-tool illust-motion-btn${prefersReduced ? '' : ' active'}" type="button" data-illust="motion" aria-pressed="${prefersReduced ? 'false' : 'true'}" title="${prefersReduced ? 'Play motion animation' : 'Pause motion animation'}"><i class="bi ${prefersReduced ? 'bi-play-fill' : 'bi-pause-fill'}"></i><span>${prefersReduced ? 'Play motion' : 'Pause motion'}</span></button>`
    : '';
  host.innerHTML = `<div class="diagram-bar illust-bar">
      <span class="illust-title"><span class="illust-badge"><i class="bi ${sketch ? 'bi-pencil' : 'bi-layers'}"></i> ${sketch ? 'Visual sketch-note' : 'Medical plate'}</span>${motionBadge}</span>
      <span class="illust-actions">
        ${motionBtn}
        <button class="illust-tool" type="button" data-illust="pin-test" aria-pressed="false" title="Hide labels to quiz yourself"><i class="bi bi-pin-angle"></i><span>Pin test</span></button>
        <button class="illust-tool illust-enhance-btn" type="button" data-illust="enhance" title="Redraw with deeper microdetail, interactive modes, and high-contrast layout"><i class="bi bi-stars" aria-hidden="true"></i><span>Enhance visual</span></button>
        <button class="btn-icon illust-icon" type="button" data-illust="download" aria-label="Save high-resolution PNG" title="Save high-res PNG (Shift+click for SVG)"><i class="bi bi-download"></i></button>
        <button class="btn-icon illust-icon" type="button" data-illust="download-svg" aria-label="Download vector SVG" title="Download clean SVG"><i class="bi bi-filetype-svg"></i></button>
        <button class="btn-icon illust-icon" type="button" data-diagram="expand" aria-label="Expand illustration" title="Full-screen view"><i class="bi bi-arrows-fullscreen"></i></button>
      </span>
    </div>
    <div class="illust-pin-hud" hidden>
      <div class="illust-pin-meta">
        <span class="illust-pin-progress" aria-live="polite">0/0 revealed</span>
        <span class="illust-pin-track" aria-hidden="true"><span class="illust-pin-fill"></span></span>
        <span class="illust-pin-tip">Tap any numbered pin to reveal · hover to spotlight</span>
      </div>
      <div class="illust-pin-ctrls">
        <button type="button" class="btn btn-sm btn-outline-primary" data-illust="pin-reveal">Reveal all</button>
        <button type="button" class="btn btn-sm btn-link" data-illust="pin-exit">Exit</button>
      </div>
    </div>
    ${modeBarHtml}
    <div class="diagram-body"></div><div class="illust-legend-card"${legendHtml ? '' : ' hidden'}>${legendHtml}</div><div class="diagram-hint netter-hint"><i class="bi bi-arrows"></i> Swipe to see the whole drawing, or tap <i class="bi bi-arrows-fullscreen"></i></div><div class="netter-caption"></div>`;
  host.querySelector('.diagram-body').appendChild(svg);
  host.querySelector('.netter-caption').textContent = caption;
  host._source = raw;
  watchLabels(svg);
  const stepCount = addStepControls(host, svg);
  if (hasMotion || stepCount >= 2) {
    const speedBar = document.createElement('div');
    speedBar.className = 'illust-speed-bar';
    speedBar.innerHTML = renderSpeedBarHtml(1);
    host.querySelector('.diagram-body').after(speedBar);
  }
  attachIllustrationStudio(host, svg, caption, paper, { modes, hasMotion });
  svg._afterRepair = () => wireIllustrationSpotlight(svg);
  scheduleRepair(svg, paper);
  return host;
}

/** On a phone, the numbered pins' names are listed under the drawing in normal-size text. */
function renderLegend(svg) {
  const host = svg.closest('.diagram');
  if (!host || svg._legendShown === svg._legend) return;
  svg._legendShown = svg._legend;
  host.querySelector('.sm-legend')?.remove();
  if (!svg._legend?.length) return;
  const ol = document.createElement('ol');
  ol.className = 'sm-legend';
  ol.innerHTML = svg._legend
    .map((l) => `<li data-label-for="${escapeHtml(l.id)}"><span class="sm-legend-n">${l.n}</span><span><b>${escapeHtml(l.title)}</b>${l.note ? ` <span class="sm-legend-note">${escapeHtml(l.note)}</span>` : ''}</span></li>`)
    .join('');
  host.querySelector('.diagram-body')?.after(ol);
}

/**
 * Keeps every app-placed label in step with its structure: whenever a step, a mode or a re-layout
 * shows or hides part of the drawing, the labels are re-checked (labels never point at empty paper).
 */
function watchLabels(svg) {
  if (svg._labelWatch || typeof MutationObserver === 'undefined') return;
  let queued = 0;
  const run = () => {
    queued = 0;
    renderLegend(svg);
    syncLabels(svg);
  };
  const mo = new MutationObserver((recs) => {
    if (recs.every((r) => r.target?.closest?.('.sm-autolabels') && r.type === 'attributes')) return;
    if (!queued) queued = requestAnimationFrame(run);
  });
  mo.observe(svg, { subtree: true, childList: true, attributes: true, attributeFilter: ['visibility', 'class', 'display', 'hidden'] });
  svg._labelWatch = mo;
  run();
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
  if (steps.length < 2) return steps.length;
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
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const playBtn = bar.querySelector('[data-step-act="play"]');
  // A newly revealed step draws itself in: its lines and outlines are traced, its shapes fade up.
  const drawIn = (g) => {
    if (still) return;
    const spd = host._illustSpeed || 1;
    // the labels of this step's structures draw in just after them: leader line first, then the label
    const ids = new Set([g.id, ...[...g.querySelectorAll('[id]')].map((x) => x.id)].filter(Boolean));
    for (const lab of svg.querySelectorAll('.sm-label[data-label-for]')) {
      if (!ids.has(lab.getAttribute('data-label-for'))) continue;
      lab.style.setProperty('--lab-delay', `${(0.8 / spd).toFixed(2)}s`);
      lab.classList.remove('sm-label-in');
      lab.getBoundingClientRect();
      lab.classList.add('sm-label-in');
      setTimeout(() => lab.classList.remove('sm-label-in'), Math.round(1800 / spd));
    }
    for (const el of g.querySelectorAll('path, line, polyline, polygon, circle, ellipse, rect')) {
      if (el.closest('[data-motion]')) continue; // preserve semantic motion dash/transform animations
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
        setTimeout(() => el.setAttribute('marker-end', head), Math.round(850 / spd));
      }
      if (fill && fill !== 'none') el.style.fillOpacity = '0';
      el.getBoundingClientRect(); // start from the hidden state
      el.style.transition = `stroke-dashoffset ${(0.9 / spd).toFixed(2)}s ease, fill-opacity ${(0.6 / spd).toFixed(2)}s ease ${(0.5 / spd).toFixed(2)}s`;
      el.style.strokeDashoffset = '0';
      el.style.fillOpacity = '';
      setTimeout(() => {
        el.style.strokeDasharray = '';
        el.style.strokeDashoffset = '';
        el.style.transition = '';
      }, Math.round(1500 / spd));
    }
  };
  const stopPlay = (label = 'Play') => {
    clearTimeout(st.timer);
    st.timer = null;
    playBtn.innerHTML = `<i class="bi bi-${label === 'Replay' ? 'arrow-counterclockwise' : 'play-fill'} me-1"></i>${label}`;
  };
  const scheduleStepTick = () => {
    const delay = Math.round((still ? 2200 : 2800) / (host._illustSpeed || 1));
    st.timer = setTimeout(() => {
      if (!host.isConnected) return stopPlay();
      if (st.shown >= steps.length) return stopPlay('Replay');
      st.shown++;
      paint();
      drawIn(steps[st.shown - 1].g);
      if (st.shown >= steps.length) stopPlay('Replay');
      else scheduleStepTick();
    }, delay);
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
    scheduleStepTick();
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
  return steps.length;
}

/**
 * Label repairs need real measurements, so they run the first time the drawing is on screen
 * (and its fonts have loaded): overlapping labels move apart, overflowing box text shrinks.
 */
let repairObserver = null;
function scheduleRepair(svg, paper) {
  svg._paper = paper;
  const finish = (target) => {
    try {
      target._beforeRepair?.();
    } catch (err) {
      console.warn('Illustration mode layout check failed', err);
    }
    try {
      repairSvgLayout(target, { paper: target._paper });
    } catch (err) {
      console.warn('Illustration layout repair failed', err);
    }
    try {
      target._afterRepair?.();
    } catch (err) {
      console.warn('Illustration spotlight setup failed', err);
    }
  };
  if (!('IntersectionObserver' in window)) return requestAnimationFrame(() => finish(svg));
  repairObserver ||= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      repairObserver.unobserve(e.target);
      (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => requestAnimationFrame(() => finish(e.target)));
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
  if (root._spotClick) root.removeEventListener('click', root._spotClick);
  if (root._spotKey) root.removeEventListener('keydown', root._spotKey);
  root._spotClick = (e) => {
    const s = e.target.closest('.spot-s');
    if (s && root.contains(s)) toggle(s);
  };
  root._spotKey = (e) => {
    const s = e.target.closest?.('.spot-s');
    if (s && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      toggle(s);
    }
  };
  root.addEventListener('click', root._spotClick);
  root.addEventListener('keydown', root._spotKey);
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

const SYNAPSE_LEVELS = {
  'in-concept': { label: 'In-concept', cls: 'in-concept' },
  'cross-concept': { label: 'Cross-concept', cls: 'cross-concept' },
  'in-subject': { label: 'In-subject', cls: 'in-subject' },
  'cross-subject': { label: 'Cross-subject', cls: 'cross-subject' },
};

/** Renders a ```synapse block: 4-way scenario-anchored links (tap any bridge to explore it). */
export function buildSynapse(raw = '') {
  const rows = String(raw || '')
    .split('\n')
    .map((l) => l.trim().replace(/^[-*•]\s*/, ''))
    .filter(Boolean)
    .map((line) => {
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length < 2) return null;
      const rawLevel = parts[0].toLowerCase().replace(/\s+/g, '-');
      const meta = SYNAPSE_LEVELS[rawLevel] || { label: parts[0], cls: 'cross-concept' };
      const clue = parts.length >= 3 ? parts[1] : '';
      const link = parts.length >= 3 ? parts.slice(2).join(' | ') : parts[1];
      return { ...meta, clue, link };
    })
    .filter(Boolean);

  const box = document.createElement('section');
  box.className = 'synapse-box';
  box.setAttribute('aria-label', 'Concept connections from this case');
  if (!rows.length) {
    box.textContent = String(raw || '').trim();
    return box;
  }
  box.innerHTML = `<div class="synapse-head"><i class="bi bi-share"></i><span>Concept connections · linked from this case</span><small>Tap any connection to explore</small></div>
    <div class="synapse-grid">${rows
      .map(
        (r) => `<button type="button" class="synapse-row" data-action="synapse-ask" data-level="${escapeHtml(r.label)}" data-clue="${escapeHtml(r.clue)}" data-bridge="${escapeHtml(r.link)}">
          <span class="synapse-badge sb-${escapeHtml(r.cls)}">${escapeHtml(r.label)}</span>
          <span class="synapse-body">${r.clue ? `<span class="synapse-clue">“${escapeHtml(r.clue)}”</span> ` : ''}<span class="synapse-link">${escapeHtml(r.link)}</span></span>
          <i class="bi bi-arrow-right-short synapse-go" aria-hidden="true"></i>
        </button>`
      )
      .join('')}</div>`;
  return box;
}

const MEM_RE = /\[(M\d{1,2}(?:\s*,\s*M\d{1,2})*)\]/g;

/** Turns [M#] Memory Echo markers in prose into clickable links jumping to the learner's earlier scenario. */
function enhanceMemoryCitations(root, echoes = []) {
  const byTag = new Map(echoes.map((e) => [e.tag, e]));
  if (!byTag.size) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest('pre, code, a, svg, button') ? NodeFilter.FILTER_REJECT : /\[M\d/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const frag = document.createDocumentFragment();
    let last = 0;
    const text = node.nodeValue;
    MEM_RE.lastIndex = 0;
    let m;
    while ((m = MEM_RE.exec(text))) {
      frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      for (const tag of m[1].split(/\s*,\s*/)) {
        const echo = byTag.get(tag);
        if (!echo) {
          frag.appendChild(document.createTextNode(`[${tag}]`));
          continue;
        }
        const a = document.createElement('a');
        a.className = 'cite cite-mem';
        a.href = `#/chat/${encodeURIComponent(echo.chatId)}?msg=${encodeURIComponent(echo.msgId)}`;
        a.textContent = tag;
        a.title = `Earlier scenario: ${echo.chatTitle} — “${echo.excerpt}”`;
        frag.appendChild(a);
      }
      last = m.index + m[0].length;
    }
    frag.appendChild(document.createTextNode(text.slice(last)));
    node.replaceWith(frag);
  }
}

/** Shows that a lesson, question, or ECG deck's cards are already in the user's deck. */
export function markDeckAdded(deckEl, n = null) {
  const btn = deckEl?.querySelector('[data-action="save-cards"]');
  if (!btn) return;
  btn.disabled = true;
  btn.innerHTML = `<i class="bi bi-check2 me-1"></i>${n == null ? 'In your deck' : n ? `Added ${n} to your deck` : 'Already in your deck'}`;
}


