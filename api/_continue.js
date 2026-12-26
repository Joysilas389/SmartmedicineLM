/**
 * Server-side seamless continuation for /api/chat (Edge-runtime safe, no Node builtins).
 *
 * When a model stream hits its output limit ([[SM:TRUNCATED]]) or stops mid-sentence,
 * this wraps the HTTP ReadableStream so the server transparently requests the next
 * continuation round, strips any overlapping prefix, and pipes the rest into the same
 * response stream — eliminating the client-side pause between cut-off and "Continue".
 *
 * If the cut occurred inside an unclosed fenced block (e.g. ```svg or ```chain), we
 * emit TRUNCATION_MARK instead of appending blindly, letting the client's continueInPlace
 * rewind to before the broken fence and rewrite that block cleanly.
 */

import { buildTeachingRequest } from '../ai/teacher/controller.js';
import { TRUNCATION_MARK, EMPTY_MARK, REFUSAL_MARK, isAbortError } from '../ai/providers/base.js';
import { looksCutOffMidSentence } from '../frontend/js/booklet-pure.js';

export const NO_AUTO_CONTINUE_MODES = new Set(['image_quiz', 'concise', 'recall', 'spoterror']);
export const DEFAULT_MAX_CONTINUATIONS = 2;
export const DEFAULT_MAX_ELAPSED_MS = 45_000;

const HOLDBACK = 32; // > length of '\n\n[[SM:TRUNCATED]]' (18)
const PREFIX_HOLD = 256;
const MARKS_RE = /\n*\[\[SM:(?:TRUNCATED|EMPTY|REFUSED)\]\]\s*/g;
const WEBSOURCES_RE = /\n*```websources[\s\S]*?```\s*/gi;

export function canServerContinue(mode = '', controls = null) {
  if (controls?.autoContinue === false) return false;
  return !NO_AUTO_CONTINUE_MODES.has(String(mode || ''));
}

