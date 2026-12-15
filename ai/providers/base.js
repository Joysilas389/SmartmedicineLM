/**
 * ModelProvider contract (spec §40).
 * Every provider exposes the same surface so SmartMedicineLM stays model-independent:
 *
 *   id, name, model, supportsVision, configured
 *   generate({ system, messages, maxTokens, temperature }) -> Promise<string>
 *   stream({ system, messages, maxTokens, temperature })   -> Promise<ReadableStream<Uint8Array>> of UTF-8 text
 *   embed(texts)                                            -> Promise<number[][]>
 *   vision(args)  -> same as stream(); images travel inside messages[].images
 *
 * Internal message format:
 *   { role: 'user' | 'assistant', content: string, images?: [{ mediaType, data }] }   (data = base64)
 */

export class ProviderError extends Error {
  constructor(message, status = 502, code = undefined) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Out of API credit / quota, as each provider words it. */
export const isCreditError = (status, detail = '') =>
  /credit balance|insufficient[_ ]quota|exceeded your current quota|billing|payment required|purchase credits|out of credits/i.test(detail) || status === 402;

const encoder = new TextEncoder();

/** Turns an upstream Server-Sent-Events body into a plain UTF-8 text stream. */
export function sseToText(body, extract, onFlush = null) {
  const decoder = new TextDecoder();
  let buffer = '';
  const handleLine = (line, controller) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    try {
      const text = extract(JSON.parse(data));
      if (text) controller.enqueue(encoder.encode(text));
    } catch {
      /* ignore keep-alive or malformed lines */
    }
  };
  return body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          handleLine(buffer.slice(0, idx), controller);
          buffer = buffer.slice(idx + 1);
        }
      },
      flush(controller) {
        buffer += decoder.decode();
        if (buffer) handleLine(buffer, controller);
        const tail = typeof onFlush === 'function' ? onFlush() : '';
        if (tail) controller.enqueue(encoder.encode(tail));
      },
    })
  );
}

export const isAbortError = (err, signal) => Boolean(signal?.aborted || err?.name === 'AbortError');

/** Collects a text stream into a string (used by generate()). */
export async function streamToString(stream, signal) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const onAbort = () => reader.cancel().catch(() => {});
  if (signal) {
    if (signal.aborted) {
      onAbort();
      reader.releaseLock();
      throw signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  let out = '';
  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' });
      const { value, done } = await reader.read();
      if (done) break;
      out += decoder.decode(value, { stream: true });
    }
    return out + decoder.decode();
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try { reader.releaseLock(); } catch { /* already released */ }
  }
}

/** Appended to a stream when the model hit its output limit; the client renders it as a Continue prompt. */
export const TRUNCATION_MARK = '\n\n[[SM:TRUNCATED]]';
/** The length limit was reached before ANY visible text: usually the budget went on the model's
 *  internal reasoning. Distinct from TRUNCATION_MARK so the app retries instead of offering "Continue". */
export const EMPTY_MARK = '[[SM:EMPTY]]';
/** The model declined to answer. */
export const REFUSAL_MARK = '[[SM:REFUSED]]';

export async function upstreamError(res, providerName) {
  let text = '';
  try {
    text = await res.text();
  } catch {
    /* ignore */
  }
  return errorFromBody(res.status, text, providerName);
}

function errorDetail(text) {
  try {
    const body = JSON.parse(text);
    return body?.error?.message || body?.message || text;
  } catch {
    return text;
  }
}

export function errorFromBody(status, text, providerName) {
  const detail = String(errorDetail(text) || 'no details').slice(0, 300).replace(/[.\s]+$/, '');
  const hint =
    status === 401 || status === 403
      ? ' Check the API key in your Vercel environment variables.'
      : status === 404
      ? ' Check the model name in your Vercel environment variables.'
      : status === 429
      ? ' The provider is rate-limiting requests; wait a moment and try again.'
      : '';
  if (isCreditError(status, detail))
    return new ProviderError(`${providerName} reports that your API credit has run out (${detail}). Top up your balance to restore AI answers.`, 402, 'NO_CREDIT');
  return new ProviderError(`${providerName} returned ${status}: ${detail}.${hint}`, 502);
}

/*
 * Newer models reject some sampling parameters (e.g. `temperature` on recent
 * Claude models, `max_tokens` on OpenAI reasoning models). Instead of hard-coding
 * model lists, POST once; if the API answers 400 naming one of these parameters,
 * drop or rename it, retry, and remember the adjustment for this model.
 */
