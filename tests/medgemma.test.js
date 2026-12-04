import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHuggingFaceProvider, createThoughtFilter, endpointBase, shrinkForContext } from '../ai/providers/huggingface.js';
import { getProvider } from '../ai/providers/index.js';
import { streamToString } from '../ai/providers/base.js';

function sse(events) {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    },
  });
}
const deltas = (...parts) => sse([...parts.map((p) => ({ choices: [{ delta: { content: p } }] })), { choices: [{ delta: {}, finish_reason: 'stop' }] }]);

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, headers: init.headers });
    return handler(body, calls.length, url);
  };
  return calls;
}

const ENV = { HF_TOKEN: 'hf_test', HF_ENDPOINT_URL: 'https://abc.us-east-1.aws.endpoints.huggingface.cloud/' };
const ask = (p) => p.stream({ system: 'teach', messages: [{ role: 'user', content: 'Which drug?' }], maxTokens: 8000 });

test('endpoint URL is normalised to its /v1 base', () => {
  assert.equal(endpointBase('https://x.endpoints.huggingface.cloud/'), 'https://x.endpoints.huggingface.cloud/v1');
  assert.equal(endpointBase('https://x.endpoints.huggingface.cloud/v1/chat/completions'), 'https://x.endpoints.huggingface.cloud/v1');
  assert.equal(endpointBase(''), 'https://router.huggingface.co/v1');
});

test('silent reasoning is removed, even when its markers are split across chunks', () => {
  const f = createThoughtFilter();
  const out = ['<unu', 'sed94>thought\nThe patient has', ' iron def<unused9', '5>  Iron deficiency anaemia', ' is most likely.'].map((p) => f.push(p)).join('') + f.end();
  assert.equal(out, 'Iron deficiency anaemia is most likely.');
  const plain = createThoughtFilter();
  assert.equal(plain.push('No markers <here>.') + plain.end(), 'No markers <here>.');
});

test('MedGemma streams through the dedicated endpoint with the token, capped output and no thoughts', async () => {
  const calls = mockFetch(() => new Response(deltas('<unused94>thought\nhmm<unused95>', 'Answer: B'), { status: 200 }));
  const p = createHuggingFaceProvider({ ...ENV, HF_MAX_TOKENS: '4096', HF_THINKING: 'true' });
  assert.equal(p.model, 'google/medgemma-27b-text-it');
  assert.equal(p.supportsVision, false);
  assert.equal(await streamToString(await ask(p)), 'Answer: B');
  assert.equal(calls[0].url, 'https://abc.us-east-1.aws.endpoints.huggingface.cloud/v1/chat/completions');
  assert.equal(calls[0].headers.authorization, 'Bearer hf_test');
  assert.equal(calls[0].body.max_tokens, 4096);
  assert.match(calls[0].body.messages[0].content, /^SYSTEM INSTRUCTION: think silently/);
});

test('context overflow is retried with a smaller output budget', async () => {
  const calls = mockFetch((body) =>
    body.max_tokens > 3176
      ? new Response(JSON.stringify({ error: 'Input validation error: `inputs` tokens + `max_new_tokens` must be <= 8192. Given: 5000 `inputs` tokens and 4096 `max_new_tokens`' }), { status: 422 })
      : new Response(deltas('ok'), { status: 200 }),
  );
  const p = createHuggingFaceProvider(ENV);
  assert.equal(await streamToString(await ask(p)), 'ok');
  assert.equal(calls[1].body.max_tokens, 8192 - 5000 - 16);
  assert.equal(shrinkForContext("maximum context length is 8192 tokens. However, you requested 11000 tokens (7000 in the messages, 4000 in the completion)", 4000), 1176);
});

test('a sleeping endpoint gives a clear "waking up" error', async () => {
  mockFetch(() => new Response('Service Unavailable', { status: 503 }));
  await assert.rejects(ask(createHuggingFaceProvider(ENV)), (e) => e.code === 'WARMING' && /waking up/.test(e.message));
});

test('MedGemma without an endpoint explains that serverless does not serve it', async () => {
  mockFetch(() => new Response('Not Found', { status: 404 }));
  await assert.rejects(ask(createHuggingFaceProvider({ HF_TOKEN: 'hf_test' })), /HF_ENDPOINT_URL/);
});

test('provider selection: medgemma by name, per-task overrides, and the auto fallback', async () => {
  const env = { ...ENV, ANTHROPIC_API_KEY: 'sk', MODEL_PROVIDER: 'medgemma', QUESTIONS_PROVIDER: 'anthropic' };
  const chat = getProvider(env, 'chat');
  assert.equal(chat.id, 'huggingface');
  assert.equal(chat.fallback.id, 'anthropic');
  assert.equal(getProvider(env, 'questions').id, 'anthropic');
  assert.equal(getProvider({ ...env, MODEL_FALLBACK: 'none' }, 'chat').fallback, undefined);
  assert.equal(getProvider({ HF_TOKEN: 'hf', HF_ENDPOINT_URL: 'https://e' }).id, 'huggingface', 'auto-picked when it is the only one configured');
  assert.equal(getProvider({ ANTHROPIC_API_KEY: 'sk' }).id, 'anthropic', 'existing setups are unchanged');

  // MedGemma asleep -> Claude answers, and the route can report who answered.
  mockFetch((body, n, url) =>
    url.includes('endpoints.huggingface.cloud')
      ? new Response('Service Unavailable', { status: 503 })
      : new Response(sse([{ type: 'content_block_delta', delta: { type: 'text_delta', text: 'from claude' } }]), { status: 200 }),
  );
  assert.equal(await streamToString(await ask(chat)), 'from claude');
  assert.equal(chat.servedBy, 'anthropic');
});
