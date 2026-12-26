/*
 * POST /api/sync  { cursor, changes: [{ store, id, data, updatedAt, deleted }] }
 *   → { cursor, changes: [...], more, accepted }
 * Local-first sync: every device keeps its full IndexedDB copy; this endpoint stores the
 * latest version of each record per user (last write wins on updatedAt) and returns what
 * changed since the device's cursor.
 */
import { json, readJsonBody } from './_http.js';
import { getDb, ensureSchema } from './_db.js';
import { authEnabled, currentUser, sameOrigin } from './_auth.js';

export const config = { runtime: 'edge' };

export const SYNC_STORES = ['chats', 'messages', 'documents', 'chunks', 'flashcards', 'questions', 'blocks', 'attempts', 'mastery', 'graph', 'reviews', 'boards', 'highlights', 'bookmarks', 'scores', 'reports', 'settings', 'study'];
const MAX_BODY_BYTES = 4_000_000;
const MAX_CHANGES = 1000;
const MAX_RECORD_BYTES = 1_000_000;
const MAX_RESPONSE_BYTES = 3_000_000;
const PAGE = 400;

export default async function handler(req) {
  if (!authEnabled()) return json({ error: 'Sync needs a database. See docs/DEPLOY.md.' }, 404);
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  if (!sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);
  let user;
  try {
    user = await currentUser(req);
  } catch (err) {
    console.error('[sync] currentUser failed:', err);
    return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
  }
  if (!user) return json({ error: 'Please sign in.', code: 'LOGIN' }, 401);

  const parsed = await readJsonBody(req, MAX_BODY_BYTES, { allowGzip: true, tooLargeMessage: 'Sync batch is too large.' });
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  // The device says which account its data belongs to (it may start syncing from a remembered
  // profile before the sign-in check returns). Never write one account's data into another.
  if (body?.expect && body.expect !== user.id) return json({ error: 'This device belongs to a different account.', code: 'ACCOUNT_MISMATCH' }, 409);
  const db = getDb();
  await ensureSchema(db);

  const incoming = Array.isArray(body?.changes) ? body.changes : [];
  if (incoming.length > MAX_CHANGES) return json({ error: `Send at most ${MAX_CHANGES} changes per request.` }, 413);
  const MAX_TS = Math.min(4102444800000, Date.now() + 86_400_000 * 2); // clamp at +2 days (max year 2100)
  const dedup = new Map();
  const rejected = [];
  for (const c of incoming) {
    const rawTs = Number(c?.updatedAt);
    const ts = Number.isFinite(rawTs) ? Math.round(rawTs) : 0;
    const ok =
      c &&
      SYNC_STORES.includes(c.store) &&
      typeof c.id === 'string' &&
      c.id.length > 0 &&
      c.id.length <= 200 &&
      !c.id.includes('\u0000') &&
      Number.isSafeInteger(ts) &&
      ts > 0 &&
      ts <= MAX_TS;
    let serialized = '';
    if (ok && !c.deleted) {
      try {
        serialized = JSON.stringify(c.data ?? null);
      } catch {
        rejected.push(c?.id ?? null);
        continue;
      }
    }
    if (!ok || serialized.length > MAX_RECORD_BYTES || serialized.includes('\\u0000') || serialized.includes('\u0000')) {
      rejected.push(c?.id ?? null);
      continue;
    }
    const row = { store: c.store, id: c.id, data: c.deleted ? null : c.data, updated_at: ts, deleted: Boolean(c.deleted) };
    const key = `${row.store}\0${row.id}`;
    const prev = dedup.get(key);
    if (!prev || row.updated_at >= prev.updated_at) dedup.set(key, row);
  }
  const rows = [...dedup.values()];
  const rawCursor = Number(body?.cursor);
  const cursor = Number.isSafeInteger(rawCursor) && rawCursor >= 0 ? rawCursor : 0;
  let pushedSeqs = [];
  let out = [];
  try {
    if (rows.length) {
      const written = await db.query(
        `INSERT INTO sync_records (user_id, store, id, data, updated_at, deleted, seq)
         SELECT $1, r.store, r.id, r.data, r.updated_at, r.deleted, nextval('sync_seq')
         FROM jsonb_to_recordset($2::jsonb) AS r(store text, id text, data jsonb, updated_at bigint, deleted boolean)
         ON CONFLICT (user_id, store, id) DO UPDATE
           SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at, deleted = EXCLUDED.deleted, seq = EXCLUDED.seq
           WHERE sync_records.updated_at < EXCLUDED.updated_at
         RETURNING seq`,
        [user.id, JSON.stringify(rows)]
      );
      pushedSeqs = written.map((r) => Number(r.seq)).filter((n) => Number.isFinite(n));
    }

    out = pushedSeqs.length
      ? await db.query(
          'SELECT store, id, data, updated_at, deleted, seq FROM sync_records WHERE user_id = $1 AND seq > $2 AND NOT (seq = ANY($3::bigint[])) ORDER BY seq LIMIT $4',
          [user.id, cursor, pushedSeqs, PAGE]
        )
      : await db.query(
          'SELECT store, id, data, updated_at, deleted, seq FROM sync_records WHERE user_id = $1 AND seq > $2 ORDER BY seq LIMIT $3',
          [user.id, cursor, PAGE]
        );
  } catch (err) {
    console.error('[sync] query failed:', err);
    return json({ error: 'Sync service temporarily unavailable. Please try again shortly.' }, 503);
  }
  const changes = [];
  let bytes = 0;
  let last = cursor;
  for (const r of out) {
    const item = { store: r.store, id: r.id, data: r.data, updatedAt: Number(r.updated_at), deleted: r.deleted };
    const size = JSON.stringify(item).length;
    if (changes.length && bytes + size > MAX_RESPONSE_BYTES) break;
    bytes += size;
    changes.push(item);
    last = Number(r.seq);
  }
  const more = changes.length < out.length || out.length === PAGE;
  // Advance past our own pushed writes ONLY when they are contiguous with `last` (no gap where
  // another device's uncommitted transaction could hold an intermediate sync_seq).
  if (!more && pushedSeqs.length) {
    const sorted = [...pushedSeqs].sort((a, b) => a - b);
    if (sorted[0] === last + 1 && sorted[sorted.length - 1] === last + sorted.length) {
      last = sorted[sorted.length - 1];
    }
  }
  return json({ cursor: last, changes, more, accepted: rows.length, rejected });
}
