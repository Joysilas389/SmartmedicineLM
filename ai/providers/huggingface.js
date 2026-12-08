import { ProviderError, sseToText, streamToString, errorFromBody, isAbortError, TRUNCATION_MARK, EMPTY_MARK, REFUSAL_MARK } from './base.js';

/**
 * Hugging Face provider, built for Google's MedGemma (spec §39: open-weight models).
 *
 * MedGemma is not on Hugging Face's free serverless inference, so it normally runs on a
 * dedicated Inference Endpoint (TGI or vLLM). Both expose an OpenAI-compatible
 * /v1/chat/completions route authorised with your Hugging Face token.
 *
 *   HF_TOKEN          your Hugging Face access token (hf_...)
 *   HF_ENDPOINT_URL   the endpoint URL shown on its page, e.g. https://abc123.us-east-1.aws.endpoints.huggingface.cloud
 *                     (omit to use the Inference Providers router, for models that are served there)
 *   HF_MODEL          default google/medgemma-27b-text-it
 *   HF_VISION         true/false; defaults to true unless the model name contains "text"
 *   HF_MAX_TOKENS     cap on output tokens per answer (default 4096; the endpoint's own limit wins)
 *   HF_THINKING       true to let MedGemma 27B reason silently first (better on hard vignettes, slower)
 */
export const MEDGEMMA_DEFAULT = 'google/medgemma-27b-text-it';
const THINKING_INSTRUCTION = 'SYSTEM INSTRUCTION: think silently if needed.';
const THOUGHT_OPEN = '<unused94>';
const THOUGHT_CLOSE = '<unused95>';

const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v ?? '').trim());

export function endpointBase(url) {
  if (!url) return 'https://router.huggingface.co/v1';
  let base = String(url).trim().replace(/\/+$/, '');
  base = base.replace(/\/chat\/completions$/, '');
  return /\/v1$/.test(base) ? base : `${base}/v1`;
}

/**
 * Removes MedGemma's silent reasoning (<unused94>thought … <unused95>) from a stream of text
 * pieces, including markers split across chunks. Returns { push(text) -> visible, end() -> visible }.
 */
export function createThoughtFilter() {
  let pending = '';
  let inThought = false;
  let started = false;
  const partialSuffix = (s, marker) => {
    for (let n = Math.min(marker.length - 1, s.length); n > 0; n--) if (marker.startsWith(s.slice(-n))) return n;
    return 0;
  };
  const emit = (s) => {
    if (!started) {
      s = s.replace(/^\s+/, '');
      if (s) started = true;
    }
    return s;
  };
  return {
    push(text) {
      pending += text;
      let out = '';
      for (;;) {
        if (inThought) {
          const i = pending.indexOf(THOUGHT_CLOSE);
          if (i < 0) {
            pending = pending.slice(pending.length - partialSuffix(pending, THOUGHT_CLOSE));
            return emit(out);
          }
          pending = pending.slice(i + THOUGHT_CLOSE.length);
          inThought = false;
        } else {
          const i = pending.indexOf(THOUGHT_OPEN);
          if (i < 0) {
            const keep = partialSuffix(pending, THOUGHT_OPEN);
            out += pending.slice(0, pending.length - keep);
            pending = pending.slice(pending.length - keep);
            return emit(out);
          }
          out += pending.slice(0, i);
          pending = pending.slice(i + THOUGHT_OPEN.length);
          inThought = true;
        }
      }
    },
    end() {
      const rest = inThought ? '' : pending;
      pending = '';
      return emit(rest);
    },
    get wroteText() {
      return started;
    },
  };
}

