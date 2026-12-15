import { ProviderError, sseToText, streamToString, upstreamError, postWithFallback, TRUNCATION_MARK, EMPTY_MARK, REFUSAL_MARK } from './base.js';

/**
 * Works with any OpenAI-compatible Chat Completions API:
 * OpenAI, Groq, OpenRouter, Together, DeepInfra, a self-hosted vLLM server,
 * or Ollama (http://host:11434/v1). This is the path to open-weight models (spec §39).
 */
export function createOpenAICompatibleProvider(env, opts = {}) {
  const apiKey = opts.apiKey ?? env.OPENAI_API_KEY;
  const model = opts.model || env.OPENAI_MODEL || 'gpt-4o-mini';
  const baseUrl = (opts.baseUrl || env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  const supportsVision = opts.vision ?? String(env.OPENAI_VISION ?? 'true').toLowerCase() !== 'false';
  const maxOutput = opts.maxOutput || Number(env.OPENAI_MAX_OUTPUT) || 16000; // the model's own ceiling for one answer
  const label = opts.label || 'Model API';

  const toOpenAI = (system, messages) => [
    { role: 'system', content: system },
    ...messages.map((m) => {
      if (!m.images?.length || !supportsVision) return { role: m.role, content: m.content || ' ' };
      return {
        role: m.role,
        content: [
          ...m.images.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mediaType};base64,${img.data}` },
          })),
          { type: 'text', text: m.content || 'Explain this image.' },
        ],
      };
    }),
  ];

  const headers = () => ({
    'content-type': 'application/json',
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  });

  async function stream({ system, messages, maxTokens = 4000, temperature = 0.4, signal }) {
    if (!apiKey && !/localhost|127\.0\.0\.1/.test(baseUrl))
      throw new ProviderError(`${opts.keyName || 'OPENAI_API_KEY'} is not set.`, 500);
    const res = await postWithFallback(
      `${baseUrl}/chat/completions`,
      headers(),
      { model, stream: true, temperature, max_tokens: Math.min(maxTokens, maxOutput), ...(opts.reasoningEffort ? { reasoning_effort: opts.reasoningEffort } : {}), messages: toOpenAI(system, messages) },
      label,
      signal,
      opts.firstByteMs ? { timeoutMs: opts.firstByteMs } : undefined,
    );
    let wroteText = false;
    let refused = false;
    return sseToText(res.body, (evt) => {
      if (evt.error) return `\n\n⚠️ Model error: ${evt.error.message || 'unknown error'}`;
      const choice = evt.choices?.[0];
      let text = choice?.delta?.content || '';
      if (text) wroteText = true;
      if (choice?.delta?.refusal) refused = true;
      const reason = choice?.finish_reason;
      if (reason === 'length' || reason === 'max_tokens' || reason === 'model_length') text += wroteText ? TRUNCATION_MARK : EMPTY_MARK;
      if (reason === 'content_filter' || (reason && refused && !wroteText)) text += wroteText ? `\n\n${REFUSAL_MARK}` : REFUSAL_MARK;
      return text;
    });
  }

  return {
    id: opts.id || 'openai-compatible',
    name: opts.name || 'OpenAI-compatible',
    model,
    maxOutput,
    supportsVision,
    ...(opts.firstByteMs ? { firstByteMs: opts.firstByteMs } : {}),
    configured: Boolean(apiKey || /localhost|127\.0\.0\.1/.test(baseUrl)),
    stream,
    vision: (args) => stream(args),
    async generate(args) {
      return streamToString(await stream(args), args?.signal);
    },
    async embed(texts, { signal } = {}) {
      const res = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ model: env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small', input: texts }),
        ...(signal ? { signal } : {}),
      });
      if (!res.ok) throw await upstreamError(res, 'Embeddings API');
      const body = await res.json();
      return body.data.map((d) => d.embedding);
    },
  };
}
