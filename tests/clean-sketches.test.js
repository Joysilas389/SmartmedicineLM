import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeShape, stackInBox, crosses, contains, overlaps } from '../frontend/js/svg-layout.js';
import { isReferenceText, stripCitationMarks } from '../frontend/js/booklet-pure.js';
import { bookletInstructions } from '../ai/teacher/booklet.js';

test('references never stay inside a drawing', () => {
  assert.ok(isReferenceText('A biomedical perspective of pyocyanin - PMC https://pmc.ncbi.nlm.nih.gov/articles/PMC123/'));
  assert.ok(isReferenceText('Sources: StatPearls'));
  assert.ok(isReferenceText('doi 10.1000/xyz'));
  assert.ok(!isReferenceText('pyocyanin (blue, kills host cells)'));
  assert.ok(!isReferenceText('Gram-negative rods'));
  assert.equal(stripCitationMarks('<text>avascular zone [W1]</text><text>eschar [S2, S3]</text>'), '<text>avascular zone</text><text>eschar</text>');
});

test('a label cutting across a shape moves just clear of it', () => {
  const shape = { x: 100, y: 100, w: 200, h: 100 };
  const label = { x: 150, y: 190, w: 120, h: 20 }; // hangs over the bottom edge
  assert.ok(crosses(label, shape));
  const m = escapeShape(label, shape, { bounds: { x: 0, y: 0, w: 800, h: 600 } });
  const moved = { ...label, x: label.x + m.dx, y: label.y + m.dy };
  assert.ok(!crosses(moved, shape));
  assert.ok(Math.hypot(m.dx, m.dy) <= 20, 'the smallest clean move wins');
  // it never lands on another label
  const blocker = { x: 140, y: 172, w: 140, h: 22 }; // sits where "inside" would put it
  const m2 = escapeShape(label, shape, { labels: [blocker], bounds: { x: 0, y: 0, w: 800, h: 600 } });
  assert.ok(!overlaps({ ...label, x: label.x + m2.dx, y: label.y + m2.dy }, blocker, 2));
  // a label already inside or clear of the shape is not "crossing"
  assert.ok(!crosses({ x: 120, y: 120, w: 50, h: 20 }, shape));
  assert.ok(!crosses({ x: 400, y: 120, w: 50, h: 20 }, shape));
  assert.ok(contains(shape, { x: 120, y: 120, w: 50, h: 20 }));
});

test('colliding lines in a comparison box are re-stacked to fit', () => {
  const box = { x: 0, y: 0, w: 190, h: 80 };
  const lines = [
    { x: 40, y: 20, w: 100, h: 30 }, // heading
    { x: 20, y: 30, w: 150, h: 24 }, // overlaps the heading
  ];
  const { scale, shifts } = stackInBox(lines, box);
  const placed = lines.map((l, i) => ({ ...l, y: l.y + shifts[i], h: l.h * scale }));
  assert.ok(!overlaps(placed[0], placed[1], 0));
  assert.ok(placed.every((l) => l.y >= 0 && l.y + l.h <= box.h));
  assert.deepEqual(stackInBox([{ x: 0, y: 5, w: 50, h: 20 }, { x: 0, y: 40, w: 50, h: 20 }], box).shifts, [0, 0]); // no clash, no change
});

test('drawing rules forbid references and text crossing outlines', () => {
  const p = bookletInstructions(null);
  assert.match(p, /NO references inside the drawing/);
  assert.match(p, /Text never crosses a shape's outline/);
});

test('arrow tips land exactly on what they point at', async () => {
  const { marchToTarget, attachPoint } = await import('../frontend/js/svg-layout.js');
  const inCircle = (c, r) => (p) => Math.hypot(p.x - c.x, p.y - c.y) <= r;
  // stops 20 units short of a circle → extended to touch its edge
  const short = marchToTarget({ x: 0, y: 0 }, { x: 1, y: 0 }, inCircle({ x: 30, y: 0 }, 10));
  assert.ok(Math.abs(short.x - 20) <= 1 && short.y === 0);
  // slight overshoot into a circle → pulled back to its edge
  const over = marchToTarget({ x: 25, y: 0 }, { x: 1, y: 0 }, inCircle({ x: 30, y: 0 }, 10));
  assert.ok(Math.abs(over.x - 20) <= 1);
  // a tip deep inside on purpose, or with nothing ahead, is left alone
  assert.equal(marchToTarget({ x: 100, y: 0 }, { x: 1, y: 0 }, inCircle({ x: 100, y: 0 }, 60)), null);
  assert.equal(marchToTarget({ x: 0, y: 0 }, { x: 1, y: 0 }, () => false), null);
  // a moved label's leader leaves from the label's outline, on the side facing the target
  const p = attachPoint({ x: 100, y: 100, w: 80, h: 20 }, { x: 300, y: 110 });
  assert.deepEqual(p, { x: 183, y: 110 });
});
