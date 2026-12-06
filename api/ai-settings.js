/*
 * Owner only. GET → which AI providers are set up, how each is doing, and the current choice.
 * PUT { primary, order } → choose the provider everyone uses (backups follow automatically).
 */
import { json } from './_http.js';
import { authEnabled, currentUser } from './_auth.js';
import { isOwner } from './_feedback.js';
import { aiStatus, saveChoice } from './_ai.js';
import { providerById } from '../ai/providers/index.js';

export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (!authEnabled()) return json({ error: 'The AI switch needs the account database.' }, 404);
  let user;
  try {
    user = await currentUser(req);
  } catch (err) {
    return json({ error: `Account service unavailable: ${err.message}` }, 503);
  }
  if (!user) return json({ error: 'Please sign in.', code: 'LOGIN' }, 401);
  if (!isOwner(user, process.env)) return json({ error: 'Only the site owner can change the AI provider.' }, 403);
  try {
    if (req.method === 'GET') return json(await aiStatus(process.env));
    if (req.method === 'PUT') {
      const body = await req.json().catch(() => ({}));
      if (body?.action === 'test') {
        const p = providerById(body.provider, process.env);
        if (!p?.configured || typeof p.test !== 'function') return json({ error: 'That provider has no test, or its key is not set.' }, 400);
        return json({ results: await p.test() });
      }
      const saved = await saveChoice(process.env, body || {});
      return json({ ok: true, choice: saved, status: await aiStatus(process.env) });
    }
    return json({ error: 'Use GET or PUT.' }, 405);
  } catch (err) {
    return json({ error: err.message || 'Could not update the AI provider.' }, err.status || 500);
  }
}
