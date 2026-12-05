/*
 * Sign-up controls and the daily AI allowance. The database part runs when TEST_DATABASE_URL is set.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseAccess, DEFAULT_DAILY } from '../api/_limits.js';

test('settings: sensible defaults; the dashboard code wins over Vercel', () => {
  assert.deepEqual(normaliseAccess({}, {}), { dailyLimit: DEFAULT_DAILY, signupsOpen: true, maxAccounts: null, signupCode: null, codeSource: null });
  assert.equal(normaliseAccess({}, { SIGNUP_CODE: 'env-code' }).codeSource, 'vercel');
  const a = normaliseAccess({ signupCode: ' grp-2026 ', dailyLimit: 50, maxAccounts: 100, signupsOpen: false }, { SIGNUP_CODE: 'env-code' });
  assert.deepEqual(a, { dailyLimit: 50, signupsOpen: false, maxAccounts: 100, signupCode: 'grp-2026', codeSource: 'dashboard' });
  assert.equal(normaliseAccess({ dailyLimit: 0 }).dailyLimit, 0, '0 means no limit');
  assert.equal(normaliseAccess({ dailyLimit: -3, maxAccounts: 0 }).dailyLimit, DEFAULT_DAILY);
});

const URL_ = process.env.TEST_DATABASE_URL;
let pool, auth, access, limits;
const HOST = 'https://sm.test';
const post = (body, cookie = '') => new Request(HOST + '/api/auth', { method: 'POST', headers: { 'content-type': 'application/json', origin: HOST, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const setAccess = async (v) => {
  await pool.query(`INSERT INTO app_settings (key, value, updated_at) VALUES ('access', $1, 0) ON CONFLICT (key) DO UPDATE SET value = $1`, [JSON.stringify(v)]);
  limits.invalidateAccess();
};

before(async () => {
  if (!URL_) return;
  process.env.OWNER_EMAIL = 'owner@example.com';
  delete process.env.SIGNUP_CODE;
  const pg = (await import('pg')).default;
  // A database of its own: test files run in parallel and others drop the same tables.
  const admin = new pg.Client({ connectionString: URL_ });
  await admin.connect();
  const name = `${new globalThis.URL(URL_).pathname.slice(1)}_limits`;
  if (!(await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount) await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const own = new globalThis.URL(URL_);
  own.pathname = `/${name}`;
  pool = new pg.Pool({ connectionString: own.toString() });
  await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto').catch(() => {});
  await pool.query('DROP TABLE IF EXISTS sync_records, users, app_settings, ai_usage, sm_meta CASCADE');
  const { setTestDb } = await import('../api/_db.js');
  setTestDb({ query: (text, params) => pool.query(text, params).then((r) => r.rows) });
  auth = (await import('../api/auth.js')).default;
  access = (await import('../api/access.js')).default;
  limits = await import('../api/_limits.js');
  await auth(new Request(HOST + '/api/auth')); // creates the tables
});
after(async () => pool?.end());

test('sign-ups: closed, the dashboard code, and the account cap', { skip: !URL_ && 'TEST_DATABASE_URL not set' }, async () => {
  const owner = await auth(post({ action: 'signup', email: 'owner@example.com', password: 'owner-pass-1' }));
  assert.equal(owner.status, 200);
  await setAccess({ signupsOpen: false });
  let res = await auth(post({ action: 'signup', email: 'a@x.co', password: 'nephron-2026' }));
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /closed/);
  await setAccess({ signupCode: 'grp-2026' });
  assert.equal((await auth(post({ action: 'signup', email: 'a@x.co', password: 'nephron-2026', signupCode: 'nope' }))).status, 403);
  assert.equal((await auth(post({ action: 'signup', email: 'a@x.co', password: 'nephron-2026', signupCode: 'grp-2026' }))).status, 200);
  assert.equal((await (await auth(new Request(HOST + '/api/auth'))).json()).signupCode, true, 'the sign-up screen asks for a code');
  await setAccess({ signupCode: 'grp-2026', maxAccounts: 2 });
  res = await auth(post({ action: 'signup', email: 'b@x.co', password: 'nephron-2026', signupCode: 'grp-2026' }));
  assert.equal(res.status, 403);
  assert.match((await res.json()).error, /full/);
});

test('daily allowance: counted per learner, the owner is never limited', { skip: !URL_ && 'TEST_DATABASE_URL not set' }, async () => {
  await setAccess({ dailyLimit: 2 });
  const [learner] = (await pool.query(`SELECT id, email FROM users WHERE email = 'a@x.co'`)).rows;
  const [owner] = (await pool.query(`SELECT id, email FROM users WHERE email = 'owner@example.com'`)).rows;
  const db = { query: (t, p) => pool.query(t, p).then((r) => r.rows) };
  assert.equal(await limits.spendOne(db, learner), null);
  assert.equal(await limits.spendOne(db, learner), null);
  const over = await limits.spendOne(db, learner);
  assert.equal(over.code, 'DAILY_LIMIT');
  assert.match(over.error, /flashcards/);
  for (let i = 0; i < 5; i++) assert.equal(await limits.spendOne(db, owner), null);
  await setAccess({ dailyLimit: 0 });
  assert.equal(await limits.spendOne(db, learner), null, '0 = no limit');
});

test('owner endpoint: only the owner, and changes take effect', { skip: !URL_ && 'TEST_DATABASE_URL not set' }, async () => {
  const oc = cookieOf(await auth(post({ action: 'login', email: 'owner@example.com', password: 'owner-pass-1' })));
  const lc = cookieOf(await auth(post({ action: 'login', email: 'a@x.co', password: 'nephron-2026' })));
  assert.equal((await access(new Request(HOST + '/api/access', { headers: { cookie: lc } }))).status, 403);
  const put = (body) => access(new Request(HOST + '/api/access', { method: 'PUT', headers: { cookie: oc, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  assert.equal((await put({ dailyLimit: 9999 })).status, 400);
  assert.equal((await put({ signupCode: 'has space' })).status, 400);
  const j = await (await put({ dailyLimit: 120, maxAccounts: 50, signupCode: 'new-code-1', signupsOpen: true })).json();
  assert.deepEqual([j.status.dailyLimit, j.status.maxAccounts, j.status.signupCode, j.status.codeSource], [120, 50, 'new-code-1', 'dashboard']);
  assert.equal(j.status.accounts.total, 2);
  assert.equal((await auth(post({ action: 'signup', email: 'c@x.co', password: 'nephron-2026', signupCode: 'grp-2026' }))).status, 403, 'old code stops working');
  assert.equal((await auth(post({ action: 'signup', email: 'c@x.co', password: 'nephron-2026', signupCode: 'new-code-1' }))).status, 200);
});

test('reset codes: readable, one use, expire, limited guesses', async () => {
  const { newResetCode, normaliseCode } = await import('../api/_limits.js');
  const c = newResetCode();
  assert.match(c, /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/, 'no 0, O, 1, I or L');
  assert.equal(normaliseCode(' k7p 29q '), 'K7P29Q', 'typed in any case, with or without the dash');
});

test('forgot password: the owner creates a code, the learner sets a new password once', { skip: !URL_ && 'TEST_DATABASE_URL not set' }, async () => {
  const oc = cookieOf(await auth(post({ action: 'login', email: 'owner@example.com', password: 'owner-pass-1' })));
  const old = cookieOf(await auth(post({ action: 'login', email: 'a@x.co', password: 'nephron-2026' })));
  const mk = (body, cookie = oc) => access(new Request(HOST + '/api/access', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  assert.equal((await mk({ action: 'reset', email: 'a@x.co' }, old)).status, 403, 'learners cannot create codes');
  assert.equal((await mk({ action: 'reset', email: 'nobody@x.co' })).status, 404);
  const { code } = await (await mk({ action: 'reset', email: 'A@X.co' })).json();
  assert.equal((await auth(post({ action: 'reset', email: 'a@x.co', code: 'AAA-AAA', password: 'brand-new-pass' }))).status, 400, 'wrong code');
  assert.equal((await auth(post({ action: 'reset', email: 'a@x.co', code, password: 'short' }))).status, 400, 'weak password');
  const ok = await auth(post({ action: 'reset', email: 'a@x.co', code: code.toLowerCase().replace('-', ''), password: 'brand-new-pass' }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).user.email, 'a@x.co', 'signed straight in');
  assert.equal((await auth(post({ action: 'reset', email: 'a@x.co', code, password: 'another-pass-9' }))).status, 400, 'one use only');
  assert.equal((await auth(post({ action: 'login', email: 'a@x.co', password: 'brand-new-pass' }))).status, 200);
  assert.equal((await auth(post({ action: 'login', email: 'a@x.co', password: 'nephron-2026' }))).status, 401, 'old password gone');
  assert.equal((await (await auth(new Request(HOST + '/api/auth', { headers: { cookie: old } }))).json()).user, null, 'other sessions signed out');
  // guesses are limited
  const { code: c2 } = await (await mk({ action: 'reset', email: 'a@x.co' })).json();
  for (let i = 0; i < 5; i++) await auth(post({ action: 'reset', email: 'a@x.co', code: 'ZZZ-ZZZ', password: 'brand-new-pass' }));
  assert.equal((await auth(post({ action: 'reset', email: 'a@x.co', code: c2, password: 'brand-new-pass' }))).status, 400, 'blocked after 5 wrong tries');
  // expired
  const { code: c3 } = await (await mk({ action: 'reset', email: 'a@x.co' })).json();
  await pool.query(`UPDATE password_resets SET expires_at = now() - interval '1 minute'`);
  assert.equal((await auth(post({ action: 'reset', email: 'a@x.co', code: c3, password: 'brand-new-pass' }))).status, 400, 'expired');
});
