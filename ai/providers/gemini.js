import { createOpenAICompatibleProvider } from './openai-compatible.js';

/**
 * Google Gemini, through Google's official OpenAI-compatible endpoint.
 *   GEMINI_API_KEY     required (create one at aistudio.google.com/apikey)
 *   GEMINI_MODEL       which Gemini model answers, e.g. gemini-4-neon (default), gemini-4-hydrogen or gemini-4-carbon
 *   GEMINI_BASE_URL    optional; defaults to Google's endpoint
 *   GEMINI_MAX_OUTPUT  optional cap on one answer's output tokens
 *   GEMINI_THINKING    how long it reasons before answering: none | low (default) | medium | high
 *                      Higher is slower and costs more; Gemini writes nothing while it thinks,
 *                      so it gets a longer wait for the first word than other providers.
 *
 * The API key does not pick a model version: GEMINI_MODEL does. Gemini answers only once it has
 * finished thinking, so both the wait for the reply to start and for its first word are longer.
 */
export const GEMINI_DEFAULT_MODEL = 'gemini-4-neon';
const THINKING = new Set(['none', 'minimal', 'low', 'medium', 'high']);
const FIRST_BYTE_MS = { none: 15_000, minimal: 15_000, low: 25_000, medium: 40_000, high: 60_000 };
export function createGeminiProvider(env) {
  const baseUrl = (env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, '');
  const model = env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  const wanted = String(env.GEMINI_THINKING || 'low').toLowerCase().trim();
  const thinking = THINKING.has(wanted) ? wanted : 'low';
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
    reasoningEffort: thinking,
    firstByteMs: FIRST_BYTE_MS[thinking],
  });
  delete p.embed; // the OpenAI embedding model name does not exist on Google's endpoint
  return p;
}
