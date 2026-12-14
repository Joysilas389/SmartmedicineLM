import test from 'node:test';
import assert from 'node:assert/strict';
import {
  streamWithContinuation,
  continuationDelta,
  canServerContinue,
  hasUnclosedFence,
  applyProviderCap,
} from '../api/_continue.js';
import { streamToString, TRUNCATION_MARK, EMPTY_MARK, REFUSAL_MARK } from '../ai/providers/base.js';

const enc = new TextEncoder();

function streamOf(chunks) {
  const list = Array.isArray(chunks) ? chunks : [chunks];
  return new ReadableStream({
    start(controller) {
      for (const c of list) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

function fakeProvider(responses, { maxOutput = 16000, onCall = null } = {}) {
  let calls = 0;
  return {
    id: 'fake',
    model: 'fake-model',
    maxOutput,
    get callCount() {
      return calls;
    },
    async stream(args) {
      const idx = calls++;
      onCall?.(args, idx);
      const next = responses[idx];
      if (typeof next === 'function') return next(args, idx);
      if (next instanceof Error) throw next;
      return streamOf(next ?? '');
    },
  };
}

test('canServerContinue respects mode allowlist and controls.autoContinue opt-out', () => {
  assert.equal(canServerContinue('standard', {}), true);
  assert.equal(canServerContinue('booklet', {}), true);
  assert.equal(canServerContinue('learn', {}), true);
  assert.equal(canServerContinue('concise', {}), false);
  assert.equal(canServerContinue('recall', {}), false);
  assert.equal(canServerContinue('image_quiz', {}), false);
  assert.equal(canServerContinue('standard', { autoContinue: false }), false);
});

test('continuationDelta drops repeated prose overlap and inserts block breaks cleanly', () => {
  const emitted = 'The proximal tubule reabsorbs filtered glucose via SGLT2';
  const overlap = 'filtered glucose via SGLT2 cotransporters on the apical membrane.';
  assert.equal(continuationDelta(emitted, overlap), ' cotransporters on the apical membrane.');

  const heading = continuationDelta('First section complete.', '## Second Section\nDetails here.');
  assert.equal(heading, '\n\n## Second Section\nDetails here.');

  const list = continuationDelta('Key causes:', '- Hypovolemia\n- Sepsis');
  assert.equal(list, '\n- Hypovolemia\n- Sepsis');

  const afterWeb = 'The loop of Henle concentrates urine via countercurrent multiplication\n\n```websources\n[{"n":1,"title":"StatPearls","url":"https://example.com"}]\n```';
  const cont = 'via countercurrent multiplication in the renal medulla.';
  assert.equal(continuationDelta(afterWeb, cont), ' in the renal medulla.');
});

test('applyProviderCap clamps requestedMax and emits OUTPUT CEILING note only when lower', () => {
  const clamped = applyProviderCap(9000, 4096);
  assert.equal(clamped.effectiveMax, 4096);
  assert.match(clamped.capNote, /OUTPUT CEILING \(HARD LIMIT\)/);

  const unclamped = applyProviderCap(4500, 16000);
  assert.equal(unclamped.effectiveMax, 4500);
  assert.equal(unclamped.capNote, '');
});

test('streamWithContinuation seamlessly stitches a truncated stream and strips overlap', async () => {
  const calls = [];
  const provider = fakeProvider(
    ['reabsorbs glucose via SGLT2 cotransporters in the proximal convoluted tubule.'],
    { onCall: (args) => calls.push(args) },
  );
  const initial = streamOf([
    'In the nephron, the proximal tubule ',
    'reabsorbs glucose via SGLT2',
    '\n\n[[SM:TRUN',
    'CATED]]',
  ]);
  const out = streamWithContinuation({
    initialStream: initial,
    provider,
    originalBody: { messages: [{ role: 'user', content: 'Explain renal glucose handling' }], controls: { mode: 'standard' } },
    teaching: { mode: 'standard', depth: 'standard' },
  });

  const text = await streamToString(out);
  assert.equal(text, 'In the nephron, the proximal tubule reabsorbs glucose via SGLT2 cotransporters in the proximal convoluted tubule.');
  assert.ok(!text.includes('[[SM:TRUNCATED]]'));
  assert.equal(provider.callCount, 1);
  assert.equal(calls[0].web, false);
  assert.equal(calls[0].meta.mode, 'continue');
  assert.equal(calls[0].messages.at(-1).content, 'Continue');
});

test('streamWithContinuation detects silent mid-sentence cutoffs without TRUNCATION_MARK', async () => {
  const part1 =
    'Heart failure with reduced ejection fraction activates the renin-angiotensin-aldosterone system. ' +
    'Decreased renal perfusion stimulates juxtaglomerular cells to release renin, which converts angiotensinogen to angiotensin I. ' +
    'ACE in the pulmonary endothelium then converts angiotensin I to angiotensin II, which leads to';
  const provider = fakeProvider([' which leads to efferent arteriolar vasoconstriction and aldosterone release.']);
  const out = streamWithContinuation({
    initialStream: streamOf(part1),
    provider,
    originalBody: { messages: [{ role: 'user', content: 'Explain RAAS in HFrEF' }], controls: { mode: 'standard' } },
    teaching: { mode: 'standard', depth: 'standard' },
  });

  const text = await streamToString(out);
  assert.equal(provider.callCount, 1);
  assert.ok(text.endsWith('efferent arteriolar vasoconstriction and aldosterone release.'));
  assert.ok(!text.includes('which leads to which leads to'));
});

test('streamWithContinuation does not continue a complete non-truncated reply', async () => {
  const provider = fakeProvider(['should never be called']);
  const out = streamWithContinuation({
    initialStream: streamOf('Preload is the end-diastolic ventricular wall stretch determined by venous return.'),
    provider,
    originalBody: { messages: [{ role: 'user', content: 'What is preload?' }], controls: { mode: 'standard' } },
    teaching: { mode: 'standard', depth: 'standard' },
  });

  const text = await streamToString(out);
  assert.equal(text, 'Preload is the end-diastolic ventricular wall stretch determined by venous return.');
  assert.equal(provider.callCount, 0);
});

test('streamWithContinuation caps continuation rounds and emits TRUNCATION_MARK if still cut off', async () => {
  const provider = fakeProvider([
    ` second part of the explanation${TRUNCATION_MARK}`,
    ` third part of the explanation${TRUNCATION_MARK}`,
    'fourth part should not run',
  ]);
  const out = streamWithContinuation({
    initialStream: streamOf(`First part of the explanation${TRUNCATION_MARK}`),
    provider,
    originalBody: { messages: [{ role: 'user', content: 'Explain everything' }], controls: { mode: 'learn' } },
    teaching: { mode: 'learn', depth: 'comprehensive' },
    maxRounds: 2,
  });

  const text = await streamToString(out);
  assert.equal(provider.callCount, 2);
  assert.ok(text.includes('First part of the explanation'));
  assert.ok(text.includes('second part of the explanation'));
  assert.ok(text.includes('third part of the explanation'));
  assert.ok(!text.includes('fourth part'));
  assert.ok(text.endsWith(TRUNCATION_MARK));
});

test('streamWithContinuation respects elapsed time budget', async () => {
  let clock = 0;
  const provider = fakeProvider(['never called']);
  const out = streamWithContinuation({
    initialStream: streamOf(`Cut off early${TRUNCATION_MARK}`),
    provider,
    originalBody: { messages: [{ role: 'user', content: 'Explain' }], controls: {} },
    teaching: { mode: 'standard', depth: 'standard' },
    maxElapsedMs: 1000,
    now: () => {
      const t = clock;
      clock += 2000;
      return t;
    },
  });

  const text = await streamToString(out);
  assert.equal(provider.callCount, 0);
  assert.ok(text.endsWith(TRUNCATION_MARK));
});

test('streamWithContinuation defers unclosed fenced blocks to client rewind', async () => {
  const partialSvg = 'Here is the diagram:\n\n```svg\n<svg viewBox="0 0 800 400"><rect x="10" y="10"';
  assert.equal(hasUnclosedFence(partialSvg), true);
  const provider = fakeProvider(['should not blindly append inside open fence']);
  const out = streamWithContinuation({
    initialStream: streamOf(`${partialSvg}${TRUNCATION_MARK}`),
    provider,
    originalBody: { messages: [{ role: 'user', content: 'Draw nephron' }], controls: {} },
    teaching: { mode: 'standard', depth: 'standard' },
  });

  const text = await streamToString(out);
  assert.equal(provider.callCount, 0);
  assert.ok(text.endsWith(TRUNCATION_MARK));
});

test('streamWithContinuation forwards EMPTY_MARK and REFUSAL_MARK without continuing', async () => {
  const p1 = fakeProvider(['nope']);
  const emptyText = await streamToString(
    streamWithContinuation({
      initialStream: streamOf(EMPTY_MARK),
      provider: p1,
      originalBody: { messages: [{ role: 'user', content: 'Hi' }], controls: {} },
      teaching: { mode: 'standard', depth: 'standard' },
    }),
  );
  assert.equal(emptyText, EMPTY_MARK);
  assert.equal(p1.callCount, 0);

  const p2 = fakeProvider(['nope']);
  const refusalText = await streamToString(
    streamWithContinuation({
      initialStream: streamOf(REFUSAL_MARK),
      provider: p2,
      originalBody: { messages: [{ role: 'user', content: 'Hi' }], controls: {} },
      teaching: { mode: 'standard', depth: 'standard' },
    }),
  );
  assert.equal(refusalText, REFUSAL_MARK);
  assert.equal(p2.callCount, 0);
});

test('streamWithContinuation honors abort signal and stream cancel()', async () => {
  const ac = new AbortController();
  let canceled = false;
  let cleaned = false;
  const provider = fakeProvider(['should not run']);

  const initial = new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode('Partial chunk before stop '));
      ac.abort();
      controller.enqueue(enc.encode(`more${TRUNCATION_MARK}`));
      controller.close();
    },
  });

  const out = streamWithContinuation({
    initialStream: initial,
    provider,
    originalBody: { messages: [{ role: 'user', content: 'Explain' }], controls: {} },
    teaching: { mode: 'standard', depth: 'standard' },
    signal: ac.signal,
    onCleanup: () => { cleaned = true; },
    onCancel: () => { canceled = true; },
  });

  await streamToString(out);
  assert.equal(provider.callCount, 0);
  assert.equal(cleaned, true);
  assert.equal(canceled, false);

  // Now test explicit consumer reader.cancel()
  let cancelCalled = false;
  const hanging = new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode('x'.repeat(80)));
    },
  });
  const out2 = streamWithContinuation({
    initialStream: hanging,
    provider: fakeProvider(['never']),
    originalBody: { messages: [{ role: 'user', content: 'Explain' }], controls: {} },
    teaching: { mode: 'standard', depth: 'standard' },
    onCancel: () => { cancelCalled = true; },
  });
  const reader = out2.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(cancelCalled, true);
});

