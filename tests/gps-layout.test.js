import { test } from 'node:test';
import assert from 'node:assert/strict';
import { depths, layoutRegions, summarise, GPS } from '../frontend/js/gps-layout.js';
import { KnowledgeGraph } from '../frontend/js/graph.js';
import { SYSTEMS } from '../frontend/js/graph-seed.js';

const C = (id, system, prereqs = []) => ({ id, name: id, system, prereqs });

test('depth counts prerequisites inside the same system only; cycles do not hang', () => {
  const d = depths([C('a', 'Renal'), C('b', 'Renal', ['a']), C('c', 'Renal', ['b', 'x']), C('x', 'Foundations'), C('p', 'Renal', ['q']), C('q', 'Renal', ['p'])]);
  assert.deepEqual([d.get('a'), d.get('b'), d.get('c'), d.get('x')], [0, 1, 2, 0]);
  assert.ok(d.get('p') <= 2 && d.get('q') <= 2);
});

test('regions: basics on top, rows wrap and centre, links stay inside the system', () => {
  const concepts = [C('a', 'Renal'), C('b', 'Renal', ['a']), C('c', 'Renal', ['a', 'x']), C('x', 'Foundations')];
  const [renal] = layoutRegions(concepts, ['Renal']);
  const y = Object.fromEntries(renal.nodes.map((n) => [n.id, n.y]));
  assert.ok(y.a < y.b && y.b === y.c);
  assert.deepEqual(renal.links, [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }]);
  const wide = layoutRegions(Array.from({ length: 9 }, (_, i) => C(`n${i}`, 'Renal')), ['Renal'], { cols: 4 })[0];
  assert.equal(new Set(wide.nodes.map((n) => n.y)).size, 3, '9 foundational concepts in rows of 4');
  for (const n of wide.nodes) assert.ok(n.x >= GPS.pad && n.x <= wide.w - GPS.pad, 'inside the region');
});

test('the real graph lays out every concept exactly once', () => {
  const g = new KnowledgeGraph();
  const regions = layoutRegions(g.all(), SYSTEMS);
  assert.equal(regions.reduce((n, r) => n + r.nodes.length, 0), g.size);
  const s = summarise(g.all(), () => 'unrated');
  assert.equal(s.unrated, g.size);
  assert.equal(s.pctStrong, 0);
});
