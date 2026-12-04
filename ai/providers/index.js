import { createAnthropicProvider } from './anthropic.js';
import { createOpenAICompatibleProvider } from './openai-compatible.js';
import { createHuggingFaceProvider } from './huggingface.js';
import { createDemoProvider } from './demo.js';

const OPENAI_ALIASES = ['openai', 'openai-compatible', 'groq', 'openrouter', 'ollama', 'vllm'];
const HF_ALIASES = ['huggingface', 'hf', 'medgemma'];

const hfToken = (env) => env.HF_TOKEN || env.HUGGINGFACE_API_KEY || env.HUGGING_FACE_HUB_TOKEN;

function byName(name, env) {
  if (name === 'anthropic') return createAnthropicProvider(env);
  if (OPENAI_ALIASES.includes(name)) return createOpenAICompatibleProvider(env);
  if (HF_ALIASES.includes(name)) return createHuggingFaceProvider(env);
  if (name === 'demo') return createDemoProvider();
  return null;
}

/** First provider that has a key, in the app's order of preference. */
function autoPick(env, exclude) {
  const order = [
    ['anthropic', env.ANTHROPIC_API_KEY],
    ['openai', env.OPENAI_API_KEY],
    ['huggingface', hfToken(env) && env.HF_ENDPOINT_URL],
  ];
  for (const [name, key] of order) if (key && name !== exclude) return byName(name, env);
  return null;
}

/**
 * Tries the primary provider; if it fails before streaming starts (endpoint asleep, out of
 * credit, unreachable), answers with the fallback instead so a lesson never just errors.
 * `servedBy` tells the API route which one actually answered.
 */
export function withFallback(primary, fallback) {
  const wrapper = {
    ...primary,
    fallback: { id: fallback.id, name: fallback.name, model: fallback.model },
    servedBy: primary.id,
    fallbackProvider: fallback,
    async stream(args) {
      try {
        const s = await primary.stream(args);
        wrapper.servedBy = primary.id;
        return s;
      } catch (err) {
        wrapper.servedBy = fallback.id;
        wrapper.fallbackReason = err.message;
        return fallback.stream(args);
      }
    },
  };
  wrapper.vision = (args) => wrapper.stream(args);
  wrapper.generate = async (args) => {
    const { streamToString } = await import('./base.js');
    return streamToString(await wrapper.stream(args));
  };
  return wrapper;
}

/**
 * Picks the provider from environment variables. Adding a new provider means one file with
 * the same interface and one case in byName().
 *
 *   MODEL_PROVIDER      anthropic | openai | medgemma | demo (default: first with a key)
 *   CHAT_PROVIDER       optional override for lessons and chat (/api/chat)
 *   QUESTIONS_PROVIDER  optional override for question writing (/api/generate)
 *   MODEL_FALLBACK      auto (default) | anthropic | openai | medgemma | none
 *                       used when the chosen provider fails before answering
 */
export function getProvider(env = {}, task = '') {
  const override = task ? env[`${task.toUpperCase()}_PROVIDER`] : '';
  const choice = String(override || env.MODEL_PROVIDER || '').toLowerCase().trim();
  const primary = byName(choice, env) || autoPick(env) || createDemoProvider();
  if (primary.id === 'demo') return primary;

  const fb = String(env.MODEL_FALLBACK || 'auto').toLowerCase().trim();
  if (fb === 'none' || fb === 'off' || fb === 'false') return primary;
  let fallback = fb === 'auto' ? autoPick(env, primary.id === 'openai-compatible' ? 'openai' : primary.id) : byName(fb, env);
  if (!fallback || fallback.id === primary.id || !fallback.configured) return primary;
  return withFallback(primary, fallback);
}
