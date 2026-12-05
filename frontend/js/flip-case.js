/*
 * "Show me the case where B is right": parses the rewritten case and lays the original and the
 * new version out together, with the clues that changed highlighted in both.
 */
import { escapeHtml } from './ui.js';

export function parseFlip(md = '') {
  const section = (name) => {
    const m = new RegExp(`###\\s*${name}[^\\n]*\\n([\\s\\S]*?)(?=\\n###|\\n\\*\\*Discriminator|$)`, 'i').exec(md);
    return m ? m[1].trim() : '';
  };
  const changes = section('Changes')
    .split('\n')
    .map((l) => /^\s*[-*]\s*(.+?)\s*(?:→|->)\s*(.+?)\s*$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ from: m[1].replace(/^["“*]+|["”*]+$/g, '').trim(), to: m[2].replace(/^["“*]+|["”*]+$/g, '').trim() }));
  const disc = /\*\*Discriminator:?\*\*:?\s*(.+)/i.exec(md);
  return { changes, rewritten: section('Rewritten vignette'), why: section('Why the answer changes'), discriminator: disc ? disc[1].trim() : '' };
}

/** Wraps each phrase (case-insensitive) in a highlight; the rest is escaped text. */
export function markPhrases(text, phrases, cls) {
  const list = phrases.filter((p) => p && p.length > 2).sort((a, b) => b.length - a.length);
  if (!list.length) return escapeHtml(text);
  const re = new RegExp(list.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) {
    out += escapeHtml(text.slice(last, m.index)) + `<mark class="${cls}">${escapeHtml(m[0])}</mark>`;
    last = m.index + m[0].length;
  }
  return out + escapeHtml(text.slice(last));
}

export function compareHtml(stem, f, { from, to }) {
  const rewritten = f.rewritten.replace(/\*\*/g, '');
  return `<div class="flip-grid">
      <div class="flip-col"><div class="flip-h">Original · <b>${escapeHtml(from)}</b></div><p>${markPhrases(stem, f.changes.map((c) => c.from), 'flip-old')}</p></div>
      <div class="flip-col new"><div class="flip-h">This version · <b>${escapeHtml(to)}</b></div><p>${markPhrases(rewritten, f.changes.map((c) => c.to), 'flip-new')}</p></div>
    </div>
    <ul class="flip-changes">${f.changes.map((c) => `<li><span class="flip-old">${escapeHtml(c.from)}</span><i class="bi bi-arrow-right"></i><span class="flip-new">${escapeHtml(c.to)}</span></li>`).join('')}</ul>
    <div class="flip-rest prose"></div>`;
}
