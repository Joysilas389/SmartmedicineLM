import { getProvider } from '../ai/providers/index.js';
import { json } from './_http.js';
import { donateUrl } from './_donate.js';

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
    accessCodeRequired: Boolean(process.env.APP_ACCESS_CODE),
    donate: donateUrl(process.env),
  });
}
