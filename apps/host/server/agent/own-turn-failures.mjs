/**
 * Cancellation, verification-blocked close and error handling for an own agent turn: stop
 * helpers, roll back unverified changes, pause goals, emit the terminal frame and return the
 * result. Used by the turn loop helpers and by the catch of executeTurn.
 */
import { classifyModelError } from './own-errors.mjs';
import { redact } from './redact.mjs';

export function createTurnFailures({
  turn, jobs, chatId, goals, announceGoal, clearGoalStatus, doneFrame, emit, log, now, startedAt,
  verifyBlockedText, changed, getTarget, getTurnSecrets, hasUnverifiedEdit, runRollback, hasRollback,
  setJournalStatus,
}) {
  const finishCancelled = async () => {
    if (turn.helpers) await turn.helpers.stopAll();
    await runRollback('cancelled');
    setJournalStatus('cancelled');
    clearGoalStatus();
    emit(doneFrame(turn, getTarget(), { cancelled: true, durationMs: now() - startedAt }));
    return { cancelled: true, ...(hasRollback() ? { rolledBack: true } : {}) };
  };

  const finishUnverified = async reason => {
    if (turn.helpers) {
      try { await turn.helpers.stopAll(); } catch { /* keep the rollback */ }
    }
    try { await jobs.quiesceOwner(chatId, { reason: 'Stopped before automatic rollback' }); } catch { /* keep the rollback */ }
    log(`own · closing without fresh verification (${reason}); rolling back the turn`);
    await runRollback('verification-blocked');
    emit({ type: 'delta', text: `\n\n${verifyBlockedText}` });
    setJournalStatus('done');
    turn.finalReason = 'verification-blocked';
    clearGoalStatus();
    const frame = doneFrame(turn, getTarget(), { finishReason: 'verification-blocked', durationMs: now() - startedAt });
    emit(frame);
    return {
      finishReason: 'verification-blocked', tokensOut: frame.tokensOut, durationMs: frame.durationMs,
      changedFiles: [...changed.values()],
    };
  };

  const handleError = async e => {
    if (turn.helpers) await turn.helpers.stopAll();
    if (turn.stopping || turn.controller.signal.aborted || e?.name === 'AbortError') {
      await runRollback('cancelled');
      setJournalStatus('cancelled');
      clearGoalStatus();
      emit(doneFrame(turn, getTarget(), { cancelled: true, durationMs: now() - startedAt }));
      return { cancelled: true, ...(hasRollback() ? { rolledBack: true } : {}) };
    }
    if (hasUnverifiedEdit()) {
      log(`own · unexpected turn error after an edit without a fresh check: ${redact(String(e?.message ?? e), getTurnSecrets())}`);
      return finishUnverified('unexpected-error');
    }
    setJournalStatus('error');
    if (turn.goalRun) {
      const current = goals.get(chatId);
      if (current && current.phase === 'active') { goals.pause(chatId); announceGoal(chatId); }
    }
    const failure = classifyModelError(e);
    const details = failure.details ? redact(failure.details, getTurnSecrets()) : '';
    log(`own · model request failed: ${redact(failure.details || failure.message, getTurnSecrets())}`);
    emit({
      type: 'error', message: failure.message, code: failure.code,
      ...(details ? { details } : {}),
    });
    return { error: failure.message };
  };

  return { finishCancelled, finishUnverified, handleError };
}
