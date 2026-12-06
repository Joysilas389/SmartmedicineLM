/*
 * GET /api/reviews → { reviews: [{ id, name, exam, rating, text, date }] }
 * Public: only feedback whose author allowed it AND the owner approved. First name and exam
 * only; never email or full name.
 */
import { json } from './_http.js';
import { getDb, dbConfigured } from './_db.js';
import { toPublicReview } from './_feedback.js';

export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (req.method !== 'GET') return json({ error: 'Use GET.' }, 405);
  if (!dbConfigured()) return json({ reviews: [] });
  try {
    const rows = await getDb().query(
      `SELECT id, rating, message, display_name, exam, created_at FROM feedback
        WHERE approved AND public_ok AND rating IS NOT NULL ORDER BY created_at DESC LIMIT 24`,
    );
    const res = json({ reviews: rows.map(toPublicReview) });
    res.headers.set('cache-control', 'public, max-age=120, s-maxage=300, stale-while-revalidate=1800');
    return res;
  } catch {
    // Table not created yet (no feedback so far) or database asleep: an empty list is fine.
    return json({ reviews: [] });
  }
}
