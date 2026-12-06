import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTeachingRequest, maxTokensFor, prepareSources as controllerPrepareSources } from '../ai/teacher/controller.js';
import { prepareSources } from '../ai/sources.js';
import { buildQuestionRequest } from '../ai/tasks/questions.js';
import { bookletInstructions, prepareBooklet } from '../ai/teacher/booklet.js';
import { wantsWeb } from '../ai/teacher/web.js';
import { createAnthropicProvider, _resetWeb } from '../ai/providers/anthropic.js';
import { createDeepSeekProvider, _resetBalanceCache } from '../ai/providers/deepseek.js';
import { withFallback, withChain, resolveProvider } from '../ai/providers/index.js';
import { readJsonBody, checkAccess } from '../api/_http.js';
import { SCHEMA, setTestDb } from '../api/_db.js';
import { signSession, invalidateUserCache } from '../api/_auth.js';
import { buildManifest } from '../tools/build-manifest.mjs';
import { pricesForModel, MODEL_PRICES, DEFAULT_PRICES } from '../frontend/js/cost.js';
import { state } from '../frontend/js/state.js';
import { generateJson } from '../frontend/js/ai-tasks.js';

test('prompt ordering: static/exam rules precede dynamic per-turn sections across controller, questions, and booklet', () => {
  const req = buildTeachingRequest({
    messages: [{ role: 'user', content: 'Interpret this ECG with ST elevation and explain preload' }],
    sources: [{ tag: 'S1', docName: 'Notes.pdf', page: 5, text: 'ST elevation indicates transmural ischemia.' }],
    corrections: [{ note: 'Check reciprocal leads.' }],
    prerequisites: { concept: 'MI', items: [{ name: 'Coronary anatomy', decision: 'teach' }] },
    controls: { depth: 'deep' },
  });
  assert.ok(req.systemStatic && req.systemDynamic);
  assert.ok(req.system.startsWith(req.systemStatic));
  assert.ok(req.system.indexOf('USMLE Step 1') < req.system.indexOf('<sources>'));
  assert.ok(req.system.indexOf('USMLE Step 1') < req.system.indexOf('Check reciprocal leads'));
  assert.ok(req.system.indexOf('USMLE Step 1') < req.system.indexOf('Coronary anatomy'));
  assert.ok(req.system.indexOf('USMLE Step 1') < req.system.indexOf('rate, rhythm, axis'));

  const q = buildQuestionRequest({
    topics: [{ name: 'Nephrotic syndrome', system: 'Renal' }],
    sources: [{ tag: 'S1', docName: 'Renal.pdf', page: 2, text: 'Podocyte effacement causes proteinuria.' }],
    avoid: ['A 6-year-old boy presents with periorbital edema'],
  });
  const u = q.messages[0].content;
  assert.ok(u.indexOf('<sources>') > 0 && u.indexOf('Do not repeat') > u.indexOf('</sources>'), '<sources> comes before mutating avoid');

  const b = bookletInstructions(prepareBooklet({ topic: 'Micro', total: 6, perBatch: 2, start: 3, end: 4, covered: ['Question 1 · Impetigo'] }));
  assert.ok(b.indexOf('write questions 3 to 4 only') < b.indexOf('Questions already written'));
  assert.ok(b.indexOf('Questions already written') > b.indexOf('[!BRIDGE]'));
});

test('prepareSources is extracted into ai/sources.js and re-exported by controller.js', () => {
  assert.equal(prepareSources, controllerPrepareSources);
  const out = prepareSources([{ docName: 'Doc', page: 4, text: 'Hello world' }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].tag, 'S1');
});