/** Reads "context is N tokens / you asked for M" style errors from TGI and vLLM. Returns a smaller max_tokens or 0. */
export function shrinkForContext(detail, maxTokens) {
  const d = String(detail);
  // TGI: "`inputs` tokens + `max_new_tokens` must be <= 8192. Given: 7000 `inputs` tokens and 4000 `max_new_tokens`"
  let m = d.match(/must be <=\s*(\d+)\.\s*Given:\s*(\d+)\s*`?inputs`?\s*tokens/i);
  if (m) return Math.max(0, Number(m[1]) - Number(m[2]) - 16);
  // vLLM: "maximum context length is 8192 tokens. However, you requested 11000 tokens (7000 in the messages, 4000 in the completion)"
  m = d.match(/maximum context length is\s*(\d+)[\s\S]*?\((\d+)\s*in the messages/i);
  if (m) return Math.max(0, Number(m[1]) - Number(m[2]) - 16);
  // TGI: "max_new_tokens must be <= 2048"
  m = d.match(/max_new_tokens`?\s*must be <=\s*(\d+)/i);
  if (m && Number(m[1]) < maxTokens) return Number(m[1]);
  return 0;
}

export function createHuggingFaceProvider(env = {}) {
  const token = env.HF_TOKEN || env.HUGGINGFACE_API_KEY || env.HUGGING_FACE_HUB_TOKEN;
  const model = env.HF_MODEL || MEDGEMMA_DEFAULT;
  const dedicated = Boolean(env.HF_ENDPOINT_URL);
  const baseUrl = endpointBase(env.HF_ENDPOINT_URL);
  const supportsVision = env.HF_VISION != null && env.HF_VISION !== '' ? truthy(env.HF_VISION) : !/text/i.test(model);
  const outputCap = Math.max(256, Number(env.HF_MAX_TOKENS) || 4096);
  const thinking = truthy(env.HF_THINKING);
  const isMedGemma = /medgemma/i.test(model);
  const label = isMedGemma ? 'MedGemma' : 'Hugging Face';

  const toMessages = (system, messages) => [
    { role: 'system', content: thinking ? `${THINKING_INSTRUCTION}\n\n${system}` : system },
    ...messages.map((m) => {
      if (!m.images?.length || !supportsVision) return { role: m.role, content: m.content || ' ' };
      return {
        role: m.role,
        content: [
          { type: 'text', text: m.content || 'Explain this image.' },
          ...m.images.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mediaType};base64,${img.data}` } })),
        ],
      };
    }),
  ];

  async function request(body, signal) {
    let sent = body;
    for (let attempt = 0; attempt < 3; attempt++) {
      let res;
      try {
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify(sent),
          ...(signal ? { signal } : {}),
        });
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        throw new ProviderError(`${label} endpoint could not be reached (${err.message}). Check HF_ENDPOINT_URL.`, 502, 'UNREACHABLE');
      }
      if (res.ok && res.body) return res;
      let text = '';
      try {
        text = await res.text();
      } catch {
        /* ignore */
      }
      if (res.status === 503 || (dedicated && res.status === 502) || /scal(ed|ing) to zero|is (currently )?loading|initializ|paused/i.test(text)) {
        throw new ProviderError(
          `${label} is waking up: the Hugging Face endpoint was asleep (scale-to-zero) and takes a few minutes to start. Ask again shortly.`,
          503,
          'WARMING',
        );
      }
      if ((res.status === 400 || res.status === 422) && attempt < 2) {
        const smaller = shrinkForContext(text, sent.max_tokens);
        if (smaller >= 256 && smaller < sent.max_tokens) {
          sent = { ...sent, max_tokens: smaller };
          continue;
        }
        // Some servers reject sampling parameters they do not support.
        if (/temperature/i.test(text) && 'temperature' in sent) {
          const { temperature, ...rest } = sent;
          sent = rest;
          continue;
        }
      }
      if (res.status === 404 && !dedicated)
        throw new ProviderError(
          `${model} is not available on Hugging Face's serverless inference. Create an Inference Endpoint for it and set HF_ENDPOINT_URL.`,
          502,
        );
      if (res.status === 403 && /gated|accept|conditions/i.test(text))
        throw new ProviderError(`Accept the MedGemma terms on huggingface.co/${model} with the account that owns HF_TOKEN.`, 502);
      throw errorFromBody(res.status, text, label);
    }
    throw new ProviderError(`${label} rejected the request parameters.`, 502);
  }

  async function stream({ system, messages, maxTokens = 4000, temperature = 0.4, signal }) {
    if (!token) throw new ProviderError('HF_TOKEN is not set.', 500);
    const res = await request(
      {
        model,
        stream: true,
        temperature,
        max_tokens: Math.min(maxTokens, outputCap),
        messages: toMessages(system, messages),
      },
      signal,
    );
    const filter = createThoughtFilter();
    let ended = false;
    return sseToText(
      res.body,
      (evt) => {
        if (evt.error) return `\n\n⚠️ Model error: ${evt.error.message || evt.error || 'unknown error'}`;
        const choice = evt.choices?.[0];
        let text = filter.push(choice?.delta?.content || '');
        const reason = choice?.finish_reason;
        if (reason) {
          ended = true;
          text += filter.end();
          if (reason === 'length' || reason === 'max_tokens') text += filter.wroteText ? TRUNCATION_MARK : EMPTY_MARK;
          if (reason === 'content_filter') text += filter.wroteText ? `\n\n${REFUSAL_MARK}` : REFUSAL_MARK;
        }
        return text;
      },
      () => (ended ? '' : filter.end()),
    );
  }

  return {
    id: 'huggingface',
    name: isMedGemma ? 'MedGemma (Hugging Face)' : 'Hugging Face',
    model,
    maxOutput: outputCap,
    supportsVision,
    configured: Boolean(token),
    stream,
    vision: (args) => stream(args),
    async generate(args) {
      return streamToString(await stream(args), args?.signal);
    },
    async embed() {
      throw new ProviderError('MedGemma does not provide embeddings; the app embeds passages in the browser.', 501);
    },
  };
}
