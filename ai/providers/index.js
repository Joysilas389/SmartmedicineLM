import { createAnthropicProvider } from './anthropic.js';
import { createOpenAICompatibleProvider } from './openai-compatible.js';
import { createHuggingFaceProvider } from './huggingface.js';
import { createDemoProvider } from './demo.js';
import { createDeepSeekProvider } from './deepseek.js';
import { createGeminiProvider } from './gemini.js';
import { isAbortError, streamToString, withFirstByteTimeout } from './base.js';

const OPENAI_ALIASES = ['openai', 'openai-compatible', 'groq', 'openrouter', 'ollama', 'vllm'];
const HF_ALIASES = ['huggingface', 'hf', 'medgemma'];

const hfToken = (env) => env.HF_TOKEN || env.HUGGINGFACE_API_KEY || env.HUGGING_FACE_HUB_TOKEN;

function byName(name, env) {
  if (name === 'anthropic' || name === 'claude') return createAnthropicProvider(env);
  if (name === 'deepseek') return createDeepSeekProvider(env);
  if (name === 'gemini' || name === 'google') return createGeminiProvider(env);
  if (OPENAI_ALIASES.includes(name)) return createOpenAICompatibleProvider(env);
  if (HF_ALIASES.includes(name)) return createHuggingFaceProvider(env);
  if (name === 'demo') return createDemoProvider();
  return null;
}

/** One provider by name (for the owner's status panel). */
export const providerById = (id, env) => byName(id, env);

/** First provider that has a key, in the app's order of preference. */
function autoPick(env, exclude) {
  const order = [
    ['anthropic', env.ANTHROPIC_API_KEY],
    ['openai', env.OPENAI_API_KEY],
    ['deepseek', env.DEEPSEEK_API_KEY],
    ['gemini', env.GEMINI_API_KEY],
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
        if (isAbortError(err, args?.signal)) throw err;
        wrapper.servedBy = fallback.id;
        wrapper.fallbackReason = err.message;
        return fallback.stream(args);
      }
    },
  };
  wrapper.vision = (args) => wrapper.stream(args);
  wrapper.generate = async (args) => streamToString(await wrapper.stream(args), args?.signal);
  return wrapper;
}

/**
 * Picks the provider from environment variables. Adding a new provider means one file with
 * the same interface and one case in byName().
 *
 *   MODEL_PROVIDER      anthropic | deepseek | gemini | openai | medgemma | demo (default: first with a key)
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

/* ------------------------------------------------------------------ owner's choice + failover */

/** The providers the owner can choose between, with whether each has its key set. */
export const SWITCHABLE = [
  { id: 'anthropic', label: 'Claude (Anthropic)', key: 'ANTHROPIC_API_KEY' },
  { id: 'deepseek', label: 'DeepSeek', key: 'DEEPSEEK_API_KEY' },
  { id: 'openai', label: 'OpenAI', key: 'OPENAI_API_KEY' },
  { id: 'gemini', label: 'Gemini (Google)', key: 'GEMINI_API_KEY' },
];
const normal = (id) => (id === 'openai-compatible' ? 'openai' : id === 'claude' ? 'anthropic' : id === 'google' ? 'gemini' : id);

/**
 * The order to try providers in: the owner's choice first, then every other configured
 * provider as a backup (in the owner's backup order if given, else the default order).
 * Providers known to be out of credit or failing right now are moved to the end, so they
 * are tried only if nothing else works.
 */
export function providerOrder(env, { primary = '', order = [], down = new Set() } = {}) {
  const configured = SWITCHABLE.filter((p) => env[p.key]).map((p) => p.id);
  const wanted = [normal(primary), ...order.map(normal), ...configured].filter((id, i, a) => id && configured.includes(id) && a.indexOf(id) === i);
  return [...wanted.filter((id) => !down.has(id)), ...wanted.filter((id) => down.has(id))];
}

/**
 * One provider that tries each in turn when one fails before answering (out of credit,
 * rate-limited, down). The learner just gets an answer; `servedBy` names who gave it and
 * `onResult(id, ok, error)` lets the server keep the owner's health panel up to date.
 */
