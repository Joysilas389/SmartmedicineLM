import { liveProvider } from './_ai.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { json, checkAccess } from './_http.js';
import { requireUser } from './_auth.js';
import { spendOne } from './_limits.js';
import { getDb, dbConfigured } from './_db.js';
import { matchImprovements, improvementsInstructions } from './_improve.js';

/* Owner-approved improvements (tools/improve), cached per server instance for 5 minutes. */
let approved = { at: 0, items: [] };
async function approvedImprovements() {
  if (!dbConfigured()) return [];
  if (Date.now() - approved.at < 300000) return approved.items;
  try {
    const rows = await Promise.race([
      getDb().query(`SELECT kind, topic, text FROM improvements WHERE status = 'approved' ORDER BY evidence DESC LIMIT 300`),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500)),
    ]);
    approved = { at: Date.now(), items: rows };
  } catch {
    approved = { at: Date.now() - 240000, items: approved.items }; // table missing or database slow: retry in a minute
  }
  return approved.items;
}
export const _resetApproved = () => (approved = { at: 0, items: [] });

export const config = { runtime: 'edge' };

const MAX_BODY_BYTES = 4_000_000;

export default async function handler(req) {
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  const auth = await requireUser(req);
  if (auth.denied) return auth.denied;
  // The access code only protects deployments without accounts: a signed-in learner never needs it.
  const denied = auth.user ? null : checkAccess(req);
  if (denied) return denied;

  const len = Number(req.headers.get('content-length') || 0);
  if (len > MAX_BODY_BYTES) return json({ error: 'Request is too large. Attach fewer or smaller images.' }, 413);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400);
  }
  if (!Array.isArray(body?.messages) || !body.messages.length)
    return json({ error: 'messages must be a non-empty array.' }, 400);
  if (auth.user) {
    const over = await spendOne(getDb(), auth.user).catch(() => null); // never block an answer on the counter itself
    if (over) return json(over, 429);
  }

  const teaching = buildTeachingRequest(body);
  if (!['continue', 'image_quiz'].includes(teaching.mode)) {
    const last = [...body.messages].reverse().find((m) => m?.role === 'user');
    const extra = improvementsInstructions(matchImprovements(await approvedImprovements(), String(last?.content || '').slice(0, 4000), teaching.subjects || []));
    if (extra) teaching.system += `\n\n${extra}`;
  }
  const headers = {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-teaching-mode': teaching.mode,
    'x-teaching-depth': teaching.depth,
  };

  if (teaching.refusal) {
    return new Response(teaching.refusal, { headers: { ...headers, 'x-source-locked': 'no-support' } });
  }

  let provider = await liveProvider(process.env, 'chat', { drawing: teaching.mode === 'booklet' });
  // A text-only model (e.g. MedGemma 27B text) hands image questions to the fallback model.
  if (teaching.messages.at(-1)?.images?.length && !provider.supportsVision && provider.fallbackProvider?.supportsVision)
    provider = provider.fallbackProvider;
  if (teaching.messages.at(-1)?.images?.length && !provider.supportsVision) {
    if (provider.id !== 'demo')
      return json({ error: `The configured model (${provider.model}) cannot read images. Use a vision-capable model.` }, 400);
  }

  try {
    // Web evidence: only when the provider can search; otherwise the answer proceeds as before.
    const web = Boolean(teaching.web && provider.supportsWeb);
    if (web) headers['x-web-search'] = '1';
    const stream = await provider.stream({
      system: web ? `${teaching.system}\n\n${teaching.webInstructions}` : teaching.system,
      web,
      messages: teaching.messages,
      maxTokens: teaching.maxTokens,
      temperature: teaching.temperature,
      meta: { mode: teaching.mode, depth: teaching.depth, sourceCount: teaching.sources.length },
    });
    return new Response(stream, { headers: { ...headers, 'x-provider': provider.servedBy || provider.id } });
  } catch (err) {
    return json({ error: err.message || 'The model request failed.', code: err.code }, err.status || 502);
  }
}
