/*
 * GET /api/pulse → { week: { questions, lessons, learners } }
 * Public, totals only: how much studying happened on SmartMedicineLM in the last 7 days
 * (questions answered, lessons taught, learners active). No names, emails or content. The
 * home page shows it only once the numbers are meaningful, and never invents any.
 */
import { json } from './_http.js';
import { getDb, dbConfigured } from './_db.js';

export const config = { runtime: 'edge' };
const WEEK = 7 * 24 * 60 * 60 * 1000;

export default async function handler(req) {
  if (req.method !== 'GET') return json({ error: 'Use GET.' }, 405);
  const empty = { week: { questions: 0, lessons: 0, learners: 0 } };
  if (!dbConfigured()) return json(empty);
  try {
    const since = Date.now() - WEEK;
    const [row] = await getDb().query(
      `SELECT
         COUNT(*) FILTER (WHERE store = 'attempts') AS questions,
         COUNT(*) FILTER (WHERE store = 'messages' AND data->>'role' = 'assistant') AS lessons,
         COUNT(DISTINCT user_id) AS learners
       FROM sync_records WHERE updated_at > $1 AND NOT deleted AND store IN ('attempts', 'messages', 'flashcards')`,
      [since],
    );
    const res = json({ week: { questions: Number(row?.questions) || 0, lessons: Number(row?.lessons) || 0, learners: Number(row?.learners) || 0 } });
    res.headers.set('cache-control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=3600');
    return res;
  } catch {
    return json(empty); // database asleep or not set up: show nothing rather than guess
  }
}
