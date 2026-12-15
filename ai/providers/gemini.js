import { createOpenAICompatibleProvider } from './openai-compatible.js';

/**
 * Google Gemini, through Google's official OpenAI-compatible endpoint.
 *   GEMINI_API_KEY     required (create one at aistudio.google.com/apikey)
 *   GEMINI_MODEL       which Gemini model answers, e.g. gemini-3.8-flash (default) or a Pro model
 *   GEMINI_BASE_URL    optional; defaults to Google's endpoint
 *   GEMINI_MAX_OUTPUT  optional cap on one answer's output tokens
 *
 * The API key does not pick a model version: GEMINI_MODEL does. listModels() asks Google which
 * models this key can use, so the owner dashboard can show the exact names to choose from.
 */
export const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';
const MODELS_TTL = 10 * 60_000;
const MODELS_TIMEOUT = 3_000;
const modelsCache = new Map();
export const _resetGeminiModelsCache = () => modelsCache.clear();

export function createGeminiProvider(env) {
  const baseUrl = (env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, '');
  const model = env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  const p = createOpenAICompatibleProvider(env, {
    id: 'gemini',
    name: 'Gemini',
    apiKey: env.GEMINI_API_KEY,
    keyName: 'GEMINI_API_KEY',
    model,
    baseUrl,
    vision: true,
    maxOutput: Number(env.GEMINI_MAX_OUTPUT) || 32000,
    label: 'Gemini API',
  });
  delete p.embed; // the OpenAI embedding model name does not exist on Google's endpoint

  /** The Gemini model names this key can call (e.g. ["gemini-3.8-flash", ...]); null if unknown. */
  p.listModels = async () => {
    if (!env.GEMINI_API_KEY) return null;
    const key = `${baseUrl}|${env.GEMINI_API_KEY}`;
    const hit = modelsCache.get(key);
    if (hit && Date.now() - hit.at < MODELS_TTL) return hit.value;
    try {
      const res = await fetch(`${baseUrl}/models`, {
        headers: { authorization: `Bearer ${env.GEMINI_API_KEY}` },
        signal: AbortSignal.timeout(MODELS_TIMEOUT),
      });
      if (!res.ok) return null;
      const j = await res.json();
      const value = (j.data || [])
        .map((m) => String(m.id || '').replace(/^models\//, ''))
        .filter((id) => /^gemini-/i.test(id) && !/embedding|image|tts|audio|live/i.test(id))
        .sort();
      modelsCache.set(key, { at: Date.now(), value });
      return value;
    } catch {
      return null;
    }
  };
  return p;
}
