import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectIntent, buildTeachingRequest } from '../ai/teacher/controller.js';
import { REPUTABLE_DOMAINS } from '../ai/teacher/web.js';
import { looksCutOffMidSentence } from '../frontend/js/booklet-pure.js';
import { renderMedScene, layoutCalloutRail } from '../frontend/js/medscene.js';
import { lessonForDialogue } from '../frontend/js/dialogue-pure.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const VIGNETTE =
  'A 36-year-old woman comes to the clinic due to a rash for the past 3 days after starting carbamazepine 2 weeks ago. ' +
  'Examination shows a diffuse blanching rash on the trunk as shown in the exhibit. This patient\'s rash is most likely caused by which of the following? ' +
  'A. Adverse drug reaction B. Measles C. Scarlet fever D. Toxic shock syndrome';

test('Gap 1: pasted vignette with attached image routes to vignette mode while retaining image instructions', () => {
  assert.equal(detectIntent(VIGNETTE, true), 'vignette');
  assert.equal(detectIntent('Explain this rash photo.', true), 'image');

  const built = buildTeachingRequest({
    messages: [{ role: 'user', content: VIGNETTE, images: [{ mediaType: 'image/jpeg', data: 'abc' }] }],
    controls: { mode: 'auto' },
  });
  assert.equal(built.mode, 'vignette');
  assert.match(built.system, /MODE: CASE BREAKDOWN/);
  assert.match(built.system, /IMAGE/i);
  assert.ok(built.maxTokens >= 6000);
});

test('Gap 2: looksCutOffMidSentence catches mid-sentence cutoffs ending on [W#] or [S#] citations', () => {
  const cutOnWebCite =
    'Complete T-cell activation requires two distinct receptor interactions with antigen-presenting cells — ' +
    'the encounter between MHC class II and the T-cell receptor, and a second costimulatory signal mediated mainly by C [W1]';
  assert.equal(looksCutOffMidSentence(cutOnWebCite), true);

  const completeWithWebCite =
    'Complete T-cell activation requires two distinct receptor interactions with antigen-presenting cells — ' +
    'the encounter between MHC class II and the T-cell receptor, and a second costimulatory signal mediated mainly by CD28. [W1]';
  assert.equal(looksCutOffMidSentence(completeWithWebCite), false);
});

test('Gap 3 & 6: chat.js auto-saves vignette recall cards, retries transient network drops, and shows Retry with AI on offline fallback', () => {
  const chatSrc = read('frontend/js/chat.js');
  assert.match(chatSrc, /aiMsg\.mode === 'booklet' \|\| aiMsg\.mode === 'vignette'/);
  assert.match(chatSrc, /transientNet/);
  assert.match(chatSrc, /offline-retry-bar/);
  assert.match(chatSrc, /Retry with AI/);
});

