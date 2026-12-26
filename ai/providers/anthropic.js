import { ProviderError, sseToText, streamToString, postWithFallback, isAbortError, TRUNCATION_MARK, EMPTY_MARK, REFUSAL_MARK } from './base.js';
import { domainsFrom } from '../teacher/web.js';

/** Organisations where web search is switched off answer 400; pause asking for 10 min. */
let webUnavailableUntil = 0;
export const _resetWeb = () => (webUnavailableUntil = 0);

function formatSystem(system, systemStatic, systemDynamic) {
  if (Array.isArray(system)) return system;
  if (systemStatic) {
    const blocks = [{ type: 'text', text: systemStatic, cache_control: { type: 'ephemeral' } }];
    if (systemDynamic) blocks.push({ type: 'text', text: systemDynamic });
    return blocks;
  }
  if (!system) return undefined;
  return [{ type: 'text', text: String(system), cache_control: { type: 'ephemeral' } }];
}

export function createAnthropicProvider(env) {
  const apiKey = env.ANTHROPIC_API_KEY;
  const model = env.ANTHROPIC_MODEL || 'claude-sonnet-5';
  const baseUrl = (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
  const maxOutput = Number(env.ANTHROPIC_MAX_OUTPUT) || 16000;

  const toAnthropic = (messages) =>
    messages.map((m) => {
      if (!m.images?.length) return { role: m.role, content: m.content || ' ' };
      return {
        role: m.role,
        content: [
          ...m.images.map((img) => ({
            type: 'image',
            source: { type: 'base64', media_type: img.mediaType, data: img.data },
          })),
          { type: 'text', text: m.content || 'Explain this image.' },
        ],
      };
    });

  const webTool = () => ({ type: 'web_search_20250305', name: 'web_search', max_uses: Math.min(8, Math.max(1, Number(env.WEB_SEARCH_MAX_USES) || 2)), allowed_domains: domainsFrom(env) });

  async function stream({ system, systemStatic, systemDynamic, messages, maxTokens = 4000, temperature = 0.4, web = false, webInstructions = '', signal }) {
    if (!apiKey) throw new ProviderError('ANTHROPIC_API_KEY is not set.', 500);
    const headers = { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
    const formattedSystem = formatSystem(system, systemStatic, systemDynamic);
    const body = { model, ...(formattedSystem ? { system: formattedSystem } : {}), max_tokens: Math.min(maxTokens, maxOutput), temperature, stream: true, messages: toAnthropic(messages) };
    let res;
    if (web && Date.now() >= webUnavailableUntil) {
      const webSystem = webInstructions
        ? formatSystem(
            Array.isArray(system) ? system : [system, webInstructions].filter(Boolean).join('\n\n'),
            systemStatic,
            [systemDynamic, webInstructions].filter(Boolean).join('\n\n'),
          )
        : formattedSystem;
      const webBody = { ...body, ...(webSystem ? { system: webSystem } : {}), tools: [webTool()] };
      try {
        res = await postWithFallback(`${baseUrl}/v1/messages`, headers, webBody, 'Anthropic', signal);
      } catch (err) {
        if (isAbortError(err, signal)) throw err;
        // Web search disabled for the organisation (or the model): answer without it for 10 min.
        if (err.status !== 402 && /web.?search|server.?tool|\btools?\b/i.test(err.message)) webUnavailableUntil = Date.now() + 10 * 60 * 1000;
        else throw err;
      }
    }
    if (!res) res = await postWithFallback(`${baseUrl}/v1/messages`, headers, body, 'Anthropic', signal);

    let wroteText = false;
    // Web citations arrive attached to text blocks; each cited block ends with [W#] markers and the
    // numbered list goes out once, as a ```websources block, before any end-of-answer marker.
    const webList = [];
    const webIndex = new Map();
    const blockCites = new Map();
    let listSent = false;
    const numberFor = (c) => {
      const url = String(c?.url || '');
      if (!/^https?:\/\//i.test(url)) return null;
      if (!webIndex.has(url)) {
        webList.push({ n: webList.length + 1, url, title: String(c.title || url).slice(0, 200) });
        webIndex.set(url, webList.length);
      }
      return webIndex.get(url);
    };
    const listBlock = () => {
      if (listSent || !webList.length || !wroteText) return '';
      listSent = true;
      return `\n\n\`\`\`websources\n${JSON.stringify(webList)}\n\`\`\``;
    };
    return sseToText(res.body, (evt) => {
      if (evt.type === 'content_block_start' && evt.content_block?.type === 'text' && Array.isArray(evt.content_block.citations)) {
        for (const c of evt.content_block.citations) if (c?.type === 'web_search_result_location') blockCites.set(evt.index, [...(blockCites.get(evt.index) || []), c]);
      }
      if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta') {
        if (evt.delta.text) wroteText = true;
        return evt.delta.text;
      }
      if (evt.type === 'content_block_delta' && evt.delta?.type === 'citations_delta' && evt.delta.citation?.type === 'web_search_result_location') {
        blockCites.set(evt.index, [...(blockCites.get(evt.index) || []), evt.delta.citation]);
        return '';
      }
      if (evt.type === 'content_block_stop' && blockCites.has(evt.index)) {
        const nums = [...new Set(blockCites.get(evt.index).map(numberFor).filter(Boolean))];
        blockCites.delete(evt.index);
        return nums.length ? ` [${nums.map((n) => `W${n}`).join(', ')}]` : '';
      }
      if (evt.type === 'message_delta') {
        const reason = evt.delta?.stop_reason;
        // Out of room: partway through (Continue makes sense) or before writing anything (retry with more room).
        if (reason === 'max_tokens' || reason === 'model_context_window_exceeded' || reason === 'pause_turn') return wroteText ? listBlock() + TRUNCATION_MARK : EMPTY_MARK;
        if (reason === 'refusal') return wroteText ? `${listBlock()}\n\n${REFUSAL_MARK}` : REFUSAL_MARK;
        return listBlock();
      }
      if (evt.type === 'message_stop') return listBlock();
      if (evt.type === 'error') return `\n\n⚠️ Model error: ${evt.error?.message || 'unknown error'}`;
      return '';
    });
  }

  return {
    id: 'anthropic',
    name: 'Anthropic',
    model,
    maxOutput,
    supportsVision: true,
    // Claude's server-side web search (switch off with WEB_SEARCH=off)
    supportsWeb: String(env.WEB_SEARCH || '').toLowerCase() !== 'off',
    configured: Boolean(apiKey),
    stream,
    vision: (args) => stream(args),
    async generate(args) {
      return streamToString(await stream(args), args?.signal);
    },
    async embed() {
      throw new ProviderError('Anthropic does not provide an embeddings endpoint. Configure an embedding provider.', 501);
    },
  };
}
