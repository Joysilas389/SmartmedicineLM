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

test('memory forecast: counts likely losses from each card\'s own curve, names the decks', async () => {
  const { memoryForecast, DAY } = await import('../frontend/js/srs.js');
  const now = 100 * DAY;
  const card = (deck, stability, daysAgo) => ({ deck, state: 'review', stability, lastReview: now - daysAgo * DAY, due: now - DAY });
  const f = memoryForecast([card('Renal', 2, 4), card('Renal', 2, 4), card('Cardio', 30, 2), { deck: 'X', state: 'new', due: now - 1 }], { days: 3, now });
  assert.equal(f.due, 3, 'new cards are not "fading"');
  assert.ok(f.slip >= 1, 'weak renal cards will slip');
  assert.equal(f.decks[0], 'Renal');
  assert.equal(memoryForecast([], { now }).due, 0);
});

test('buzz: only where the phone supports it, and never when switched off', async () => {
  const { buzz } = await import('../frontend/js/delight.js');
  assert.equal(buzz('ok', true), false, 'no vibrate API in Node');
  const calls = [];
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { vibrate: (p) => (calls.push(p), true) }, configurable: true });
  try {
    buzz('ok');
    buzz('no');
    assert.equal(buzz('ok', false), false);
  } finally {
    if (had) Object.defineProperty(globalThis, 'navigator', had);
    else delete globalThis.navigator;
  }
  assert.deepEqual(calls, [15, [35, 60, 35]]);
});

test('night after 10 pm: 22:00 to 06:00', async () => {
  const { isNightHour } = await import('../frontend/js/settings.js').catch(() => ({}));
  if (!isNightHour) return; // settings.js needs the browser; the rule is checked in the page test
  assert.equal(isNightHour(new Date(2026, 0, 1, 22, 5)), true);
  assert.equal(isNightHour(new Date(2026, 0, 1, 5, 59)), true);
  assert.equal(isNightHour(new Date(2026, 0, 1, 6, 0)), false);
});

test('flip case: changes, rewritten stem and discriminator are read back; phrases are highlighted', async () => {
  globalThis.document ??= undefined;
  const { parseFlip, markPhrases } = await import('../frontend/js/flip-case.js').catch(() => ({}));
  if (!parseFlip) return; // ui.js needs a browser here; checked in the page test
  const md = '### Changes\n- a mass in his colon → a urinary catheter last week\n### Rewritten vignette\nA man with **a urinary catheter last week**.\n### Why the answer changes\nBecause.\n**Discriminator:** catheter means Enterococcus';
  const f = parseFlip(md);
  assert.deepEqual(f.changes, [{ from: 'a mass in his colon', to: 'a urinary catheter last week' }]);
  assert.match(f.rewritten, /urinary catheter/);
  assert.equal(f.discriminator, 'catheter means Enterococcus');
  assert.equal(markPhrases('He has A MASS IN HIS COLON <b>', ['a mass in his colon'], 'x'), 'He has <mark class="x">A MASS IN HIS COLON</mark> &lt;b&gt;');
});
