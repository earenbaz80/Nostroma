/**
 * Context preparation for an own agent turn: freeze the system prompt per chat, apply saved
 * compaction and fit checks, summarize old history when needed, and build the initial messages
 * with the current user content and idle job notices. Returns the prompt and flags for the loop.
 */
import { memoryPrompt } from '../memory.mjs';
import { systemPrompt } from './own-prompt.mjs';
import { cleanOwnHistory, userContent } from './own-request.mjs';
import {
  applyCompactionState, extractPinnedConstraints, isPinnedConstraintMessage, markerOf,
  pinnedConstraintsMessage, summaryMessage, SUMMARY_PREFIX,
} from './own-compaction.mjs';
import { checkOwnFit, summarizeOwnHistory } from './own-fit.mjs';
import { FIT_TEXT, fill, grouped } from './context-fit.mjs';
import { syntheticUser } from './own-loop-support.mjs';

export async function prepareTurnContext({
  chatId, workspace, currentText, images, history, provider, target, turn, jobs, prompts, compactions,
  currentToolsView, memoryPath, workspaceSnapshot, stream, emit, contextByChat,
}) {
  let prompt = prompts.get(chatId);
  const projectInstructionsOn = currentToolsView()?.projectInstructions === true;
  const checksAfterEditOn = currentToolsView()?.checksAfterEdit === true;
  if (prompt === undefined) {
    const view = currentToolsView();
    const codingGuideOn = view?.codingGuide === true;
    let snapshot = '';
    if (codingGuideOn && workspace) {
      try { snapshot = await workspaceSnapshot(workspace) || ''; } catch { snapshot = ''; }
    }
    prompt = systemPrompt(workspace, {
      projectInstructions: view?.projectInstructions === true,
      reviewTurn: view?.reviewTurn === true,
      checksAfterEdit: view?.checksAfterEdit === true,
      smallSteps: provider.suggestsSmallSteps && view?.checksAfterEdit === true,
      codingGuide: codingGuideOn,
      snapshot,
      memory: memoryPrompt(memoryPath),
    });
    prompts.set(chatId, prompt);
  }
  const savedCompaction = compactions.get(chatId) ?? null;
  const resolvedHistory = savedCompaction ? applyCompactionState(history, savedCompaction) : history;
  const cleanedHistory = cleanOwnHistory(resolvedHistory, target);
  if (savedCompaction && !cleanedHistory.some(item => item.role === 'assistant' && typeof item.content === 'string' && item.content.startsWith(SUMMARY_PREFIX))) {
    const keptSummary = summaryMessage(savedCompaction.summary);
    if (Array.isArray(resolvedHistory) && resolvedHistory.some(item => item && item.role === 'assistant' && item.content === keptSummary.content)) {
      cleanedHistory.unshift(keptSummary);
      if (cleanedHistory.length > 13) cleanedHistory.splice(1, cleanedHistory.length - 13);
    }
  }
  const savedPinned = pinnedConstraintsMessage(savedCompaction?.constraints);
  const pinnedCleaned = savedPinned
    ? [
        savedPinned,
        ...cleanedHistory.filter(item => !isPinnedConstraintMessage(item)),
      ]
    : cleanedHistory;
  const historyText = pinnedCleaned
    .map(item => (typeof item.content === 'string' ? item.content : Array.isArray(item.content) ? item.content.map(part => part?.text ?? '').join(' ') : ''))
    .filter(Boolean).join('\n');
  const carriedText = pinnedCleaned.length
    ? `Earlier in this conversation:\n${historyText}\n\nCurrent message:\n${currentText}`
    : currentText;
  const pressure = contextByChat.get(chatId) ?? 0;
  const fit = await checkOwnFit({ target, message: currentText, carried: carriedText, pressure, fresh: pressure === 0 }).catch(() => null);
  if (fit?.action === 'too-large') {
    const values = [grouped(fit.tokens), grouped(fit.window)];
    const text = fill(FIT_TEXT.tooLarge, values);
    emit({ type: 'error', message: text, key: FIT_TEXT.tooLarge, values, code: 'CONTEXT_MESSAGE_TOO_LARGE', tokens: fit.tokens, window: fit.window });
    return { error: text };
  }
  let historyMessages = pinnedCleaned;
  if (fit?.action === 'summarize') {
    const constraints = extractPinnedConstraints(pinnedCleaned);
    const summary = await summarizeOwnHistory({ target, history: pinnedCleaned, stream, signal: turn.controller.signal }).catch(() => null);
    if (summary) {
      const pinned = pinnedConstraintsMessage(constraints);
      historyMessages = [...(pinned ? [pinned] : []), summaryMessage(summary)];
      const lastOld = cleanedHistory[cleanedHistory.length - 1];
      if (lastOld) compactions.set(chatId, { summary, marker: markerOf(lastOld), count: cleanedHistory.length, constraints });
      emit({ type: 'delta', own: true, text: `\n\n${FIT_TEXT.summarizedShort}`, key: FIT_TEXT.summarizedShort, values: [], noteReason: 'compacted' });
    }
  }
  const messages = [
    { role: 'system', content: prompt },
    ...historyMessages,
    ...(turn.goalRun ? [] : [{ role: 'user', content: userContent(currentText, images, target) }]),
  ];
  const idleJobNotices = jobs.takeNotices(chatId).map(item => item.text).filter(Boolean);
  if (idleJobNotices.length) messages.push(syntheticUser(idleJobNotices.join('\n\n')));
  return { prompt, projectInstructionsOn, checksAfterEditOn, messages };
}
