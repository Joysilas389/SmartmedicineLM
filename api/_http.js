const enc = new TextEncoder();

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function timingSafeStrEqual(a, b) {
  const ab = enc.encode(String(a));
  const bb = enc.encode(String(b));
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) diff |= (ab[i] || 0) ^ (bb[i] || 0);
  return diff === 0;
}

/** Optional shared-secret gate so strangers who find the URL can't spend your API credits. */
export function checkAccess(req) {
  const code = process.env.APP_ACCESS_CODE;
  if (!code) return null;
  const given = req.headers.get('x-access-code');
  if (given != null && timingSafeStrEqual(given, code)) return null;
  return json({ error: 'This deployment needs an access code. Add it in Settings → AI → Access code.', code: 'ACCESS_CODE' }, 401);
}

/** Reads a ReadableStream into a single Uint8Array, aborting immediately if real bytes exceed maxBytes. */
async function readBoundedBytes(stream, maxBytes) {
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

/**
 * Reads and parses a JSON request body while enforcing a true byte cap on the stream
 * (closing chunked Transfer-Encoding / spoofed Content-Length: 0 bypasses).
 * When allowGzip is true, transparently decompresses Content-Encoding: gzip with the same cap.
 */
export async function readJsonBody(req, maxBytes = 1_000_000, { allowGzip = false, tooLargeMessage = 'Request is too large.' } = {}) {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > maxBytes) return { ok: false, response: json({ error: tooLargeMessage }, 413) };

  const encoding = (req.headers.get('content-encoding') || '').trim().toLowerCase();
  const isGzip = encoding === 'gzip';
  if (isGzip && !allowGzip) return { ok: false, response: json({ error: 'Unsupported Content-Encoding.' }, 415) };

  let raw;
  try {
    if (req.body) {
      raw = await readBoundedBytes(req.body, maxBytes);
      if (raw === null) return { ok: false, response: json({ error: tooLargeMessage }, 413) };
    } else {
      const buf = new Uint8Array(await req.arrayBuffer());
      if (buf.byteLength > maxBytes) return { ok: false, response: json({ error: tooLargeMessage }, 413) };
      raw = buf;
    }
  } catch {
    return { ok: false, response: json({ error: 'Could not read request body.' }, 400) };
  }

  let bytes = raw;
  if (isGzip) {
    try {
      const ds = new DecompressionStream('gzip');
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(raw);
          controller.close();
        },
      }).pipeThrough(ds);
      bytes = await readBoundedBytes(stream, maxBytes);
      if (bytes === null) return { ok: false, response: json({ error: tooLargeMessage }, 413) };
    } catch {
      return { ok: false, response: json({ error: 'Invalid gzip request body.' }, 400) };
    }
  }

  try {
    const text = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: json({ error: 'Request body must be a JSON object.' }, 400) };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false, response: json({ error: 'Request body must be valid JSON.' }, 400) };
  }
}
