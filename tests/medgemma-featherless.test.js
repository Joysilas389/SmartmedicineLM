import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMedGemmaProvider } from '../ai/providers/medgemma.js';
import { providerById, providerOrder, SWITCHABLE } from '../ai/providers/index.js';

function capture() {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    const sse = 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n';
    return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  return sent;
}

test('MedGemma: text goes to 27B, images to 4B, instructions folded into the first user turn', async () => {
  const sent = capture();
  const p = createMedGemmaProvider({ FEATHERLESS_API_KEY: 'k' });
  assert.equal(p.configured, true);
  assert.equal(await p.generate({ system: 'SYS', messages: [{ role: 'user', content: 'Hi' }] }), 'ok');
  assert.equal(sent[0].url, 'https://api.featherless.ai/v1/chat/completions');
  assert.equal(sent[0].body.model, 'google/medgemma-27b-text-it');
  assert.equal(sent[0].body.messages.length, 1);
  assert.match(sent[0].body.messages[0].content, /^SYS[\s\S]*Hi$/);
  await p.generate({ system: 'SYS', messages: [{ role: 'user', content: 'What is this?', images: [{ mediaType: 'image/png', data: 'AAAA' }] }] });
  assert.equal(sent[1].body.model, 'google/medgemma-4b-it');
  const parts = sent[1].body.messages[0].content;
  assert.equal(parts[0].type, 'image_url');
  assert.match(parts.at(-1).text, /^SYS/);
  await p.generate({ system: 'SYS', messages: [{ role: 'assistant', content: '{}' }, { role: 'user', content: 'go' }] });
  assert.deepEqual(sent[2].body.messages.map((m) => m.role), ['user', 'assistant', 'user'], 'conversation still starts with the learner');
});

test('MedGemma joins the owner switch only when its key is set', () => {
  assert.ok(SWITCHABLE.some((s) => s.id === 'medgemma'));
  assert.equal(providerById('medgemma', { FEATHERLESS_API_KEY: 'k' }).id, 'medgemma');
  assert.deepEqual(providerOrder({ ANTHROPIC_API_KEY: 'a', FEATHERLESS_API_KEY: 'k' }, { primary: 'medgemma' }), ['medgemma', 'anthropic']);
  assert.deepEqual(providerOrder({ ANTHROPIC_API_KEY: 'a' }, { primary: 'medgemma' }), ['anthropic']);
});
