/**
 * Preparation of one model round of an own agent turn: context compaction before the call, the
 * tool allowance and schemas (with the file-tool recovery subset), the verification stop gate
 * and the streamed tool-call drafts. No model call runs here.
 */
import { fitThreshold } from './own-fit.mjs';
import { FIT_TEXT, countTokens } from './context-fit.mjs';
import { compactOwnMessages, estimateOwnTokens } from './own-compaction.mjs';
import { hasFreshPass } from './own-verification-evidence.mjs';
import { syntheticUser } from './own-loop-support.mjs';

/** Tools offered to a local model after a loop so a retry stays on the files. */
const FILE_RECOVERY_TOOLS = new Set(['read', 'glob', 'grep', 'write', 'edit']);

export async function prepareModelRound({
  messages, target, provider, turn, chatId, stream, stopNow, emit,
  summaryTimeoutMs, summaryState,
  verifiedAnswerOnly, toolRounds, maxToolRounds, toolLimitNote,
  registry, toolContext, refreshDynamicTools, narrowLocalTools,
  checksAfterEditOn, verifyBlocked, verifyEvidence, jobs, workspace,
  discoverProjectCheck, draftTools,
}) {
  if (stopNow()) return { cancelled: true };
  if (Number(target.contextMax) > 0 && messages.length > 2
    && turn.usageSeen && turn.contextTokens != null
    && Math.max(turn.contextTokens, estimateOwnTokens(messages)) >= fitThreshold(target.contextMax)) {
    const compacted = await compactOwnMessages({
      messages, target, window: target.contextMax, stream, signal: turn.controller.signal,
      summaryTimeoutMs, summaryState,
      ...(provider.countsTokens ? {
        count: ({ text }) => countTokens({ baseUrl: target.baseUrl, key: target.apiKey ?? '', model: target.modelId ?? '', text }),
      } : {}),
    }).catch(() => null);
    if (stopNow()) return { cancelled: true };
    if (compacted?.changed) {
      messages = compacted.messages;
      emit({ type: 'delta', own: true, text: `\n\n${FIT_TEXT.summarizedShort}`, key: FIT_TEXT.summarizedShort, values: [], noteReason: 'compacted' });
    }
  }
  const allowTools = !verifiedAnswerOnly && toolRounds < maxToolRounds;
  if (!allowTools && !verifiedAnswerOnly) messages.push(syntheticUser(toolLimitNote));
  if (allowTools) await refreshDynamicTools(toolContext);
  if (stopNow()) return { cancelled: true };
  const schemas = allowTools ? registry.openAiSchemas(toolContext) : [];
  // After a local loop, keep the retry on file tools so the model can read,
  // edit and finish without repeating calls or long shell batches.
  const fileSchemas = provider.local && narrowLocalTools
    ? schemas.filter(schema => FILE_RECOVERY_TOOLS.has(schema?.function?.name))
    : [];
  const recoverySchemas = fileSchemas.length ? fileSchemas : schemas;
  // Hold the final text while the verification gate is pending, so a rejected draft never
  // reaches the page and the model's retry cannot stack a second final answer on top of it.
  const stablePass = hasFreshPass(verifyEvidence)
    && jobs.liveCount(chatId) === 0 && (turn.helpers?.activeCount?.() ?? 0) === 0;
  const pendingStopGate = checksAfterEditOn && !verifiedAnswerOnly && allowTools && !narrowLocalTools
    && !verifyBlocked && verifyEvidence.revision > 0 && !stablePass;
  const stopGateChecks = pendingStopGate ? discoverProjectCheck(workspace) : null;
  const holdFinalText = Boolean(stopGateChecks?.found);
  const heldText = { value: '' };
  const flushHeldText = () => {
    if (!heldText.value) return;
    const text = heldText.value;
    heldText.value = '';
    emit({ type: 'delta', text });
  };
  const drafts = new Map(); // streamed tool-call index -> ToolDraft
  const finishDrafts = ({ lost = false } = {}) => {
    for (const draft of drafts.values()) {
      if (draft.bytes > 0 && draftTools.has(draft.name)) {
        emit(draft.frame({ done: true, ...(lost ? { lost: true } : {}) }));
      }
    }
    drafts.clear();
  };
  return {
    cancelled: false, messages, allowTools, recoverySchemas, stopGateChecks,
    holdFinalText, heldText, flushHeldText, drafts, finishDrafts,
  };
}
