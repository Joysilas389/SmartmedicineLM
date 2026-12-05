import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streakFrom, isPersonalBest, streakChip } from '../frontend/js/delight.js';

const DAY = 864e5;
const noon = new Date(2026, 11, 5, 12).getTime();

test('streak counts consecutive study days, and survives until you study today', () => {
  assert.deepEqual(streakFrom([], noon), { days: 0, today: false });
  assert.deepEqual(streakFrom([noon, noon - DAY, noon - 2 * DAY, noon - 4 * DAY], noon), { days: 3, today: true });
  assert.deepEqual(streakFrom([noon - DAY, noon - 2 * DAY], noon), { days: 2, today: false }, 'not studied yet today: still alive');
  assert.deepEqual(streakFrom([noon - 2 * DAY], noon), { days: 0, today: false }, 'a missed day breaks it');
  assert.match(streakChip({ days: 3, today: true }), /lit.*3-day streak/);
  assert.equal(streakChip({ days: 0 }), '');
});

test('personal best needs a real block and something to beat', () => {
  const earlier = [{ status: 'done', score: 0.6, questionIds: Array(10) }, { status: 'done', score: 0.95, questionIds: Array(3) }];
  assert.ok(isPersonalBest(0.7, 10, earlier), 'tiny blocks do not count as the record');
  assert.ok(!isPersonalBest(0.6, 10, earlier));
  assert.ok(!isPersonalBest(1, 4, earlier), 'a 4-question block is not a record');
  assert.ok(!isPersonalBest(0.9, 10, []), 'the first block ever is not a "personal best"');
});

test('pronunciation reads symbols the way a clinician says them', async () => {
  const { speakable, canSpeak } = await import('../frontend/js/speak.js');
  assert.equal(speakable('↑ADH → ↓Na⁺'), 'increased ADH leads to decreased Na⁺');
  assert.equal(speakable('  methylmalonyl-CoA  '), 'methylmalonyl-CoA');
  assert.equal(speakable('x'.repeat(500)).length, 300);
  assert.equal(canSpeak(), false); // no speech engine in node: the button is simply not offered
});
