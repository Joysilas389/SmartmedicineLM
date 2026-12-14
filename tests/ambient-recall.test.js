import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildAmbientPool, isLearnerBusy } from '../frontend/js/ambient-recall.js';

const read = (rel) => fs.readFileSync(path.resolve(rel), 'utf8');

test('buildAmbientPool interleaves due flashcards, Synapse links, vignette answers, and memory pearls', () => {
  const now = 10_000_000;
  const pool = buildAmbientPool({
    now,
    flashcards: [
      { id: 'c1', q: 'Why does Abatacept lower IL-2?', a: 'Blocks CD28-CD80/86 signal 2, inducing anergy.', due: now - 5000, concept: 'Peripheral tolerance', system: 'Immunology' },
    ],
    chats: [
      { id: 'chat1', title: 'Carbamazepine Morbilliform Rash', subject: 'Dermatology' },
    ],
    messages: [
      {
        id: 'm1',
        chatId: 'chat1',
        role: 'assistant',
        concept: 'Type IV hypersensitivity',
        system: 'Immunology',
        createdAt: now - 1000,
        content: [
          '### Definitive answer',
          '> [!ANSWER]',
          '> **A. Adverse drug reaction** — T-cell mediated Type IV morbilliform rash at 2 weeks.',
          '',
          '```synapse',
          'Cross-subject | 2 weeks on carbamazepine | Pharmacology (drug hapten) -> Immunology (Type IV T-cell rash)',
          '```',
          '',
          '> [!COMMIT]',
          '> Carbamazepine SJS/TEN risk is linked to HLA-B*1502 in Southeast Asian ancestry.',
        ].join('\n'),
      },
    ],
    questions: [],
  });

  const kinds = pool.map((x) => x.kind);
  assert.ok(kinds.includes('flashcard'), 'includes due flashcard');
  assert.ok(kinds.includes('synapse'), 'includes Synapse link');
  assert.ok(kinds.includes('vignette'), 'includes vignette recall');
  assert.ok(kinds.includes('pearl'), 'includes memory pearl');

  const syn = pool.find((x) => x.kind === 'synapse');
  assert.equal(syn.href, '#/chat/chat1?msg=m1');
  assert.match(syn.prompt, /2 weeks on carbamazepine/);
});

test('isLearnerBusy strictly defers when typing, streaming, testing, reviewing, snoozed, or disabled', () => {
  const now = 50_000;
  const idleDoc = {
    visibilityState: 'visible',
    documentElement: { classList: { contains: () => false } },
    getElementById: () => null,
    activeElement: { tagName: 'BODY', isContentEditable: false },
    querySelector: () => null,
  };
  const baseState = { settings: { ambientRecall: true }, streaming: null };

  assert.equal(isLearnerBusy({ appState: baseState, doc: idleDoc, now, lastTypingAt: 0, snoozedUntil: 0 }), false);
  assert.equal(isLearnerBusy({ appState: { settings: { ambientRecall: false }, streaming: null }, doc: idleDoc, now }), true, 'disabled in settings');
  assert.equal(isLearnerBusy({ appState: { settings: { ambientRecall: true }, streaming: {} }, doc: idleDoc, now }), true, 'streaming active');
  assert.equal(isLearnerBusy({ appState: baseState, doc: idleDoc, now, lastTypingAt: now - 3000 }), true, 'recent typing');
  assert.equal(isLearnerBusy({ appState: baseState, doc: idleDoc, now, snoozedUntil: now + 60_000 }), true, 'snoozed');
  assert.equal(
    isLearnerBusy({ appState: baseState, doc: { ...idleDoc, activeElement: { tagName: 'TEXTAREA', isContentEditable: false } }, now }),
    true,
    'focused in textarea',
  );
  assert.equal(
    isLearnerBusy({ appState: baseState, doc: { ...idleDoc, querySelector: (sel) => (sel.includes('.q-card') ? {} : null) }, now }),
    true,
    'active question block',
  );
  assert.equal(
    isLearnerBusy({ appState: baseState, doc: { ...idleDoc, querySelector: (sel) => (sel.includes('.fc-review') ? {} : null) }, now }),
    true,
    'active flashcard review',
  );
});

test('Synapse Pulse is wired into boot, settings, index preload, CSS, with zero inline handlers', () => {
  assert.ok(!/\bon(?:click|input)\s*=/i.test(read('frontend/js/ambient-recall.js')));
  assert.match(read('frontend/index.html'), /href="js\/ambient-recall\.js"/);
  assert.match(read('frontend/js/app.js'), /initAmbientRecall\(\)/);
  assert.match(read('frontend/js/settings.js'), /setAmbientRecall/);
  assert.match(read('frontend/css/app.css'), /\.sp-card\s*\{/);
});
