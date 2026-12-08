/*
 * "Explain this": the learner selects words while reading (a PDF page, a text page or a
 * lesson) and the explanation opens in a panel over the page, so they never lose their
 * place. The page they are reading is sent as the source. "Continue in chat" carries the
 * same question into a full conversation.
 */
import { state } from './state.js';
import { $, escapeHtml, toast } from './ui.js';
import { renderMessage, handleDiagramAction } from './render.js';
import { pageText } from './retrieval.js';
import { looksCutOffMidSentence } from './booklet-pure.js';
import { continuationBase, stitch } from './continue-text.js';

let sheet = null;
let ac = null;
const explainCache = new Map();
const MAX_CACHE = 40;

const cacheKeyFor = ({ text, docId, page, ask }, s) =>
  `${docId || ''}|${page || ''}|${String(ask || text || '').replace(/\s+/g, ' ').trim().toLowerCase()}|${s.exam || 'step1'}|${s.level || 'auto'}|${s.knowledgeMode || 'hybrid'}`;

const prompt = (text) => `Explain this from first principles, as if I'm meeting it for the first time: "${text.replace(/\s+/g, ' ').trim()}". Start with what the words mean, then the mechanism, then why it matters for the exam.`;

function isEmptyOrRefused(raw = '') {
  const body = String(raw || '')
    .replace(/```websources[\s\S]*?```/gi, '')
    .replace(/\[\[SM:[A-Z]+\]\]/g, '')
    .trim();
  return {
    empty: !body || /\[\[SM:EMPTY\]\]/.test(raw) && !body,
    refused: /\[\[SM:REFUSED\]\]/.test(raw),
  };
}

function ensure() {
  if (sheet) return sheet;
  sheet = document.createElement('aside');
  sheet.className = 'xs';
  sheet.hidden = true;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'false');
  sheet.setAttribute('aria-labelledby', 'xsTitle');
  sheet.innerHTML = `<div class="xs-head"><span class="xs-grip" aria-hidden="true"></span><b id="xsTitle"><i class="bi bi-lightbulb"></i> Explain</b><button type="button" class="btn-close" data-xs="close" aria-label="Close"></button></div>
    <blockquote class="xs-quote"></blockquote><div class="xs-body prose"></div>
    <div class="xs-foot"><button type="button" class="btn btn-sm btn-primary" data-xs="chat"><i class="bi bi-chat-left-text me-1"></i>Continue in chat</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-xs="quiz"><i class="bi bi-ui-checks me-1"></i>Quiz me on this</button></div>`;
  document.body.appendChild(sheet);
  sheet.addEventListener('click', async (e) => {
    const diagBtn = e.target.closest('[data-diagram]');
    if (diagBtn) {
      handleDiagramAction(diagBtn);
      return;
    }
    const actBtn = e.target.closest('[data-action]');
    if (actBtn?.dataset.action === 'continue') {
      sheet._continue?.();
      return;
    }
    if (actBtn?.dataset.action === 'save-cards') {
      const deck = actBtn.closest('.fc-deck, .recall-box');
      if (deck?._cards?.length) {
        const { addCards } = await import('./flashcards.js');
        const n = await addCards(deck._cards, { topic: sheet._ctx?.text?.slice(0, 60) || '', source: 'lesson' });
        actBtn.disabled = true;
        actBtn.textContent = n ? `Added ${n}` : 'In deck';
        toast(n ? `Added ${n} card${n === 1 ? '' : 's'} to your deck.` : 'Already in your deck.', n ? 'success' : 'dark', 2500);
      }
      return;
    }
    const a = e.target.closest('[data-xs]')?.dataset.xs;
    if (!a) return;
    if (a === 'close') return closeExplain();
    const { text, docId, page } = sheet._ctx || {};
    closeExplain();
    const { composeAndSend } = await import('./chat.js');
    const doc = state.documents.find((d) => d.id === docId);
    const opts = doc ? { pinned: { docId, page, title: doc.title }, docIds: [docId] } : {};
    if (a === 'chat') composeAndSend(sheet._ctx?.ask || prompt(text), opts);
    if (a === 'quiz') composeAndSend(`Write 2 USMLE-style questions that test this: "${text}". Give each as a clinical vignette with options A–E and hold the answers until I reply.`, opts);
  });
  // Close the overlay before letting Enhance visual send to Chat so the user sees it live
  sheet.addEventListener('illust:enhance', () => closeExplain());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !sheet.hidden && closeExplain());
  return sheet;
}

export function closeExplain() {
  ac?.abort();
  if (sheet) sheet.hidden = true;
}

/**
 * Opens the panel and streams an explanation of `text`; docId/page (optional) give it the page as context.
 * Options beyond the selection: `ask` replaces the question, `title` the heading, `cached` shows a
 * saved answer without asking again, `onDone(text)` receives the finished answer (to save it),
 * `present(text, body)` draws the finished answer its own way, and `actions` adds buttons
 * ({ label, icon, run(text) }) to the footer.
 */
