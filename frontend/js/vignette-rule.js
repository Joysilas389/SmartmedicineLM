/*
 * The one rule for "this is a pasted exam question": either
 *   1. a patient clinical vignette (an age, or a newborn/infant) plus a question or options, OR
 *   2. a non-age exam MCQ (basic-science, pharmacology, research, pathology stem) with a question
 *      cue AND at least 3 answer options (normal `A. ... B. ... C. ...` or glued Qbank paste
 *      like `AAutoimmune...BGraft...CHypogammaglobulinemia...`),
 * at least 20 words long. Used by the chat in the browser and by the server's teaching controller,
 * so both always agree.
 */
export function isPastedVignette(raw = '') {
  const original = String(raw).replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u00a0\u2000-\u200b\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
  const t = original.toLowerCase();
  if (t.split(' ').filter(Boolean).length < 20) return false;
  if (/\b(give me|write|make|create|generate|simulate) (me )?(a|an|another|some|\d+)\b[^.?]{0,30}\b(case|vignette|question)/.test(t)) return false;

  const patient = /\b\d{1,3}[- ](year|month|week|day)s?[- ]old\b|\b(newborn|neonate|infant|toddler) (boy|girl|presents|is brought)\b/.test(t);
  const asks = /\?|\b(which of the following|what is the (most likely|best|next|cause|diagnosis|mechanism)|most likely to (have|cause|result|be|show|occur))\b/.test(t) || /(^|\s)\(?[a-e][.)]\s+\S/.test(t);
  if (patient && asks) return true;

  // Non-age USMLE/CRE MCQ (e.g. "Pharmacology researchers develop...", "An experiment...", "A biopsy shows...")
  const spacedOpts = (t.match(/(?:^|\s)\(?[a-e][.)]\s+\S/g) || []).length >= 3;
  const gluedOpts = /\bA[A-Z][a-z]{2,}[\s\S]{3,80}B[A-Z][a-z]{2,}[\s\S]{3,80}C[A-Z][a-z]{2,}/.test(original);
  const hasExamAsk = /\?|\b(which of the following|most likely|best describes|next step)\b/.test(t);
  return (spacedOpts || gluedOpts) && hasExamAsk;
}