test('Anthropic prompt caching attaches cache_control: ephemeral on stable blocks and defaults web_search max_uses to 2', async () => {
  _resetWeb();
  const realFetch = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (_u, init) => {
    bodies.push({ body: JSON.parse(init.body), signal: init.signal });
    return new Response('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"ok"}}\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    });
  };
  try {
    const p = createAnthropicProvider({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'claude-sonnet-5' });
    const ac = new AbortController();
    await new Response(
      await p.stream({
        system: 'STATIC\n\nDYNAMIC',
        systemStatic: 'STATIC',
        systemDynamic: 'DYNAMIC',
        messages: [{ role: 'user', content: 'hi' }],
        web: true,
        signal: ac.signal,
      }),
    ).text();
    assert.deepEqual(bodies[0].body.system, [
      { type: 'text', text: 'STATIC', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'DYNAMIC' },
    ]);
    assert.equal(bodies[0].body.tools[0].max_uses, 2);
    assert.equal(bodies[0].signal, ac.signal);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('web search skips fallback on recall and spoterror modes', () => {
  assert.equal(wantsWeb({}, 'hybrid', [], 'recall'), false);
  assert.equal(wantsWeb({}, 'hybrid', [], 'spoterror'), false);
  assert.equal(wantsWeb({ webMode: 'always' }, 'hybrid', [], 'recall'), true);
  const spot = buildTeachingRequest({ messages: [{ role: 'user', content: 'Asthma' }], controls: { mode: 'spoterror' } });
  assert.equal(spot.web, false);
});

test('AbortError does not trigger provider failover or error reporting', async () => {
  let fallbackCalled = false;
  const events = [];
  const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
  const p1 = { id: 'deepseek', name: 'DeepSeek', model: 'deepseek-chat', configured: true, supportsVision: false, stream: async () => { throw abortErr; } };
  const p2 = { id: 'anthropic', name: 'Anthropic', model: 'claude-sonnet-5', configured: true, supportsVision: true, stream: async () => { fallbackCalled = true; } };
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(withFallback(p1, p2).stream({ messages: [], signal: ac.signal }), { name: 'AbortError' });
  assert.equal(fallbackCalled, false);
  await assert.rejects(withChain([p1, p2], { onResult: (...a) => events.push(a) }).stream({ messages: [], signal: ac.signal }), { name: 'AbortError' });
  assert.equal(fallbackCalled, false);
  assert.equal(events.length, 0);

  // Cancelling api/generate.js runTool ReadableStream aborts the upstream fetch signal
  process.env.ANTHROPIC_API_KEY = 'test-key';
  process.env.REQUIRE_LOGIN = 'false';
  const realFetch = globalThis.fetch;
  let upstreamSignal = null;
  globalThis.fetch = async (_u, init) => {
    upstreamSignal = init.signal;
    return new Response(new ReadableStream({ start() { /* keep open until cancelled */ } }), {
      headers: { 'content-type': 'text/event-stream' },
    });
  };
  try {
    const genHandler = (await import('../api/generate.js')).default;
    const res = await genHandler(
      new Request('https://sm.test/api/generate', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://sm.test' },
        body: JSON.stringify({ task: 'pairs', topic: 'Nephrotic syndrome' }),
      }),
    );
    assert.equal(res.status, 200);
    assert.ok(upstreamSignal && !upstreamSignal.aborted);
    await res.body.cancel();
    assert.equal(upstreamSignal.aborted, true, 'cancelling response stream aborts upstream generation');
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.REQUIRE_LOGIN;
  }
});

test('DeepSeek balance caches for 60s and uses a timeout AbortSignal', async () => {
  _resetBalanceCache();
  const realFetch = globalThis.fetch;
  let calls = 0;
  let gotSignal = null;
  globalThis.fetch = async (_u, init) => {
    calls++;
    gotSignal = init.signal;
    return new Response(JSON.stringify({ is_available: true, balance_infos: [{ total_balance: '12.50', currency: 'USD' }] }));
  };
  try {
    const a = await createDeepSeekProvider({ DEEPSEEK_API_KEY: 'ds-key' }).balance();
    const b = await createDeepSeekProvider({ DEEPSEEK_API_KEY: 'ds-key' }).balance();
    assert.deepEqual(a, { available: true, amount: 12.5, currency: 'USD' });
    assert.deepEqual(b, a);
    assert.equal(calls, 1, 'second call served from 60s cache');
    assert.ok(gotSignal instanceof AbortSignal, 'timeout AbortSignal attached');
  } finally {
    globalThis.fetch = realFetch;
    _resetBalanceCache();
  }
});

test('FAST_PROVIDER and FAST_MODEL route lightweight modes while keeping backups', () => {
  const env = { ANTHROPIC_API_KEY: 'a', DEEPSEEK_API_KEY: 'd', OPENAI_API_KEY: 'o', FAST_PROVIDER: 'openai', FAST_MODEL: 'gpt-4.1-nano' };
  const fast = resolveProvider(env, 'chat', { primary: 'anthropic' }, { fast: true });
  assert.equal(fast.id, 'openai-compatible');
  assert.equal(fast.model, 'gpt-4.1-nano');
  assert.ok(fast.chain.some((x) => x.id === 'anthropic'));
  const normal = resolveProvider(env, 'chat', { primary: 'anthropic' }, { fast: false });
  assert.equal(normal.id, 'anthropic');
});

test('readJsonBody enforces real stream byte caps (closing Content-Length: 0 bypass) and decompresses gzip', async () => {
  const big = JSON.stringify({ data: 'x'.repeat(2000) });
  const spoofed = new Request('https://sm.test/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': '0' },
    body: big,
  });
  const over = await readJsonBody(spoofed, 500);
  assert.equal(over.ok, false);
  assert.equal(over.response.status, 413);

  // Gzip round-trip
  const payload = JSON.stringify({ cursor: 0, changes: [{ id: '1', text: 'hello '.repeat(50) }] });
  const cs = new CompressionStream('gzip');
  const w = cs.writable.getWriter();
  w.write(new TextEncoder().encode(payload));
  w.close();
  const gz = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const gzReq = new Request('https://sm.test/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
    body: gz,
  });
  const ok = await readJsonBody(gzReq, 10_000, { allowGzip: true });
  assert.equal(ok.ok, true);
  assert.equal(ok.body.changes[0].id, '1');

  // Gzip bomb exceeding decompressed cap is rejected with 413
  const gzBomb = new Request('https://sm.test/api/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
    body: gz,
  });
  const bombRes = await readJsonBody(gzBomb, 100, { allowGzip: true });
  assert.equal(bombRes.ok, false);
  assert.equal(bombRes.response.status, 413);
});

