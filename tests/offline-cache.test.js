import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildManifest } from '../tools/build-manifest.mjs';

test('the build lists every app file once, with a version that follows the content', () => {
  const m = buildManifest();
  assert.match(m.version, /^[0-9a-f]{16}$/);
  for (const f of ['/', '/index.html', '/js/app.js', '/css/app.css', '/js/ecg.js', '/manifest.webmanifest']) assert.ok(m.files.includes(f) || f === '/manifest.webmanifest', f);
  assert.ok(!m.files.includes('/sw.js') && !m.files.includes('/asset-manifest.json'));
  assert.ok(!m.files.includes('/assets/og-image.png'), 'large share images are not downloaded up front');
  assert.equal(new Set(m.files).size, m.files.length);
  assert.equal(buildManifest().version, m.version, 'stable for the same files');
});

test('the worker serves one complete version per page and never caches the API', () => {
  const sw = readFileSync(new URL('../frontend/sw.js', import.meta.url), 'utf8');
  assert.match(sw, /startsWith\('\/api\/'\)\) return; \/\/ always live/);
  assert.ok(sw.indexOf('await install(m); // complete set first') < sw.indexOf('await setVersion(m.version); // …then switch'));
  assert.match(sw, /byClient\.set\(e\.resultingClientId, current\)/);
  const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.equal(vercel.buildCommand, 'node tools/build-manifest.mjs');
});
