import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeStudy, addsToRemote, stableJson, readStudy, writeStudy } from '../frontend/js/study-sync.js';
import { SYNC_STORES } from '../api/sync.js';

const phone = {
  recall: { 'rq:a': { step: 2, last: 200, right: 2, wrong: 0 }, 'rq:b': { step: 0, last: 100, wrong: 1 } },
  mistakes: [{ id: 'm1', topic: 'IGRA', at: 100, reason: 'trap' }],
  tutor: { active: { id: 's1', goal: 60, startedAt: 10, items: [{ n: 1, aiId: 'x1' }, { n: 2, aiId: null }] }, history: [] },
  exams: [{ at: 50, kind: 'same', total: 3, correct: 2 }],
};
const laptop = {
  recall: { 'rq:a': { step: 1, last: 150, right: 1 }, 'rq:c': { step: 1, last: 300, right: 1 } },
  mistakes: [{ id: 'm1', topic: 'IGRA', at: 100, reason: '' }, { id: 'm2', topic: 'Nephrotic', at: 300 }],
  tutor: { active: { id: 's1', goal: 60, startedAt: 10, items: [{ n: 2, aiId: 'x2' }, { n: 3, aiId: 'x3' }] }, history: [] },
  exams: [{ at: 80, kind: 'new', total: 5, correct: 4 }],
};

test('two devices merge: nothing lost, most recent review wins, reasons kept', () => {
  const m = mergeStudy(phone, laptop);
  assert.equal(m.recall['rq:a'].last, 200);
  assert.ok(m.recall['rq:b'] && m.recall['rq:c']);
  assert.deepEqual(m.mistakes.map((x) => x.id), ['m2', 'm1']);
  assert.equal(m.mistakes.find((x) => x.id === 'm1').reason, 'trap');
  assert.deepEqual(m.tutor.active.items.map((i) => `${i.n}:${i.aiId}`), ['1:x1', '2:x2', '3:x3']);
  assert.equal(m.exams.length, 2);
  assert.equal(stableJson(mergeStudy(phone, laptop)), stableJson(mergeStudy(laptop, phone)));
});

test('after merging, devices agree and stop sending (no ping-pong)', () => {
  const merged = mergeStudy(phone, laptop);
  assert.equal(addsToRemote(phone, laptop), true);
  assert.equal(addsToRemote(merged, merged), false);
  assert.equal(addsToRemote(laptop, merged), false);
});

test('a session ended on one device closes it on the other', () => {
  const ended = { tutor: { active: null, history: [{ ...phone.tutor.active, endedAt: 999 }] } };
  const m = mergeStudy(phone, ended);
  assert.equal(m.tutor.active, null);
  assert.equal(m.tutor.history[0].endedAt, 999);
});

test('stored on the device and allowed by the server', () => {
  const store = new Map();
  const ls = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  writeStudy(phone, ls);
  assert.deepEqual(readStudy(ls).mistakes, phone.mistakes);
  assert.ok(SYNC_STORES.includes('study'));
});
