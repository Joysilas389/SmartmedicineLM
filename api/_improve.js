/**
 * "Help improve SmartMedicineLM": opt-in learning from use, kept free of I/O.
 *
 * Learners who switch it on (off by default) let the developer's Python pipeline
 * (tools/improve) read their questions, the answers, ratings, reported errors and question
 * results, with names and emails removed. Uploaded documents are never read. The pipeline
 * proposes improvements; nothing reaches learners until the owner approves it. Approved
 * corrections are then checked by every answer on that topic.
 */
export const IMPROVE_SCHEMA = [
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS improve_opt_in boolean NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS improvements (
    id bigserial PRIMARY KEY,
    kind text NOT NULL DEFAULT 'correction',
    topic text NOT NULL,
    text text NOT NULL,
    evidence int NOT NULL DEFAULT 0,
    detail jsonb NOT NULL DEFAULT '{}',
    status text NOT NULL DEFAULT 'pending',
    created_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz
  )`,
  `CREATE INDEX IF NOT EXISTS improvements_status_idx ON improvements (status, kind)`,
  `CREATE TABLE IF NOT EXISTS improve_runs (
    id bigserial PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    learners int NOT NULL DEFAULT 0,
    proposals int NOT NULL DEFAULT 0,
    report jsonb NOT NULL DEFAULT '{}'
  )`,
];

/** The parts of a pipeline report the Owner dashboard shows (small, no free text from learners). */
export function runSummary(row) {
  if (!row) return null;
  const r = row.report || {};
  return {
    at: row.created_at,
    learners: row.learners,
    proposals: row.proposals,
    counts: r.counts || {},
    topTopics: (r.top_topics || []).slice(0, 8),
    confusing: (r.confusing || []).slice(0, 6).map((c) => ({ topic: c.topic, lost: c.lost, lostRate: c.lost_rate })),
    reported: (r.reported || []).slice(0, 6).map((x) => ({ topic: x.topic, count: x.count })),
    weakSubjects: (r.by_subject || []).filter((x) => x.attempts >= 5).slice(0, 5),
    weakSystems: (r.by_system || []).filter((x) => x.attempts >= 5).slice(0, 5),
  };
}

export const IMPROVE_KINDS = ['correction', 'teaching'];
export const IMPROVE_ACTIONS = { approve: 'approved', reject: 'rejected', reopen: 'pending' };

const words = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);

/**
 * Which approved items apply to this request? An item matches when every significant word
 * of its topic appears in the learner's message or the detected subjects.
 */
export function matchImprovements(items, text, subjects = []) {
  const hay = new Set([...words(text), ...subjects.flatMap(words)]);
  return (Array.isArray(items) ? items : [])
    .filter((it) => {
      const need = words(it.topic);
      return need.length > 0 && need.every((w) => hay.has(w) || hay.has(w.replace(/s$/, '')) || hay.has(`${w}s`));
    })
    .slice(0, 4);
}

/** Prompt block for approved items (owner-reviewed, so stated as guidance, not as claims). */
export function improvementsInstructions(items) {
  const list = (Array.isArray(items) ? items : []).filter((i) => i && i.text);
  if (!list.length) return '';
  const fix = list.filter((i) => i.kind === 'correction').map((i) => `- ${i.topic}: ${String(i.text).replace(/[\n\r]+/g, ' ').slice(0, 400)}`);
  const teach = list.filter((i) => i.kind === 'teaching').map((i) => `- ${i.topic}: ${String(i.text).replace(/[\n\r]+/g, ' ').slice(0, 400)}`);
  const parts = [];
  if (fix.length) parts.push(`REVIEWED CORRECTIONS (checked by the SmartMedicineLM team after learners reported problems; follow them):\n${fix.join('\n')}`);
  if (teach.length) parts.push(`TEACHING NOTES from learner feedback (where learners got lost before; apply them):\n${teach.join('\n')}`);
  return parts.join('\n\n');
}

export function validateImprovementEdit(body = {}) {
  const text = String(body.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  const topic = String(body.topic ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (body.text !== undefined && text.length < 10) return { ok: false, error: 'Write at least a short sentence.' };
  if (body.topic !== undefined && topic.length < 2) return { ok: false, error: 'Give the topic.' };
  return { ok: true, value: { ...(body.text !== undefined ? { text } : {}), ...(body.topic !== undefined ? { topic } : {}) } };
}
