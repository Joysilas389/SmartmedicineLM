import { liveProvider, FAST_MODES } from './_ai.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { json, checkAccess, readJsonBody } from './_http.js';
import { requireUser, sameOrigin } from './_auth.js';
import { spendOne } from './_limits.js';
import { getDb, dbConfigured } from './_db.js';
import { matchImprovements, improvementsInstructions } from './_improve.js';
import { isAbortError } from '../ai/providers/base.js';
import { applyProviderCap, canServerContinue, streamWithContinuation } from './_continue.js';

/* Owner-approved improvements (tools/improve), cached per server instance for 5 minutes. */
let approved = { at: 0, items: [] };
async function approvedImprovements() {
  if (!dbConfigured()) return [];
  if (Date.now() - approved.at < 300000) return approved.items;
  try {
    const rows = await Promise.race([
      getDb().query(`SELECT kind, topic, text FROM improvements WHERE status = 'approved' ORDER BY evidence DESC LIMIT 300`),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 600)),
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
  if (!sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);
  const auth = await requireUser(req);
  if (auth.denied) return auth.denied;
  // The access code only protects deployments without accounts: a signed-in learner never needs it.
  const denied = auth.user ? null : checkAccess(req);
  if (denied) return denied;
  const parsed = await readJsonBody(req, MAX_BODY_BYTES, { tooLargeMessage: 'Request is too large. Attach fewer or smaller images.' });
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (!Array.isArray(body?.messages) || !body.messages.length)
    return json({ error: 'messages must be a non-empty array.' }, 400);

  const teaching = buildTeachingRequest(body);
  const headers = {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-teaching-mode': teaching.mode,
    'x-teaching-depth': teaching.depth,
  };

  if (teaching.refusal) {
    return new Response(teaching.refusal, { headers: { ...headers, 'x-source-locked': 'no-support' } });
  }
  if (!teaching.messages?.length) {
    return json({ error: 'messages must include at least one user message.' }, 400);
  }

  const hasImages = teaching.messages.some((m) => Boolean(m?.images?.length));
  const needsImprovements = !['continue', 'image_quiz'].includes(teaching.mode);
  const fast =
    (FAST_MODES.has(teaching.mode) || (teaching.depth === 'quick' && ['review', 'reexplain', 'standard'].includes(teaching.mode))) && !hasImages;

  const ac = new AbortController();
  const onReqAbort = () => ac.abort();
  if (req.signal?.aborted) return new Response(null, { status: 499 });
  req.signal?.addEventListener('abort', onReqAbort, { once: true });

  const [improvements, provider] = await Promise.all([
    needsImprovements ? approvedImprovements() : Promise.resolve([]),
    liveProvider(process.env, 'chat', { drawing: teaching.mode === 'booklet', fast }),
  ]);

  const visionCapable = Boolean(provider.hasVision ?? provider.supportsVision);
  if (hasImages && !visionCapable) {
    if (provider.id !== 'demo') {
      req.signal?.removeEventListener('abort', onReqAbort);
      return json({ error: `The configured model (${provider.model}) cannot read images. Use a vision-capable model.` }, 400);
    }
  }

  if (auth.user) {
    let over = null;
    try {
      over = await spendOne(getDb(), auth.user);
    } catch {
      req.signal?.removeEventListener('abort', onReqAbort);
      return json({ error: 'Usage service temporarily unavailable. Please try again in a moment.', code: 'USAGE_UNAVAILABLE' }, 503);
    }
    if (over) {
      req.signal?.removeEventListener('abort', onReqAbort);
      return json(over, 429);
    }
  }

  let improvementsExtra = '';
  let dynamicExtra = teaching.systemDynamic || '';
  if (needsImprovements && improvements.length) {
    const last = [...body.messages].reverse().find((m) => m?.role === 'user');
    const extra = improvementsInstructions(matchImprovements(improvements, String(last?.content || '').slice(0, 4000), teaching.subjects || []));
    if (extra) {
      improvementsExtra = extra;
      teaching.system += `\n\n${extra}`;
      dynamicExtra = dynamicExtra ? `${dynamicExtra}\n\n${extra}` : extra;
    }
  }

  try {
    // Web evidence: only when the provider can search; otherwise the answer proceeds as before.
    const wantWeb = Boolean(teaching.web && provider.supportsWeb);
    if (canServerContinue(teaching.mode, body?.controls)) headers['x-server-continue'] = '1';
    const { effectiveMax, capNote } = applyProviderCap(teaching.maxTokens, provider.maxOutput);
    const extraParts = [dynamicExtra, wantWeb ? teaching.webInstructions : '', capNote].filter(Boolean);
    const systemDynamic = extraParts.join('\n\n');
    const systemParts = [teaching.system, wantWeb ? teaching.webInstructions : '', capNote].filter(Boolean);
    const stream = await provider.stream({
      system: systemParts.join('\n\n'),
      systemStatic: teaching.systemStatic,
      systemDynamic,
      web: wantWeb,
      messages: teaching.messages,
      maxTokens: effectiveMax,
      temperature: teaching.temperature,
      signal: ac.signal,
      meta: { mode: teaching.mode, depth: teaching.depth, sourceCount: teaching.sources.length },
    });
    const usedWeb = provider.usedWeb !== undefined ? Boolean(provider.usedWeb) : Boolean(wantWeb && provider.supportsWeb);
    if (usedWeb) headers['x-web-search'] = '1';
    const outStream = streamWithContinuation({
      initialStream: stream,
      provider,
      originalBody: body,
      teaching,
      improvementsExtra,
      signal: ac.signal,
      retryWithoutWeb: usedWeb,
      onCleanup: () => req.signal?.removeEventListener('abort', onReqAbort),
      onCancel: () => ac.abort(),
    });
    return new Response(outStream, {
      headers: { ...headers, 'x-provider': provider.servedBy || provider.id },
    });
  } catch (err) {
    req.signal?.removeEventListener('abort', onReqAbort);
    if (isAbortError(err, ac.signal)) return new Response(null, { status: 499 });
    return json({ error: err.message || 'The model request failed.', code: err.code }, err.status || 502);
  }
}
