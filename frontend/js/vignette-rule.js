/*
 * The one rule for "this is a pasted exam question": a patient (an age, or a newborn/infant) plus a
 * question or answer options, at least 20 words long. Used by the chat in the browser and by the
 * server's teaching controller, so both always agree.
 */
export function isPastedVignette(raw = '') {
  // Text copied from question banks uses non-breaking hyphens and spaces ("58‑year‑old").
  const t = String(raw).replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u00a0\u2000-\u200b\u202f]/g, ' ').replace(/\s+/g, ' ').toLowerCase();
  if (t.split(' ').filter(Boolean).length < 20) return false;
  if (/\b(give me|write|make|create|generate|simulate) (me )?(a|an|another|some|\d+)\b[^.?]{0,30}\b(case|vignette|question)/.test(t)) return false;
  const patient = /\b\d{1,3}[- ](year|month|week|day)s?[- ]old\b|\b(newborn|neonate|infant|toddler) (boy|girl|presents|is brought)\b/.test(t);
  const asks = /\?|\b(which of the following|what is the (most likely|best|next|cause|diagnosis|mechanism))\b/.test(t) || /(^|\s)\(?[a-e][.)]\s+\S/.test(t);
  return patient && asks;
}
