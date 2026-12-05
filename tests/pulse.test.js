import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/pulse.js';
import { setTestDb } from '../api/_db.js';

test('pulse returns totals only, and zeros when there is no database', async () => {
  setTestDb(null);
  const saved = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  const r = await handler(new Request('http://x/api/pulse'));
  assert.deepEqual(await r.json(), { week: { questions: 0, lessons: 0, learners: 0 } });
  if (saved) process.env.DATABASE_URL = saved;
});

test('pulse counts the last week from synced study records', async () => {
  const seen = [];
  setTestDb({ query: async (sql, params) => (seen.push([sql, params]), [{ questions: '1240', lessons: '380', learners: '52' }]) });
  process.env.DATABASE_URL ||= 'postgres://test';
  const r = await handler(new Request('http://x/api/pulse'));
  const j = await r.json();
  assert.deepEqual(j, { week: { questions: 1240, lessons: 380, learners: 52 } });
  assert.match(seen[0][0], /updated_at > \$1/);
  assert.ok(Date.now() - seen[0][1][0] >= 7 * 24 * 3600 * 1000 - 1000);
  assert.match(r.headers.get('cache-control'), /s-maxage=600/);
  setTestDb(null);
});
