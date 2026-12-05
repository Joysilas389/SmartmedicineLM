/*
 * POST /api/generate — structured generation tasks (Phase 2).
 *   { task: 'questions', topics, count, difficulty, sources, sourceLocked, avoid, focusErrors }
 * The model's JSON is streamed through as text so long generations never hit the edge
 * function's time-to-first-byte limit; the browser parses and validates it.
 */
import { liveProvider } from './_ai.js';
import { streamToString } from '../ai/providers/base.js';
import { buildQuestionRequest } from '../ai/tasks/questions.js';
import { DEMO_QUESTIONS } from '../ai/tasks/demo-questions.js';
import { TOOL_TASKS } from '../ai/tasks/tools.js';
import { json, checkAccess } from './_http.js';
import { requireUser } from './_auth.js';
import { spendOne } from './_limits.js';
import { getDb } from './_db.js';

export const config = { runtime: 'edge' };

const MAX_BODY_BYTES = 1_000_000;

export default async function handler(req) {
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  const auth = await requireUser(req);
  if (auth.denied) return auth.denied;
  // The access code only protects deployments without accounts: a signed-in learner never needs it.
  const denied = auth.user ? null : checkAccess(req);
  if (denied) return denied;
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) return json({ error: 'Request is too large.' }, 413);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400);
  }
  if (auth.user && (TOOL_TASKS[body?.task] || body?.task === 'questions')) {
    const over = await spendOne(getDb(), auth.user).catch(() => null);
    if (over) return json(over, 429);
  }
  if (TOOL_TASKS[body?.task]) return runTool(body);
  if (body?.task !== 'questions') return json({ error: 'Unknown task.' }, 400);

  const request = buildQuestionRequest(body);
  if (request.error) return json({ error: request.error }, 400);

  const headers = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' };
  const provider = await liveProvider(process.env, 'questions');

  if (provider.id === 'demo') {
    // Demo mode: items written for the chosen exam first.
    const ordered = [...DEMO_QUESTIONS.questions].sort((a, b) => (b.exam === request.exam) - (a.exam === request.exam));
    const sample = { questions: ordered.slice(0, request.count).map(({ exam, ...q }) => q) };
    return new Response(JSON.stringify(sample), { headers: { ...headers, 'x-provider': 'demo' } });
  }

  try {
    const stream = await provider.stream({
      system: request.system,
      messages: request.messages,
      maxTokens: request.maxTokens,
      temperature: request.temperature,
    });
    return new Response(stream, { headers: { ...headers, 'x-provider': provider.servedBy || provider.id } });
  } catch (err) {
    return json({ error: err.message || 'The model request failed.', code: err.code }, err.status || 502);
  }
}

/** Look-alike pairs, case simulator turns and tutor dialogues: JSON streamed through as text. */
async function runTool(body) {
  const request = TOOL_TASKS[body.task](body);
  if (request.error) return json({ error: request.error }, 400);
  const provider = await liveProvider(process.env, 'questions');
  if (provider.id === 'demo') return json({ error: 'Connect an AI model to use this (Settings → AI explains how).', code: 'DEMO' }, 503);
  // Answers are buffered so a cut-off one can be retried with double the room before the
  // learner sees anything; a space every few seconds keeps the connection alive meanwhile
  // (leading whitespace does not disturb the JSON).
  const run = (maxTokens) => provider.stream({ system: request.system, messages: request.messages, maxTokens, temperature: request.temperature }).then(streamToString);
  let first;
  try {
    first = run(request.maxTokens);
    await Promise.race([first, new Promise((r) => setTimeout(r, 50))]);
  } catch (err) {
    return json({ error: err.message || 'The model request failed.', code: err.code }, err.status || 502);
  }
  const enc = new TextEncoder();
  const out = new ReadableStream({
    async start(controller) {
      const ping = setInterval(() => controller.enqueue(enc.encode(' ')), 4000);
      try {
        let text = await first;
        let room = request.maxTokens;
        for (let attempt = 0; attempt < 2 && isCutOff(text); attempt++) {
          room = Math.min(16000, room * 2);
          text = await run(room);
        }
        controller.enqueue(enc.encode(text));
      } catch (err) {
        controller.enqueue(enc.encode(`\n\n⚠️ ${err.message || 'The model request failed.'}`));
      } finally {
        clearInterval(ping);
        controller.close();
      }
    },
  });
  return new Response(out, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-provider': provider.servedBy || provider.id } });
}

/** Did the model run out of room (partway through, or before writing anything)? */
export const isCutOff = (text) => /\[\[SM:(TRUNCATED|EMPTY)\]\]/.test(String(text || ''));
