import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replaceTexMath, texToText } from '../frontend/js/math-text.js';
import * as M from '../ai/teacher/modules.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';

test('TeX maths the model writes becomes plain text; prices and code are untouched', () => {
  assert.equal(replaceTexMath('using the $\\text{CHA}_2\\text{DS}_2\\text{-VASc}$ score'), 'using the CHA₂DS₂-VASc score');
  assert.equal(replaceTexMath('Age $\\ge 75$ (+2)'), 'Age ≥ 75 (+2)');
  assert.equal(replaceTexMath('control ($<80\\text{ bpm}$)'), 'control (<80 bpm)');
  assert.equal(replaceTexMath('base line ($f$ waves)'), 'base line (f waves)');
  assert.equal(replaceTexMath('costs $5 and $10, about $0.02'), 'costs $5 and $10, about $0.02');
  assert.equal(replaceTexMath('`$x_1$` and\n```\n$\\alpha$\n```\nthen $\\alpha$'), '`$x_1$` and\n```\n$\\alpha$\n```\nthen α');
  assert.equal(texToText('K^+'), 'K⁺');
  assert.equal(texToText('37^\\circ\\text{C}'), '37°C');
  assert.equal(texToText('\\frac{1}{2}'), '1/2');
});

test('Teaching prompts forbid LaTeX and text-drawn diagrams, and offer drawn ECG strips (every exam)', () => {
  assert.match(M.FORMAT, /Never use LaTeX/);
  assert.match(M.FORMAT, /Never draw diagrams/);
  assert.match(M.MERMAID, /ALWAYS a ```mermaid flowchart/);
  for (const exam of ['cre', 'step1', 'step2ck']) {
    const r = buildTeachingRequest({ messages: [{ role: 'user', content: 'Teach me atrial fibrillation' }], controls: { exam } });
    const sys = JSON.stringify(r.system);
    assert.ok(sys.includes('ECG rhythm strips') && sys.includes('Never use LaTeX'), exam);
  }
  const example = M.ECG_STRIP.match(/```ecg\n(\{.*\})\n```/);
  assert.ok(example, 'the prompt carries a valid example');
  assert.equal(JSON.parse(example[1]).atrial.kind, 'fibrillation');
});
