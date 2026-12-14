/*
 * /api/feedback
 *   POST   { kind, message, rating?, publicOk?, displayName?, exam?, page? }   signed-in learner
 *   GET    → { items }                     owner only (OWNER_EMAIL): the inbox
 *   PATCH  { id, action: approve|unapprove|done|reopen }                       owner only
 *   DELETE ?id=…                                                              owner only
 */
import { json, readJsonBody } from './_http.js';
import { getDb, ensureSchema } from './_db.js';
import { authEnabled, currentUser, sameOrigin } from './_auth.js';
import { validateFeedback, isOwner, OWNER_ACTIONS, DAILY_LIMIT } from './_feedback.js';

export const config = { runtime: 'edge' };

export const _resetFeedbackTable = () => {};

export default async function handler(req) {
  if (!authEnabled()) return json({ error: 'Feedback needs the account database.' }, 404);
  if (req.method !== 'GET' && !sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);
  let user;
  try {
    user = await currentUser(req);
  } catch (err) {
    console.error('[feedback] currentUser failed:', err);
    return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
  }
  if (!user) return json({ error: 'Please sign in to send feedback.', code: 'LOGIN' }, 401);
  const db = getDb();
  await ensureSchema(db);

  if (req.method === 'POST') {
    const parsed = await readJsonBody(req, 64_000);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    const v = validateFeedback(body);
    if (!v.ok) return json({ error: v.error }, 400);
    const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM feedback WHERE user_id = $1 AND created_at > now() - interval '1 day'`, [user.id]);
    if (n >= DAILY_LIMIT) return json({ error: 'Thank you! You have sent a lot of feedback today; please try again tomorrow.' }, 429);
    const f = v.value;
    const rows = await db.query(
      `INSERT INTO feedback (user_id, rating, kind, message, public_ok, display_name, exam, page) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [user.id, f.rating, f.kind, f.message, f.publicOk, f.displayName, f.exam, f.page],
    );
    return json({ ok: true, id: String(rows[0].id) });
  }

  if (!isOwner(user, process.env)) return json({ error: 'Only the site owner can see feedback.' }, 403);

  if (req.method === 'GET') {
    const rows = await db.query(
      `SELECT f.id, f.rating, f.kind, f.message, f.public_ok, f.display_name, f.exam, f.page, f.status, f.approved, f.created_at, u.email
         FROM feedback f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC LIMIT 300`,
    );
    return json({
      items: rows.map((r) => ({
        id: String(r.id), rating: r.rating, kind: r.kind, message: r.message, publicOk: r.public_ok, displayName: r.display_name,
        exam: r.exam, page: r.page, status: r.status, approved: r.approved, createdAt: r.created_at, email: r.email || '',
      })),
    });
  }
  if (req.method === 'PATCH') {
    const parsed = await readJsonBody(req, 64_000);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    const act = typeof body?.action === 'string' ? body.action : '';
    const change = Object.hasOwn(OWNER_ACTIONS, act) ? OWNER_ACTIONS[act] : null;
    if (!change || !/^\d+$/.test(String(body?.id || ''))) return json({ error: 'Unknown action.' }, 400);
    // A review can only be approved when its author allowed it to be public.
    if (change.approved) {
      const r = await db.query('SELECT public_ok FROM feedback WHERE id = $1', [body.id]);
      if (!r[0]?.public_ok) return json({ error: 'The author did not allow this to be shown publicly.' }, 400);
    }
    const [col, val] = Object.entries(change)[0];
    await db.query(`UPDATE feedback SET ${col === 'approved' ? 'approved' : 'status'} = $2 WHERE id = $1`, [body.id, val]);
    return json({ ok: true });
  }
  if (req.method === 'DELETE') {
    const id = new URL(req.url).searchParams.get('id');
    if (!/^\d+$/.test(String(id || ''))) return json({ error: 'Missing id.' }, 400);
    await db.query('DELETE FROM feedback WHERE id = $1', [id]);
    return json({ ok: true });
  }
  return json({ error: 'Method not allowed.' }, 405);
}
