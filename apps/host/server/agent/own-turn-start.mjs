/**
 * Start of an own agent turn: save the chat's session record, build the turn object with its
 * abort controller and deferred end, advance the chat's turn number, and register the turn on
 * the frames and turn maps before the queued frame and the started callback go out.
 */
import { modeOf } from './profile.mjs';
import { deferred } from './own-loop-support.mjs';

const SESSION_WRITE_TEXT = 'Nostroma could not save this chat’s agent session. Check free space in the app’s data folder and try again.';

export function startTurn({
  chatId, workspacePath, requestId, mode, startedAt, store, turns, turnNumbers,
  reattach, emit, onTurn, log, onStarted,
}) {
  let record;
  try {
    record = store.ensure(chatId, workspacePath ?? null);
  } catch (e) {
    log(`own · session record failed: ${e?.message ?? e}`);
    emit({ type: 'error', message: SESSION_WRITE_TEXT, code: 'own-session-write' });
    return { error: SESSION_WRITE_TEXT };
  }
  const turn = {
    chatId, sessionId: record.sessionId, requestId, startedAt, mode: modeOf(mode),
    stopping: false, finished: false, controller: new AbortController(),
    ended: deferred(), ttftMs: 0, usageSeen: false, tokensIn: null, tokensOut: null, contextTokens: null,
    model: '', contextMax: 0, remoteModel: false, planning: false, questions: new Map(), helpers: null,
    goalRun: false, statusSeq: 0, goalStatusShown: false, retries: 0, finalReason: null,
  };
  turn.announceQuestion = frame => emit(frame);
  const clearGoalStatus = () => {
    if (!turn.goalStatusShown) return;
    turn.goalStatusShown = false;
    emit({ type: 'status', seq: ++turn.statusSeq, phase: 'idle', code: 'idle', text: '', elapsedMs: 0 });
  };
  const turnNumber = (turnNumbers.get(chatId) ?? 0) + 1;
  turnNumbers.set(chatId, turnNumber);
  turn.reattach = options => reattach({ turn, requestId, ...options });
  turns.set(chatId, turn);
  onTurn(chatId, 'running', startedAt);
  emit({ type: 'queued', requestId });
  onStarted(turn);
  return { record, turn, turnNumber, clearGoalStatus };
}
