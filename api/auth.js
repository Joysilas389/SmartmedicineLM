/*
 * POST /api/auth  { action: 'signup' | 'login' | 'logout' | 'delete', email, password, name, signupCode }
 * GET  /api/auth  → { enabled, user }
 */
import { json, readJsonBody } from './_http.js';
import { loadAccess, signupRefusal, useReset } from './_limits.js';
import { getDb, ensureSchema } from './_db.js';
import { authEnabled, loginRequired, hashPassword, verifyPassword, signSession, cookieFor, currentUser, sameOrigin, invalidateUserCache } from './_auth.js';
import { isOwner } from './_feedback.js';

export const config = { runtime: 'edge' };

const MAX_FAILS = 8;
const LOCK_MINUTES = 15;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

const publicUser = (u) => (u ? { id: u.id, email: u.email, name: u.display_name || '', createdAt: u.created_at, owner: isOwner(u, process.env) || undefined, improve: Boolean(u.improve_opt_in) } : null);

function withCookie(body, cookie, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': cookie },
  });
}

export default async function handler(req) {
  if (!authEnabled()) return json({ enabled: false, user: null });
  const db = getDb();
  try {
    await ensureSchema(db);
  } catch (err) {
    console.error('[auth] database unreachable:', err);
    return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
  }

  if (req.method === 'GET') {
    const [user, access] = await Promise.all([currentUser(req).catch(() => null), loadAccess(db)]);
    return json({ enabled: true, loginRequired: loginRequired(), signupCode: Boolean(access.signupCode), signupsOpen: access.signupsOpen, user: publicUser(user) });
  }
  if (req.method !== 'POST') return json({ error: 'Use GET or POST.' }, 405);
  if (!sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);

  const parsed = await readJsonBody(req, 64_000);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const action = body?.action;
  const email = String(body?.email || '').trim().toLowerCase();
  const password = String(body?.password || '');

  if (action === 'logout') return withCookie({ ok: true }, cookieFor('', req, 0));
  if (action === 'improve') {
    // Opt in or out of "Help improve SmartMedicineLM" (off by default).
    let user;
    try {
      user = await currentUser(req);
    } catch (err) {
      console.error('[auth] currentUser failed:', err);
      return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
    }
    if (!user) return json({ error: 'Please sign in.', code: 'LOGIN' }, 401);
    const on = body?.on === true;
    await db.query('UPDATE users SET improve_opt_in = $2 WHERE id = $1', [user.id, on]);
    invalidateUserCache(user.id);
    return json({ ok: true, improve: on });
  }

  if (action === 'signup') {
    const [refused, existing] = await Promise.all([
      signupRefusal(db, body.signupCode),
      EMAIL_RE.test(email) ? db.query('SELECT id FROM users WHERE email = $1', [email]) : Promise.resolve([]),
    ]);
    if (refused) return json({ error: refused.error, field: refused.field }, refused.status);
    if (!EMAIL_RE.test(email)) return json({ error: 'Enter a valid email address.', field: 'email' }, 400);
    if (password.length < 8) return json({ error: 'Use a password of at least 8 characters.', field: 'password' }, 400);
    if (password.length > 200) return json({ error: 'That password is too long.', field: 'password' }, 400);
    if (existing.length) return json({ error: 'An account with this email already exists. Sign in instead.', field: 'email' }, 409);
    const name = String(body.name || '').trim().slice(0, 80) || null;
    let rows;
    try {
      rows = await db.query(
        'INSERT INTO users (email, display_name, password_hash, last_login) VALUES ($1, $2, $3, now()) RETURNING id, email, display_name, session_version, created_at, improve_opt_in',
        [email, name, await hashPassword(password)]
      );
    } catch (err) {
      if (err?.code === '23505') return json({ error: 'An account with this email already exists. Sign in instead.', field: 'email' }, 409);
      throw err;
    }
    return withCookie({ user: publicUser(rows[0]) }, cookieFor(await signSession(rows[0]), req));
  }

  if (action === 'reset') {
    // A one-time code from the site owner, then a new password. Every other session is signed out.
    if (password.length < 8) return json({ error: 'Use a password of at least 8 characters.', field: 'password' }, 400);
    if (password.length > 200) return json({ error: 'That password is too long.', field: 'password' }, 400);
    const r = await useReset(db, email, body?.code);
    if (r.error) return json({ error: r.error, field: 'code' }, 400);
    const [u] = await db.query(
      `UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL, session_version = COALESCE(session_version, 1) + 1, last_login = now()
       WHERE id = $1 RETURNING id, email, display_name, session_version, created_at, improve_opt_in`,
      [r.user.id, await hashPassword(password)],
    );
    invalidateUserCache(u.id);
    return withCookie({ user: publicUser(u) }, cookieFor(await signSession(u), req));
  }

  if (action === 'login') {
    const rows = await db.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    const wrong = () => json({ error: 'Email or password is incorrect.' }, 401);
    if (!user || !user.password_hash) {
      await hashPassword(password); // same work either way, so timing doesn't reveal which emails exist
      return wrong();
    }
    if (user.locked_until && new Date(user.locked_until) > new Date())
      return json({ error: `Too many attempts. Try again in ${LOCK_MINUTES} minutes.` }, 429);
    if (!(await verifyPassword(password, user.password_hash))) {
      await db.query(
        `UPDATE users
            SET failed_logins = CASE WHEN COALESCE(failed_logins, 0) + 1 >= $2 THEN 0 ELSE COALESCE(failed_logins, 0) + 1 END,
                locked_until = CASE WHEN COALESCE(failed_logins, 0) + 1 >= $2 THEN now() + interval '${LOCK_MINUTES} minutes' ELSE locked_until END
          WHERE id = $1`,
        [user.id, MAX_FAILS]
      );
      return wrong();
    }
    await db.query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login = now() WHERE id = $1', [user.id]);
    return withCookie({ user: publicUser(user) }, cookieFor(await signSession(user), req));
  }

  if (action === 'logout_all' || action === 'delete') {
    let user;
    try {
      user = await currentUser(req);
    } catch (err) {
      console.error('[auth] currentUser failed:', err);
      return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
    }
    if (!user) return json({ error: 'Please sign in first.', code: 'LOGIN' }, 401);
    if (action === 'logout_all') {
      await db.query('UPDATE users SET session_version = session_version + 1 WHERE id = $1', [user.id]);
      invalidateUserCache(user.id);
      return withCookie({ ok: true }, cookieFor('', req, 0));
    }
    const full = (await db.query('SELECT password_hash FROM users WHERE id = $1', [user.id]))[0];
    if (!(await verifyPassword(password, full?.password_hash))) return json({ error: 'Password is incorrect.', field: 'password' }, 401);
    await Promise.all([
      db.query('DELETE FROM password_resets WHERE user_id = $1', [user.id]).catch(() => {}),
      db.query('DELETE FROM ai_usage WHERE user_id = $1', [user.id]).catch(() => {}),
    ]);
    await db.query('DELETE FROM users WHERE id = $1', [user.id]); // cascades to synced data
    invalidateUserCache(user.id);
    return withCookie({ ok: true, deleted: true }, cookieFor('', req, 0));
  }

  return json({ error: 'Unknown action.' }, 400);
}
