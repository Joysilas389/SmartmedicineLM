import { test } from 'node:test';
import assert from 'node:assert/strict';
import { providerOrder, withChain, resolveProvider, getProvider } from '../ai/providers/index.js';
import { downFrom } from '../api/_ai.js';
import { createDeepSeekProvider } from '../ai/providers/deepseek.js';

const env = { ANTHROPIC_API_KEY: 'a', DEEPSEEK_API_KEY: 'd', OPENAI_API_KEY: 'o' };
const text = (s) => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(s)); c.close(); } });
const fake = (id, fail, vision = true) => ({ id, name: id, model: `${id}-m`, configured: true, supportsVision: vision, stream: async () => { if (fail) throw Object.assign(new Error(fail), { status: 402 }); return text(`from ${id}`); } });
const read = async (s) => new Response(s).text();

test('the owner\'s choice goes first, every other configured provider follows as a backup', () => {
  assert.deepEqual(providerOrder(env, { primary: 'deepseek' }), ['deepseek', 'anthropic', 'openai']);
  assert.deepEqual(providerOrder(env, { primary: 'openai', order: ['deepseek'] }), ['openai', 'deepseek', 'anthropic']);
  assert.deepEqual(providerOrder({ DEEPSEEK_API_KEY: 'd' }, { primary: 'anthropic' }), ['deepseek'], 'a provider without a key is never tried');
  assert.deepEqual(providerOrder(env, { primary: 'deepseek', down: new Set(['deepseek']) }), ['anthropic', 'openai', 'deepseek'], 'out of credit: moved to the back');
});

test('when one runs out, the next answers and the owner is told', async () => {
  const log = [];
  const chain = withChain([fake('deepseek', 'Insufficient Balance'), fake('anthropic')], { onResult: (id, ok, err) => log.push([id, ok, err?.message]) });
  assert.equal(await read(await chain.stream({ messages: [{ role: 'user', content: 'hi' }] })), 'from anthropic');
  assert.equal(chain.servedBy, 'anthropic');
  assert.deepEqual(log, [['deepseek', false, 'Insufficient Balance'], ['anthropic', true, undefined]]);
  // an image question skips a text-only model
  const vis = withChain([fake('deepseek', null, false), fake('openai')]);
  assert.equal(await read(await vis.stream({ messages: [{ role: 'user', content: 'x', images: [{ mediaType: 'image/png', data: '' }] }] })), 'from openai');
  await assert.rejects(withChain([fake('a', 'down'), fake('b', 'down')], { onResult() {} }).stream({ messages: [] }), /down/);
});

test('resolveProvider follows the owner\'s choice; without one, the environment decides as before', () => {
  const p = resolveProvider(env, 'chat', { primary: 'deepseek' });
  assert.deepEqual(p.chain.map((x) => x.id), ['deepseek', 'anthropic', 'openai-compatible']);
  assert.equal(resolveProvider(env, 'chat', null).id, getProvider(env, 'chat').id);
  assert.equal(resolveProvider({ ...env, CHAT_PROVIDER: 'openai' }, 'chat', { primary: 'deepseek' }).id, 'openai-compatible', 'a per-task override in Vercel still wins');
});

test('DeepSeek: text only, capped at its own output limit, OpenAI-style API', async () => {
  const d = createDeepSeekProvider({ DEEPSEEK_API_KEY: 'k' });
  assert.equal(d.id, 'deepseek');
  assert.equal(d.supportsVision, false);
  assert.equal(d.model, 'deepseek-chat');
  let sent;
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => ((sent = { url, body: JSON.parse(init.body) }), new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }));
  try {
    assert.equal(await read(await d.stream({ system: 's', messages: [{ role: 'user', content: 'q' }], maxTokens: 32000 })), 'ok');
  } finally {
    globalThis.fetch = orig;
  }
  assert.equal(sent.url, 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(sent.body.max_tokens, 8000);
});

test('health: skip a provider that is out of credit (30 min) or just failed (5 min)', () => {
  const now = 1e12;
  const rows = [
    { provider: 'deepseek', last_error_at: now - 10 * 60e3, last_ok: now - 60 * 60e3, credit_out: true },
    { provider: 'openai', last_error_at: now - 10 * 60e3, last_ok: 0, credit_out: false },
    { provider: 'anthropic', last_error_at: now - 60e3, last_ok: now - 30e3, credit_out: false },
  ];
  assert.deepEqual([...downFrom(rows, now)], ['deepseek'], 'failed long enough ago or recovered since: back in rotation');
});

test('Illustrated notes are drawn by Claude unless the owner turns that off', async () => {
  const { choiceFor } = await import('../api/_ai.js');
  const env = { ANTHROPIC_API_KEY: 'a', DEEPSEEK_API_KEY: 'd' };
  const ds = { primary: 'deepseek', order: [] };
  assert.deepEqual(choiceFor(ds, env, { drawing: true }), { primary: 'anthropic', order: ['deepseek'] });
  assert.equal(choiceFor(ds, env, { drawing: false }), ds, 'text answers stay on DeepSeek');
  assert.equal(choiceFor({ ...ds, drawWithClaude: false }, env, { drawing: true }).primary, 'deepseek', 'owner switched it off');
  assert.equal(choiceFor(ds, { DEEPSEEK_API_KEY: 'd' }, { drawing: true }).primary, 'deepseek', 'no Claude key: unchanged');
});
