import { liveProvider, FAST_MODES } from './_ai.js';
import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { json, checkAccess, readJsonBody } from './_http.js';
import { requireUser, sameOrigin } from './_auth.js';
import { spendOne } from './_limits.js';
import { getDb, dbConfigured } from './_db.js';
import { matchImprovements, improvementsInstructions } from './_improve.js';
import { isAbortError } from '../ai/providers/base.js';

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

function abortOnCancel(upstream, ac, reqSignal, onReqAbort) {
  const reader = upstream.getReader();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          reqSignal?.removeEventListener('abort', onReqAbort);
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (err) {
        reqSignal?.removeEventListener('abort', onReqAbort);
        if (ac.signal.aborted) {
          try { controller.close(); } catch { /* already closed */ }
        } else {
          controller.error(err);
        }
      }
    },
    cancel() {
      reqSignal?.removeEventListener('abort', onReqAbort);
      ac.abort();
      return reader.cancel().catch(() => {});
    },
  });
}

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

  const hasImages = Boolean(teaching.messages.at(-1)?.images?.length);
  const needsImprovements = !['continue', 'image_quiz'].includes(teaching.mode);
  const fast = FAST_MODES.has(teaching.mode) && !hasImages;

  let spendResult = { ok: true, over: null };
  const [improvements, baseProvider] = await Promise.all([
    needsImprovements ? approvedImprovements() : Promise.resolve([]),
    liveProvider(process.env, 'chat', { drawing: teaching.mode === 'booklet', fast }),
    auth.user
      ? spendOne(getDb(), auth.user)
          .then((over) => (spendResult = { ok: true, over }))
          .catch(() => (spendResult = { ok: false, over: null }))
      : Promise.resolve(),
  ]);
  if (!spendResult.ok) return json({ error: 'Usage service temporarily unavailable. Please try again in a moment.', code: 'USAGE_UNAVAILABLE' }, 503);
  if (spendResult.over) return json(spendResult.over, 429);

  let dynamicExtra = teaching.systemDynamic || '';
  if (needsImprovements && improvements.length) {
    const last = [...body.messages].reverse().find((m) => m?.role === 'user');
    const extra = improvementsInstructions(matchImprovements(improvements, String(last?.content || '').slice(0, 4000), teaching.subjects || []));
    if (extra) {
      teaching.system += `\n\n${extra}`;
      dynamicExtra = dynamicExtra ? `${dynamicExtra}\n\n${extra}` : extra;
    }
  }

  let provider = baseProvider;
  // A text-only model (e.g. MedGemma 27B text) hands image questions to the fallback model.
  if (hasImages && !provider.supportsVision && provider.fallbackProvider?.supportsVision)
    provider = provider.fallbackProvider;
  if (hasImages && !provider.supportsVision) {
    if (provider.id !== 'demo')
      return json({ error: `The configured model (${provider.model}) cannot read images. Use a vision-capable model.` }, 400);
  }

  const ac = new AbortController();
  const onReqAbort = () => ac.abort();
  if (req.signal?.aborted) return new Response(null, { status: 499 });
  req.signal?.addEventListener('abort', onReqAbort, { once: true });

  try {
    // Web evidence: only when the provider can search; otherwise the answer proceeds as before.
    const web = Boolean(teaching.web && provider.supportsWeb);
    if (web) headers['x-web-search'] = '1';
    const providerCap = Number(provider.maxOutput) || 0;
    const effectiveMax = providerCap > 0 ? Math.min(teaching.maxTokens, providerCap) : teaching.maxTokens;
    const capNote =
      providerCap > 0 && providerCap < teaching.maxTokens
        ? `OUTPUT CEILING (HARD LIMIT): this model stops at ${effectiveMax} tokens (~${Math.max(400, Math.round((effectiveMax * 0.45) / 50) * 50)} words including diagrams). Keep each section concise so you finish cleanly on a complete sentence and closing block inside ${effectiveMax} tokens — never cut off mid-sentence.`
        : '';
    const extraParts = [dynamicExtra, web ? teaching.webInstructions : '', capNote].filter(Boolean);
    const systemDynamic = extraParts.join('\n\n');
    const systemParts = [teaching.system, web ? teaching.webInstructions : '', capNote].filter(Boolean);
    const stream = await provider.stream({
      system: systemParts.join('\n\n'),
      systemStatic: teaching.systemStatic,
      systemDynamic,
      web,
      messages: teaching.messages,
      maxTokens: effectiveMax,
      temperature: teaching.temperature,
      signal: ac.signal,
      meta: { mode: teaching.mode, depth: teaching.depth, sourceCount: teaching.sources.length },
    });
    return new Response(abortOnCancel(stream, ac, req.signal, onReqAbort), {
      headers: { ...headers, 'x-provider': provider.servedBy || provider.id },
    });
  } catch (err) {
    req.signal?.removeEventListener('abort', onReqAbort);
    if (isAbortError(err, ac.signal)) return new Response(null, { status: 499 });
    return json({ error: err.message || 'The model request failed.', code: err.code }, err.status || 502);
  }
}
