import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyTerms, highlight, studyPages } from '../frontend/js/study-pages.js';
import { validateFile } from '../frontend/js/ingestion.js';

const vignette = 'A 24-year-old woman presents with hematuria after a sore throat. Complement C3 is low. Which of the following is the most likely diagnosis?';

test('study pages: one card per book page, key words of the vignette highlighted', () => {
  assert.ok(keyTerms(vignette).includes('hematuria'));
  assert.ok(!keyTerms(vignette).includes('following'));
  const src = [
    { docId: 'fa', docName: 'First Aid 2025', page: 618, section: 'Nephritic syndrome', snippet: 'Poststreptococcal glomerulonephritis: hematuria 2–4 weeks after group A strep infection; low C3.' },
    { docId: 'fa', docName: 'First Aid 2025', page: 618, snippet: 'duplicate page' },
    { docId: 'fa', docName: 'First Aid 2025', page: 619, snippet: 'IgA nephropathy: hematuria days after URI.' },
    { docName: 'no id', page: 1, snippet: 'skipped' },
  ];
  const pages = studyPages(src, vignette);
  assert.deepEqual(pages.map((p) => p.page), [618, 619]);
  assert.match(pages[0].html, /<mark>hematuria<\/mark>/);
  assert.equal(pages[0].find, 'hematuria');
  assert.equal(highlight('<b>x</b>', []), '&lt;b&gt;x&lt;/b&gt;');
});

test('large review books are accepted (kept on the device)', () => {
  const big = { name: 'First Aid.pdf', type: 'application/pdf', size: 320 * 1024 * 1024 };
  assert.equal(validateFile(big).ok, true);
  assert.match(validateFile({ ...big, size: 1100 * 1024 * 1024 }).error, /1 GB/);
});

test('vignette retrieval: words the library never uses do not block a matching page', async () => {
  const { distinctiveCoverage } = await import('../frontend/js/retrieval-pure.js');
  const df = { interferon: 3, gamma: 9, mycobacterial: 4, lymphocytes: 20, volunteer: 0, checkup: 0, incubated: 0, levothyroxine: 2 };
  const page = new Set(['interferon', 'gamma', 'mycobacterial', 'lymphocytes']);
  const terms = ['volunteer', 'checkup', 'incubated', 'interferon', 'gamma', 'mycobacterial', 'lymphocytes', 'levothyroxine'];
  const cov = distinctiveCoverage(terms, (t) => page.has(t), (t) => df[t] || 0, 3000);
  assert.ok(cov > 0.6, `coverage ${cov}`);
});
