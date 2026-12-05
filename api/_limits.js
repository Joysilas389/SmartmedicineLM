/*
 * Owner controls for a shared sign-up code: how many AI answers each learner gets per day,
 * whether sign-ups are open, the code itself, and a cap on the number of accounts.
 * Stored in app_settings ('access'); the dashboard value wins over SIGNUP_CODE in Vercel.
 */
import { isOwner } from './_feedback.js';

export const DEFAULT_DAILY = 200; // a long study day, with room for the background pre-loading of practice cases
const TTL = 60 * 1000;
let cache = { at: 0, value: null };

export const today = (now = new Date()) => now.toISOString().slice(0, 10);
export const invalidateAccess = () => (cache = { at: 0, value: null });

export function normaliseAccess(v = {}, env = {}) {
  const daily = Number(v.dailyLimit);
  const max = Number(v.maxAccounts);
  const code = typeof v.signupCode === 'string' ? v.signupCode.trim() : null;
  return {
    dailyLimit: Number.isFinite(daily) && daily >= 0 ? Math.floor(daily) : DEFAULT_DAILY, // 0 = no limit
    signupsOpen: v.signupsOpen !== false,
    maxAccounts: Number.isFinite(max) && max > 0 ? Math.floor(max) : null,
    signupCode: code || env.SIGNUP_CODE || null,
    codeSource: code ? 'dashboard' : env.SIGNUP_CODE ? 'vercel' : null,
  };
}

export async function loadAccess(db, env = process.env) {
  if (Date.now() - cache.at < TTL && cache.value) return cache.value;
  let raw = {};
  try {
    const [row] = await db.query(`SELECT value FROM app_settings WHERE key = 'access'`);
    raw = row?.value || {};
  } catch {
    /* table not ready: defaults */
  }
  cache = { at: Date.now(), value: normaliseAccess(raw, env) };
  return cache.value;
}

/** Why a new sign-up is refused, or null when it may go ahead. */
export async function signupRefusal(db, code, env = process.env) {
  const a = await loadAccess(db, env);
  if (!a.signupsOpen) return { error: 'Sign-ups are closed for now. Ask the person who shared SmartMedicineLM with you.', status: 403 };
  if (a.signupCode && String(code || '').trim() !== a.signupCode)
    return { error: 'That sign-up code is not right. Ask the owner of this site for it.', field: 'signupCode', status: 403 };
  if (a.maxAccounts) {
    const [{ n }] = await db.query('SELECT count(*)::int AS n FROM users');
    if (n >= a.maxAccounts) return { error: 'SmartMedicineLM is full for now. Ask the person who shared it with you to make room.', status: 403 };
  }
  return null;
}

/**
 * Counts one AI request for this learner today. Returns a 429 body when the day's allowance is
 * used up. The owner is never limited; without accounts there is nothing to count.
 */
export async function spendOne(db, user, env = process.env) {
  if (!user || isOwner(user, env)) return null;
  const a = await loadAccess(db, env);
  if (!a.dailyLimit) return null;
  const [row] = await db.query(
    `INSERT INTO ai_usage (user_id, day, count) VALUES ($1, $2, 1)
     ON CONFLICT (user_id, day) DO UPDATE SET count = ai_usage.count + 1 RETURNING count`,
    [user.id, today()],
  );
  if (row.count <= a.dailyLimit) return null;
  return {
    error: `You've used today's ${a.dailyLimit} AI answers. They come back at midnight (GMT). Meanwhile your flashcards, question bank, notes and PDFs all still work.`,
    code: 'DAILY_LIMIT',
  };
}