export function withChain(list, { onResult, firstByteTimeoutMs } = {}) {
  if (list.length === 1 && !onResult) return list[0];
  const [first] = list;
  const wrapper = {
    ...first,
    chain: list.map((p) => ({ id: p.id, name: p.name, model: p.model })),
    fallback: list[1] ? { id: list[1].id, name: list[1].name, model: list[1].model } : undefined,
    fallbackProvider: list.find((p, i) => i > 0 && p.supportsVision),
    hasVision: list.some((p) => p.supportsVision),
    supportsWeb: list.some((p) => p.supportsWeb),
    servedBy: first.id,
    async stream(args) {
      let lastErr;
      // A turn that needs reputable web sources goes first to a provider that can search the web.
      const ordered = args?.web ? [...list.filter((p) => p.supportsWeb), ...list.filter((p) => !p.supportsWeb)] : list;
      for (let i = 0; i < ordered.length; i++) {
        const p = ordered[i];
        const hasImages = Boolean(args?.messages?.some?.((m) => m?.images?.length));
        if (hasImages && !p.supportsVision) continue; // a text-only model cannot read the image
        const hasBackup = i < ordered.length - 1;
        const wantWeb = Boolean(args?.web && p.supportsWeb);
        const attempts = wantWeb
          ? [{ ...args, web: true }, { ...args, web: false, webInstructions: '' }]
          : [{ ...args, web: false, webInstructions: '' }];
        for (const perProviderArgs of attempts) {
          try {
            const raw = await p.stream(perProviderArgs);
            const fbMs =
              firstByteTimeoutMs !== undefined
                ? firstByteTimeoutMs
                : perProviderArgs.web
                ? (hasImages ? 18_000 : 12_000)
                : p.firstByteMs
                ? p.firstByteMs
                : hasBackup
                ? 10_000
                : 25_000;
            const s = await withFirstByteTimeout(raw, fbMs, args?.signal, p.name || p.id);
            wrapper.servedBy = p.id;
            wrapper.maxOutput = p.maxOutput;
            wrapper.supportsWeb = Boolean(p.supportsWeb);
            wrapper.usedWeb = Boolean(perProviderArgs.web);
            onResult?.(normal(p.id), true);
            return s;
          } catch (err) {
            if (isAbortError(err, args?.signal)) throw err;
            lastErr = err;
            // If a web_search call stalled or returned empty before emitting text, immediately retry this same provider without web search.
            if (perProviderArgs.web && (err?.code === 'TTFT_TIMEOUT' || err?.code === 'EMPTY_STREAM')) continue;
            await Promise.race([Promise.resolve(onResult?.(normal(p.id), false, err)), new Promise((r) => setTimeout(r, 400))]);
            break;
          }
        }
      }
      throw lastErr || new Error('No AI provider is available right now.');
    },
  };
  wrapper.vision = (args) => wrapper.stream(args);
  wrapper.generate = async (args) => streamToString(await wrapper.stream(args), args?.signal);
  return wrapper;
}

const MODEL_ENV_KEY = { anthropic: 'ANTHROPIC_MODEL', deepseek: 'DEEPSEEK_MODEL', gemini: 'GEMINI_MODEL', openai: 'OPENAI_MODEL', huggingface: 'HF_MODEL' };

/** Builds an optional fast provider (FAST_PROVIDER / FAST_MODEL) for lightweight modes/tasks. */
export function getFastProvider(env = {}, fallbackPrimaryId = '') {
  const fp = String(env.FAST_PROVIDER || '').toLowerCase().trim();
  const fm = String(env.FAST_MODEL || '').trim();
  if (!fp && !fm) return null;
  const target = fp || normal(fallbackPrimaryId);
  if (!target) return null;
  const normTarget = OPENAI_ALIASES.includes(target) ? 'openai' : HF_ALIASES.includes(target) ? 'huggingface' : normal(target);
  const modelKey = MODEL_ENV_KEY[normTarget];
  const fastEnv = fm && modelKey ? { ...env, [modelKey]: fm } : env;
  const p = byName(target, fastEnv);
  return p?.configured ? p : null;
}

/**
 * The provider for a request, honouring the owner's live choice ({ primary, order }) and the
 * current health ({ down }). Environment-only setups behave exactly as getProvider().
 */
export function resolveProvider(env = {}, task = '', choice = null, { down = new Set(), onResult, fast = false } = {}) {
  const override = task ? env[`${task.toUpperCase()}_PROVIDER`] : '';
  if (!choice?.primary || override) {
    const base = getProvider(env, task);
    if (fast && base.id !== 'demo') {
      const fp = getFastProvider(env, base.id);
      if (fp && (fp.id !== base.id || fp.model !== base.model)) return withFallback(fp, base);
    }
    return base;
  }
  const ids = providerOrder(env, { primary: choice.primary, order: choice.order || [], down });
  const list = ids.map((id) => byName(id, env)).filter((p) => p?.configured);
  if (!list.length) return getProvider(env, task);
  if (fast) {
    const fp = getFastProvider(env, ids[0]);
    if (fp && !down.has(normal(fp.id)) && (fp.id !== list[0].id || fp.model !== list[0].model)) {
      const rest = list.filter((p) => p.id !== fp.id || p.model !== fp.model);
      return withChain([fp, ...rest], { onResult });
    }
  }
  return withChain(list, { onResult });
}
