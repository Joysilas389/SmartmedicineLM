/**
 * Feedback and reviews: validation and shaping, kept free of I/O so it can be tested.
 *
 * A learner sends feedback (stars, kind, message). They may also allow it to be shown as a
 * public review under their first name and exam. Nothing becomes public until the site owner
 * (OWNER_EMAIL) approves it, and only real submissions are ever shown.
 */
export const FEEDBACK_KINDS = ['praise', 'idea', 'bug', 'content'];
export const KIND_LABEL = { praise: 'Praise', idea: 'Idea', bug: 'Something broke', content: 'Wrong or unclear content' };
export const EXAMS = { step1: 'USMLE Step 1', step2: 'USMLE Step 2 CK', step3: 'USMLE Step 3', comlex: 'COMLEX', plab: 'PLAB', other: 'Medical student' };
export const MAX_MESSAGE = 2000;
export const DAILY_LIMIT = 5;

export const FEEDBACK_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS feedback (
    id bigserial PRIMARY KEY,
    user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    rating int,
    kind text NOT NULL,
    message text NOT NULL,
    public_ok boolean NOT NULL DEFAULT false,
    display_name text,
    exam text,
    page text,
    status text NOT NULL DEFAULT 'new',
    approved boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS feedback_public_idx ON feedback (approved, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS feedback_user_idx ON feedback (user_id, created_at DESC)`,
];

const clean = (s, max) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, max);

/** First name only, letters and simple punctuation: a public review never shows a full name or email. */
export function firstName(s) {
  const word = clean(s, 60).split(/[\s@]+/)[0] || '';
  const ok = word.replace(/[^\p{L}\p{M}'’.-]/gu, '').slice(0, 24);
  return ok ? ok[0].toUpperCase() + ok.slice(1) : '';
}

/** → { ok: true, value } or { ok: false, error } */
export function validateFeedback(body = {}) {
  const kind = FEEDBACK_KINDS.includes(body.kind) ? body.kind : null;
  if (!kind) return { ok: false, error: 'Choose what kind of feedback this is.' };
  const message = clean(body.message, MAX_MESSAGE);
  if (message.length < 5) return { ok: false, error: 'Please write a little more (at least a few words).' };
  let rating = body.rating == null || body.rating === '' ? null : Math.round(Number(body.rating));
  if (rating != null && !(rating >= 1 && rating <= 5)) return { ok: false, error: 'Rating must be 1 to 5 stars.' };
  const publicOk = Boolean(body.publicOk) && rating != null;
  const displayName = publicOk ? firstName(body.displayName) : '';
  if (publicOk && !displayName) return { ok: false, error: 'Add your first name to show this as a review, or untick that box.' };
  const exam = publicOk && EXAMS[body.exam] ? body.exam : publicOk ? 'other' : null;
  return { ok: true, value: { kind, message, rating, publicOk, displayName: displayName || null, exam, page: clean(body.page, 80) || null } };
}

/** The only fields that ever leave the server publicly. */
export function toPublicReview(row) {
  return {
    id: String(row.id),
    name: firstName(row.display_name) || 'A learner',
    exam: EXAMS[row.exam] || EXAMS.other,
    rating: Math.min(5, Math.max(1, Number(row.rating) || 5)),
    text: clean(row.message, 600),
    date: new Date(row.created_at).toISOString().slice(0, 10),
  };
}

export const ownerEmails = (env = {}) =>
  String(env.OWNER_EMAIL || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

export const isOwner = (user, env = {}) => Boolean(user?.email && ownerEmails(env).includes(String(user.email).toLowerCase()));

/** Owner actions on one item. */
export const OWNER_ACTIONS = { approve: { approved: true }, unapprove: { approved: false }, done: { status: 'done' }, reopen: { status: 'new' } };
