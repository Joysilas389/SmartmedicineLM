import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairAll, repairText, learnLigatures, hasBrokenLetters } from '../frontend/js/ligatures.js';

const F = '';
const FI = '';
const FL = '';

test('a different symbol per ligature: each is learnt across the document', () => {
  const out = repairAll([
    `In${F}ectious diseases o${F} many kinds; ${F}ungal and viral. Our de${F}enses respond.`,
    `In${FL}ammation is speci${FI}c here. De${FI}ne the ${FL}uid compartment and con${FI}rm it.`,
    `Identi${F}y the signi${FI}cant ${FI}ndings.`,
  ]);
  assert.equal(out[0], 'Infectious diseases of many kinds; fungal and viral. Our defenses respond.');
  assert.equal(out[1], 'Inflammation is specific here. Define the fluid compartment and confirm it.');
  assert.equal(out[2], 'Identify the significant findings.');
});

test('one symbol reused for every ligature: each word decides for itself', () => {
  const X = '�';
  const [out] = repairAll([`In${X}ectious o${X} speci${X}c in${X}ammation de${X}ne ${X}ungal di${X}erential e${X}ect o${X}ce`]);
  assert.equal(out, 'Infectious of specific inflammation define fungal differential effect office');
  const map = learnLigatures([`In${X}ectious speci${X}c in${X}ammation`]);
  assert.equal(map.get(X), null);
});

test('real Unicode ligatures are expanded and clean text is untouched', () => {
  assert.equal(repairText('ﬁrst ﬂuid oﬀ eﬃcient'), 'first fluid off efficient');
  const clean = 'Pleocytosis (increased cell count) in the cerebrospinal fluid.';
  assert.equal(repairText(clean), clean);
  assert.ok(!hasBrokenLetters(clean));
  assert.ok(hasBrokenLetters(`o${F}`));
  assert.ok(hasBrokenLetters('ﬁ'));
});

test('NUL symbols and a dropped "Th" ligature are repaired (textbook PDFs)', async () => {
  const { repairAll } = await import('../frontend/js/ligatures.js');
  const page = 'In\u0000ectious diseases are caused by a variety o\u0000 organisms. Trough the innate system we deter pathogens. Our de\u0000enses drive in\u0000ammation, a speci\u0000c sign.';
  const [out] = repairAll([page]);
  assert.equal(out, 'Infectious diseases are caused by a variety of organisms. Through the innate system we deter pathogens. Our defenses drive inflammation, a specific sign.');
  assert.equal(repairAll(['Ten patients came. Trough levels were low.'])[0], 'Ten patients came. Trough levels were low.', 'clean documents are left alone');
});
