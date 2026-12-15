import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiProvider, GEMINI_DEFAULT_MODEL, _resetGeminiModelsCache } from '../ai/providers/gemini.js';
import { getProvider, providerOrder, resolveProvider, getFastProvider, SWITCHABLE } from '../ai/providers/index.js';

test('Gemini: OpenAI-compatible endpoint, reads images, model chosen by GEMINI_MODEL', async () => {
  const g = createGeminiProvider({ GEMINI_API_KEY: 'k' });
  assert.equal(g.id, 'gemini');
  assert.equal(g.model, GEMINI_DEFAULT_MODEL);
  assert.equal(g.supportsVision, true);
  assert.equal(g.configured, true);
  assert.equal(createGeminiProvider({ GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-x-pro' }).model, 'gemini-x-pro');
  assert.equal(createGeminiProvider({}).configured, false);

  const orig = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = { url, headers: init.headers, body: JSON.parse(init.body) };
    return new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n', { status: 200 });
  };
  try {
    const out = await g.generate({ system: 's', messages: [{ role: 'user', content: 'q' }] });
    assert.equal(out, 'Hi');
    assert.equal(sent.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.equal(sent.headers.authorization, 'Bearer k');
    assert.equal(sent.body.model, GEMINI_DEFAULT_MODEL);
  } finally {
    globalThis.fetch = orig;
  }
});

test('Gemini: listModels returns the chat model names the key can use, cached', async () => {
  _resetGeminiModelsCache();
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/openai/models');
    return Response.json({ data: [{ id: 'models/gemini-3.8-flash' }, { id: 'models/gemini-embedding-001' }, { id: 'models/gemini-3-pro' }, { id: 'models/imagen-4' }] });
  };
  try {
    const p = createGeminiProvider({ GEMINI_API_KEY: 'k' });
    assert.deepEqual(await p.listModels(), ['gemini-3-pro', 'gemini-3.8-flash']);
    await p.listModels();
    assert.equal(calls, 1);
    assert.equal(await createGeminiProvider({}).listModels(), null);
  } finally {
    globalThis.fetch = orig;
  }
});

test('Gemini is selectable, switchable, auto-picked and a backup', () => {
  assert.equal(getProvider({ MODEL_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', MODEL_FALLBACK: 'none' }).id, 'gemini');
  assert.equal(getProvider({ MODEL_PROVIDER: 'google', GEMINI_API_KEY: 'k', MODEL_FALLBACK: 'none' }).id, 'gemini');
  assert.equal(getProvider({ GEMINI_API_KEY: 'k' }).id, 'gemini', 'only key set: picked automatically');
  assert.ok(SWITCHABLE.some((p) => p.id === 'gemini' && p.key === 'GEMINI_API_KEY'));
  const env = { ANTHROPIC_API_KEY: 'a', GEMINI_API_KEY: 'g' };
  assert.deepEqual(providerOrder(env, { primary: 'gemini' }), ['gemini', 'anthropic']);
  assert.deepEqual(resolveProvider(env, 'chat', { primary: 'gemini' }).chain.map((x) => x.id), ['gemini', 'anthropic']);
  assert.equal(getFastProvider({ GEMINI_API_KEY: 'g', FAST_PROVIDER: 'gemini', FAST_MODEL: 'gemini-lite' }).model, 'gemini-lite');
});

test('Gemini: thinking level is sent and sets a longer wait for the first word', async () => {
  const low = createGeminiProvider({ GEMINI_API_KEY: 'k' });
  assert.equal(low.firstByteMs, 25000);
  assert.equal(createGeminiProvider({ GEMINI_API_KEY: 'k', GEMINI_THINKING: 'HIGH' }).firstByteMs, 60000);
  assert.equal(createGeminiProvider({ GEMINI_API_KEY: 'k', GEMINI_THINKING: 'nonsense' }).firstByteMs, 25000);
  const orig = globalThis.fetch;
  let body;
  globalThis.fetch = async (url, init) => {
    body = JSON.parse(init.body);
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', { status: 200 });
  };
  try {
    await createGeminiProvider({ GEMINI_API_KEY: 'k', GEMINI_THINKING: 'medium' }).generate({ system: 's', messages: [{ role: 'user', content: 'q' }] });
    assert.equal(body.reasoning_effort, 'medium');
  } finally {
    globalThis.fetch = orig;
  }
});

test('A thinking provider in a chain is given its own first-word wait instead of 10 s', async () => {
  const { withChain } = await import('../ai/providers/index.js');
  const slow = {
    id: 'gemini', name: 'Gemini', model: 'g', configured: true, supportsVision: true, firstByteMs: 2000,
    stream: async () => new ReadableStream({ start(c) { setTimeout(() => { c.enqueue(new TextEncoder().encode('late')); c.close(); }, 300); } }),
  };
  const other = { id: 'anthropic', name: 'Claude', model: 'c', configured: true, supportsVision: true, stream: async () => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('backup')); c.close(); } }) };
  const chain = withChain([slow, other], { onResult: () => {} });
  assert.equal(await chain.generate({ messages: [{ role: 'user', content: 'q' }] }), 'late');
  assert.equal(chain.servedBy, 'gemini');
});
