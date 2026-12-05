import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, rushThreshold, PATTERNS } from '../frontend/js/fingerprint.js';

const DAY = 86400000;
const now = 200 * DAY;
let n = 0;
const att = (o) => ({ id: `a${n++}`, at: now - DAY, chosen: 'A', correct: false, seconds: 60, confidence: 'unsure', ...o });

test('patterns group the "What went wrong?" reasons; the confirmed reason beats the suggestion', () => {
  const f = fingerprint(
    [
      att({ errorType: 'differential_confusion' }),
      att({ errorType: 'differential_confusion' }),
      att({ suggestedError: 'differential_confusion', errorType: 'mechanism_gap' }),
      att({ suggestedError: 'knowledge_gap' }),
      att({ errorType: 'recall_failure' }),
      att({}),
      att({ correct: true }),
    ],
    { now },
  );
  assert.equal(f.misses, 6);
  assert.equal(f.unclassified, 1);
  assert.deepEqual(f.rows.map((r) => [r.key, r.count]), [['lookalike', 2], ['facts', 2], ['mechanism', 1]]);
  assert.equal(f.top, 'lookalike');
  assert.equal(f.rows[0].pct, 40, 'shares of the 5 classified misses');
});

test('rushing: misses much faster than this learner\'s usual right answers', () => {
  const right = Array.from({ length: 6 }, () => att({ correct: true, seconds: 80 }));
  assert.equal(rushThreshold(right), 36);
  assert.equal(rushThreshold(right.slice(0, 3)), null, 'not enough data yet');
  const f = fingerprint([...right, att({ seconds: 12 }), att({ seconds: 15 }), att({ seconds: 70 })], { now });
  assert.equal(f.rushed, 2);
  assert.equal(f.rows.some((r) => r.key === 'rushing'), false, 'rushing is reported apart from the reasons');
});

test('trend: the biggest pattern this month against last month; overconfidence counted', () => {
  const old = Array.from({ length: 6 }, (_, i) => att({ at: now - 45 * DAY, errorType: i < 4 ? 'differential_confusion' : 'knowledge_gap' }));
  const fresh = Array.from({ length: 6 }, (_, i) => att({ at: now - 5 * DAY, errorType: i < 1 ? 'differential_confusion' : 'knowledge_gap', confidence: i < 2 ? 'sure' : 'unsure' }));
  const f = fingerprint([...old, ...fresh], { now });
  assert.equal(f.top, 'facts');
  assert.deepEqual(f.trend, { key: 'facts', before: 33, after: 83 });
  assert.equal(f.rows.reduce((s, r) => s + r.pct, 0), 100);
  assert.equal(f.overconfident, 2);
  assert.equal(fingerprint([], { now }).top, undefined);
  assert.ok(Object.values(PATTERNS).every((p) => p.label && p.fixLabel && p.advice));
});
