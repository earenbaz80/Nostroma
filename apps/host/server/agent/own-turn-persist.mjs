/**
 * Journal persistence for one own agent turn: builds the journal base from the live turn and
 * saves the messages plus the tool round in flight. Each pending tool result is written under
 * its call id as soon as it arrives.
 */
export function createTurnPersist({
  journal, chatId, requestId, record, message, workspacePath, choice, startedAt, turnNumber,
  getTurn, getMessages, getPendingRound,
}) {
  const journalBase = () => {
    const turn = getTurn();
    return {
      requestId, sessionId: record.sessionId, chatId, message,
      workspacePath: workspacePath ?? record.cwd ?? null, choice: choice ?? null, mode: turn.mode,
      startedAt, turnNumber, model: turn.model ?? '', contextMax: turn.contextMax ?? 0,
      tokensIn: turn.usageSeen ? turn.tokensIn : null, tokensOut: turn.usageSeen ? turn.tokensOut : null,
    };
  };
  const persistTurn = (status = 'running', extra = {}) => {
    const messages = getMessages();
    if (!record?.sessionId || !Array.isArray(messages)) return;
    journal.save(chatId, { status, ...journalBase(), messages, pendingRound: getPendingRound(), ...extra });
  };
  const notePendingResult = call => {
    const pendingRound = getPendingRound();
    if (!pendingRound || !call?.id || typeof call.result !== 'string') return;
    pendingRound.results[call.id] = call.result;
    persistTurn('running');
  };
  return { journalBase, persistTurn, notePendingResult };
}
