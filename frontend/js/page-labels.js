/*
 * Printed page numbers. A PDF's 279th page is printed "257" in First Aid (cover and front matter come
 * first), and students study by the printed number. The offset is read from the books' own running
 * headers/footers: on most pages a number sits at the top or bottom, and (PDF page − printed number)
 * is the same across the body of the book.
 */

/** pages: [{ page, text }] → the dominant (pdfPage − printedPage) offset, or 0 when unclear. */
export function inferPageOffset(pages = []) {
  const votes = new Map();
  let counted = 0;
  for (const { page, text } of pages) {
    const t = String(text || '');
    const edges = `${t.slice(0, 220)} ${t.slice(-220)}`;
    const nums = new Set((edges.match(/(?<![\d.,/-])\d{1,4}(?![\d.,/%-])/g) || []).map(Number).filter((n) => n > 0 && n <= page));
    if (!nums.size) continue;
    counted++;
    for (const n of nums) votes.set(page - n, (votes.get(page - n) || 0) + 1);
  }
  let best = 0;
  let bestN = 0;
  for (const [off, n] of votes) if (n > bestN) [best, bestN] = [off, n];
  // Trust it only when a clear share of pages agree (a real running page number, not stray values).
  return bestN >= Math.max(4, counted * 0.3) ? best : 0;
}

/** The page number printed in the book for a PDF page (falls back to the PDF page). */
export function printedPage(doc, page) {
  const off = Number(doc?.pageOffset) || 0;
  const n = Number(page) - off;
  return off && n >= 1 ? n : Number(page);
}
