/*
 * "Explain this": the learner selects words while reading (a PDF page, a text page or a
 * lesson) and the explanation opens in a panel over the page, so they never lose their
 * place. The page they are reading is sent as the source. "Continue in chat" carries the
 * same question into a full conversation.
 */
import { state } from './state.js';
import { $, escapeHtml } from './ui.js';
import { renderMessage } from './render.js';
import { pageText } from './retrieval.js';

let sheet = null;
let ac = null;
const explainCache = new Map();
const MAX_CACHE = 40;

const cacheKeyFor = ({ text, docId, page, ask }, s) =>
  `${docId || ''}|${page || ''}|${String(ask || text || '').replace(/\s+/g, ' ').trim().toLowerCase()}|${s.exam || 'step1'}|${s.level || 'auto'}|${s.knowledgeMode || 'hybrid'}`;

const prompt = (text) => `Explain this from first principles, as if I'm meeting it for the first time: "${text.replace(/\s+/g, ' ').trim()}". Start with what the words mean, then the mechanism, then why it matters for the exam.`;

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
  let out = '';
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(s.accessCode ? { 'x-access-code': s.accessCode } : {}) },
      body: JSON.stringify({
        messages: [{ role: 'user', content: ask || prompt(text) }],
        sources,
        controls: { mode: s.mode, depth: 'standard', knowledgeMode: s.knowledgeMode, webMode: 'off', exam: s.exam || 'step1', level: s.level || 'auto', temperature: s.temperature, policy: s.policy },
      }),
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
    let t = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      out += dec.decode(value, { stream: true });
      if (Date.now() - t > 90) {
        t = Date.now();
        await renderMessage(body, out, { sources });
      }
    }
    out += dec.decode();
    if (out.trim() && !/\[\[SM:(TRUNCATED|EMPTY|REFUSED)\]\]/.test(out)) {
      if (explainCache.size >= MAX_CACHE) explainCache.delete(explainCache.keys().next().value);
      explainCache.set(key, out);
    }
    await renderMessage(body, out, { final: true, sources });
    await done(out, body);
    onDone?.(out);
  } catch (err) {
    if (err.name === 'AbortError') return;
    body.innerHTML = `<div class="msg-error small">${escapeHtml(err.message || 'Something went wrong.')}</div>`;
  }
}
