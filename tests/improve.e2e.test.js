/*
 * The improvement loop end to end, against a real PostgreSQL and the real Python pipeline:
 * sign up → opt in (or not) → sync → `python improve.py all --write` → owner approves →
 * the correction reaches answers on that topic. Runs when TEST_DATABASE_URL is set and
 * psycopg is installed (pip install -r tools/improve/requirements.txt).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const URL_ = process.env.TEST_DATABASE_URL;
const here = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(here, '..', 'tools', 'improve');
let pyOk = false;
try {
  execFileSync('python3', ['-c', 'import psycopg'], { stdio: 'ignore' });
  pyOk = true;
} catch {
  /* driver missing: skip */
}
const skip = (!URL_ && 'TEST_DATABASE_URL not set') || (!pyOk && 'python psycopg not installed');

let pool, auth, sync, chat, improvements;
const HOST = 'https://sm.test';
const post = (p, body, cookie = '') => new Request(HOST + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: HOST, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

before(async () => {
  if (skip) return;
  const pg = (await import('pg')).default;
  pool = new pg.Pool({ connectionString: URL_ });
  await pool.query('DROP TABLE IF EXISTS improvements, feedback, sync_records, users CASCADE');
  const { setTestDb } = await import('../api/_db.js');
  setTestDb({ query: (text, params) => pool.query(text, params).then((r) => r.rows) });
  auth = (await import('../api/auth.js')).default;
  sync = (await import('../api/sync.js')).default;
  improvements = (await import('../api/improvements.js')).default;
  const chatMod = await import('../api/chat.js');
  chat = chatMod.default;
  chatMod._resetApproved();
});
after(async () => pool?.end());

const learner = async (email, records) => {
  const c = cookieOf(await auth(post('/api/auth', { action: 'signup', email, password: 'password-123' })));
  const res = await sync(post('/api/sync', { cursor: 0, changes: records.map((r) => ({ ...r, updatedAt: Date.now() })) }, c));
  assert.equal(res.status, 200);
  return c;
};
const signals = (tag) => [
  { store: 'messages', id: `${tag}-q`, data: { id: `${tag}-q`, role: 'user', content: 'Teach me heart failure drugs', concept: 'Digoxin' } },
  { store: 'messages', id: `${tag}-a`, data: { id: `${tag}-a`, role: 'assistant', content: 'Digoxin …', concept: 'Digoxin', rating: 'lost', system: 'Cardiovascular' } },
  { store: 'reports', id: `${tag}-r`, data: { id: `${tag}-r`, concept: 'Digoxin', note: 'It said digoxin lowers mortality in HFrEF. It reduces admissions, not mortality.' } },
  { store: 'documents', id: `${tag}-d`, data: { id: `${tag}-d`, title: 'PRIVATE-BOOK-TEXT', text: 'PRIVATE-BOOK-TEXT' } },
  { store: 'chunks', id: `${tag}-c`, data: { id: `${tag}-c`, text: 'PRIVATE-BOOK-TEXT' } },
];

test('opt-in learning: only opted-in learners are read, proposals wait for the owner, approved fixes reach answers', { skip }, async () => {
  const a = await learner('a@sm.test', signals('a'));
  const b = await learner('b@sm.test', signals('b'));
  await learner('c@sm.test', signals('c')); // never opts in

  // default is off
  const me = await (await auth(new Request(HOST + '/api/auth', { headers: { cookie: a } }))).json();
  assert.equal(me.user.improve, false, 'off by default');
  for (const c of [a, b]) assert.equal((await (await auth(post('/api/auth', { action: 'improve', on: true }, c))).json()).improve, true);

  rmSync(path.join(TOOL, 'out'), { recursive: true, force: true });
  const env = { ...process.env, DATABASE_URL: URL_, IMPROVE_SALT: 'e2e-salt-0123456789abcdef' };
  // exactly what the weekly GitHub workflow runs (no ANTHROPIC_API_KEY here, so no drafting)
  const out = execFileSync('python3', ['improve.py', 'all', '--draft', '--write', '--save-report', '--quiet'], { cwd: TOOL, env: { ...env, ANTHROPIC_API_KEY: '' }, encoding: 'utf8' });
  assert.match(out, /Opted-in learners: 2/);
  assert.doesNotMatch(out, /digoxin|mortality|@sm\.test/i, 'public logs carry counts only');
  assert.match(out, /Report saved for the Owner dashboard/);
  const events = readFileSync(path.join(TOOL, 'out', 'events.jsonl'), 'utf8');
  assert.doesNotMatch(events, /PRIVATE-BOOK-TEXT/, 'uploaded documents are never read');
  assert.doesNotMatch(events, /@sm\.test/, 'no e-mails');
  assert.equal(new Set(events.trim().split('\n').map((l) => JSON.parse(l).learner)).size, 2, 'the learner who did not opt in is absent');
  const report = readFileSync(path.join(TOOL, 'out', 'report.md'), 'utf8');
  assert.match(report, /digoxin/);

  // the owner reviews
  process.env.OWNER_EMAIL = 'a@sm.test';
  let res = await improvements(new Request(HOST + '/api/improvements', { headers: { cookie: b } }));
  assert.equal(res.status, 403, 'not the owner');
  res = await improvements(new Request(HOST + '/api/improvements', { headers: { cookie: a } }));
  const list = await res.json();
  assert.equal(list.optedIn, 2);
  assert.equal(list.lastRun.learners, 2);
  assert.equal(list.lastRun.proposals, 2);
  assert.equal(list.lastRun.confusing[0].topic, 'digoxin');
  assert.deepEqual(list.lastRun.reported[0], { topic: 'digoxin', count: 2 });
  assert.doesNotMatch(JSON.stringify(list.lastRun), /mortality/, 'the saved report keeps counts, not what learners wrote');
  const fix = list.items.find((i) => i.kind === 'correction' && i.topic === 'digoxin');
  assert.ok(fix, 'a correction was proposed for digoxin');
  assert.equal(list.items.find((i) => i.kind === 'teaching')?.topic, 'digoxin');

  // a second run does not duplicate what is already waiting
  execFileSync('python3', ['improve.py', 'propose', '--write'], { cwd: TOOL, env, encoding: 'utf8' });
  assert.equal((await pool.query("SELECT count(*)::int n FROM improvements WHERE topic = 'digoxin'")).rows[0].n, 2);

  const patch = (body) => improvements(new Request(HOST + '/api/improvements', { method: 'PATCH', headers: { 'content-type': 'application/json', origin: HOST, cookie: a }, body: JSON.stringify(body) }));
  assert.equal((await patch({ id: fix.id, text: 'Digoxin improves symptoms and reduces admissions in HFrEF but does not reduce mortality.' })).status, 200);
  assert.equal((await patch({ id: fix.id, action: 'approve' })).status, 200);

  // the approved correction is added to answers about digoxin, and not to unrelated ones
  process.env.ANTHROPIC_API_KEY = 'test-key';
  process.env.REQUIRE_LOGIN = 'false';
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_u, init) => {
    const s = JSON.parse(init.body).system;
    sent.push(Array.isArray(s) ? s.map((b) => b.text).join('\n\n') : s);
    return new Response('data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n', { headers: { 'content-type': 'text/event-stream' } });
  };
  try {
    const ask = (content) => chat(post('/api/chat', { messages: [{ role: 'user', content }], controls: {} }));
    await (await ask('Does digoxin reduce mortality in heart failure?')).text();
    await (await ask('Explain the brachial plexus')).text();
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.REQUIRE_LOGIN;
    delete process.env.OWNER_EMAIL;
  }
  assert.match(sent[0], /REVIEWED CORRECTIONS[\s\S]*does not reduce mortality/);
  assert.doesNotMatch(sent[1], /REVIEWED CORRECTIONS/);

  // opting out takes effect on the next run
  await auth(post('/api/auth', { action: 'improve', on: false }, b));
  const again = execFileSync('python3', ['improve.py', 'export'], { cwd: TOOL, env, encoding: 'utf8' });
  assert.match(again, /Opted-in learners: 1/);
});