test('Cost-DoS guards: constant-time checkAccess, budgetBoost cap 2.5, sameOrigin, fail-closed 503 spendOne', async () => {
  process.env.APP_ACCESS_CODE = 'secret-code-123';
  try {
    assert.equal(checkAccess(new Request('https://sm.test/api/chat', { headers: { 'x-access-code': 'secret-code-123' } })), null);
    assert.equal(checkAccess(new Request('https://sm.test/api/chat', { headers: { 'x-access-code': 'secret-code-124' } })).status, 401);
    assert.equal(checkAccess(new Request('https://sm.test/api/chat', { headers: { 'x-access-code': 'short' } })).status, 401);
  } finally {
    delete process.env.APP_ACCESS_CODE;
  }

  assert.equal(maxTokensFor('standard', 'standard', 10), maxTokensFor('standard', 'standard', 2.5));

  const chatHandler = (await import('../api/chat.js')).default;
  const genHandler = (await import('../api/generate.js')).default;
  const cross = new Request('https://sm.test/api/chat', { method: 'POST', headers: { origin: 'https://evil.test', 'content-type': 'application/json' }, body: '{}' });
  assert.equal((await chatHandler(cross)).status, 403);
  assert.equal((await genHandler(new Request('https://sm.test/api/generate', { method: 'POST', headers: { origin: 'https://evil.test', 'content-type': 'application/json' }, body: '{}' }))).status, 403);

  // Fail closed (503) when spendOne() DB query throws
  const user = { id: 'u-fail', email: 'student@example.com', display_name: 'S', session_version: 1, created_at: new Date().toISOString(), improve_opt_in: false };
  const token = await signSession(user);
  invalidateUserCache();
  setTestDb({
    async query(sql) {
      if (/SELECT value FROM sm_meta/.test(sql)) return [{ value: (await import('../api/_db.js')).SCHEMA_VERSION }];
      if (/FROM users WHERE id/.test(sql)) return [user];
      if (/FROM app_settings WHERE key = 'access'/.test(sql)) return [{ value: { dailyLimit: 50 } }];
      if (/INSERT INTO ai_usage/.test(sql)) throw new Error('Neon connection reset');
      return [];
    },
  });
  try {
    const res = await chatHandler(
      new Request('https://sm.test/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://sm.test', cookie: `sm_session=${token}` },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'What is preload?' }] }),
      }),
    );
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'USAGE_UNAVAILABLE');
  } finally {
    setTestDb(null);
    invalidateUserCache();
  }
});

