/**
 * One streamed model round of an own agent turn: call the model with retries, build streamed tool
 * drafts, record usage/traces and emit reasoning, text and context frames. Returns the response so
 * the loop can process tool calls, cuts, loops or the final answer.
 */
import { ToolDraft } from './reply-cut.mjs';
import { toolScope, toolVerb } from './events.mjs';
import { redact } from './redact.mjs';
import { classifyModelError, retryDelayMs, MAX_MODEL_RETRIES } from './own-errors.mjs';
import { costUsdFor } from './own-observability.mjs';
import { addUsage } from './own-loop-support.mjs';

export function createTurnStream({
  provider, stream, target, turn, guard, tripGuard, thinking, loopRetries,
  emit, log, sleep, stopNow, prices, traces, sessionId, chatId, requestId, turnSecrets,
  now, startedAt, baseRetryMs, contextByChat, heldText, flushHeldText, drafts, finishDrafts,
  draftTools, getRound, getGuardStopped, markAnswerTextSeen,
} = {}) {
  const runRound = async ({ messages, recoverySchemas, holdFinalText } = {}) => {
    let callUsage = null;
    let roundTextSeen = false;
    let streamed = null;
    let retries = 0;
    const roundStartedAt = now();
    for (;;) {
      callUsage = null;
      roundTextSeen = false;
      try {
        streamed = await stream({
          target,
          messages,
          ...(recoverySchemas.length ? { tools: recoverySchemas } : {}),
          signal: turn.controller.signal,
          thinking: provider.local && loopRetries > 0 ? 'Off' : thinking,
          ...(provider.local ? { temperature: provider.defaultTemperature() } : {}),
          ...(provider.local && turn.usageSeen && turn.contextTokens != null ? { promptTokens: turn.contextTokens } : {}),
          onDelta: text => {
            if (!text) return;
            roundTextSeen = true;
            markAnswerTextSeen();
            if (!turn.ttftMs) turn.ttftMs = now() - startedAt;
            if (getGuardStopped()) return;
            if (holdFinalText) heldText.value += text;
            else emit({ type: 'delta', text });
            tripGuard(guard.text(text));
          },
          onReasoning: text => { if (text) emit({ type: 'reasoning', text }); },
          onUsage: usage => { callUsage = usage; },
          onToolCallDelta: piece => {
            // Preamble text held for the verification gate must appear before the tool card.
            flushHeldText();
            const key = Number.isInteger(piece?.index) ? piece.index : drafts.size;
            let draft = drafts.get(key);
            if (!draft) {
              draft = new ToolDraft(piece?.id || `call_${getRound()}_${key}`, piece?.name || '');
              drafts.set(key, draft);
            }
            if (piece?.id) draft.id = piece.id;
            if (piece?.name) draft.name = piece.name;
            draft.add(piece?.argsDelta ?? piece?.argumentsDelta ?? '');
            if (draftTools.has(draft.name)) {
              const at = now();
              if (!draft.at || at - draft.at >= 200) {
                draft.at = at;
                emit(draft.frame({ scope: toolScope(draft.name), verb: toolVerb(draft.name, 'running') }));
              }
            }
          },
        });
        break;
      } catch (e) {
        if (stopNow() || e?.name === 'AbortError' || turn.controller.signal.aborted) { flushHeldText(); throw e; }
        const failure = classifyModelError(e);
        if (!failure.retryable || roundTextSeen || retries >= MAX_MODEL_RETRIES) { flushHeldText(); throw e; }
        retries += 1;
        finishDrafts({ lost: true });
        const delay = retryDelayMs(retries, failure, baseRetryMs);
        turn.retries = (turn.retries ?? 0) + 1;
        traces.record(sessionId, {
          kind: 'retry', chatId, requestId, round: getRound(), attempt: retries, delayMs: delay,
          code: failure.code ?? e?.code ?? null, status: Number.isInteger(e?.status) ? e.status : null,
          message: redact(failure.message ?? String(e?.message ?? e), turnSecrets),
        });
        log(`own · model request failed; retry ${retries}/${MAX_MODEL_RETRIES} in ${delay} ms (${redact(failure.details || failure.message, turnSecrets)})`);
        await sleep(delay);
        if (stopNow()) return { cancelled: true };
      }
    }
    const measured = addUsage(turn, streamed?.usage ?? callUsage);
    turn.repairedToolCalls = (turn.repairedToolCalls ?? 0) + (Number(streamed?.repairedToolCalls) || 0);
    traces.record(sessionId, {
      kind: 'model', chatId, requestId, round: getRound(),
      model: target?.name ?? target?.modelId ?? '', local: provider.local,
      latencyMs: Math.max(0, now() - roundStartedAt), ttftMs: turn.ttftMs ?? 0,
      tokensIn: measured?.prompt ?? null, tokensOut: measured?.completion ?? null, retries,
      costUsd: costUsdFor({ target, tokensIn: measured?.prompt ?? null, tokensOut: measured?.completion ?? null, prices }),
      ...(measured?.cacheRead != null ? { cachedTokens: measured.cacheRead, cacheHitRate: measured.cacheHitRate } : {}),
      ok: true,
    });
    if (measured) {
      contextByChat.set(chatId, turn.contextTokens);
      emit({
        type: 'context', contextTokens: turn.contextTokens,
        contextMax: Number(target.contextMax) > 0 ? target.contextMax : undefined,
      });
    }
    if (!roundTextSeen && typeof streamed?.content === 'string' && streamed.content) {
      markAnswerTextSeen();
      tripGuard(guard.text(streamed.content));
      // Streams that return content without onDelta keep the same held-text and
      // accepted-final-once rules as streamed replies.
      heldText.value += streamed.content;
    }
    if (turn.usageSeen && turn.contextTokens != null) tripGuard(guard.context(turn.contextTokens));
    return { streamed, callUsage };
  };

  return { runRound };
}
