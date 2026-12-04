/*
 * GET /api/stats → { users: { total, new7, new30, active7, active30 }, feedback: { total, open, reviewsPending, public } }
 * Owner only (OWNER_EMAIL). Counts only: no names or emails. "Active" means signed in or
 * synced work in the period.
 */
import { json } from './_http.js';
import { getDb, ensureSchema } from './_db.js';
import { authEnabled, currentUser } from './_auth.js';
import { isOwner, FEEDBACK_SCHEMA } from './_feedback.js';

export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (req.method !== 'GET') return json({ error: 'Use GET.' }, 405);
  if (!authEnabled()) return json({ error: 'Stats need the account database.' }, 404);
  let user;
  try {
    user = await currentUser(req);
  } catch (err) {
    return json({ error: `Account service unavailable: ${err.message}` }, 503);
  }
  if (!user) return json({ error: 'Please sign in.', code: 'LOGIN' }, 401);
  if (!isOwner(user, process.env)) return json({ error: 'Only the site owner can see stats.' }, 403);
  const db = getDb();
  await ensureSchema(db);
  for (const s of FEEDBACK_SCHEMA) await db.query(s);
  const now = Date.now();
  const [u] = await db.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new7,
            count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS new30
       FROM users`,
  );
  const [a] = await db.query(
    `SELECT count(*) FILTER (WHERE seen > now() - interval '7 days')::int AS active7,
            count(*) FILTER (WHERE seen > now() - interval '30 days')::int AS active30
       FROM (
         SELECT u.id, GREATEST(u.last_login, to_timestamp(COALESCE(max(r.updated_at), 0) / 1000.0)) AS seen
           FROM users u LEFT JOIN sync_records r ON r.user_id = u.id AND r.updated_at > $1
          GROUP BY u.id, u.last_login
       ) s`,
    [now - 31 * 86400000],
  );
  const [f] = await db.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'new')::int AS open,
            count(*) FILTER (WHERE public_ok AND NOT approved)::int AS reviews_pending,
            count(*) FILTER (WHERE approved)::int AS public
       FROM feedback`,
  );
  return json({
    users: { total: u.total, new7: u.new7, new30: u.new30, active7: a.active7, active30: a.active30 },
    feedback: { total: f.total, open: f.open, reviewsPending: f.reviews_pending, public: f.public },
  });
}
