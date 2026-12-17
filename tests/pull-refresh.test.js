import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pullDistance } from '../frontend/js/pull-refresh.js';

test('swipe to refresh: pull follows the finger to the line, then gets heavier and stops', () => {
  assert.equal(pullDistance(-20), 0);
  assert.equal(pullDistance(50), 50);
  assert.equal(pullDistance(80), 80);
  assert.ok(pullDistance(160) < 160 && pullDistance(160) > 80);
  assert.equal(pullDistance(1000), 120);
});
