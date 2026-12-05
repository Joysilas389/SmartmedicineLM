import { createOpenAICompatibleProvider } from './openai-compatible.js';

/**
 * DeepSeek: low-cost models behind an OpenAI-compatible API.
 *   DEEPSEEK_API_KEY   required
 *   DEEPSEEK_MODEL     deepseek-chat (default) or deepseek-reasoner
 * Text only (no image reading); one answer is capped at 8,000 output tokens, which the
 * app's small question batches and automatic continuation already work within.
 */
export function createDeepSeekProvider(env) {
  const p = createOpenAICompatibleProvider(env, {
    id: 'deepseek',
    name: 'DeepSeek',
    apiKey: env.DEEPSEEK_API_KEY,
    keyName: 'DEEPSEEK_API_KEY',
    model: env.DEEPSEEK_MODEL || 'deepseek-chat',
    baseUrl: env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1',
    vision: false,
    maxOutput: 8000,
    label: 'DeepSeek API',
  });
  // DeepSeek publishes the account balance, so the owner can see it running down.
  p.balance = async () => {
    if (!env.DEEPSEEK_API_KEY) return null;
    const res = await fetch(`${(env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/v1\/?$/, '')}/user/balance`, { headers: { authorization: `Bearer ${env.DEEPSEEK_API_KEY}` } });
    if (!res.ok) return null;
    const j = await res.json();
    const info = j.balance_infos?.[0];
    return info ? { available: Boolean(j.is_available), amount: Number(info.total_balance), currency: info.currency } : null;
  };
  return p;
}
