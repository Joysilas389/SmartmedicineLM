import { createOpenAICompatibleProvider } from './openai-compatible.js';

/**
 * MedGemma (Google's open medical models) served by Featherless behind an OpenAI-compatible API.
 *   FEATHERLESS_API_KEY     required
 *   MEDGEMMA_TEXT_MODEL     google/medgemma-27b-text-it (default): medical text and reasoning
 *   MEDGEMMA_VISION_MODEL   google/medgemma-4b-it (default): reads medical images
 *   FEATHERLESS_BASE_URL    https://api.featherless.ai/v1 (default)
 * Each request goes to the right model: anything carrying an image to the vision model,
 * everything else to the text model. Gemma has no system role, so the instructions travel
 * at the top of the first message.
 */
export function createMedGemmaProvider(env) {
  const base = {
    apiKey: env.FEATHERLESS_API_KEY,
    keyName: 'FEATHERLESS_API_KEY',
    baseUrl: env.FEATHERLESS_BASE_URL || 'https://api.featherless.ai/v1',
    maxOutput: 8000,
    foldSystem: true,
    label: 'Featherless (MedGemma)',
  };
  const text = createOpenAICompatibleProvider(env, { ...base, id: 'medgemma', name: 'MedGemma', model: env.MEDGEMMA_TEXT_MODEL || 'google/medgemma-27b-text-it', vision: false });
  const eyes = createOpenAICompatibleProvider(env, { ...base, id: 'medgemma', name: 'MedGemma', model: env.MEDGEMMA_VISION_MODEL || 'google/medgemma-4b-it', vision: true });
  const pick = (args) => (args?.messages?.some?.((m) => m.images?.length) ? eyes : text);
  const stream = (args) => pick(args).stream(args);

  /** One tiny request to each model; reports the model name each reply says it came from. */
  async function test() {
    const one = async (model, kind) => {
      const t0 = Date.now();
      try {
        const res = await fetch(`${base.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${env.FEATHERLESS_API_KEY}` },
          body: JSON.stringify({ model, max_tokens: 40, temperature: 0, messages: [{ role: 'user', content: 'In one short sentence: what is the first-line treatment for anaphylaxis?' }] }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) return { kind, model, ok: false, error: j.error?.message || j.detail || `HTTP ${res.status}` };
        return { kind, model, ok: true, answeredBy: j.model || model, reply: String(j.choices?.[0]?.message?.content || '').trim().slice(0, 200), ms: Date.now() - t0 };
      } catch (err) {
        return { kind, model, ok: false, error: err.message };
      }
    };
    return Promise.all([one(text.model, 'text'), one(eyes.model, 'images')]);
  }

  return {
    id: 'medgemma',
    name: 'MedGemma',
    model: `${text.model.replace(/^google\//, '')} + ${eyes.model.replace(/^google\//, '')}`,
    models: { text: text.model, vision: eyes.model },
    maxOutput: base.maxOutput,
    supportsVision: true,
    configured: Boolean(env.FEATHERLESS_API_KEY),
    stream,
    vision: stream,
    generate: (args) => pick(args).generate(args),
    test,
  };
}
