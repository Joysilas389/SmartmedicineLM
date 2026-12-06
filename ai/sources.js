/** Normalises and caps the sources the browser sent. */
export function prepareSources(raw = [], maxChars = 14000) {
  const out = [];
  let used = 0;
  for (const [i, s] of (Array.isArray(raw) ? raw : []).slice(0, 12).entries()) {
    const text = String(s?.text || '').replace(/\s+\n/g, '\n').trim();
    if (!text) continue;
    const clipped = text.slice(0, Math.max(0, Math.min(2200, maxChars - used)));
    if (!clipped) break;
    used += clipped.length;
    out.push({
      tag: typeof s.tag === 'string' && /^S\d{1,2}$/.test(s.tag) ? s.tag : `S${i + 1}`,
      docName: String(s.docName || 'Untitled document'),
      page: Number.isFinite(Number(s.page)) ? Number(s.page) : null,
      section: s.section ? String(s.section) : '',
      text: clipped,
    });
  }
  return out;
}
