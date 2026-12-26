/*
 * GET /api/stats → { users: { total, new7, new30, active7, active30 }, feedback: { total, open, reviewsPending, public } }
 * Owner only (OWNER_EMAIL). Counts only: no names or emails. "Active" means signed in or
 * synced work in the period.
 */
import { json } from './_http.js';
import { getDb, ensureSchema } from './_db.js';
import { authEnabled, currentUser } from './_auth.js';
import { isOwner } from './_feedback.js';

export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (req.method !== 'GET') return json({ error: 'Use GET.' }, 405);
  if (!authEnabled()) return json({ error: 'Stats need the account database.' }, 404);
  let user;
  try {
    user = await currentUser(req);
  } catch (err) {
    console.error('[stats] currentUser failed:', err);
    return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
  }
  if (!user) return json({ error: 'Please sign in.', code: 'LOGIN' }, 401);
  if (!isOwner(user, process.env)) return json({ error: 'Only the site owner can see stats.' }, 403);
  const db = getDb();
  await ensureSchema(db);
  const now = Date.now();
  const since = now - 14 * 86400000;
  const [[u], [a], [f], daily, learners] = await Promise.all([
    db.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new7,
              count(*) FILTER (WHERE created_at > now() - interval '30 days')::int AS new30
         FROM users`,
    ),
    db.query(
      `SELECT count(*) FILTER (WHERE seen > now() - interval '7 days')::int AS active7,
              count(*) FILTER (WHERE seen > now() - interval '30 days')::int AS active30
         FROM (
           SELECT u.id, GREATEST(u.last_login, to_timestamp(LEAST(COALESCE(max(r.updated_at), 0), 4102444800000) / 1000.0)) AS seen
             FROM users u LEFT JOIN sync_records r ON r.user_id = u.id AND r.updated_at > $1
            GROUP BY u.id, u.last_login
         ) s`,
      [now - 31 * 86400000],
    ),
    db.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'new')::int AS open,
              count(*) FILTER (WHERE public_ok AND NOT approved)::int AS reviews_pending,
              count(*) FILTER (WHERE approved)::int AS public
         FROM feedback`,
    ),
    // Daily activity for the last 14 days (counts only).
    db.query(
      `WITH days AS (SELECT generate_series((now() - interval '13 days')::date, now()::date, interval '1 day')::date AS d),
       rec AS (
         SELECT user_id, store, data->>'role' AS role,
                to_timestamp(LEAST(COALESCE(
                  CASE WHEN (data->>'createdAt') ~ '^\\d{10,14}$' THEN (data->>'createdAt')::bigint END,
                  CASE WHEN (data->>'at') ~ '^\\d{10,14}$' THEN (data->>'at')::bigint END,
                  updated_at
                ), 4102444800000) / 1000.0)::date AS d
           FROM sync_records WHERE updated_at > $1 AND NOT deleted AND store IN ('messages','attempts','flashcards'))
       SELECT to_char(days.d, 'YYYY-MM-DD') AS day,
              (SELECT count(*) FROM users WHERE created_at::date = days.d)::int AS signups,
              (SELECT count(DISTINCT user_id) FROM rec WHERE rec.d = days.d)::int AS active,
              (SELECT count(*) FROM rec WHERE rec.d = days.d AND store = 'messages' AND role = 'assistant')::int AS answers,
              (SELECT count(*) FROM rec WHERE rec.d = days.d AND store = 'attempts')::int AS questions
         FROM days ORDER BY days.d`,
      [since],
    ),
    // Learners: who they are (email, as they signed up) and how much they use it, never what they wrote.
    db.query(
      `SELECT u.email, u.display_name, u.created_at, u.last_login, u.improve_opt_in,
              to_timestamp(LEAST(COALESCE(max(r.updated_at), 0), 4102444800000) / 1000.0) AS last_sync,
              count(*) FILTER (WHERE r.store = 'chats' AND NOT r.deleted)::int AS chats,
              count(*) FILTER (WHERE r.store = 'attempts' AND NOT r.deleted)::int AS questions,
              count(*) FILTER (WHERE r.store = 'flashcards' AND NOT r.deleted)::int AS cards,
              count(*) FILTER (WHERE r.store = 'documents' AND NOT r.deleted)::int AS documents
         FROM users u LEFT JOIN sync_records r ON r.user_id = u.id
        GROUP BY u.id ORDER BY GREATEST(u.last_login, to_timestamp(LEAST(COALESCE(max(r.updated_at), 0), 4102444800000) / 1000.0), u.created_at) DESC LIMIT 300`,
    ),
  ]);
  return json({
    daily,
    learners: learners.map((l) => {
      const seen = [l.last_login, l.last_sync && new Date(l.last_sync).getTime() > 0 ? l.last_sync : null, l.created_at].filter(Boolean).map((d) => new Date(d).getTime());
      return { email: l.email, name: l.display_name || '', joined: l.created_at, lastSeen: new Date(Math.max(...seen)).toISOString(), chats: l.chats, questions: l.questions, cards: l.cards, documents: l.documents, improve: l.improve_opt_in };
    }),
    users: { total: u.total, new7: u.new7, new30: u.new30, active7: a.active7, active30: a.active30 },
    feedback: { total: f.total, open: f.open, reviewsPending: f.reviews_pending, public: f.public },
  });
}