export async function openExplain({ text, docId = null, page = null, ask = null, title = 'Explain', cached = null, onDone = null, present = null, actions = [] }) {
  const el = ensure();
  el._ctx = { text, docId, page, ask };
  el._continue = null;
  const s = state.settings;
  const key = cacheKeyFor({ text, docId, page, ask }, s);
  if (!cached && explainCache.has(key)) cached = explainCache.get(key);
  $('#xsTitle', el).innerHTML = `<i class="bi bi-lightbulb"></i> ${escapeHtml(title)}`;
  const foot = $('.xs-foot', el);
  foot.querySelectorAll('[data-extra]').forEach((b) => b.remove());
  let finished = cached || '';
  for (const act of actions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm btn-outline-primary';
    b.dataset.extra = '1';
    b.innerHTML = `<i class="bi ${act.icon || 'bi-plus'} me-1"></i>${escapeHtml(act.label)}`;
    b.disabled = !cached;
    b.addEventListener('click', () => act.run(finished, b));
    foot.prepend(b);
  }
  const done = async (out, body) => {
    finished = out;
    if (present) await present(out, body);
    foot.querySelectorAll('[data-extra]').forEach((b) => (b.disabled = false));
  };
  if (cached) {
    $('.xs-quote', el).textContent = text.length > 280 ? `${text.slice(0, 280)}…` : text;
    const body = $('.xs-body', el);
    el.hidden = false;
    if (present) await done(cached, body);
    else {
      await renderMessage(body, cached, { final: true });
      await done(cached, body);
    }
    return;
  }
  ac?.abort();
  ac = new AbortController();
  const signal = ac.signal;
  $('.xs-quote', el).textContent = text.length > 280 ? `${text.slice(0, 280)}…` : text;
  const body = $('.xs-body', el);
  body.innerHTML = '<div class="sk-lines" aria-hidden="true"><span class="sk sk-line" style="width:92%"></span><span class="sk sk-line" style="width:84%"></span><span class="sk sk-line" style="width:60%"></span></div>';
  el.hidden = false;
  const doc = state.documents.find((d) => d.id === docId);
  let sources = [];
  if (doc && page) {
    const t = await pageText(docId, page).catch(() => '');
    if (t) sources = [{ tag: 'S1', docName: doc.title, page, section: '', text: t.slice(0, 6000) }];
  }

  // Never inherit spoterror/booklet/recall from the main Chat composer; keep Explain Sheet clean & fast.
  const basePolicy = { ...(s.policy || {}), flashcards: false, mermaid_diagrams: false };
  const userContent = ask || prompt(text);

  const streamRequest = async (messages, controls, onProgress) => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(s.accessCode ? { 'x-access-code': s.accessCode } : {}) },
      body: JSON.stringify({ messages, sources, controls }),
      signal,
    });
    if (!res.ok) {
      let msg = `The request failed (${res.status}).`;
      try {
        msg = (await res.json()).error || msg;
      } catch { /* not JSON */ }
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let t = 0;
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      buf += dec.decode(value, { stream: true });
      if (Date.now() - t > 90) {
        t = Date.now();
        await onProgress(buf);
      }
    }
    buf += dec.decode();
    return buf;
  };

  let out = '';
  const baseControls = {
    mode: 'standard',
    depth: 'standard',
    knowledgeMode: s.knowledgeMode,
    webMode: 'off',
    exam: s.exam || 'step1',
    level: s.level || 'auto',
    temperature: s.temperature,
    policy: basePolicy,
  };

  const finalize = async (rawText) => {
    out = rawText;
    const { empty, refused } = isEmptyOrRefused(out);
    if (refused && empty) {
      body.innerHTML = '<div class="msg-error small">The model declined to answer this selection. Try rephrasing in Chat.</div>';
      return;
    }
    if (empty) {
      body.innerHTML = '<div class="msg-error small">The model ran out of room before writing an explanation. Tap Continue in chat for a full breakdown.</div>';
      return;
    }
    const cleanedOut = out.replace(/\n*\[\[SM:REFUSED\]\]/g, '\n\n> [!NOTE]\n> The model stopped here.');
    const { truncated } = await renderMessage(body, cleanedOut, { final: true, sources });
    const cut = truncated || /\[\[SM:TRUNCATED\]\]/.test(out) || looksCutOffMidSentence(cleanedOut);
    if (!cut && !refused) {
      if (explainCache.size >= MAX_CACHE) explainCache.delete(explainCache.keys().next().value);
      explainCache.set(key, cleanedOut);
      await done(cleanedOut, body);
      onDone?.(cleanedOut);
    } else {
      finished = cleanedOut;
      if (present) await present(cleanedOut, body);
      foot.querySelectorAll('[data-extra]').forEach((b) => (b.disabled = false));
    }
  };

  el._continue = async () => {
    try {
      const { base } = continuationBase(out);
      const shown = base.length > 14000 ? `[…earlier part omitted…]\n${base.slice(-14000)}` : base;
      const added = await streamRequest(
        [
          { role: 'user', content: userContent },
          { role: 'assistant', content: shown },
          { role: 'user', content: 'Continue' },
        ],
        { ...baseControls, mode: 'continue' },
        (part) => renderMessage(body, stitch(base, part), { sources }),
      );
      if (added.replace(/\[\[SM:[A-Z]+\]\]/g, '').trim()) {
        await finalize(stitch(base, added));
      }
    } catch (err) {
      if (err.name !== 'AbortError') toast(err.message || 'Could not continue explanation.', 'warning', 3500);
    }
  };

  try {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const controls = attempt === 1 ? baseControls : { ...baseControls, budgetBoost: 2.5 };
      out = await streamRequest([{ role: 'user', content: userContent }], controls, (part) => renderMessage(body, part, { sources }));
      if (!isEmptyOrRefused(out).empty || attempt === 2) break;
      body.innerHTML = '<div class="small text-body-secondary"><span class="spinner-border spinner-border-sm me-2"></span>Retrying with a larger explanation budget…</div>';
    }
    await finalize(out);
  } catch (err) {
    if (err.name === 'AbortError') return;
    body.innerHTML = `<div class="msg-error small">${escapeHtml(err.message || 'Something went wrong.')}</div>`;
  }
}
