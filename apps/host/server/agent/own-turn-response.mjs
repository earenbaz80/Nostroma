/**
 * Process one model response inside the own turn loop: verified final answers, markup/loop
 * retries, length cuts, incomplete or over-limit tool calls, helper/job reports and the final
 * verification stop gate. Returns an action for the loop: continue, break, return or tools.
 */
import { ToolDraft, cutCalls, cutNotice, cutNudge } from './reply-cut.mjs';
import { buildVerifyStopNudge, hasFreshPass, invalidateVerification } from './own-verification-evidence.mjs';

export async function processTurnResponse({
  streamed, callUsage, provider, turn, chatId, jobs, messages, allowTools,
  guardStopped, stopNow, finishCancelled, finishUnverified, hasUnverifiedEdit,
  heldText, flushHeldText, drafts, finishDrafts, emit, log,
  verifiedAnswerOnly, getVerifiedAnswerRetries, setVerifiedAnswerRetries,
  getLoopRetries, setLoopRetries, setNarrowLocalTools, getCutRetries, setCutRetries,
  finalReason, finalCut, getVerifyNudges, setVerifyNudges,
  checksAfterEditOn, holdFinalText, stopGateChecks, verifyEvidence, verifyEditPaths,
  goalsFlow, createdGoalThisTurn, autoRollback, quiesceForVerification, limits, texts,
}) {
  if (stopNow()) {
    flushHeldText();
    finishDrafts({ lost: true });
    return { action: 'return', value: await finishCancelled() };
  }
  if (guardStopped) {
    if (hasUnverifiedEdit()) heldText.value = '';
    else flushHeldText();
    finishDrafts({ lost: true });
    return { action: 'break', finalReason, finalCut };
  }
  const rawCalls = Array.isArray(streamed?.toolCalls) ? streamed.toolCalls : [];
  const incomplete = Number(streamed?.incompleteToolCalls) || 0;
  const cutTokens = Number(
    streamed?.usage?.completion_tokens ?? streamed?.usage?.outputTokens
    ?? callUsage?.completion_tokens ?? callUsage?.outputTokens,
  ) || 0;
  const markupOnly = provider.local && (streamed?.markupMarkers ?? 0) > 0 && !rawCalls.length && !incomplete;
  if (verifiedAnswerOnly) {
    // The edit and its check are done: keep tools off and only ask for the summary.
    flushHeldText();
    finishDrafts({ lost: true });
    const answerText = typeof streamed?.content === 'string' ? streamed.content.trim() : '';
    const cutOff = streamed?.finishReason === 'length';
    const unusable = !answerText || Boolean(streamed?.runaway) || markupOnly || rawCalls.length > 0 || incomplete > 0;
    if (!cutOff && !unusable) return { action: 'break', finalReason, finalCut };
    if (getVerifiedAnswerRetries() < limits.maxVerifiedAnswerRetries) {
      const retries = getVerifiedAnswerRetries() + 1;
      setVerifiedAnswerRetries(retries);
      log(`own · verified answer ${cutOff ? 'cut by length' : 'empty or malformed'}; retry ${retries}/${limits.maxVerifiedAnswerRetries} without tools`);
      if (cutOff) {
        const note = cutNotice({ tokens: cutTokens, calls: [], retrying: true });
        emit({ type: 'delta', own: true, text: `\n\n${note.text}\n\n`, key: note.key, values: note.values, noteReason: 'cut' });
        if (typeof streamed?.content === 'string' && streamed.content) messages.push({ role: 'assistant', content: streamed.content });
        messages.push({ role: 'user', content: texts.verifiedAnswerCutText });
      } else {
        messages.push({ role: 'user', content: texts.verifiedAnswerRetryText });
      }
      if (stopNow()) return { action: 'return', value: await finishCancelled() };
      return { action: 'continue' };
    }
    if (cutOff) {
      const note = cutNotice({ tokens: cutTokens, calls: [], retrying: false });
      emit({ type: 'delta', own: true, text: `\n\n${note.text}`, key: note.key, values: note.values, noteReason: 'cut' });
      return { action: 'break', finalReason: 'length', finalCut: { tokens: cutTokens, calls: [] } };
    }
    emit({ type: 'delta', own: true, text: `\n\n${texts.verifiedAnswerFallbackText}`, key: texts.verifiedAnswerFallbackText, values: [] });
    return { action: 'break', finalReason, finalCut };
  }
  // Raw tool tags were stripped from the visible answer and no valid call came with
  // them: treat that reply as a malformed loop instead of accepting it as final text.
  const loopHit = streamed?.runaway ?? (markupOnly ? { kind: 'markup', markers: streamed.markupMarkers } : null);
  if (loopHit) {
    if (getLoopRetries() >= limits.maxLoopRetries) {
      log(`own · local reply kept looping after ${limits.maxLoopRetries} retries; stopping the turn`);
      if (hasUnverifiedEdit()) {
        finishDrafts({ lost: true });
        return { action: 'return', value: await finishUnverified('model-loop') };
      }
      flushHeldText();
      finishDrafts({ lost: true });
      emit({ type: 'error', message: texts.loopStopText, code: 'model-loop' });
      return { action: 'return', value: { error: texts.loopStopText } };
    }
    flushHeldText();
    finishDrafts({ lost: true });
    const retries = getLoopRetries() + 1;
    setLoopRetries(retries);
    setNarrowLocalTools(true);
    log(`own · local reply cut (${loopHit.kind ?? 'loop'}, ${loopHit.markers ?? 0} markers); retry ${retries}/${limits.maxLoopRetries}`);
    messages.push({ role: 'user', content: texts.loopNudgeText });
    if (stopNow()) return { action: 'return', value: await finishCancelled() };
    return { action: 'continue' };
  }
  // The retry budget is per failing reply: a valid reply makes progress,
  // so the next model round gets its own fresh retries if it loops.
  setLoopRetries(0);
  if (streamed?.finishReason === 'length') {
    flushHeldText();
    if (!drafts.size && rawCalls.length) {
      rawCalls.forEach((raw, index) => {
        const draft = new ToolDraft(raw?.id || `call_cut_${index}`, typeof raw?.name === 'string' ? raw.name : '');
        const argsText = typeof raw?.arguments === 'string' ? raw.arguments : JSON.stringify(raw?.arguments ?? {});
        draft.add(argsText);
        drafts.set(index, draft);
      });
    }
    const cut = { tokens: cutTokens, calls: cutCalls(drafts.values()) };
    finishDrafts({ lost: true });
    if (getCutRetries() < limits.maxCutRetries) {
      const retries = getCutRetries() + 1;
      setCutRetries(retries);
      const note = cutNotice({ ...cut, retrying: true });
      emit({ type: 'delta', own: true, text: `\n\n${note.text}\n\n`, key: note.key, values: note.values, noteReason: 'cut' });
      if (typeof streamed?.content === 'string' && streamed.content) messages.push({ role: 'assistant', content: streamed.content });
      messages.push({ role: 'user', content: cutNudge(cut) });
      if (stopNow()) return { action: 'return', value: await finishCancelled() };
      return { action: 'continue' };
    }
    const note = cutNotice({ ...cut, retrying: false });
    emit({ type: 'delta', own: true, text: `\n\n${note.text}`, key: note.key, values: note.values, noteReason: 'cut' });
    return { action: 'break', finalReason: 'length', finalCut: cut };
  }
  if (!allowTools && (rawCalls.length || incomplete)) {
    const text = 'The assistant kept calling tools after the turn limit, so the turn was stopped.';
    if (hasUnverifiedEdit()) {
      finishDrafts({ lost: true });
      return { action: 'return', value: await finishUnverified('tool-limit') };
    }
    flushHeldText();
    finishDrafts({ lost: true });
    emit({ type: 'error', message: text, code: 'tool-limit' });
    return { action: 'return', value: { error: text } };
  }
  if (incomplete > 0) {
    const text = 'The assistant’s tool call was cut off before it finished. Send the message again or ask for a smaller change.';
    if (hasUnverifiedEdit()) {
      finishDrafts({ lost: true });
      return { action: 'return', value: await finishUnverified('tool-call-incomplete') };
    }
    flushHeldText();
    finishDrafts({ lost: true });
    emit({ type: 'error', message: text, code: 'tool-call-incomplete' });
    return { action: 'return', value: { error: text } };
  }

  if (!rawCalls.length) {
    finishDrafts();
    if (streamed?.finishReason === 'length') {
      flushHeldText();
      return { action: 'break', finalReason: 'length', finalCut };
    }
    let reportText = turn.helpers?.takeReports() ?? '';
    if (!reportText && turn.helpers?.busy()) {
      while (!reportText && turn.helpers.busy() && !stopNow()) {
        await turn.helpers.waitChange(turn.controller.signal);
        reportText = turn.helpers.takeReports();
      }
      if (stopNow()) return { action: 'return', value: await finishCancelled() };
    }
    if (reportText) {
      flushHeldText();
      const answered = typeof streamed?.content === 'string' ? streamed.content : '';
      if (answered) messages.push({ role: 'assistant', content: answered });
      messages.push({ role: 'user', content: reportText });
      return { action: 'continue' };
    }
    const jobNotices = jobs.takeNotices(chatId).map(item => item.text).filter(Boolean).join('\n\n');
    if (jobNotices) {
      flushHeldText();
      const answered = typeof streamed?.content === 'string' ? streamed.content : '';
      if (answered) messages.push({ role: 'assistant', content: answered });
      messages.push({ role: 'user', content: jobNotices });
      return { action: 'continue' };
    }
    const goalFlow = goalsFlow.handleRoundFinished({ streamed, createdGoalThisTurn, flushHeldText });
    if (goalFlow.action === 'continue') return { action: 'continue' };
    if (goalFlow.action === 'break') return { action: 'break', finalReason: goalFlow.finalReason ?? finalReason, finalCut };
    if (checksAfterEditOn && verifyEvidence.revision > 0) {
      const quiesced = await quiesceForVerification();
      if (stopNow()) return { action: 'return', value: await finishCancelled() };
      if (quiesced.stopped > 0) invalidateVerification(verifyEvidence);
    }
    const passIsStable = hasFreshPass(verifyEvidence)
      && jobs.liveCount(chatId) === 0 && (turn.helpers?.activeCount?.() ?? 0) === 0;
    if (holdFinalText && stopGateChecks && !passIsStable) {
      // Drop the unverified draft from the page; it stays in the model history so the next
      // pass can correct it, and only the accepted final text is shown once.
      heldText.value = '';
      const answered = typeof streamed?.content === 'string' ? streamed.content : '';
      if (answered) messages.push({ role: 'assistant', content: answered });
      if (getVerifyNudges() >= limits.maxVerifyStopNudges) {
        // The model ignored every nudge for a fresh check: close unverified, never as a success,
        // and put the workspace back so an unverified edit is not left behind.
        await autoRollback('verification-blocked');
        emit({ type: 'delta', text: `\n\n${texts.verifyBlockedText}` });
        return { action: 'break', finalReason: 'verification-blocked', finalCut };
      }
      setVerifyNudges(getVerifyNudges() + 1);
      messages.push({
        role: 'user',
        content: buildVerifyStopNudge({
          changedPaths: [...verifyEditPaths],
          commands: stopGateChecks.checks.map(check => check.command),
        }),
      });
      return { action: 'continue' };
    }
    flushHeldText();
    return { action: 'break', finalReason: 'stop', finalCut };
  }

  flushHeldText();
  finishDrafts();
  return { action: 'tools', rawCalls };
}
