import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import XLSX from 'xlsx';
import { safeImageSrc, safeHref } from '../frontend/js/ui.js';
import { buildWorkbook, parseWorkbook } from '../frontend/js/workbook-core.js';

test('safeImageSrc allows raster data URIs and blob URLs, rejects SVG/JS/quote injection', () => {
  assert.equal(safeImageSrc('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(safeImageSrc('data:image/jpeg;base64,/9j/4AAQ='), 'data:image/jpeg;base64,/9j/4AAQ=');
  assert.equal(safeImageSrc('data:image/webp;base64,UklGRg=='), 'data:image/webp;base64,UklGRg==');
  assert.equal(safeImageSrc('blob:https://smartmedicinelm.vercel.app/abc-123'), 'blob:https://smartmedicinelm.vercel.app/abc-123');

  assert.equal(safeImageSrc('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(safeImageSrc('javascript:alert(1)'), '');
  assert.equal(safeImageSrc('https://evil.example/x.png'), '');
  assert.equal(safeImageSrc('data:image/png;base64,abc" onerror="alert(1)'), '');
  assert.equal(safeImageSrc('blob:https://x.com/a" onclick="alert(1)'), '');
  assert.equal(safeImageSrc(''), '');
});

test('safeHref allows in-app hashes, root-relative paths, and http(s) URLs only', () => {
  assert.equal(safeHref('#/chat/123'), '#/chat/123');
  assert.equal(safeHref('/settings'), '/settings');
  assert.equal(safeHref('https://paystack.com/pay/demo'), 'https://paystack.com/pay/demo');

  assert.equal(safeHref('javascript:alert(1)'), '');
  assert.equal(safeHref('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(safeHref('//evil.example/phish'), '');
  assert.equal(safeHref('vbscript:msgbox(1)'), '');
});

test('render.js fails closed without DOMPurify and forbids dangerous tags', () => {
  const src = fs.readFileSync('frontend/js/render.js', 'utf8');
  assert.match(src, /if \(window\.marked && window\.DOMPurify\)/);
  assert.match(src, /FORBID_TAGS:\s*\[[^\]]*'style'[^\]]*'form'/);
  assert.match(src, /a\.rel = 'noopener noreferrer'/);
  assert.doesNotMatch(src, /window\.DOMPurify \? window\.DOMPurify\.sanitize\([^)]+\) : html;/);
});

test('no inline onclick= handlers remain in frontend JS', () => {
  const appSrc = fs.readFileSync('frontend/js/app.js', 'utf8');
  assert.doesNotMatch(appSrc, /onclick=/i);
  const chatSrc = fs.readFileSync('frontend/js/chat.js', 'utf8');
  assert.doesNotMatch(chatSrc, /<script>setTimeout/);
  assert.match(chatSrc, /safeImageSrc/);
});

test('parseWorkbook blocks prototype pollution keys in settings and records', () => {
  const wb = buildWorkbook(XLSX, {
    stores: {
      flashcards: [{ id: 'c1', q: 'Q?', a: 'A!', createdAt: 1, due: 1, state: 'new', reps: 0, lapses: 0, successes: 0, failures: 0 }],
    },
    settings: { exam: 'step1' },
    files: [],
    exportedAt: 1700000000000,
    app: '0.3.0',
  });
  // Inject __proto__ into Settings sheet and Record JSON
  const setAoa = XLSX.utils.sheet_to_json(wb.Sheets.Settings, { header: 1, raw: true });
  setAoa.push(['__proto__', '{"polluted":true}']);
  setAoa.push(['constructor', '{"polluted":true}']);
  wb.Sheets.Settings = XLSX.utils.aoa_to_sheet(setAoa);

  const fcAoa = XLSX.utils.sheet_to_json(wb.Sheets.Flashcards, { header: 1, raw: true });
  const recIdx = fcAoa[0].indexOf('Record (do not edit)');
  fcAoa[1][recIdx] = '{"id":"c1","q":"Q?","a":"A!","__proto__":{"polluted":true},"nested":{"constructor":{"x":1},"ok":2}}';
  wb.Sheets.Flashcards = XLSX.utils.aoa_to_sheet(fcAoa);

  const parsed = parseWorkbook(XLSX, wb, 1700000001000);
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.settings, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.settings, 'constructor'), false);
  assert.equal(parsed.settings.exam, 'step1');
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.stores.flashcards[0], '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.stores.flashcards[0].nested, 'constructor'), false);
  assert.equal(parsed.stores.flashcards[0].nested.ok, 2);
});

test('API endpoints do not leak raw database err.message in 503 responses', () => {
  const files = ['api/_auth.js', 'api/auth.js', 'api/access.js', 'api/ai-settings.js', 'api/feedback.js', 'api/improvements.js', 'api/stats.js'];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /Account service unavailable: \$\{err\.message\}/, `${f} leaks DB err.message`);
    assert.doesNotMatch(src, /Could not reach the database: \$\{err\.message\}/, `${f} leaks DB err.message`);
  }
});

test('vercel.json sets HSTS, Permissions-Policy, and Content-Security-Policy-Report-Only', () => {
  const cfg = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const global = cfg.headers.find((h) => h.source === '/(.*)');
  assert.ok(global);
  const byKey = new Map(global.headers.map((h) => [h.key, h.value]));
  assert.match(byKey.get('Strict-Transport-Security') || '', /max-age=/);
  assert.match(byKey.get('Permissions-Policy') || '', /microphone=\(self\)/);
  assert.match(byKey.get('Content-Security-Policy-Report-Only') || '', /object-src 'none'/);
  assert.match(byKey.get('Content-Security-Policy-Report-Only') || '', /frame-ancestors 'none'/);
});