test('Gap 4: reexplain mode receives SVG/medscene instructions and prompts prioritize SVG/medscene over Mermaid', () => {
  const built = buildTeachingRequest({
    messages: [{ role: 'user', content: "I don't understand that explanation, explain it more simply so I can picture it." }],
    controls: { mode: 'auto' },
  });
  assert.equal(built.mode, 'reexplain');
  assert.match(built.system, /VISUAL MOTION ILLUSTRATION/);
  assert.match(built.system, /```medscene/);
  assert.match(built.system, /ONLY for pure clinical decision trees/);
});

test('Gap 5: specialty guideline domains expanded, Grounding badge and Verify facts button wired with dark-mode styles', () => {
  for (const d of ['rheumatology.org', 'eular.org', 'hematology.org', 'neurology.org', 'gastro.org', 'thoracic.org', 'psychiatry.org', 'endocrine.org', 'asco.org']) {
    assert.ok(REPUTABLE_DOMAINS.includes(d), `REPUTABLE_DOMAINS missing ${d}`);
  }
  assert.ok(REPUTABLE_DOMAINS.length <= 40);

  const chatSrc = read('frontend/js/chat.js');
  assert.match(chatSrc, /function renderGroundingBadge/);
  assert.match(chatSrc, /data-action="verify"/);
  assert.match(chatSrc, /webMode:\s*'always'/);

  const css = read('frontend/css/app.css');
  assert.match(css, /\.grounding-tag\.grounding-general/);
  assert.match(css, /\[data-bs-theme="dark"\]\s*\.grounding-tag\.grounding-web/);
});

test('Gap 7: medscene declarative compiler produces zero-overlap 3-column SVGs for synapse, membrane, and vessel templates', () => {
  // Zero-overlap callout rail layout even when all targets cluster at the exact same y
  const rail = layoutCalloutRail([
    { id: 'a', label: 'First long anatomical label', tx: 300, ty: 260 },
    { id: 'b', label: 'Second clustered label', tx: 300, ty: 262 },
    { id: 'c', label: 'Third clustered label', tx: 300, ty: 264 },
  ]);
  for (let i = 1; i < rail.length; i++) {
    assert.ok(rail[i].y >= rail[i - 1].y + rail[i - 1].h + 10, 'rail pills must never overlap');
  }

  const synapseSvg = renderMedScene({
    template: 'synapse',
    title: 'Costimulation Blockade (Abatacept)',
    leftCell: 'Antigen-Presenting Cell',
    rightCell: 'CD4+ T Cell',
    bridges: [
      { id: 'sig1', left: 'MHC II + Peptide', right: 'TCR', label: 'Signal 1', tone: 'accent' },
      { id: 'sig2', left: 'CD80 / CD86', right: 'CD28', label: 'Signal 2', blocked: true, blocker: 'CTLA4-Ig' },
    ],
    output: '↓ IL-2 → Anergy',
  });
  assert.match(synapseSvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 800 600">/);
  assert.match(synapseSvg, /data-for="sig2"/);
  assert.match(synapseSvg, /data-motion="bind"/);
  assert.match(synapseSvg, /Blocked: CTLA4-Ig/);

  const membraneSvg = renderMedScene(
    JSON.stringify({
      template: 'membrane',
      title: 'Carbamazepine Na+ Channel Block',
      targets: [{ id: 'nav', name: 'Voltage-gated Na+ channel', drug: 'Carbamazepine', blocked: true, ions: [{ symbol: 'Na+', dir: 'in' }] }],
    }),
  );
  assert.match(membraneSvg, /data-for="nav"/);
  assert.match(membraneSvg, /data-motion="flow"/);

  const vesselSvg = renderMedScene({ template: 'vessel', title: 'Starling Forces' });
  assert.match(vesselSvg, /id="capillary"/);
  assert.match(vesselSvg, /id="tissue-cells"/);

  assert.equal(renderMedScene('not json'), '');
  assert.equal(renderMedScene({ template: 'unknown' }), '');

  // Wired in render.js and stripped in dialogue-pure.js
  assert.match(read('frontend/js/render.js'), /renderMedScene/);
  assert.doesNotMatch(lessonForDialogue('Intro.\n```medscene\n{"template":"synapse"}\n```\nOutro.'), /medscene|synapse/);
});

test('Token economy v2: pathway & curve medscene templates, compressed CHAT_VISUAL_SVG, history compaction, and quick fast-routing', async () => {
  const { CHAT_VISUAL_SVG } = await import('../ai/teacher/modules.js');
  // Realism rules and the glyph catalogue add ~1.8k chars; still well under the old 7k prompt.
  assert.ok(CHAT_VISUAL_SVG.length < 5600, `Expected CHAT_VISUAL_SVG < 5600 chars, got ${CHAT_VISUAL_SVG.length}`);
  for (const tpl of ['synapse', 'membrane', 'vessel', 'pathway', 'curve']) {
    assert.ok(CHAT_VISUAL_SVG.includes(tpl), `CHAT_VISUAL_SVG should mention ${tpl} template`);
  }

  const pathwaySvg = renderMedScene({
    template: 'pathway',
    title: 'RAAS Cascade & ACE Inhibition',
    steps: [
      { id: 'ang1', label: 'Angiotensin I', enzyme: 'ACE', blocker: 'Lisinopril' },
      { id: 'ang2', label: 'Angiotensin II', tone: 'pathology' },
      { id: 'aldo', label: 'Aldosterone & Vasoconstriction', tone: 'accent' },
    ],
  });
  assert.match(pathwaySvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 800 600">/);
  assert.match(pathwaySvg, /id="ang1-enz"/);
  assert.match(pathwaySvg, /Blocked: Lisinopril/);

  const curveSvg = renderMedScene({
    template: 'curve',
    title: 'Oxyhemoglobin Dissociation Curve',
    xLabel: 'PaO2 (mm Hg)',
    yLabel: 'SaO2 (%)',
    shape: 'sigmoid',
    baselineLabel: 'Normal pH 7.4',
    shiftedLabel: 'Acidosis (right shift)',
    shiftDir: 'right',
  });
  assert.match(curveSvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 800 600">/);
  assert.match(curveSvg, /id="base-curve"/);
  assert.match(curveSvg, /id="shift-curve"/);
  assert.match(curveSvg, /Acidosis \(right shift\)/);

  const chatSrc = read('frontend/js/chat.js');
  assert.match(chatSrc, /compactEarlierAssistant/);
  assert.match(chatSrc, /slice\(-6\)/);

  const apiSrc = read('api/chat.js');
  assert.match(apiSrc, /FAST_MODES\.has\(teaching\.mode\)/);
  assert.match(apiSrc, /teaching\.depth === 'quick'/);
});

test('Sub-5s TTFT guards: first-byte timeout fails over stalled providers, retries web:false on stall, and caps client pre-fetch', async () => {
  const { withFirstByteTimeout } = await import('../ai/providers/base.js');
  const { withChain } = await import('../ai/providers/index.js');

  // Fast stream passes through intact
  const fastStream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode('Hello '));
      c.enqueue(new TextEncoder().encode('world'));
      c.close();
    },
  });
  const wrapped = await withFirstByteTimeout(fastStream, 200, null, 'Fast');
  assert.equal(await new Response(wrapped).text(), 'Hello world');

  // Silently stalled stream rejects with TTFT_TIMEOUT
  const stalledStream = () => new ReadableStream({ start() {} });
  await assert.rejects(withFirstByteTimeout(stalledStream(), 30, null, 'Stalled'), { code: 'TTFT_TIMEOUT' });

  // withChain fails over immediately when primary stalls before first token
  const primary = { id: 'deepseek', name: 'DeepSeek', model: 'm1', configured: true, supportsVision: false, stream: async () => stalledStream() };
  const backup = {
    id: 'anthropic',
    name: 'Anthropic',
    model: 'm2',
    configured: true,
    supportsVision: true,
    stream: async () => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('fast backup')); c.close(); } }),
  };
  const chain = withChain([primary, backup], { firstByteTimeoutMs: 30 });
  const out = await new Response(await chain.stream({ messages: [{ role: 'user', content: 'hi' }] })).text();
  assert.equal(out, 'fast backup');
  assert.equal(chain.servedBy, 'anthropic');

  // withChain retries web:false on same provider when web:true stalls before first token
  const webCalls = [];
  const webProvider = {
    id: 'anthropic',
    name: 'Anthropic',
    model: 'm2',
    configured: true,
    supportsWeb: true,
    supportsVision: true,
    stream: async (args) => {
      webCalls.push(Boolean(args.web));
      if (args.web) return stalledStream();
      return new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('no-web answer')); c.close(); } });
    },
  };
  const webChain = withChain([webProvider], { firstByteTimeoutMs: 30, onResult() {} });
  const webOut = await new Response(await webChain.stream({ messages: [{ role: 'user', content: 'hi' }], web: true })).text();
  assert.equal(webOut, 'no-web answer');
  assert.deepEqual(webCalls, [true, false]);

  // Client pre-fetch caps & non-blocking vectorSearch
  assert.match(read('frontend/js/embeddings.js'), /status\.state !== 'ready' \|\| indexing/);
  const chatSrc = read('frontend/js/chat.js');
  assert.match(chatSrc, /FIRST_BYTE_TIMEOUT_MS/);
  assert.match(chatSrc, /raceTimeout/);
});


