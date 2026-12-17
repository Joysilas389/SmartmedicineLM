import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replaceFencedBlock, parseDockFrom, normalizeMotion } from '../frontend/js/booklet-pure.js';
import { buildVisualRequest, TOOL_TASKS } from '../ai/tasks/tools.js';
import { CHAT_VISUAL_SVG } from '../ai/teacher/modules.js';

test('dock motion and saving a redraw into the message', () => {
  assert.equal(normalizeMotion('Dock'), 'dock');
  assert.deepEqual(parseDockFrom('-120, 40'), { dx: -120, dy: 40 });
  assert.deepEqual(parseDockFrom('junk'), { dx: -80, dy: 0 });
  assert.deepEqual(parseDockFrom('9999 0'), { dx: 400, dy: 0 });
  const msg = 'Intro\n\n```medscene\n{"template":"synapse"}\n```\n\nAfter';
  assert.equal(replaceFencedBlock(msg, '{"template":"synapse"}', '<svg>new</svg>'), 'Intro\n\n```svg\n<svg>new</svg>\n```\n\nAfter');
  assert.equal(replaceFencedBlock(msg, 'not there', '<svg/>'), msg);
});

test('drawing rules: structures drawn as themselves, real motion, clean labels; redraw carries them', () => {
  assert.match(CHAT_VISUAL_SVG, /two heavy \+ two light chains/);
  for (const scale of [/ORGAN/, /HISTOLOGY/, /MOLECULE/, /VESSEL/]) assert.match(CHAT_VISUAL_SVG, scale);
  assert.match(CHAT_VISUAL_SVG, /data-motion="dock"/);
  assert.doesNotMatch(CHAT_VISUAL_SVG, /data-glyph/, 'no predrawn stamps');
  assert.ok(buildVisualRequest({}).error);
  const r = buildVisualRequest({ caption: 'Classical complement activation', labels: 'C1q | IgG' });
  assert.equal(TOOL_TASKS.visual, buildVisualRequest);
  assert.match(r.system, /REALISM/);
  assert.match(r.messages[0].content, /Classical complement activation/);
});

test('crossing leaders are detected (labels then trade places)', async () => {
  const { segmentsCross } = await import('../frontend/js/svg-layout.js');
  assert.equal(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }), true);
  assert.equal(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }), false);
});