test('streamWithContinuation gracefully emits TRUNCATION_MARK if continuation provider throws', async () => {
  const provider = fakeProvider([new Error('upstream 503')]);
  const out = streamWithContinuation({
    initialStream: streamOf(`Already streamed prose.${TRUNCATION_MARK}`),
    provider,
    originalBody: { messages: [{ role: 'user', content: 'Explain' }], controls: {} },
    teaching: { mode: 'standard', depth: 'standard' },
  });

  const text = await streamToString(out);
  assert.equal(provider.callCount, 1);
  assert.equal(text, `Already streamed prose.${TRUNCATION_MARK}`);
});

test('api/chat.js seamlessly continues an Anthropic max_tokens stream in one HTTP response', async () => {
  const prevKey = process.env.ANTHROPIC_API_KEY;
  const prevDb = process.env.DATABASE_URL;
  const prevAccess = process.env.APP_ACCESS_CODE;
  const realFetch = globalThis.fetch;
  delete process.env.DATABASE_URL;
  delete process.env.APP_ACCESS_CODE;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test-continue';

  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    if (fetchCalls === 1) {
      return new Response(
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Beta blockers reduce heart rate by blocking beta-1"}}\n\n' +
          'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n',
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    return new Response(
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"by blocking beta-1 adrenergic receptors in the SA node."}}\n\n' +
        'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    );
  };

  try {
    const chatHandler = (await import('../api/chat.js')).default;
    const res = await chatHandler(
      new Request('https://sm.test/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://sm.test' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'How do beta blockers work?' }], controls: { mode: 'standard' } }),
      }),
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-server-continue'), '1');
    const body = await res.text();
    assert.equal(fetchCalls, 2);
    assert.equal(body, 'Beta blockers reduce heart rate by blocking beta-1 adrenergic receptors in the SA node.');
    assert.ok(!body.includes('[[SM:TRUNCATED]]'));
  } finally {
    globalThis.fetch = realFetch;
    if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevKey;
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
    if (prevAccess === undefined) delete process.env.APP_ACCESS_CODE;
    else process.env.APP_ACCESS_CODE = prevAccess;
  }
});

