import { getProvider } from '../ai/providers/index.js';
import { json } from './_http.js';
import { donateUrl } from './_donate.js';
import { loginRequired } from './_auth.js';

export const config = { runtime: 'edge' };

export default async function handler() {
  const p = getProvider(process.env, 'chat');
  const q = getProvider(process.env, 'questions');
  return json({
    provider: p.id,
    name: p.name,
    model: p.model,
    vision: p.supportsVision,
    configured: p.configured,
    fallback: p.fallback || null,
    questions: q.model !== p.model ? { name: q.name, model: q.model } : null,
    // With accounts on, signing in is the gate; the shared access code is not asked for.
    accessCodeRequired: Boolean(process.env.APP_ACCESS_CODE) && !loginRequired(),
    donate: donateUrl(process.env),
  });
}
