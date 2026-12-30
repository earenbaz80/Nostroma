/**
 * Per-turn setup for an own agent turn: tool hooks, the turn guard, tool cards and the
 * automatic project verification. The factory owns the mutable guard-stop state for the turn
 * and hands it to the loop through getters and callbacks.
 */
import { TurnGuard } from './turn-guard.mjs';
import { createTurnCards } from './own-turn-cards.mjs';
import { createTurnVerify } from './own-turn-verify.mjs';

export function createTurnInit({
  hooks, sessionId, chatId, workspace, turn, secrets, log, redact, emit, traces, requestId, now,
  tracker, noteTouchedPath, noteDeliverable, dataDir, getRound, getResultBudget,
  planningTurn, target, stopNow, platform, toolContext, changed, turnNumber,
  gateFor, askApproval, discoverProjectCheck, runProjectVerification, runLspDiagnostics, jobs,
  visualCheckOn, visualView, runVisualCapture,
  cancelledText, deniedText, planRefusal,
}) {
  const hookBase = { sessionId, chatId, workspace, mode: turn.mode };
  const preToolHook = async (name, args, callId) => {
    try { return await hooks.preToolUse({ ...hookBase, tool: { name, args: args && typeof args === 'object' ? args : {}, callId } }); }
    catch (e) { return { allow: false, reason: `The hook failed: ${e?.message ?? e}` }; }
  };
  const postToolHook = async (name, args, callId, result) => {
    try { await hooks.postToolUse({ ...hookBase, tool: { name, args: args && typeof args === 'object' ? args : {}, callId }, result }); }
    catch (e) { log(`own · post hook failed: ${redact(String(e?.message ?? e), secrets)}`); }
  };

  const guard = new TurnGuard({
    plan: planningTurn,
    contextMax: Number(target?.contextMax) > 0 ? target.contextMax : 0,
  });
  let guardStopped = null;
  const tripGuard = reason => {
    if (!reason || guardStopped) return;
    guardStopped = reason;
    log(`agent · turn guard: ${reason} (searches ${guard.searches}, failed in a row ${guard.failedInARow}, plan rewrites ${guard.rewrites})`);
  };
  const guardCard = card => {
    if (card && ['done', 'error', 'denied'].includes(card.state)) tripGuard(guard.card(card));
  };

  const cards = createTurnCards({
    emit, traces, sessionId, chatId, requestId, secrets, getRound, now,
    tracker, noteTouchedPath, noteDeliverable, guardCard, dataDir, getResultBudget,
  });

  const { quiesceForVerification, verifyAfterEdits, lspAfterEdits, visualBeforeEdit, visualAfterTurn } = createTurnVerify({
    stopNow, turn, chatId, platform, toolContext, changed, secrets,
    getRound, turnNumber, cards, gateFor, askApproval, preToolHook, postToolHook,
    discoverProjectCheck, runProjectVerification, runLspDiagnostics, jobs, log, redact,
    visualCheckOn, visualView, runVisualCapture, dataDir,
    cancelledText, deniedText, planRefusal,
  });

  return {
    guard, tripGuard, guardCard, getGuardStopped: () => guardStopped,
    preToolHook, postToolHook, cards, quiesceForVerification, verifyAfterEdits, lspAfterEdits,
    visualBeforeEdit, visualAfterTurn,
  };
}
