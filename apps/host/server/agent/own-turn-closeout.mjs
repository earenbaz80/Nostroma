/**
 * End of an own agent turn: finish plan/deliverable/guard/rollback work, emit the done frame and
 * return the turn result; then persist the journal/trace and release the turn state in finally.
 */
import { parsePlan } from './plan.mjs';
import { guardNote } from './turn-guard.mjs';
import { costUsdFor } from './own-observability.mjs';

export async function completeTurn({
  goalsFlow, planTask, guardStopped, getGuardStopped, finalReason, turn, planStore, chatId, capture, emitPlan,
  emit, cards, tracker, noteDeliverable, tripGuard, guard, answerTextSeen, goals, announceGoal,
  autoRollback, hasUnverifiedEdit, toolRounds, maxToolRounds, verifyBlockedText, clearGoalStatus,
  doneFrame, target, now, startedAt, finalCut, changed, setJournalStatus, visualAfterTurn,
}) {
  goalsFlow.endPlanRun();
  if (planTask && !guardStopped && finalReason !== 'length' && !turn.goalRun) {
    const request = typeof planTask === 'string' ? planTask : String(planTask?.task ?? planTask?.title ?? '');
    const parsed = parsePlan(capture.content, request);
    if (parsed) {
      const plan = planStore.create(chatId, { title: parsed.title, steps: parsed.steps, request, source: 'plan', state: 'proposed' });
      emitPlan('proposed', plan);
    }
  }
  if (turn.helpers) await turn.helpers.stopAll();
  if (cards.toolsRan) {
    try {
      for (const deliverable of tracker.sweep()) {
        noteDeliverable(deliverable);
        emit(deliverable);
      }
    } catch { /* never blocks the end of a turn */ }
  }
  if (!guardStopped && finalReason !== 'length' && !turn.goalRun) {
    tripGuard(guard.silent({
      ended: { kind: 'completed' }, wrote: answerTextSeen, acted: cards.anyCard, contextTokens: turn.contextTokens,
    }));
    guardStopped = getGuardStopped?.() ?? guardStopped;
  }
  if (guardStopped) {
    if (turn.goalRun) {
      const current = goals.get(chatId);
      if (current && current.phase === 'active') { goals.pause(chatId); announceGoal(chatId); }
    }
    const note = guardNote(guardStopped);
    if (note) emit(note);
  }
  // Take the after picture before any automatic rollback, so it shows the edited page.
  let visual = null;
  if (typeof visualAfterTurn === 'function') {
    try { visual = await visualAfterTurn(); } catch { visual = null; }
    if (visual?.notice) emit({ type: 'notice', code: 'own-visual-capture', message: visual.notice });
  }
  if (finalReason !== 'verification-blocked' && hasUnverifiedEdit()
    && (guardStopped || toolRounds >= maxToolRounds)) {
    await autoRollback('verification-blocked');
    emit({ type: 'delta', text: `\n\n${verifyBlockedText}` });
    finalReason = 'verification-blocked';
  }
  clearGoalStatus();
  setJournalStatus('done');
  turn.finalReason = finalReason;
  const frame = doneFrame(turn, target, { finishReason: finalReason, durationMs: now() - startedAt, cut: finalCut });
  emit(frame);
  return {
    tokensOut: frame.tokensOut, durationMs: frame.durationMs,
    ...(finalReason === 'length' || finalReason === 'verification-blocked' ? { finishReason: finalReason } : {}),
    changedFiles: [...changed.values()],
  };
}

export function finishTurn({
  journalStatus, preserveJournal, record, messages, persistTurn, capture, turn, traces, chatId,
  requestId, now, startedAt, target, prices, endTracker, cancelPendingForTurn, turns, contextByChat,
  lasts, onTurn,
}) {
  try {
    const status = journalStatus === 'running' ? (turn.stopping || turn.controller.signal.aborted ? 'cancelled' : 'error') : journalStatus;
    if (!preserveJournal && record?.sessionId && Array.isArray(messages)) {
      persistTurn(status, {
        pendingRound: null, content: capture.content, reasoning: capture.reasoning,
        terminal: capture.terminal, finishReason: turn.finalReason ?? null,
      });
    }
    if (!preserveJournal) {
      traces.record(record?.sessionId, {
        kind: 'turn', chatId, requestId, status, durationMs: Math.max(0, now() - startedAt),
        tokensIn: turn.usageSeen ? turn.tokensIn : null, tokensOut: turn.usageSeen ? turn.tokensOut : null,
        retries: turn.retries ?? 0,
        costUsd: costUsdFor({ target, tokensIn: turn.usageSeen ? turn.tokensIn : null, tokensOut: turn.usageSeen ? turn.tokensOut : null, prices }),
        ...(turn.cacheReadTokens != null ? { cachedTokens: turn.cacheReadTokens, cacheHitRate: turn.cacheHitRate } : {}),
      });
    }
  } catch { /* journal and trace writes never break the end of a turn */ }
  endTracker();
  cancelPendingForTurn(turn);
  try { turn.helpers?.dispose(); } catch { /* already gone */ }
  turn.finished = true;
  if (turns.get(chatId) === turn) turns.delete(chatId);
  if (turn.usageSeen && turn.contextTokens != null) contextByChat.set(chatId, turn.contextTokens);
  lasts.delete(chatId);
  lasts.set(chatId, {
    requestId, sessionId: turn.sessionId, mode: turn.mode, model: turn.model,
    contextMax: turn.contextMax, remoteModel: turn.remoteModel, planning: turn.planning,
    content: capture.content, reasoning: capture.reasoning,
    cards: [...capture.cards.values()], terminal: capture.terminal,
  });
  while (lasts.size > 64) { const oldest = lasts.keys().next().value; if (oldest === undefined) break; lasts.delete(oldest); }
  onTurn(chatId, 'ended');
  turn.ended.resolve({
    reason: { kind: turn.stopping ? 'aborted' : 'completed' },
    tokensOut: turn.usageSeen ? turn.tokensOut : null,
  });
}
