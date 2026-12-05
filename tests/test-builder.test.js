import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyCriteria, questionStates, matching, facetCounts, ordered, planTest, resolveIds, shortId } from '../frontend/js/test-builder.js';

const Q = (id, o = {}) => ({ id, exam: 'step1', subject: 'Physiology', system: 'Renal', difficulty: 'medium', concept: 'x', stem: 's', ...o });
const qs = [Q('q_aaa111'), Q('q_bbb222', { subject: 'Pharmacology', difficulty: 'hard' }), Q('q_ccc333', { system: 'Cardiovascular', starred: true }), Q('q_ddd444', { exam: 'step2ck', subject: 'Surgery' }), Q('q_eee555')];
const attempts = [
  { questionId: 'q_aaa111', correct: false, at: 1 },
  { questionId: 'q_aaa111', correct: true, at: 5 },
  { questionId: 'q_bbb222', correct: false, at: 2 },
];
const blocks = [{ status: 'done', finishedAt: 9, answers: { q_ccc333: { submitted: true }, q_bbb222: { submitted: true, chosen: 'A', marked: true } } }];
const states = questionStates(attempts, blocks);
const c = (o = {}) => ({ ...emptyCriteria(), exam: 'step1', ...o });

test('each question\'s state: last answer, omitted, marked', () => {
  assert.equal(states.get('q_aaa111').last, 'correct');
  assert.equal(states.get('q_bbb222').last, 'incorrect');
  assert.equal(states.get('q_bbb222').marked, true);
  assert.equal(states.get('q_ccc333').last, 'omitted', 'ended unanswered');
  assert.equal(states.get('q_ccc333').tries, 0, 'omitted does not count as an answer');
});

test('filters combine: status OR within, AND across; exam always applies', () => {
  const ids = (o) => matching(qs, states, c(o)).map((q) => q.id);
  assert.deepEqual(ids({}), ['q_aaa111', 'q_bbb222', 'q_ccc333', 'q_eee555'], 'step 2 question left out');
  assert.deepEqual(ids({ status: ['unused'] }), ['q_ccc333', 'q_eee555']);
  assert.deepEqual(ids({ status: ['incorrect', 'omitted'] }), ['q_bbb222', 'q_ccc333']);
  assert.deepEqual(ids({ status: ['starred'] }), ['q_ccc333']);
  assert.deepEqual(ids({ exclude: ['starred', 'marked'] }), ['q_aaa111', 'q_eee555']);
  assert.deepEqual(ids({ subjects: ['Pharmacology'], difficulty: ['hard'] }), ['q_bbb222']);
  assert.deepEqual(matching(qs, states, c({ exam: 'step2ck', subjects: ['Surgery'] })).map((q) => q.id), ['q_ddd444']);
});

test('live counts ignore the facet\'s own choice, so other chips stay meaningful', () => {
  const f = facetCounts(qs, states, c({ systems: ['Renal'] }));
  assert.equal(f.systems(['Renal', 'Cardiovascular']).Cardiovascular, 1);
  assert.equal(f.status.unused, 1, 'within Renal only one is unused');
  assert.equal(f.difficulty.hard, 1);
});

test('plan: bank first, the gap written new; history filters never invent questions', () => {
  assert.deepEqual(planTest(3, c({ count: 10 })), { fromBank: 3, toWrite: 7, total: 10, shortBy: 0, minutes: 15 });
  assert.equal(planTest(3, c({ count: 10, write: 'none' })).toWrite, 0);
  assert.equal(planTest(3, c({ count: 10, status: ['incorrect'] })).toWrite, 0);
  assert.equal(planTest(3, c({ count: 10, write: 'library', docIds: [] }), { libraryReady: true }).toWrite, 0, 'no document picked');
  assert.equal(planTest(3, c({ count: 10, write: 'library', docIds: ['d'] }), { libraryReady: true }).toWrite, 7);
  assert.equal(planTest(99, c({ count: 500 })).total, 40, 'capped at 40');
});

test('order: weakest first puts recent misses on top; random is a full shuffle', () => {
  assert.equal(ordered(matching(qs, states, c()), states, 'weakest')[0].id, 'q_bbb222');
  const r = ordered(qs, states, 'random', () => 0);
  assert.equal(r.length, qs.length);
});

test('pasted IDs: full or the short code on each question', () => {
  assert.equal(shortId('q_aaa111'), 'aaa111');
  assert.deepEqual(resolveIds('#aaa111, q_bbb222 nope #AAA111', qs), ['q_aaa111', 'q_bbb222']);
});