test('continuationDelta and stitch insert paragraph break after a dangling markdown heading', async () => {
  const { stitch } = await import('../frontend/js/continue-text.js');
  const base = 'Intro paragraph.\n\n### One Diagram to Fuse It All';
  const cont = "Good — let's nail down the exact missing piece.";
  assert.equal(continuationDelta(base, cont), `\n\n${cont}`);
  assert.equal(stitch(base, cont), `${base}\n\n${cont}`);
});

test('pedagogy and modules enforce plain-English margin notes, contrast-pair unpacking, specialty-matched societies, and zero raw Mermaid node IDs', async () => {
  const M = await import('../ai/teacher/modules.js');
  const P = await import('../ai/teacher/pedagogy.js');
  assert.match(M.NOTEBOOK_STYLE, /everyday meaning first/i);
  assert.match(M.MERMAID, /NEVER reference raw node IDs/i);
  assert.match(M.PLAIN_LANGUAGE, /unpack BOTH sides in plain English/i);
  assert.match(P.VIGNETTE_BREAKDOWN, /everyday plain English first/i);
  assert.match(P.VIGNETTE_BREAKDOWN, /zero-jargon/i);
  assert.match(P.EVIDENCE, /match any guideline body strictly to its real specialty/i);
  assert.match(P.QUALITY_CHECK, /never vague phrases like "certain HLA alleles"/i);
});

