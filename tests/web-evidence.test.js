import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distinctiveCoverage, isRelevant } from '../frontend/js/retrieval-pure.js';
import { wantsWeb, webInstructions, domainsFrom, REPUTABLE_DOMAINS } from '../ai/teacher/web.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { createAnthropicProvider, _resetWeb } from '../ai/providers/anthropic.js';

/* ---- relevance gate: off-topic library passages are not "sources" ---- */
test('a passage that only shares common words with the question is not relevant', () => {
  // df: common clinical words appear in most chunks; the distinctive ones in few
  const df = { patient: 90, year: 80, old: 80, present: 70, mucormycosis: 1, diabetic: 6, ketoacidosis: 3, sinus: 4 };
  const terms = ['year', 'old', 'diabetic', 'patient', 'present', 'mucormycosis', 'sinus'];
  const offTopic = new Set(['year', 'old', 'patient', 'present']);
  const onTopic = new Set(['mucormycosis', 'sinus', 'diabetic', 'patient']);
  const covOff = distinctiveCoverage(terms, (t) => offTopic.has(t), (t) => df[t] || 0, 100);
  const covOn = distinctiveCoverage(terms, (t) => onTopic.has(t), (t) => df[t] || 0, 100);
  assert.ok(covOff < 0.3, `off-topic coverage ${covOff}`);
  assert.ok(covOn > 0.6, `on-topic coverage ${covOn}`);
  assert.equal(isRelevant({ coverage: covOff }), false);
  assert.equal(isRelevant({ coverage: covOn }), true);
  assert.equal(isRelevant({ semantic: 0.62, coverage: 0.1 }), true, 'a strong semantic match that shares a key term still counts');
  assert.equal(isRelevant({ semantic: 0.62 }), false, 'a semantic match sharing none of the key terms (e.g. "DKA" vs an iron guideline) does not');
  assert.equal(isRelevant({ semantic: 0.75 }), true, 'a near-paraphrase still counts on its own');
  assert.equal(distinctiveCoverage([], () => true, () => 0, 10), 0);
});

/* ---- when to search ---- */
test('web search happens only when it should', () => {
  const S = [{ tag: 'S1' }];
  assert.equal(wantsWeb({}, 'hybrid', []), true, 'default: library has nothing');
  assert.equal(wantsWeb({}, 'hybrid', S), false, 'default: library answered');
  assert.equal(wantsWeb({ webMode: 'always' }, 'hybrid', S), true, 'merge web with library');
  assert.equal(wantsWeb({ webMode: 'off' }, 'hybrid', []), false);
  assert.equal(wantsWeb({ webMode: 'always' }, 'library', []), false, 'source-locked stays locked');
  assert.equal(wantsWeb({}, 'general', []), true);
  assert.equal(wantsWeb({ webMode: 'always' }, 'hybrid', [], 'continue'), false, 'continuations never search');
  assert.equal(wantsWeb({ webMode: 'nonsense' }, 'hybrid', S), false, 'unknown value → fallback');
});

