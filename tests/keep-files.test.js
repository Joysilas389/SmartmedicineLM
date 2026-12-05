import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Behaviour is in the browser (IndexedDB); these checks pin the rules in the code.
const sync = readFileSync(new URL('../frontend/js/sync.js', import.meta.url), 'utf8');
const store = readFileSync(new URL('../frontend/js/store.js', import.meta.url), 'utf8');
const account = readFileSync(new URL('../frontend/js/account.js', import.meta.url), 'utf8');

test('signing out keeps the learner\'s PDF files; another learner signing in does not get them', () => {
  assert.match(store, /wipeKeepingFiles\(\) \{\s*for \(const s of STORES\) if \(s !== 'files'\)/);
  assert.match(sync, /if \(keepFiles\) return db\.wipeKeepingFiles\(\)/);
  assert.match(sync, /if \(keeper && keeper !== user\.id\) await db\.clear\('files'\)/);
});

test('deleting the account removes the files too', () => {
  assert.match(account, /forgetDevice\(\{ keepFiles: false \}\)/);
});
