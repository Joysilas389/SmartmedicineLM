/*
 * Rough cost of each AI answer, so learners can budget their API credit. It is an ESTIMATE:
 * tokens are approximated from characters (about 4 per token for English), and prices match
 * the serving provider/model (overridable in Settings; check your provider's pricing page).
 */
export const DEFAULT_PRICES = { input: 3, output: 15 }; // US$ per million tokens (Claude Sonnet class)

/** Current reference prices (US$ per million tokens, cache-miss input / output). */
export const MODEL_PRICES = Object.freeze({
  'deepseek-chat': { input: 0.28, output: 0.42 },
  'deepseek-reasoner': { input: 0.28, output: 0.42 },
  deepseek: { input: 0.28, output: 0.42 },
  'claude-sonnet': { input: 3, output: 15 },
  'claude-haiku': { input: 0.8, output: 4 },
  'claude-opus': { input: 5, output: 25 },
  anthropic: { input: 3, output: 15 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1-nano': { input: 0.1, output: 0.4 },
});

/** Picks model-appropriate prices unless the user customised them away from DEFAULT_PRICES. */
export function pricesForModel({ provider = '', model = '', custom = null } = {}) {
  const isCustom =
    custom &&
    Number.isFinite(custom.input) &&
    Number.isFinite(custom.output) &&
    (custom.input !== DEFAULT_PRICES.input || custom.output !== DEFAULT_PRICES.output);
  if (isCustom) return custom;
  const m = String(model || '').toLowerCase();
  const p = String(provider || '').toLowerCase();
  if (p === 'deepseek' || m.includes('deepseek')) return MODEL_PRICES['deepseek-chat'];
  if (m.includes('haiku')) return MODEL_PRICES['claude-haiku'];
  if (m.includes('opus')) return MODEL_PRICES['claude-opus'];
  if (m.includes('sonnet') || p === 'anthropic') return MODEL_PRICES['claude-sonnet'];
  if (m.includes('4.1-nano')) return MODEL_PRICES['gpt-4.1-nano'];
  if (m.includes('4.1-mini')) return MODEL_PRICES['gpt-4.1-mini'];
  if (m.includes('4o-mini')) return MODEL_PRICES['gpt-4o-mini'];
  if (m.includes('gpt-4o')) return MODEL_PRICES['gpt-4o'];
  return custom || DEFAULT_PRICES;
}

export const estimateTokens = (chars) => Math.ceil(Math.max(0, chars) / 4);

/** inputChars: everything sent (prompt, history, sources, ~system); outputChars: the answer. */
export function estimateCost(inputChars, outputChars, prices = DEFAULT_PRICES) {
  const inTok = estimateTokens(inputChars);
  const outTok = estimateTokens(outputChars);
  const usd = (inTok * (prices.input ?? DEFAULT_PRICES.input) + outTok * (prices.output ?? DEFAULT_PRICES.output)) / 1e6;
  return { inTok, outTok, usd };
}

export const SYSTEM_PROMPT_CHARS = 11000; // the teaching brief the server adds (about 9–14k characters)

export function formatUsd(usd) {
  if (usd < 0.01) return '<$0.01';
  return `$${usd < 1 ? usd.toFixed(2) : usd.toFixed(2)}`;
}
