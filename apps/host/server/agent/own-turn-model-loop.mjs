/**
 * Model loop of an own agent turn: prepares each round, streams the model call, processes the
 * response and runs the tool round until the turn ends, cancels or returns early. State that the
 * caller also reads (messages, rounds, verify block, created goal and answer text) is updated
 * through callbacks; loop-local counters and finalReason/finalCut stay here.
 */
import { prepareModelRound } from './own-turn-round.mjs';
import { createTurnStream } from './own-turn-stream.mjs';
import { processTurnResponse } from './own-turn-response.mjs';

export async function runModelLoop({
  messages, setMessages,
  target, provider, turn, chatId, stream, stopNow, emit, log,
  summaryTimeoutMs, summaryHealthFor, maxToolRounds, toolLimitNote,
  registry, toolContext, refreshDynamicTools, checksAfterEditOn, getVerifyBlocked, getVerifiedAnswerOnly,
  verifyEvidence, jobs, workspace, discoverProjectCheck, draftTools,
  getToolRounds,
  guard, tripGuard, thinking, sleep, prices, traces, sessionId, requestId,
  turnSecrets, now, startedAt, baseRetryMs, contextByChat, getGuardStopped,
  finishCancelled, finishUnverified, hasUnverifiedEdit, autoRollback, quiesceForVerification,
  verifyEditPaths, goalsFlow, getCreatedGoalThisTurn,
  toolsFlow, limits, texts, markAnswerTextSeen,
}) {
  let currentMessages = messages;
  let narrowLocalTools = false;
  let verifiedAnswerRetries = 0;
  let loopRetries = 0;
  let cutRetries = 0;
  let verifyNudges = 0;
  let finalReason = 'stop';
  let finalCut = null;

  for (;;) {
    const verifiedAnswerOnly = getVerifiedAnswerOnly();
    const round = await prepareModelRound({
      messages: currentMessages, target, provider, turn, chatId, stream, stopNow, emit,
      summaryTimeoutMs, summaryState: summaryHealthFor(chatId),
      verifiedAnswerOnly, toolRounds: getToolRounds(), maxToolRounds, toolLimitNote,
      registry, toolContext, refreshDynamicTools, narrowLocalTools,
      checksAfterEditOn, verifyBlocked: getVerifyBlocked(), verifyEvidence, jobs, workspace,
      discoverProjectCheck, draftTools,
    });
    if (round.cancelled) return { returned: true, value: finishCancelled() };
    currentMessages = round.messages;
    setMessages(currentMessages);
    const { allowTools, recoverySchemas, stopGateChecks, holdFinalText, heldText, flushHeldText, drafts, finishDrafts } = round;
    const streamFlow = createTurnStream({
      provider, stream, target, turn, guard, tripGuard, thinking, loopRetries,
      emit, log, sleep, stopNow, prices, traces, sessionId, chatId, requestId,
      turnSecrets, now, startedAt, baseRetryMs, contextByChat, heldText, flushHeldText,
      drafts, finishDrafts, draftTools, getRound: getToolRounds,
      getGuardStopped, markAnswerTextSeen,
    });
    const streamRound = await streamFlow.runRound({ messages: currentMessages, recoverySchemas, holdFinalText });
    if (streamRound.cancelled) return { returned: true, value: finishCancelled() };
    const { streamed, callUsage } = streamRound;

    const response = await processTurnResponse({
      streamed, callUsage, provider, turn, chatId, jobs, messages: currentMessages, allowTools,
      guardStopped: getGuardStopped(), stopNow, finishCancelled, finishUnverified, hasUnverifiedEdit,
      heldText, flushHeldText, drafts, finishDrafts, emit, log, verifiedAnswerOnly,
      getVerifiedAnswerRetries: () => verifiedAnswerRetries,
      setVerifiedAnswerRetries: value => { verifiedAnswerRetries = value; },
      getLoopRetries: () => loopRetries, setLoopRetries: value => { loopRetries = value; },
      setNarrowLocalTools: value => { narrowLocalTools = value; },
      getCutRetries: () => cutRetries, setCutRetries: value => { cutRetries = value; },
      finalReason, finalCut,
      getVerifyNudges: () => verifyNudges, setVerifyNudges: value => { verifyNudges = value; },
      checksAfterEditOn, holdFinalText, stopGateChecks, verifyEvidence, verifyEditPaths,
      goalsFlow, createdGoalThisTurn: getCreatedGoalThisTurn(), autoRollback, quiesceForVerification,
      limits, texts,
    });
    if (response.action === 'continue') continue;
    if (response.action === 'break') {
      finalReason = response.finalReason;
      finalCut = response.finalCut;
      break;
    }
    if (response.action === 'return') return { returned: true, value: response.value };
    const toolFlow = await toolsFlow.runToolRound(response.rawCalls, streamed);
    if (toolFlow.action === 'continue') continue;
    if (toolFlow.action === 'break') {
      if (toolFlow.finalReason) finalReason = toolFlow.finalReason;
      break;
    }
    if (toolFlow.action === 'return') return { returned: true, value: toolFlow.value };
  }
  return { returned: false, finalReason, finalCut };
}
