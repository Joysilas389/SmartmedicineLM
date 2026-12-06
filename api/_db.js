/*
 * Database access for accounts and sync (optional). Enabled when DATABASE_URL is set
 * (Vercel → Storage → Postgres/Neon adds it automatically). Uses Neon's HTTP driver,
 * which works in edge functions. Tables are created on first use, so no manual migration
 * is needed; database/migrations/003_accounts_sync.sql contains the same statements.
 */
import { neon } from '@neondatabase/serverless';
import { IMPROVE_SCHEMA } from './_improve.js';
import { FEEDBACK_SCHEMA } from './_feedback.js';

let testDb = null;
let cached = null;
let schemaReady = null;

/** Tests inject a { query(text, params) → rows } adapter backed by a real PostgreSQL. */
export function setTestDb(adapter) {
  testDb = adapter;
  schemaReady = null;
}

export const dbConfigured = () => Boolean(testDb || process.env.DATABASE_URL || process.env.POSTGRES_URL);

export function getDb() {
  if (testDb) return testDb;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) return null;
  if (!cached) {
    const sql = neon(url);
    cached = { query: (text, params = []) => sql.query(text, params) };
  }
  return cached;
}

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text UNIQUE NOT NULL,
    display_name text,
    exam_target text,
    exam_date date,
    settings jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_logins int NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until timestamptz`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login timestamptz`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version int NOT NULL DEFAULT 1`,
  `CREATE SEQUENCE IF NOT EXISTS sync_seq`,
  `CREATE TABLE IF NOT EXISTS sync_records (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    store text NOT NULL,
    id text NOT NULL,
    data jsonb,
    updated_at bigint NOT NULL,
    deleted boolean NOT NULL DEFAULT false,
    seq bigint NOT NULL DEFAULT nextval('sync_seq'),
    PRIMARY KEY (user_id, store, id)
  )`,
  `CREATE INDEX IF NOT EXISTS sync_records_seq_idx ON sync_records (user_id, seq)`,
  `CREATE INDEX IF NOT EXISTS sync_records_updated_idx ON sync_records (updated_at DESC) WHERE NOT deleted`,
  `CREATE INDEX IF NOT EXISTS sync_records_user_updated_idx ON sync_records (user_id, updated_at DESC)`,
  ...IMPROVE_SCHEMA, // opt-in improvement learning (tools/improve)
  ...FEEDBACK_SCHEMA, // learner feedback and approved public reviews
  `CREATE INDEX IF NOT EXISTS feedback_created_idx ON feedback (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS users_created_idx ON users (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS users_improve_opt_in_idx ON users (id) WHERE improve_opt_in`,
  `CREATE INDEX IF NOT EXISTS improvements_status_evidence_idx ON improvements (status, evidence DESC, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS improve_runs_created_idx ON improve_runs (created_at DESC)`,
  // the owner's AI provider choice (applies to everyone) and each provider's recent health
  `CREATE TABLE IF NOT EXISTS password_resets (
    user_id uuid PRIMARY KEY,
    code_hash text NOT NULL,
    expires_at timestamptz NOT NULL,
    attempts int NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS ai_usage (
    user_id uuid NOT NULL,
    day date NOT NULL,
    count int NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, day)
  )`,
  `CREATE INDEX IF NOT EXISTS ai_usage_day_idx ON ai_usage (day)`,
  `CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at bigint NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ai_health (
    provider text PRIMARY KEY,
    last_ok bigint,
    last_error text,
    last_error_at bigint,
    credit_out boolean NOT NULL DEFAULT false,
    ok_count integer NOT NULL DEFAULT 0,
    error_count integer NOT NULL DEFAULT 0
  )`,
];

/** A fingerprint of SCHEMA: when the statements change, the next request migrates once. */
export const SCHEMA_VERSION = (() => {
  let h = 5381;
  for (const ch of SCHEMA.join('\n')) h = ((h << 5) + h + ch.charCodeAt(0)) | 0;
  return `v${SCHEMA.length}-${(h >>> 0).toString(36)}`;
})();

const META = `CREATE TABLE IF NOT EXISTS sm_meta (key text PRIMARY KEY, value text NOT NULL)`;
// The version only counts if every table is really there (a table dropped by hand re-migrates).
const TABLES = [...new Set(SCHEMA.map((s) => /CREATE TABLE IF NOT EXISTS (\w+)/.exec(s)?.[1]).filter(Boolean))];
const CHECK = `SELECT value FROM sm_meta WHERE key = 'schema'${TABLES.map((t) => ` AND to_regclass('${t}') IS NOT NULL`).join('')}`;

/**
 * Makes sure the account/sync tables exist, once per server instance. Fast path: ONE quick
 * query reads the stored schema version; only when it is missing or out of date are the
 * migration statements run (once), and the version recorded. Start-up used to run every
 * statement one by one on each fresh instance, which made sign-in checks slow.
 */
export function ensureSchema(db = getDb()) {
  schemaReady ||= (async () => {
    let current = null;
    try {
      current = (await db.query(CHECK))[0]?.value ?? null;
    } catch {
      current = null; // the table does not exist yet: first run
    }
    if (current === SCHEMA_VERSION) return;
    for (const stmt of SCHEMA) await db.query(stmt);
    await db.query(META);
    await db.query(
      `INSERT INTO sm_meta (key, value) VALUES ('schema', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [SCHEMA_VERSION]
    );
  })().catch((err) => {
    schemaReady = null;
    throw err;
  });
  return schemaReady;
}