test('with accounts on, a signed-in learner never needs the access code', { skip }, async () => {
  const c = cookieOf(await auth(post('/api/auth', { action: 'signup', email: 'new-student@sm.test', password: 'password-123' })));
  const models = (await import('../api/models.js')).default;
  process.env.APP_ACCESS_CODE = 'old-shared-code';
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"ok"}}\n\n', { headers: { 'content-type': 'text/event-stream' } });
  try {
    const info = await (await models(new Request(HOST + '/api/models'))).json();
    assert.equal(info.accessCodeRequired, false, 'the app does not ask for the code');
    const signedIn = await chat(post('/api/chat', { messages: [{ role: 'user', content: 'What is preload?' }], controls: {} }, c));
    assert.equal(signedIn.status, 200, 'signed-in learner without the code is answered');
    assert.equal(await signedIn.text(), 'ok');
    const stranger = await chat(post('/api/chat', { messages: [{ role: 'user', content: 'What is preload?' }], controls: {} }));
    assert.equal(stranger.status, 401, 'signed-out visitors are still refused');
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.APP_ACCESS_CODE;
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test('owner activity: daily counts and a learners list, never what learners wrote', { skip }, async () => {
  const stats = (await import('../api/stats.js')).default;
  const a = cookieOf(await auth(post('/api/auth', { action: 'login', email: 'a@sm.test', password: 'password-123' })));
  const c = cookieOf(await auth(post('/api/auth', { action: 'login', email: 'c@sm.test', password: 'password-123' })));
  process.env.OWNER_EMAIL = 'a@sm.test';
  try {
    assert.equal((await stats(new Request(HOST + '/api/stats', { headers: { cookie: c } }))).status, 403, 'learners cannot see it');
    const res = await stats(new Request(HOST + '/api/stats', { headers: { cookie: a } }));
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.equal(j.daily.length, 14);
    const today = j.daily.at(-1);
    assert.ok(today.signups >= 4 && today.active >= 3 && today.answers >= 3, JSON.stringify(today));
    const ca = j.learners.find((l) => l.email === 'c@sm.test');
    assert.equal(ca.documents, 1);
    assert.equal(ca.improve, false);
    const text = JSON.stringify(j);
    assert.doesNotMatch(text, /PRIVATE-BOOK-TEXT|mortality|heart failure drugs/i, 'no content, only counts');
  } finally {
    delete process.env.OWNER_EMAIL;
  }
});