test('the request carries web instructions that fit the situation', () => {
  const none = buildTeachingRequest({ messages: [{ role: 'user', content: 'What causes mucormycosis?' }], controls: {} });
  assert.equal(none.web, true);
  assert.match(none.webInstructions, /Do NOT claim that the learner's library lacks/i);
  assert.match(none.system, /WEB EVIDENCE/);
  assert.doesNotMatch(none.system, /Answer from general medical knowledge/);
  const merged = buildTeachingRequest({ messages: [{ role: 'user', content: 'x' }], controls: { webMode: 'always' }, sources: [{ tag: 'S1', docName: 'First Aid', text: 't' }] });
  assert.equal(merged.web, true);
  assert.match(merged.webInstructions, /primary source/);
  assert.match(merged.webInstructions, /do not write \[W#\]/i);
  const off = buildTeachingRequest({ messages: [{ role: 'user', content: 'x' }], controls: { webMode: 'off' } });
  assert.equal(off.web, false);
  assert.equal(off.webInstructions, '');
});

test('reputable domain list and override', () => {
  assert.ok(REPUTABLE_DOMAINS.includes('ncbi.nlm.nih.gov') && REPUTABLE_DOMAINS.includes('who.int'));
  assert.deepEqual(domainsFrom({ WEB_SEARCH_DOMAINS: 'https://uptodate.com/, nice.org.uk, not a domain' }), ['uptodate.com', 'nice.org.uk']);
  assert.equal(domainsFrom({}), REPUTABLE_DOMAINS);
});

/* ---- provider: tool sent, citations numbered, list appended ---- */
const sse = (events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
async function run(events, { web = true, fetchImpl } = {}) {
  const realFetch = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = fetchImpl || (async (_u, init) => (bodies.push(JSON.parse(init.body)), sse(events)));
  try {
    const p = createAnthropicProvider({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_MODEL: 'claude-test' });
    const s = await p.stream({ system: 's', messages: [{ role: 'user', content: 'hi' }], maxTokens: 100, web });
    return { text: await new Response(s).text(), bodies };
  } finally {
    globalThis.fetch = realFetch;
  }
}

const cite = (url, title) => ({ type: 'web_search_result_location', url, title, cited_text: '…' });

test('web citations become numbered [W#] markers and a websources block', async () => {
  _resetWeb();
  const { text, bodies } = await run([
    { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', name: 'web_search' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'web_search_tool_result', content: [] } },
    { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: 'Not in your library. ' } },
    { type: 'content_block_stop', index: 2 },
    { type: 'content_block_start', index: 3, content_block: { type: 'text', text: '', citations: [] } },
    { type: 'content_block_delta', index: 3, delta: { type: 'citations_delta', citation: cite('https://www.ncbi.nlm.nih.gov/books/NBK544364/', 'Mucormycosis - StatPearls') } },
    { type: 'content_block_delta', index: 3, delta: { type: 'text_delta', text: 'Rhizopus thrives in ketoacidosis.' } },
    { type: 'content_block_stop', index: 3 },
    { type: 'content_block_start', index: 4, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 4, delta: { type: 'citations_delta', citation: cite('https://www.cdc.gov/fungal/mucor', 'CDC') } },
    { type: 'content_block_delta', index: 4, delta: { type: 'citations_delta', citation: cite('https://www.ncbi.nlm.nih.gov/books/NBK544364/', 'Mucormycosis - StatPearls') } },
    { type: 'content_block_delta', index: 4, delta: { type: 'text_delta', text: ' Treat with amphotericin B and debridement.' } },
    { type: 'content_block_stop', index: 4 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
    { type: 'message_stop' },
  ]);
  assert.equal(bodies[0].tools[0].type, 'web_search_20250305');
  assert.ok(bodies[0].tools[0].allowed_domains.includes('cdc.gov'));
  assert.match(text, /ketoacidosis\. \[W1\]/);
  assert.match(text, /debridement\. \[W2, W1\]/);
  const block = text.match(/```websources\n(.+)\n```$/);
  assert.ok(block, text);
  const list = JSON.parse(block[1]);
  assert.deepEqual(list.map((x) => x.n), [1, 2]);
  assert.equal(list[1].url, 'https://www.cdc.gov/fungal/mucor');
  assert.equal((text.match(/```websources/g) || []).length, 1, 'list sent once');
});

test('no web: no tool in the request and no websources block', async () => {
  _resetWeb();
  const { text, bodies } = await run([{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Plain.' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }], { web: false });
  assert.equal(bodies[0].tools, undefined);
  assert.equal(text, 'Plain.');
});

test('cut off mid-answer: the list comes before the truncation mark so Continue still works', async () => {
  _resetWeb();
  const { text } = await run([
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'citations_delta', citation: cite('https://www.who.int/x', 'WHO') } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Partial' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'max_tokens' } },
  ]);
  assert.match(text, /Partial \[W1\]\n\n```websources\n.+\n```\n\n\[\[SM:TRUNCATED\]\]$/);
});

test('web search disabled on the account: answer without it and stop asking', async () => {
  _resetWeb();
  const calls = [];
  const fetchImpl = async (_u, init) => {
    const b = JSON.parse(init.body);
    calls.push(Boolean(b.tools));
    if (b.tools) return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'web search is not enabled for this organization' } }), { status: 400 });
    return sse([{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'From knowledge.' } }]);
  };
  const first = await run([], { fetchImpl });
  assert.equal(first.text, 'From knowledge.');
  await run([], { fetchImpl });
  assert.deepEqual(calls, [true, false, false], 'second request skips the tool');
  _resetWeb();
});

test('fallback without web tool never sends web_search instructions in system prompt', async () => {
  _resetWeb();
  const seenBodies = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    seenBodies.push(body);
    if (body.tools?.length) {
      return new Response(JSON.stringify({ error: { message: 'web_search tool not enabled' } }), { status: 400 });
    }
    const payload = [
      'event: content_block_delta\ndata: ' + JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Clean answer.' } }),
      'event: message_stop\ndata: {"type":"message_stop"}',
    ].join('\n\n') + '\n\n';
    return new Response(payload, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const p = createAnthropicProvider({ ANTHROPIC_API_KEY: 'test-key' });
    const stream = await p.stream({
      system: 'Base system.',
      systemStatic: 'Base static.',
      systemDynamic: 'Base dynamic.',
      web: true,
      webInstructions: webInstructions(false),
      messages: [{ role: 'user', content: 'Hi' }],
    });
    const out = await new Response(stream).text();
    assert.equal(out, 'Clean answer.');
    assert.equal(seenBodies.length, 2);
    assert.match(JSON.stringify(seenBodies[0].system), /You MUST run web_search/);
    assert.doesNotMatch(JSON.stringify(seenBodies[1].system), /web_search/);
  } finally {
    globalThis.fetch = origFetch;
    _resetWeb();
  }
});