export function hasUnclosedFence(text = '') {
  const fences = String(text || '').match(/^ {0,3}```/gm);
  return Boolean(fences && fences.length % 2 === 1);
}

/**
 * Computes the effective maxTokens and optional OUTPUT CEILING note when a provider's
 * hard output cap is lower than the teaching budget.
 */
export function applyProviderCap(requestedMax, providerMaxOutput) {
  const providerCap = Number(providerMaxOutput) || 0;
  const effectiveMax = providerCap > 0 ? Math.min(requestedMax, providerCap) : requestedMax;
  const capNote =
    providerCap > 0 && providerCap < requestedMax
      ? `OUTPUT CEILING (HARD LIMIT): this model stops at ${effectiveMax} tokens (~${Math.max(400, Math.round((effectiveMax * 0.45) / 50) * 50)} words including diagrams). Keep each section concise so you finish cleanly on a complete sentence and closing block inside ${effectiveMax} tokens — never cut off mid-sentence.`
      : '';
  return { effectiveMax, capNote };
}

/**
 * Computes the append-only delta to stream after `emitted` when a continuation starts
 * with `cont`. Drops the longest repeated stretch (>= 12 chars) from the end of `emitted`
 * and inserts a clean paragraph/list break when `cont` starts a new block.
 */
export function continuationDelta(emitted = '', cont = '') {
  if (!cont) return '';
  // Compare overlap against the prose tail (ignoring any trailing ```websources block).
  const baseForMatch = String(emitted || '').replace(WEBSOURCES_RE, '').replace(/\s+$/, '');
  let rest = cont;
  const trimmed = cont.replace(/^\s+/, '');
  if (baseForMatch.length >= 12) {
    const from = Math.max(0, baseForMatch.length - 3000);
    for (let start = from; start <= baseForMatch.length - 12; start++) {
      const tail = baseForMatch.slice(start);
      if (trimmed.startsWith(tail)) {
        rest = trimmed.slice(tail.length);
        break;
      }
      const t2 = tail.replace(/^\s+/, '');
      if (t2.length >= 12 && trimmed.startsWith(t2)) {
        rest = trimmed.slice(t2.length);
        break;
      }
    }
  }
  if (!rest) return '';
  if (!emitted) return rest.replace(/^\s+/, '');
  if (/(?:^|\n) {0,3}#{1,6}\s+[^\n]+$/.test(emitted) && !/^\n/.test(rest)) {
    return `\n\n${rest.replace(/^\s+/, '')}`;
  }
  if (/^\s*(```|#{1,6}\s|>\s|\|)/.test(rest)) {
    const cleanRest = rest.replace(/^\s+/, '');
    if (/\n\n$/.test(emitted)) return cleanRest;
    if (/\n$/.test(emitted)) return `\n${cleanRest}`;
    return `\n\n${cleanRest}`;
  }
  if (/^\s*[-*]\s|^\s*\d+[.)]\s/.test(rest) && !/\n$/.test(emitted)) {
    return `\n${rest.replace(/^\s+/, '')}`;
  }
  return rest;
}

/**
 * Builds the request body for a server-side continuation turn.
 */
export function buildContinuationBody(originalBody = {}, accumulatedText = '', { mode = '', depth = 'standard' } = {}) {
  const prior = Array.isArray(originalBody.messages) ? originalBody.messages.slice(-8) : [];
  const base = String(accumulatedText || '')
    .replace(WEBSOURCES_RE, '')
    .replace(MARKS_RE, '')
    .replace(/\s+$/, '');
  const shown = base.length > 16000 ? `[…the earlier part of this answer is omitted…]\n${base.slice(-16000)}` : base;
  const controls = originalBody.controls && typeof originalBody.controls === 'object' ? originalBody.controls : {};
  const isBooklet = mode === 'booklet';
  return {
    messages: [
      ...prior.map((m) => ({
        role: m?.role,
        content: m?.role === 'assistant' ? String(m?.content || '').slice(0, 4000) : m?.content,
        ...(m?.images ? { images: m.images } : {}),
      })),
      { role: 'assistant', content: shown },
      { role: 'user', content: 'Continue' },
    ],
    sources: Array.isArray(originalBody.sources) ? originalBody.sources : [],
    controls: {
      ...controls,
      mode: isBooklet ? 'booklet' : 'continue',
      depth: depth || controls.depth || 'standard',
      webMode: 'off',
      explainBack: false,
      imageEval: false,
      imageTask: undefined,
    },
  };
}

function parseMarkers(text) {
  return {
    hadTrunc: /\[\[SM:TRUNCATED\]\]/.test(text),
    hadEmpty: /\[\[SM:EMPTY\]\]/.test(text),
    hadRefusal: /\[\[SM:REFUSED\]\]/.test(text),
    clean: text.replace(MARKS_RE, ''),
  };
}

/**
 * Wraps `initialStream` in a ReadableStream that transparently continues truncated
 * or mid-sentence-cut answers server-side while respecting abort signals, round caps,
 * elapsed-time limits, and client cancellation.
 */
export function streamWithContinuation({
  initialStream,
  provider,
  originalBody,
  teaching,
  improvementsExtra = '',
  signal,
  retryWithoutWeb = false,
  onCleanup = null,
  onCancel = null,
  maxRounds = DEFAULT_MAX_CONTINUATIONS,
  maxElapsedMs = DEFAULT_MAX_ELAPSED_MS,
  now = () => Date.now(),
}) {
  const encoder = new TextEncoder();
  const allowContinue = canServerContinue(teaching?.mode, originalBody?.controls) && maxRounds > 0;
  let activeReader = null;
  let cancelled = false;
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try { onCleanup?.(); } catch { /* ignore */ }
  };

  return new ReadableStream({
    async start(controller) {
      let emitted = '';
      let currentStream = initialStream;
      let round = 0;
      let retriedNoWeb = false;
      const startedAt = now();

      const push = (str) => {
        if (!str || cancelled) return;
        emitted += str;
        controller.enqueue(encoder.encode(str));
      };

      const drainRound = async (stream, isContinuation) => {
        const reader = stream.getReader();
        activeReader = reader;
        const decoder = new TextDecoder();
        let pending = '';
        let prefixBuf = '';
        let prefixResolved = !isContinuation;
        let addedChars = 0;
        let aborted = false;

        try {
          for (;;) {
            if (cancelled || signal?.aborted) {
              aborted = true;
              break;
            }
            const { value, done } = await reader.read();
            if (done) break;
            const chunk = decoder.decode(value, { stream: true });
            if (!chunk) continue;

            if (!prefixResolved) {
              prefixBuf += chunk;
              if (prefixBuf.length >= PREFIX_HOLD + HOLDBACK) {
                const head = prefixBuf.slice(0, prefixBuf.length - HOLDBACK);
                const tail = prefixBuf.slice(prefixBuf.length - HOLDBACK);
                const delta = continuationDelta(emitted, head);
                if (delta) {
                  push(delta);
                  addedChars += delta.length;
                }
                pending = tail;
                prefixBuf = '';
                prefixResolved = true;
              }
            } else {
              pending += chunk;
              const winStart = Math.max(0, pending.length - HOLDBACK);
              let cut = pending.indexOf('[', winStart);
              if (cut === -1) {
                // Keep at most trailing newlines so a following \n\n[[SM:TRUNCATED]] stays intact.
                cut = pending.length;
                while (cut > 0 && pending[cut - 1] === '\n') cut--;
              } else {
                while (cut > 0 && pending[cut - 1] === '\n') cut--;
              }
              if (cut > 0) {
                const safe = pending.slice(0, cut);
                pending = pending.slice(cut);
                push(safe);
                addedChars += safe.length;
              } else if (pending.length > HOLDBACK) {
                const safe = pending.slice(0, pending.length - HOLDBACK);
                pending = pending.slice(pending.length - HOLDBACK);
                push(safe);
                addedChars += safe.length;
              }
            }
          }

          if (aborted || cancelled || signal?.aborted) {
            await reader.cancel().catch(() => {});
            return { hadTrunc: false, hadEmpty: false, hadRefusal: false, addedChars, aborted: true };
          }

          const flushed = decoder.decode();
          if (!prefixResolved) {
            const full = prefixBuf + flushed;
            const { hadTrunc, hadEmpty, hadRefusal, clean } = parseMarkers(full);
            const delta = continuationDelta(emitted, clean);
            if (delta) {
              push(delta);
              addedChars += delta.length;
            }
            return { hadTrunc, hadEmpty, hadRefusal, addedChars, aborted: false };
          }

          pending += flushed;
          const { hadTrunc, hadEmpty, hadRefusal, clean } = parseMarkers(pending);
          if (clean) {
            push(clean);
            addedChars += clean.length;
          }
          return { hadTrunc, hadEmpty, hadRefusal, addedChars, aborted: false };
        } finally {
          if (activeReader === reader) activeReader = null;
          reader.releaseLock();
        }
      };

      try {
        for (;;) {
          const result = await drainRound(currentStream, round > 0);
          if (cancelled || signal?.aborted || result.aborted) break;

          if (result.hadEmpty) {
            if (round === 0 && retryWithoutWeb && !retriedNoWeb && !emitted && provider?.stream) {
              retriedNoWeb = true;
              const noWebBody = {
                ...originalBody,
                controls: { ...(originalBody?.controls || {}), webMode: 'off' },
              };
              const retryTeaching = buildTeachingRequest(noWebBody);
              if (!retryTeaching.refusal && retryTeaching.messages?.length) {
                const { effectiveMax, capNote } = applyProviderCap(retryTeaching.maxTokens, provider?.maxOutput);
                const systemDynamic = [retryTeaching.systemDynamic || '', improvementsExtra, capNote].filter(Boolean).join('\n\n');
                const system = [retryTeaching.system, improvementsExtra, capNote].filter(Boolean).join('\n\n');
                try {
                  currentStream = await provider.stream({
                    system,
                    systemStatic: retryTeaching.systemStatic,
                    systemDynamic,
                    web: false,
                    messages: retryTeaching.messages,
                    maxTokens: effectiveMax,
                    temperature: retryTeaching.temperature,
                    signal,
                    meta: { mode: retryTeaching.mode, depth: retryTeaching.depth, sourceCount: retryTeaching.sources.length, retryNoWeb: true },
                  });
                  continue;
                } catch (err) {
                  if (isAbortError(err, signal) || cancelled) break;
                }
              }
            }
            if (round === 0) push(EMPTY_MARK);
            else push(TRUNCATION_MARK);
            break;
          }
          if (result.hadRefusal) {
            push(emitted ? `\n\n${REFUSAL_MARK}` : REFUSAL_MARK);
            break;
          }
          if (round > 0 && result.addedChars === 0) {
            push(TRUNCATION_MARK);
            break;
          }

          const proseOnly = emitted.replace(WEBSOURCES_RE, '').trim();
          const unclosedFence = hasUnclosedFence(proseOnly);
          const silentCut =
            !result.hadTrunc &&
            allowContinue &&
            looksCutOffMidSentence(proseOnly, { booklet: teaching?.mode === 'booklet', mode: teaching?.mode || '' });
          const needsMore = result.hadTrunc || silentCut;

          if (!needsMore) break;

          // Cannot rewind an already-streamed unclosed fence; let the client rewind cleanly.
          if (unclosedFence || !allowContinue || round >= maxRounds || now() - startedAt >= maxElapsedMs) {
            if (result.hadTrunc || unclosedFence) push(TRUNCATION_MARK);
            break;
          }

          round += 1;
          const nextBody = buildContinuationBody(originalBody, emitted, {
            mode: teaching?.mode || '',
            depth: teaching?.depth || 'standard',
          });
          const nextTeaching = buildTeachingRequest(nextBody);
          if (nextTeaching.refusal || !nextTeaching.messages?.length) {
            if (result.hadTrunc) push(TRUNCATION_MARK);
            break;
          }
          const { effectiveMax, capNote } = applyProviderCap(nextTeaching.maxTokens, provider?.maxOutput);
          const systemDynamic = [nextTeaching.systemDynamic || '', improvementsExtra, capNote].filter(Boolean).join('\n\n');
          const system = [nextTeaching.system, improvementsExtra, capNote].filter(Boolean).join('\n\n');

          try {
            currentStream = await provider.stream({
              system,
              systemStatic: nextTeaching.systemStatic,
              systemDynamic,
              web: false,
              messages: nextTeaching.messages,
              maxTokens: effectiveMax,
              temperature: nextTeaching.temperature,
              signal,
              meta: {
                mode: nextTeaching.mode,
                depth: nextTeaching.depth,
                sourceCount: nextTeaching.sources.length,
                continuationRound: round,
              },
            });
          } catch (err) {
            if (isAbortError(err, signal) || cancelled) break;
            // We already streamed partial text; emit TRUNCATION_MARK so the learner keeps it and can Continue.
            push(TRUNCATION_MARK);
            break;
          }
        }

        cleanup();
        if (!cancelled) controller.close();
      } catch (err) {
        cleanup();
        if (cancelled || isAbortError(err, signal)) {
          try { controller.close(); } catch { /* already closed */ }
        } else {
          controller.error(err);
        }
      }
    },
    cancel() {
      cancelled = true;
      cleanup();
      try { onCancel?.(); } catch { /* ignore */ }
      return activeReader?.cancel().catch(() => {});
    },
  });
}
