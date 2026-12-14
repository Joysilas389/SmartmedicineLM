/*
 * /api/improvements: the owner's review queue for what the Python pipeline proposes.
 *   GET    ?status=pending|approved|rejected → { items }
 *   PATCH  { id, action: approve|reject|reopen } or { id, text?, topic? }
 *   DELETE ?id=…
 * Owner only (OWNER_EMAIL).
 */
import { json, readJsonBody } from './_http.js';
import { getDb, ensureSchema } from './_db.js';
import { authEnabled, currentUser, sameOrigin } from './_auth.js';
import { isOwner } from './_feedback.js';
import { IMPROVE_ACTIONS, validateImprovementEdit, runSummary } from './_improve.js';

export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (!authEnabled()) return json({ error: 'Needs the account database.' }, 404);
  if (req.method !== 'GET' && !sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);
  let user;
  try {
    user = await currentUser(req);
  } catch (err) {
    console.error('[improvements] currentUser failed:', err);
    return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
  }
  if (!user) return json({ error: 'Please sign in.', code: 'LOGIN' }, 401);
  if (!isOwner(user, process.env)) return json({ error: 'Only the site owner can review improvements.' }, 403);
  const db = getDb();
  await ensureSchema(db);

  if (req.method === 'GET') {
    const status = new URL(req.url).searchParams.get('status') || 'pending';
    const filter = ['pending', 'approved', 'rejected', 'all'].includes(status) ? status : 'pending';
    const [rows, [{ n }], [run]] = await Promise.all([
      db.query(
        `SELECT id, kind, topic, text, evidence, detail, status, created_at, decided_at FROM improvements WHERE ($1 = 'all' OR status = $1) ORDER BY evidence DESC, created_at DESC LIMIT 200`,
        [filter],
      ),
      db.query(`SELECT count(*)::int AS n FROM users WHERE improve_opt_in`),
      db.query(`SELECT created_at, learners, proposals, report FROM improve_runs ORDER BY created_at DESC LIMIT 1`),
    ]);
    return json({ optedIn: n, lastRun: runSummary(run), items: rows.map((r) => ({ id: String(r.id), kind: r.kind, topic: r.topic, text: r.text, evidence: r.evidence, detail: r.detail || {}, status: r.status, createdAt: r.created_at })) });
  }
  if (req.method === 'PATCH') {
    const parsed = await readJsonBody(req, 64_000);
    if (!parsed.ok) return parsed.response;
    const body = parsed.body;
    if (!/^\d+$/.test(String(body?.id || ''))) return json({ error: 'Missing id.' }, 400);
    if (body.action) {
      const act = typeof body.action === 'string' ? body.action : '';
      const status = Object.hasOwn(IMPROVE_ACTIONS, act) ? IMPROVE_ACTIONS[act] : null;
      if (!status) return json({ error: 'Unknown action.' }, 400);
      await db.query(`UPDATE improvements SET status = $2, decided_at = now() WHERE id = $1`, [body.id, status]);
      return json({ ok: true });
    }
    const v = validateImprovementEdit(body);
    if (!v.ok) return json({ error: v.error }, 400);
    if (v.value.text) await db.query(`UPDATE improvements SET text = $2 WHERE id = $1`, [body.id, v.value.text]);
    if (v.value.topic) await db.query(`UPDATE improvements SET topic = $2 WHERE id = $1`, [body.id, v.value.topic]);
    return json({ ok: true });
  }
  if (req.method === 'DELETE') {
    const id = new URL(req.url).searchParams.get('id');
    if (!/^\d+$/.test(String(id || ''))) return json({ error: 'Missing id.' }, 400);
    await db.query('DELETE FROM improvements WHERE id = $1', [id]);
    return json({ ok: true });
  }
  return json({ error: 'Method not allowed.' }, 405);
}