test('/api/sync eliminates self-echo via RETURNING seq while delivering other devices changes', async () => {
  const user = { id: 'u-sync', email: 'sync@example.com', display_name: 'S', session_version: 1, created_at: new Date().toISOString(), improve_opt_in: false };
  const token = await signSession(user);
  const queries = [];
  const { SCHEMA_VERSION } = await import('../api/_db.js');
  invalidateUserCache();
  setTestDb({
    async query(sql, params) {
      queries.push({ sql, params });
      if (/SELECT value FROM sm_meta/.test(sql)) return [{ value: SCHEMA_VERSION }];
      if (/FROM users WHERE id/.test(sql)) return [user];
      if (/INSERT INTO sync_records/.test(sql)) return [{ seq: '102' }, { seq: '103' }];
      if (/FROM sync_records WHERE user_id/.test(sql)) {
        // Simulate another device having written seq 101, while pushed [102, 103] are excluded by SQL
        assert.match(sql, /NOT \(seq = ANY\(\$3::bigint\[\]\)\)/);
        assert.deepEqual(params[2], [102, 103]);
        return [{ store: 'chats', id: 'from-other-device', data: { title: 'Other' }, updated_at: '1500', deleted: false, seq: '101' }];
      }
      return [];
    },
  });
  try {
    const syncHandler = (await import('../api/sync.js')).default;
    const res = await syncHandler(
      new Request('https://sm.test/api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://sm.test', cookie: `sm_session=${token}` },
        body: JSON.stringify({
          cursor: 100,
          changes: [
            { store: 'chats', id: 'c1', data: { title: 'A' }, updatedAt: 1600 },
            { store: 'chats', id: 'c2', data: { title: 'B' }, updatedAt: 1601 },
          ],
        }),
      }),
    );
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.changes.length, 1);
    assert.equal(j.changes[0].id, 'from-other-device');
    assert.equal(j.cursor, 103, 'cursor advances past pushed seqs when no more pages remain');
  } finally {
    setTestDb(null);
    invalidateUserCache();
  }
});

test('schema folds feedback and indexes; health decouples from Neon; CDN SWR headers set', async () => {
  const joined = SCHEMA.join('\n');
  assert.match(joined, /CREATE TABLE IF NOT EXISTS feedback/);
  assert.match(joined, /sync_records_updated_idx/);
  assert.match(joined, /ai_usage_day_idx/);
  assert.match(joined, /users_created_idx/);
  assert.doesNotMatch(readFileSync(new URL('../api/stats.js', import.meta.url), 'utf8'), /FEEDBACK_SCHEMA/);
  const healthSrc = readFileSync(new URL('../api/health.js', import.meta.url), 'utf8');
  assert.doesNotMatch(healthSrc, /_auth\.js|_db\.js|@neondatabase/);

  const modelsHandler = (await import('../api/models.js')).default;
  const mRes = await modelsHandler();
  assert.match(mRes.headers.get('cache-control'), /stale-while-revalidate=/);
});

test('frontend static assets, manifest hashes, vercel headers, cost prices, default depth, and offline guard', async () => {
  const m = buildManifest();
  assert.equal(typeof m.hashes, 'object');
  for (const f of m.files) assert.match(m.hashes[f], /^[0-9a-f]{16}$/, `hash for ${f}`);

  const html = readFileSync(new URL('../frontend/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /mermaid\.min\.js/);
  assert.doesNotMatch(html, /pdf\.min\.js/);
  assert.match(html, /<script defer src="https:\/\/cdn\.jsdelivr\.net\/npm\/bootstrap/);

  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const sources = vercel.headers.map((h) => h.source);
  assert.ok(sources.includes('/js/(.*)') && sources.includes('/css/(.*)') && sources.includes('/assets/(.*)'));

  assert.deepEqual(pricesForModel({ provider: 'deepseek' }), MODEL_PRICES['deepseek-chat']);
  assert.deepEqual(pricesForModel({ model: 'gpt-4o-mini' }), MODEL_PRICES['gpt-4o-mini']);
  assert.deepEqual(pricesForModel({ provider: 'deepseek', custom: { input: 1, output: 2 } }), { input: 1, output: 2 });
  assert.deepEqual(pricesForModel({ custom: DEFAULT_PRICES, provider: 'deepseek' }), MODEL_PRICES['deepseek-chat']);

  assert.equal(state.settings.depth, 'standard');

  const prevMode = state.settings.answerMode;
  state.settings.answerMode = 'offline';
  try {
    await assert.rejects(generateJson('ecg', {}), /Save credits \(offline\) mode/);
  } finally {
    state.settings.answerMode = prevMode;
  }
});
