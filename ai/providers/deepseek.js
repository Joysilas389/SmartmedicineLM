import { createOpenAICompatibleProvider } from './openai-compatible.js';

/**
 * DeepSeek: low-cost models behind an OpenAI-compatible API.
 *   DEEPSEEK_API_KEY   required
 *   DEEPSEEK_MODEL     deepseek-chat (default) or deepseek-reasoner
 * Text only (no image reading); one answer is capped at 8,000 output tokens, which the
 * app's small question batches and automatic continuation already work within.
 */
const BALANCE_TTL = 60_000;
const BALANCE_TIMEOUT = 3_000;
const balanceCache = new Map();
export const _resetBalanceCache = () => balanceCache.clear();

export function createDeepSeekProvider(env) {
  const baseUrl = env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1';
  const model = env.DEEPSEEK_MODEL || 'deepseek-chat';
  const p = createOpenAICompatibleProvider(env, {
    id: 'deepseek',
    name: 'DeepSeek',
    apiKey: env.DEEPSEEK_API_KEY,
    keyName: 'DEEPSEEK_API_KEY',
    model,
    baseUrl,
    vision: false,
    maxOutput: Number(env.DEEPSEEK_MAX_OUTPUT) || (/reasoner/i.test(model) ? 32000 : 8000),
    label: 'DeepSeek API',
  });
  // DeepSeek publishes the account balance, so the owner can see it running down.
  p.balance = async () => {
    if (!env.DEEPSEEK_API_KEY) return null;
    const key = `${baseUrl}|${env.DEEPSEEK_API_KEY}`;
    const hit = balanceCache.get(key);
    if (hit && Date.now() - hit.at < BALANCE_TTL) return hit.value;
    try {
      const res = await fetch(`${baseUrl.replace(/\/v1\/?$/, '')}/user/balance`, {
        headers: { authorization: `Bearer ${env.DEEPSEEK_API_KEY}` },
        signal: AbortSignal.timeout(BALANCE_TIMEOUT),
      });
      if (!res.ok) return null;
      const j = await res.json();
      const info = j.balance_infos?.[0];
      const value = info ? { available: Boolean(j.is_available), amount: Number(info.total_balance), currency: info.currency } : null;
      balanceCache.set(key, { at: Date.now(), value });
      return value;
    } catch {
      return null;
    }
  };
  return p;
}
