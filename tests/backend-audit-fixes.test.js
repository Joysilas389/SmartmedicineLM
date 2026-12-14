import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readJsonBody } from '../api/_http.js';
import { normaliseAccess, DEFAULT_DAILY } from '../api/_limits.js';
import { createOpenAICompatibleProvider } from '../ai/providers/openai-compatible.js';
import { withChain } from '../ai/providers/index.js';
import { sanitizeMessages } from '../ai/teacher/controller.js';
import { buildSimRequest } from '../ai/tasks/tools.js';
import { buildContinuationBody, streamWithContinuation } from '../api/_continue.js';
import { streamToString, TRUNCATION_MARK } from '../ai/providers/base.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const enc = new TextEncoder();

test('readJsonBody rejects null, arrays, and JSON primitives with 400', async () => {
  for (const raw of ['null', '[]', '"str"', '123', 'true']) {
    const req = new Request('https://sm.test/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
    const res = await readJsonBody(req, 10_000);
    assert.equal(res.ok, false, `expected ${raw} to fail`);
    assert.equal(res.response.status, 400);
  }
});

test('normaliseAccess defaults empty/null dailyLimit to DEFAULT_DAILY while preserving explicit 0', () => {
  assert.equal(normaliseAccess({ dailyLimit: '' }).dailyLimit, DEFAULT_DAILY);
  assert.equal(normaliseAccess({ dailyLimit: null }).dailyLimit, DEFAULT_DAILY);
  assert.equal(normaliseAccess({ dailyLimit: 0 }).dailyLimit, 0);
  assert.equal(normaliseAccess({ dailyLimit: 50 }).dailyLimit, 50);
});

test('keyless localhost OpenAI-compatible provider is marked configured', () => {
  const local = createOpenAICompatibleProvider({ OPENAI_BASE_URL: 'http://localhost:11434/v1' });
  assert.equal(local.configured, true);
  const remote = createOpenAICompatibleProvider({ OPENAI_BASE_URL: 'https://api.openai.com/v1' });
  assert.equal(remote.configured, false);
});

test('withChain exposes hasVision and updates maxOutput/supportsWeb/servedBy on failover', async () => {
  const p1 = {
    id: 'anthropic',
    name: 'Claude',
    model: 'claude',
    supportsVision: true,
    supportsWeb: true,
    maxOutput: 16000,
    async stream() {
      throw new Error('503 overloaded');
    },
  };
  const p2 = {
    id: 'deepseek',
    name: 'DeepSeek',
    model: 'deepseek-chat',
    supportsVision: false,
    supportsWeb: false,
    maxOutput: 8000,
    async stream() {
      return new ReadableStream({
        start(c) {
          c.enqueue(enc.encode('ok'));
          c.close();
        },
      });
    },
  };
  const chain = withChain([p1, p2]);
  assert.equal(chain.hasVision, true);
  const s = await chain.stream({ messages: [{ role: 'user', content: 'hi' }], web: true });
  assert.equal(await streamToString(s), 'ok');
  assert.equal(chain.servedBy, 'deepseek');
  assert.equal(chain.maxOutput, 8000);
  assert.equal(chain.supportsWeb, false);
});

test('sanitizeMessages merges consecutive user turns after image stripping and buildSimRequest enforces alternation', () => {
  const clean = sanitizeMessages([
    { role: 'user', content: 'First', images: [{ mediaType: 'image/jpeg', data: 'AAAA' }] },
    { role: 'user', content: 'Second', images: [{ mediaType: 'image/jpeg', data: 'BBBB' }] },
  ]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].role, 'user');
  assert.match(clean[0].content, /First[\s\S]*Second/);
  assert.equal(clean[0].images?.length, 1);
  assert.equal(clean[0].images[0].data, 'BBBB');

  const onlyAssistant = sanitizeMessages([{ role: 'assistant', content: 'hello' }]);
  assert.equal(onlyAssistant.length, 0);

  const sim = buildSimRequest({
    turn: 'act',
    orders: 'CBC',
    history: [
      { role: 'assistant', content: '{"clock":0}' },
      { role: 'user', content: 'order 1' },
      { role: 'user', content: 'order 2' },
    ],
  });
  assert.equal(sim.messages.length, 2);
  for (let i = 1; i < sim.messages.length; i++) {
    assert.notEqual(sim.messages[i].role, sim.messages[i - 1].role);
  }
});

test('continuation clears explainBack and handles source-locked image refusal without throwing', async () => {
  const nextBody = buildContinuationBody(
    { messages: [{ role: 'user', content: 'My answer' }], controls: { explainBack: true, imageEval: true } },
    'Partial feedback',
    { mode: 'explainback', depth: 'standard' },
  );
  assert.equal(nextBody.controls.explainBack, false);
  assert.equal(nextBody.controls.imageEval, false);
  assert.equal(nextBody.controls.mode, 'continue');

  const out = streamWithContinuation({
    initialStream: new ReadableStream({
      start(c) {
        c.enqueue(enc.encode(`Partial image explanation${TRUNCATION_MARK}`));
        c.close();
      },
    }),
    provider: {
      id: 'fake',
      maxOutput: 8000,
      async stream() {
        throw new Error('should not be called when nextTeaching returns refusal');
      },
    },
    originalBody: {
      messages: [{ role: 'user', content: 'Explain', images: [{ mediaType: 'image/jpeg', data: 'AAAA' }] }],
      sources: [],
      controls: { knowledgeMode: 'library' },
    },
    teaching: { mode: 'image', depth: 'standard' },
  });
  const text = await streamToString(out);
  assert.equal(text, `Partial image explanation${TRUNCATION_MARK}`);
});

test('prototype-property dispatch guards and safe SQL/sync guards are present across API routes', async () => {
  const genHandler = (await import('../api/generate.js')).default;
  const protoRes = await genHandler(
    new Request('https://sm.test/api/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://sm.test' },
      body: JSON.stringify({ task: 'toString' }),
    }),
  );
  assert.equal(protoRes.status, 400);

  assert.match(read('api/feedback.js'), /Object\.hasOwn\(OWNER_ACTIONS/);
  assert.match(read('api/improvements.js'), /Object\.hasOwn\(IMPROVE_ACTIONS/);
  assert.match(read('api/stats.js'), /CASE WHEN \(data->>'createdAt'\) ~ '\^\\d\+\$'/);
  assert.match(read('api/sync.js'), /const dedup = new Map\(\)/);
  assert.match(read('ai/providers/anthropic.js'), /max_tokens:\s*Math\.min\(maxTokens,\s*maxOutput\)/);
});
