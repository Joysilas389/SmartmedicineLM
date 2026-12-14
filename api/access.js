/*
 * Owner only. GET → sign-ups and daily AI allowance: the current settings, how many accounts
 * there are, who joined lately (counts only) and today's use. PUT → change any of them.
 */
import { json, readJsonBody } from './_http.js';
import { authEnabled, currentUser, sameOrigin } from './_auth.js';
import { isOwner } from './_feedback.js';
import { getDb, ensureSchema } from './_db.js';
import { loadAccess, invalidateAccess, today, DEFAULT_DAILY, createReset } from './_limits.js';

export const config = { runtime: 'edge' };

async function status(db) {
  const a = await loadAccess(db);
  const [[acc], [use]] = await Promise.all([
    db.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE created_at > now() - interval '1 day')::int AS day,
      count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS week FROM users`),
    db.query(
      `SELECT count(*)::int AS learners, coalesce(sum(count), 0)::int AS answers,
         count(*) FILTER (WHERE $2::int > 0 AND count >= $2)::int AS at_limit,
         coalesce(max(count), 0)::int AS most FROM ai_usage WHERE day = $1`,
      [today(), a.dailyLimit],
    ),
  ]);
  return {
    dailyLimit: a.dailyLimit,
    defaultDaily: DEFAULT_DAILY,
    signupsOpen: a.signupsOpen,
    maxAccounts: a.maxAccounts,
    signupCode: a.signupCode, // the owner sees it so they can share or change it
    codeSource: a.codeSource,
    accounts: acc,
    today: use,
  };
}

export default async function handler(req) {
  if (!authEnabled()) return json({ error: 'Sign-up controls need the account database.' }, 404);
  if (req.method !== 'GET' && !sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);
  let user;
  try {
    user = await currentUser(req);
  } catch (err) {
    console.error('[access] currentUser failed:', err);
    return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
  }
  if (!user) return json({ error: 'Please sign in.', code: 'LOGIN' }, 401);
  if (!isOwner(user, process.env)) return json({ error: 'Only the site owner can see this.' }, 403);
  const db = getDb();
  await ensureSchema(db);
  if (req.method === 'GET') return json(await status(db));
  if (req.method === 'POST') {
    const parsed = await readJsonBody(req, 64_000);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body || {};
    if (body?.action !== 'reset') return json({ error: 'Unknown action.' }, 400);
    const r = await createReset(db, body.email);
    if (!r) return json({ error: 'No account uses that email.' }, 404);
    return json({ ok: true, ...r });
  }
  if (req.method !== 'PUT') return json({ error: 'Use GET, POST or PUT.' }, 405);
  const parsed = await readJsonBody(req, 64_000);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body || {};
  const [row] = await db.query(`SELECT value FROM app_settings WHERE key = 'access'`);
  const next = { ...(row?.value || {}) };
  if ('dailyLimit' in body) {
    if (body.dailyLimit === '' || body.dailyLimit === null || body.dailyLimit === undefined) {
      return json({ error: 'Daily answers must be between 0 (no limit) and 5000.' }, 400);
    }
    const n = Number(body.dailyLimit);
    if (!Number.isFinite(n) || n < 0 || n > 5000) return json({ error: 'Daily answers must be between 0 (no limit) and 5000.' }, 400);
    next.dailyLimit = Math.floor(n);
  }
  if ('signupsOpen' in body) next.signupsOpen = body.signupsOpen !== false;
  if ('maxAccounts' in body) {
    const n = Number(body.maxAccounts);
    if (body.maxAccounts !== null && body.maxAccounts !== '' && (!Number.isFinite(n) || n < 1)) return json({ error: 'Maximum accounts must be a positive number, or empty for no cap.' }, 400);
    next.maxAccounts = body.maxAccounts === null || body.maxAccounts === '' ? null : Math.floor(n);
  }
  if ('signupCode' in body) {
    const c = String(body.signupCode || '').trim();
    if (c && (c.length < 4 || c.length > 60 || /\s/.test(c))) return json({ error: 'Use a code of 4–60 characters with no spaces.' }, 400);
    next.signupCode = c || null; // empty: fall back to SIGNUP_CODE in Vercel
  }
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('access', $1, $2) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = $2`,
    [JSON.stringify(next), Date.now()],
  );
  invalidateAccess();
  return json({ ok: true, status: await status(db) });
}
