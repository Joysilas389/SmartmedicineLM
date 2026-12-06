/*
 * Owner only. GET → which AI providers are set up, how each is doing, and the current choice.
 * PUT { primary, order } → choose the provider everyone uses (backups follow automatically).
 */
import { json, readJsonBody } from './_http.js';
import { authEnabled, currentUser, sameOrigin } from './_auth.js';
import { isOwner } from './_feedback.js';
import { aiStatus, saveChoice } from './_ai.js';

export const config = { runtime: 'edge' };

export default async function handler(req) {
  if (!authEnabled()) return json({ error: 'The AI switch needs the account database.' }, 404);
  if (req.method !== 'GET' && !sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);
  let user;
  try {
    user = await currentUser(req);
  } catch (err) {
    console.error('[ai-settings] currentUser failed:', err);
    return json({ error: 'Account service temporarily unavailable. Please try again shortly.' }, 503);
  }
  if (!user) return json({ error: 'Please sign in.', code: 'LOGIN' }, 401);
  if (!isOwner(user, process.env)) return json({ error: 'Only the site owner can change the AI provider.' }, 403);
  try {
    if (req.method === 'GET') return json(await aiStatus(process.env));
    if (req.method === 'PUT') {
      const parsed = await readJsonBody(req, 64_000);
      if (!parsed.ok) return parsed.response;
      const saved = await saveChoice(process.env, parsed.body || {});
      return json({ ok: true, choice: saved, status: await aiStatus(process.env) });
    }
    return json({ error: 'Use GET or PUT.' }, 405);
  } catch (err) {
    return json({ error: err.message || 'Could not update the AI provider.' }, err.status || 500);
  }
}