const OPTIONAL_PARAMS = ['temperature', 'top_p', 'top_k', 'reasoning_effort'];
const adjustments = new Map(); // model -> { drop: Set, rename: Map }

function applyAdjustments(body) {
  const adj = adjustments.get(body.model);
  if (!adj) return body;
  const out = { ...body };
  for (const k of adj.drop) delete out[k];
  for (const [from, to] of adj.rename)
    if (from in out) {
      out[to] = out[from];
      delete out[from];
    }
  return out;
}

function learnFrom(body, detail) {
  const msg = String(detail).toLowerCase();
  const adj = adjustments.get(body.model) || { drop: new Set(), rename: new Map() };
  if ('max_tokens' in body && msg.includes('max_tokens') && msg.includes('max_completion_tokens')) {
    adj.rename.set('max_tokens', 'max_completion_tokens');
  } else {
    const key = OPTIONAL_PARAMS.find((k) => k in body && msg.includes(k));
    if (!key) return false;
    adj.drop.add(key);
  }
  adjustments.set(body.model, adj);
  return true;
}

export const DEFAULT_HEADERS_TIMEOUT_MS = 15_000;

export async function postWithFallback(url, headers, body, providerName, signal, { timeoutMs = DEFAULT_HEADERS_TIMEOUT_MS } = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const sent = applyAdjustments(body);
    let timer = null;
    let timedOut = false;
    const fetchPromise = fetch(url, { method: 'POST', headers, body: JSON.stringify(sent), ...(signal ? { signal } : {}) });
    let res;
    try {
      if (timeoutMs > 0) {
        res = await Promise.race([
          fetchPromise,
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              timedOut = true;
              reject(new ProviderError(`${providerName} took too long to respond.`, 504, 'TIMEOUT'));
            }, timeoutMs);
          }),
        ]);
      } else {
        res = await fetchPromise;
      }
    } catch (err) {
      if (timedOut) {
        fetchPromise.then((late) => late?.body?.cancel?.().catch(() => {})).catch(() => {});
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (res.ok && res.body) return res;
    if (res.status !== 400) throw await upstreamError(res, providerName);
    let text = '';
    try {
      text = await res.text();
    } catch {
      /* ignore */
    }
    if (!learnFrom(sent, errorDetail(text))) throw errorFromBody(res.status, text, providerName);
  }
  throw new ProviderError(`${providerName} rejected the request parameters.`, 502);
}

/**
 * Races the first non-empty chunk of a ReadableStream against `timeoutMs`.
 * If the first byte arrives in time, returns a new ReadableStream that immediately emits
 * that chunk and pipes the rest with zero extra buffering. If the stream stalls silently
 * past `timeoutMs`, cancels the reader and throws a 504 ProviderError so callers can
 * disable web search or fail over to the next provider immediately.
 */
export async function withFirstByteTimeout(stream, timeoutMs, signal, label = 'Model') {
  if (!stream || typeof stream.getReader !== 'function' || !(timeoutMs > 0)) return stream;
  const reader = stream.getReader();
  let timer = null;
  let onAbort = null;
  const readFirst = async () => {
    for (;;) {
      const res = await reader.read();
      if (res.done) return { done: true, value: null };
      if (res.value && res.value.byteLength > 0) return { done: false, value: res.value };
    }
  };
  let first;
  try {
    first = await new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        return;
      }
      if (signal) {
        onAbort = () => reject(signal.reason || Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        signal.addEventListener('abort', onAbort, { once: true });
      }
      timer = setTimeout(() => reject(new ProviderError(`${label} stalled before first token.`, 504, 'TTFT_TIMEOUT')), timeoutMs);
      readFirst().then(resolve, reject);
    });
  } catch (err) {
    reader.cancel().catch(() => {});
    try { reader.releaseLock(); } catch { /* ignore */ }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort && signal) signal.removeEventListener('abort', onAbort);
  }

  return new ReadableStream({
    start(controller) {
      if (!first.done && first.value) controller.enqueue(first.value);
      if (first.done) {
        try { reader.releaseLock(); } catch { /* ignore */ }
        controller.close();
      }
    },
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          try { reader.releaseLock(); } catch { /* ignore */ }
          controller.close();
        } else if (value) {
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
      }
    },
    cancel(reason) {
      return reader.cancel(reason).catch(() => {});
    },
  });
}

/** Test helper. */
export function _resetAdjustments() {
  adjustments.clear();
}
