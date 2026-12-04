import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { setTestDb, ensureSchema, SCHEMA, SCHEMA_VERSION } from '../api/_db.js';

/** A fake database that records queries and remembers the schema version row. */
function fakeDb(state = {}) {
  const queries = [];
  return {
    queries,
    state,
    async query(text, params = []) {
      queries.push(text);
      if (/SELECT value FROM sm_meta/.test(text)) {
        if (!state.metaTable) throw Object.assign(new Error('relation "sm_meta" does not exist'), { code: '42P01' });
        return state.version ? [{ value: state.version }] : [];
      }
      if (/CREATE TABLE IF NOT EXISTS sm_meta/.test(text)) state.metaTable = true;
      if (/INSERT INTO sm_meta/.test(text)) state.version = params[0];
      return [];
    },
  };
}

test('a fresh server instance checks the schema with ONE query once it is set up', async () => {
  const shared = {};
  const first = fakeDb(shared);
  setTestDb(first);
  await ensureSchema(first);
  assert.equal(shared.version, SCHEMA_VERSION);
  assert.ok(first.queries.length >= SCHEMA.length + 2); // first ever run: migrate and record

  const second = fakeDb(shared); // a new instance (cold start)
  setTestDb(second);
  await ensureSchema(second);
  assert.equal(second.queries.length, 1);
  assert.match(second.queries[0], /^SELECT value FROM sm_meta WHERE key = 'schema' AND to_regclass\('users'\) IS NOT NULL/);

  await ensureSchema(second); // same instance: no query at all
  assert.equal(second.queries.length, 1);
});

test('an out-of-date schema migrates once, then records the new version', async () => {
  const shared = { metaTable: true, version: 'v-old' };
  const d = fakeDb(shared);
  setTestDb(d);
  await ensureSchema(d);
  assert.equal(shared.version, SCHEMA_VERSION);
  assert.ok(d.queries.some((q) => /CREATE TABLE IF NOT EXISTS users/.test(q)));
  setTestDb(null);
});

test('every app module is preloaded, so the browser fetches them in parallel', () => {
  const dir = new URL('../frontend/js/', import.meta.url);
  const importRe = /(?:^|\n)\s*import\s[^'"]*?from\s+['"]\.\/([^'"]+)['"]|(?:^|\n)\s*import\s+['"]\.\/([^'"]+)['"]/g;
  const graph = {};
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    graph[f] = [...readFileSync(new URL(f, dir), 'utf8').matchAll(importRe)].map((m) => m[1] || m[2]);
  }
  const reach = new Set(['app.js']);
  const queue = ['app.js'];
  while (queue.length) for (const g of graph[queue.shift()] || []) if (!reach.has(g)) reach.add(g), queue.push(g);
  const html = readFileSync(new URL('../frontend/index.html', import.meta.url), 'utf8');
  const preloaded = new Set([...html.matchAll(/<link rel="modulepreload" href="js\/([^"]+)">/g)].map((m) => m[1]));
  const missing = [...reach].filter((f) => !preloaded.has(f));
  const stale = [...preloaded].filter((f) => !reach.has(f));
  assert.deepEqual(missing, [], `add <link rel="modulepreload"> for: ${missing.join(', ')}`);
  assert.deepEqual(stale, [], `remove preloads for modules no longer used: ${stale.join(', ')}`);
});

test('the sign-in check starts in the first script of the page, before any stylesheet', () => {
  const html = readFileSync(new URL('../frontend/index.html', import.meta.url), 'utf8');
  const fetchAt = html.indexOf("window.__smAuth = fetch('/api/auth'");
  assert.ok(fetchAt > 0);
  assert.ok(fetchAt < html.indexOf('<link'), 'the early fetch must come before the first <link>');
});

test('sync refuses a device whose data belongs to another account', () => {
  const src = readFileSync(new URL('../api/sync.js', import.meta.url), 'utf8');
  const guard = src.indexOf("body.expect !== user.id");
  assert.ok(guard > 0);
  assert.ok(guard < src.indexOf('INSERT INTO sync_records'), 'the check must come before any write');
  const client = readFileSync(new URL('../frontend/js/sync.js', import.meta.url), 'utf8');
  assert.match(client, /expect: state\.account\.user\.id/);
});
