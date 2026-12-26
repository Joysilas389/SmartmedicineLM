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
  const hasDaily = v.dailyLimit !== '' && v.dailyLimit !== null && v.dailyLimit !== undefined;
  const daily = hasDaily ? Number(v.dailyLimit) : NaN;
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
  try {
    const [row] = await db.query(`SELECT value FROM app_settings WHERE key = 'access'`);
    const raw = row?.value || {};
    cache = { at: Date.now(), value: normaliseAccess(raw, env) };
    return cache.value;
  } catch (err) {
    if (cache.value) return cache.value;
    // Only fall back to defaults if the app_settings table hasn't been created yet (PG 42P01);
    // never cache fail-open defaults on transient DB outages.
    if (err?.code === '42P01') return normaliseAccess({}, env);
    throw err;
  }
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
  const rows = await db.query(
    `INSERT INTO ai_usage (user_id, day, count) VALUES ($1, $2, 1)
     ON CONFLICT (user_id, day) DO UPDATE SET count = ai_usage.count + 1
     WHERE ai_usage.count < $3
     RETURNING count`,
    [user.id, today(), a.dailyLimit],
  );
  if (rows.length && rows[0].count <= a.dailyLimit) return null;
  return {
    error: `You've used today's ${a.dailyLimit} AI answers. They come back at midnight (GMT). Meanwhile your flashcards, question bank, notes and PDFs all still work.`,
    code: 'DAILY_LIMIT',
  };
}

/* ------------------------------ owner-assisted password reset ------------------------------ */
// No 0/O or 1/I/L, so a code read out or typed from WhatsApp is never ambiguous.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RESET_MINUTES = 60;
export const RESET_ATTEMPTS = 5;

export function newResetCode(rand = () => crypto.getRandomValues(new Uint32Array(1))[0]) {
  let s = '';
  for (let i = 0; i < 6; i++) s += ALPHABET[rand() % ALPHABET.length];
  return `${s.slice(0, 3)}-${s.slice(3)}`;
}

export const normaliseCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export async function hashResetCode(userId, code) {
  const data = new TextEncoder().encode(`${userId}:${normaliseCode(code)}`);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Creates (or replaces) a one-time reset code for this email. Returns { code, expiresAt } or null. */
export async function createReset(db, email) {
  const [user] = await db.query('SELECT id FROM users WHERE email = $1', [String(email || '').trim().toLowerCase()]);
  if (!user) return null;
  const code = newResetCode();
  const expiresAt = new Date(Date.now() + RESET_MINUTES * 60000);
  await db.query(
    `INSERT INTO password_resets (user_id, code_hash, expires_at, attempts) VALUES ($1, $2, $3, 0)
     ON CONFLICT (user_id) DO UPDATE SET code_hash = $2, expires_at = $3, attempts = 0`,
    [user.id, await hashResetCode(user.id, code), expiresAt.toISOString()],
  );
  return { code, expiresAt: expiresAt.getTime() };
}

/** Checks a reset code. Returns the user row when it is right; otherwise { error }. One use only. */
export async function useReset(db, email, code) {
  const wrong = { error: 'That email and reset code do not match. Ask for a new code if it has expired.' };
  const [user] = await db.query('SELECT * FROM users WHERE email = $1', [String(email || '').trim().toLowerCase()]);
  if (!user) return wrong;
  // Atomically claim one attempt only if the reset is unexpired and under RESET_ATTEMPTS.
  const [r] = await db.query(
    `UPDATE password_resets SET attempts = attempts + 1
      WHERE user_id = $1 AND expires_at > now() AND attempts < $2
      RETURNING code_hash`,
    [user.id, RESET_ATTEMPTS],
  );
  if (!r) return wrong;
  const expected = await hashResetCode(user.id, code);
  if (!safeHexEqual(r.code_hash, expected)) return wrong;
  // Atomically consume the reset row so concurrent valid requests cannot both succeed.
  const consumed = await db.query(
    'DELETE FROM password_resets WHERE user_id = $1 AND code_hash = $2 RETURNING user_id',
    [user.id, expected],
  );
  if (!consumed.length) return wrong;
  return { user };
}
