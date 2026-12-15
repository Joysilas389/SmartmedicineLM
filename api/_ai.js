/*
 * The live AI provider for a request: the owner's choice (stored in app_settings, applies to
 * everyone) plus automatic failover, and a small health record per provider so the owner can
 * see which one is serving, failing or out of credit. Settings and health are cached for a
 * minute per server instance, so switching never interrupts answers already being written.
 */
import { getProvider, resolveProvider, providerById, SWITCHABLE } from '../ai/providers/index.js';
import { isCreditError } from '../ai/providers/base.js';
import { getDb, dbConfigured, ensureSchema } from './_db.js';

const TTL = 180 * 1000;
let cache = { at: 0, choice: null, down: new Set() };
const okSeen = new Map(); // provider → last time a success was written (throttled)

export function invalidateAiCache() {
  cache = { at: 0, choice: null, down: new Set() };
}

/** Which providers to skip for now: out of credit in the last 30 min, or failing in the last 5. */
export function downFrom(rows, now = Date.now()) {
  const down = new Set();
  for (const r of rows) {
    const errAt = Number(r.last_error_at) || 0;
    const okAt = Number(r.last_ok) || 0;
    if (errAt > okAt && ((r.credit_out && now - errAt < 30 * 60 * 1000) || now - errAt < 5 * 60 * 1000)) down.add(r.provider);
  }
  return down;
}

/** Lightweight chat modes and generation tasks that can route to FAST_PROVIDER / FAST_MODEL. */
export const FAST_MODES = new Set(['concise', 'recall', 'spoterror']);
export const FAST_TASKS = new Set(['calc', 'pairs', 'dialogue']);

async function load(db) {
  if (Date.now() - cache.at < TTL) return cache;
  try {
    const [settingRows, health] = await Promise.race([
      (async () => {
        await ensureSchema(db);
        return Promise.all([
          db.query(`SELECT value FROM app_settings WHERE key = 'ai'`),
          db.query(`SELECT provider, last_ok, last_error_at, credit_out FROM ai_health`),
        ]);
      })(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('ai settings timeout')), 1000)),
    ]);
    const [setting] = settingRows;
    cache = { at: Date.now(), choice: setting?.value || null, down: downFrom(health) };
  } catch {
    // Database waking up or slow: fall back to previous choice / env defaults immediately, retry in 15s.
    cache = { at: Date.now() - TTL + 15000, choice: cache.choice, down: cache.down };
  }
  return cache;
}

/** Records how a provider did. Failures are written at once; successes at most every 5 min. */
export async function recordResult(db, provider, ok, err) {
  try {
    const now = Date.now();
    if (ok) {
      const wasDown = cache.down.has(provider);
      if (!wasDown && now - (okSeen.get(provider) || 0) < 5 * 60 * 1000) return;
      okSeen.set(provider, now);
      if (wasDown) cache.down.delete(provider);
      await db.query(
        `INSERT INTO ai_health (provider, last_ok, ok_count) VALUES ($1, $2, 1)
         ON CONFLICT (provider) DO UPDATE SET last_ok = $2, ok_count = ai_health.ok_count + 1, credit_out = false`,
        [provider, now],
      );
    } else {
      const message = String(err?.message || 'Request failed').slice(0, 300);
      const credit = isCreditError(err?.status, message);
      okSeen.delete(provider);
      cache.down.add(provider); // this instance stops sending work there straight away
      await db.query(
        `INSERT INTO ai_health (provider, last_error, last_error_at, credit_out, error_count) VALUES ($1, $2, $3, $4, 1)
         ON CONFLICT (provider) DO UPDATE SET last_error = $2, last_error_at = $3, credit_out = $4, error_count = ai_health.error_count + 1`,
        [provider, message, now, credit],
      );
    }
  } catch {
    /* health is best effort; never block an answer on it */
  }
}

/**
 * The choice for one request. Illustrated notes are drawn by Claude when the owner chose another
 * provider (DeepSeek, OpenAI) and left "Draw illustrations with Claude" on: the drawings are much
 * better, and the owner's main choice stays the backup.
 */
export function choiceFor(choice, env, { drawing = false } = {}) {
  if (!drawing || !choice?.primary || choice.primary === 'anthropic' || choice.drawWithClaude === false || !env.ANTHROPIC_API_KEY) return choice;
  return { ...choice, primary: 'anthropic', order: [choice.primary, ...(choice.order || []).filter((x) => x !== 'anthropic')] };
}

/** The provider for this request (async: reads the owner's choice). */
export async function liveProvider(env, task, opts = {}) {
  const fast = Boolean(opts.fast && !opts.drawing);
  if (!dbConfigured()) return resolveProvider(env, task, null, { fast });
  const db = getDb();
  const { choice, down } = await load(db);
  return resolveProvider(env, task, choiceFor(choice, env, opts), { down, fast, onResult: (id, ok, err) => recordResult(db, id, ok, err) });
}

/** Everything the owner's AI panel shows. */
export async function aiStatus(env) {
  const db = getDb();
  await ensureSchema(db);
  const [[setting], health] = await Promise.all([
    db.query(`SELECT value, updated_at FROM app_settings WHERE key = 'ai'`),
    db.query(`SELECT * FROM ai_health`),
  ]);
  const byId = Object.fromEntries(health.map((h) => [h.provider, h]));
  const down = downFrom(health);
  const providers = await Promise.all(
    SWITCHABLE.map(async (p) => {
      const h = byId[p.id] || {};
      let balance = null;
      if (p.id === 'deepseek' && env.DEEPSEEK_API_KEY) {
        try {
          balance = await providerById('deepseek', env).balance();
        } catch {
          balance = null;
        }
      }
      let models = null;
      if (p.id === 'gemini' && env.GEMINI_API_KEY) {
        try {
          models = await providerById('gemini', env).listModels();
        } catch {
          models = null;
        }
      }
      return {
        id: p.id,
        label: p.label,
        keyName: p.key,
        configured: Boolean(env[p.key]),
        model: env[p.key] ? providerById(p.id, env)?.model || null : null,
        lastOk: Number(h.last_ok) || null,
        lastError: h.last_error || null,
        lastErrorAt: Number(h.last_error_at) || null,
        creditOut: Boolean(h.credit_out),
        okCount: Number(h.ok_count) || 0,
        errorCount: Number(h.error_count) || 0,
        skipping: down.has(p.id),
        balance,
        models,
      };
    }),
  );
  const fallbackDefault = getProvider(env, 'chat');
  return {
    choice: setting?.value || null,
    updatedAt: Number(setting?.updated_at) || null,
    envDefault: fallbackDefault.id === 'openai-compatible' ? 'openai' : fallbackDefault.id,
    providers,
  };
}

export async function saveChoice(env, { primary, order, drawWithClaude }) {
  const ids = SWITCHABLE.map((p) => p.id);
  if (!ids.includes(primary)) throw Object.assign(new Error('Unknown provider.'), { status: 400 });
  if (!env[SWITCHABLE.find((p) => p.id === primary).key]) throw Object.assign(new Error(`Add ${SWITCHABLE.find((p) => p.id === primary).key} in Vercel first.`), { status: 400 });
  const clean = (Array.isArray(order) ? order : []).filter((x) => ids.includes(x) && x !== primary);
  const db = getDb();
  await ensureSchema(db);
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('ai', $1, $2) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = $2`,
    [JSON.stringify({ primary, order: clean, drawWithClaude: drawWithClaude !== false }), Date.now()],
  );
  invalidateAiCache();
  return { primary, order: clean, drawWithClaude: drawWithClaude !== false };
}
