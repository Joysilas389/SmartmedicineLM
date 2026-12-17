/*
 * POST /api/generate — structured generation tasks (Phase 2).
 *   { task: 'questions', topics, count, difficulty, sources, sourceLocked, avoid, focusErrors }
 * The model's JSON is streamed through as text so long generations never hit the edge
 * function's time-to-first-byte limit; the browser parses and validates it.
 */
import { liveProvider, FAST_TASKS } from './_ai.js';
import { streamToString, isAbortError } from '../ai/providers/base.js';
import { buildQuestionRequest } from '../ai/tasks/questions.js';
import { TOOL_TASKS } from '../ai/tasks/tools.js';
import { json, checkAccess, readJsonBody } from './_http.js';
import { requireUser, sameOrigin } from './_auth.js';
import { spendOne } from './_limits.js';
import { getDb } from './_db.js';

export const config = { runtime: 'edge' };

const MAX_BODY_BYTES = 1_000_000;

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

  const parsed = await readJsonBody(req, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const taskName = typeof body?.task === 'string' ? body.task : '';
  const isTool = Object.hasOwn(TOOL_TASKS, taskName);
  if (!isTool && taskName !== 'questions') return json({ error: 'Unknown task.' }, 400);

  const request = isTool ? TOOL_TASKS[taskName](body) : buildQuestionRequest(body);
  if (request.error) return json({ error: request.error }, 400);

  const fast = isTool && FAST_TASKS.has(taskName);
  // Redrawing an illustration goes to the model the owner chose for drawings (Claude by default).
  const provider = await liveProvider(process.env, 'questions', { fast, drawing: taskName === 'visual' });

  if (req.signal?.aborted) return new Response(null, { status: 499 });
  if (isTool && provider.id === 'demo')
    return json({ error: 'Connect an AI model to use this (Settings → AI explains how).', code: 'DEMO' }, 503);

  if (auth.user && (isTool || provider.id !== 'demo')) {
    let spendResult = { ok: true, over: null };
    try {
      spendResult.over = await spendOne(getDb(), auth.user);
    } catch {
      spendResult.ok = false;
    }
    if (!spendResult.ok) return json({ error: 'Usage service temporarily unavailable. Please try again in a moment.', code: 'USAGE_UNAVAILABLE' }, 503);
    if (spendResult.over) return json(spendResult.over, 429);
  }

  if (isTool) return runTool(request, provider, req);

  const headers = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' };

  if (provider.id === 'demo') {
    const { DEMO_QUESTIONS } = await import('../ai/tasks/demo-questions.js');
    // Demo mode: items written for the chosen exam first.
    const ordered = [...DEMO_QUESTIONS.questions].sort((a, b) => (b.exam === request.exam) - (a.exam === request.exam));
    const sample = { questions: ordered.slice(0, request.count).map(({ exam, ...q }) => q) };
    return new Response(JSON.stringify(sample), { headers: { ...headers, 'x-provider': 'demo' } });
  }

  const ac = new AbortController();
  const onReqAbort = () => ac.abort();
  if (req.signal?.aborted) return new Response(null, { status: 499 });
  req.signal?.addEventListener('abort', onReqAbort, { once: true });

  try {
    const providerCap = Number(provider.maxOutput) || 0;
    const effectiveMax = providerCap > 0 ? Math.min(request.maxTokens, providerCap) : request.maxTokens;
    const capNote =
      providerCap > 0 && providerCap < request.maxTokens
        ? `\n\nOUTPUT CEILING (HARD LIMIT): this model stops at ${effectiveMax} tokens. Keep each explanation tight so the complete JSON array closes cleanly with ]} inside ${effectiveMax} tokens.`
        : '';
    const stream = await provider.stream({
      system: `${request.system}${capNote}`,
      messages: request.messages,
      maxTokens: effectiveMax,
      temperature: request.temperature,
      signal: ac.signal,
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

/** Look-alike pairs, case simulator turns and tutor dialogues: JSON streamed through as text. */
async function runTool(request, provider, req) {
  if (provider.id === 'demo') return json({ error: 'Connect an AI model to use this (Settings → AI explains how).', code: 'DEMO' }, 503);
  const ac = new AbortController();
  const onReqAbort = () => ac.abort();
  if (req.signal?.aborted) return new Response(null, { status: 499 });
  req.signal?.addEventListener('abort', onReqAbort, { once: true });

  // Answers are buffered so a cut-off one can be retried with double the room before the
  // learner sees anything; a space every few seconds keeps the connection alive meanwhile
  // (leading whitespace does not disturb the JSON).
  const providerCap = Number(provider.maxOutput) || 16000;
  const run = (maxTokens, extraSystem = '') =>
    provider
      .stream({
        system: extraSystem ? `${request.system}\n\n${extraSystem}` : request.system,
        messages: request.messages,
        maxTokens: Math.min(maxTokens, providerCap),
        temperature: request.temperature,
        signal: ac.signal,
      })
      .then((s) => streamToString(s, ac.signal));
  let first;
  try {
    first = run(request.maxTokens);
    await Promise.race([first, new Promise((r) => setTimeout(r, 50))]);
  } catch (err) {
    req.signal?.removeEventListener('abort', onReqAbort);
    if (isAbortError(err, ac.signal)) return new Response(null, { status: 499 });
    return json({ error: err.message || 'The model request failed.', code: err.code }, err.status || 502);
  }
  const enc = new TextEncoder();
  let ping = null;
  let closed = false;
  const out = new ReadableStream({
    async start(controller) {
      ping = setInterval(() => {
        if (!closed && !ac.signal.aborted) {
          try { controller.enqueue(enc.encode(' ')); } catch { /* stream closed */ }
        }
      }, 4000);
      try {
        let text = await first;
        let room = Math.min(request.maxTokens, providerCap);
        let nudgedAtCap = false;
        for (let attempt = 0; attempt < 2 && (isCutOff(text) || hasUnclosedJson(text)) && !ac.signal.aborted; attempt++) {
          if (room < providerCap) {
            room = Math.min(providerCap, room * 2);
            text = await run(room);
          } else if (!nudgedAtCap) {
            nudgedAtCap = true;
            text = await run(
              room,
              `URGENT BUDGET NOTE: Your previous attempt ran out of room before finishing the JSON object inside ${providerCap} tokens. Be strictly concise in every field so the complete valid JSON closes cleanly with "}".`,
            );
          } else {
            break;
          }
        }
        if (!closed && !ac.signal.aborted) controller.enqueue(enc.encode(text));
      } catch (err) {
        if (!closed && !ac.signal.aborted && !isAbortError(err, ac.signal)) {
          controller.enqueue(enc.encode(`\n\n⚠️ ${err.message || 'The model request failed.'}`));
        }
      } finally {
        clearInterval(ping);
        req.signal?.removeEventListener('abort', onReqAbort);
        if (!closed) {
          closed = true;
          try { controller.close(); } catch { /* already closed */ }
        }
      }
    },
    cancel() {
      closed = true;
      clearInterval(ping);
      req.signal?.removeEventListener('abort', onReqAbort);
      ac.abort();
    },
  });
  return new Response(out, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-provider': provider.servedBy || provider.id } });
}

/** Did the model run out of room (partway through, or before writing anything)? */
export const isCutOff = (text) => /\[\[SM:(TRUNCATED|EMPTY)\]\]/.test(String(text || ''));

/** Detects a JSON response that opened `{` but ended silently before balancing braces. */
export function hasUnclosedJson(raw = '') {
  const s = String(raw || '').replace(/\[\[SM:[A-Z]+\]\]/g, '').trim();
  const start = s.indexOf('{');
  if (start < 0) return false;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return false;
    }
  }
  return depth > 0;
}
