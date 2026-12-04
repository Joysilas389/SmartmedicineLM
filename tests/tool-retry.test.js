import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonObject } from '../frontend/js/ai-tasks.js';
import { TOOL_TASKS } from '../ai/tasks/tools.js';

const sse = (events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const text = (t) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } });
const stop = (r) => ({ type: 'message_delta', delta: { stop_reason: r } });

async function generate(responses) {
  process.env.ANTHROPIC_API_KEY = 'test-key';
  process.env.REQUIRE_LOGIN = 'false';
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_u, init) => {
    sent.push(JSON.parse(init.body));
    return sse(responses[Math.min(sent.length - 1, responses.length - 1)]);
  };
  try {
    const { default: handler } = await import('../api/generate.js');
    const res = await handler(new Request('https://x/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ task: 'ecg', focus: 'Atrial fibrillation identification on ECG' }) }));
    return { status: res.status, raw: await res.text(), sent };
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.REQUIRE_LOGIN;
  }
}

test('a cut-off case is retried with double the room before the learner sees it', async () => {
  const { status, raw, sent } = await generate([
    [text('{"rhythm":"atrial fibrillation","explan'), stop('max_tokens')],
    [text('{"rhythm":"atrial fibrillation","answer":"AF"}'), stop('end_turn')],
  ]);
  assert.equal(status, 200);
  assert.equal(sent.length, 2, 'retried once');
  assert.equal(sent[1].max_tokens, sent[0].max_tokens * 2, 'with double the room');
  assert.deepEqual(parseJsonObject(raw), { rhythm: 'atrial fibrillation', answer: 'AF' });
  assert.doesNotMatch(raw, /SM:TRUNCATED/);
});

test('an answer that fits is not retried', async () => {
  const { raw, sent } = await generate([[text('{"answer":"AF"}'), stop('end_turn')]]);
  assert.equal(sent.length, 1);
  assert.deepEqual(parseJsonObject(raw), { answer: 'AF' });
});

test('tool budgets leave generous room (a ceiling, not a charge)', () => {
  assert.ok(TOOL_TASKS.ecg({ focus: 'AF' }).maxTokens >= 4000);
  assert.ok(TOOL_TASKS.physio({}).maxTokens >= 3500);
  assert.ok(TOOL_TASKS.calc({ title: 'Anion gap', inputs: [{ key: 'na', label: 'Na' }] }).maxTokens >= 2500 || TOOL_TASKS.calc({ title: 'Anion gap', inputs: [{ key: 'na', label: 'Na' }] }).error);
});
