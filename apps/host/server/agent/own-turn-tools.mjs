/**
 * One tool round of an own agent turn: prepare raw model calls, apply loop guards, run calls in
 * the registry, update verification evidence and run the automatic project check after an edit.
 * The factory returns an action for the model loop: continue, break or return a finished turn.
 */
import { randomUUID } from 'node:crypto';
import { isLookOnly, PLAN_REFUSAL, SHELL_TOOLS, WEB_REFUSAL, WEB_TOOLS } from './gate-policy.mjs';
import { REPEAT_STOP_TEXT } from './own-guardrails.mjs';
import { repairToolArguments } from './own-local.mjs';
import { pruneTurnResults } from './own-budget.mjs';
import { redact } from './redact.mjs';
import { isLspSource } from './own-lsp.mjs';
import {
  gateErrorCode, gateErrorJson, parseObject, runPool, workspaceFileHint,
} from './own-loop-support.mjs';
import {
  classifyVerificationCommand, invalidateVerification, isCodePath, noteCodeEditPaths,
  noteDirectVerification, noteVerificationCommand,
} from './own-verification-evidence.mjs';

export function createTurnTools({
  provider, toolContext, registry, loopGuard, resultBudget, secrets, verifyEvidence,
  checksAfterEditOn, lspDiagnosticsOn, visualCheckOn, visualBeforeEdit, chatId, turn, webAllowed, emit, withLocalFileHint,
  cards, gateFor, askApproval, preToolHook, postToolHook, checkpointCall,
  quiesceForVerification, verifyAfterEdits, lspAfterEdits, stopNow, finishCancelled, finishUnverified,
  hasUnverifiedEdit, getGuardStopped, getMessages, setPendingRound, persistTurn, notePendingResult,
  markHadCodeEdit, getRound, incrementRound, setCreatedGoalThisTurn, setVerifyBlocked, setVerifiedAnswerOnly,
  verifyEditPaths, nextFailingSourceHint, parallelLimit, verifiedAnswerPrompt, cancelledText, deniedText,
} = {}) {
  const { showRunning, showApproved, showDenied, showFinished, finalizeResult } = cards;
  let turnResults = [];
  let folderFileHint = null;

  const cancelledResult = async () => ({ action: 'return', value: await finishCancelled() });
  const unverifiedResult = async reason => ({ action: 'return', value: await finishUnverified(reason) });

  const runToolRound = async (rawCalls, streamed) => {
    const toolRounds = getRound();
    const calls = rawCalls.map((raw, index) => {
      const rawName = typeof raw?.name === 'string' ? raw.name : '';
      const name = provider.local ? rawName.trim().replace(/^functions\./, '') : rawName;
      const rawArgsText = typeof raw?.arguments === 'string'
        ? raw.arguments
        : JSON.stringify(raw?.arguments && typeof raw.arguments === 'object' ? raw.arguments : {});
      const repaired = name && provider.repairsToolArguments ? repairToolArguments(rawArgsText, { local: true, complete: true }) : { ok: false };
      const argsText = repaired.ok ? repaired.text : rawArgsText;
      const id = typeof raw?.id === 'string' && raw.id ? raw.id : `call_${toolRounds}_${index}_${randomUUID().slice(0, 8)}`;
      let prepared = name ? registry.prepare(name, argsText, toolContext) : { ok: false };
      if (!prepared.ok && ['read', 'write', 'edit'].includes(name) && String(prepared.message ?? '').includes('file_path') && provider.local) {
        if (folderFileHint === null) folderFileHint = workspaceFileHint(toolContext.workspace, prepared.message);
        if (folderFileHint) prepared = { ...prepared, message: `${prepared.message} ${folderFileHint}` };
      }
      return {
        id, name, argsText, prepared,
        key: prepared.ok ? prepared.key : null,
        lookOnly: prepared.ok && !SHELL_TOOLS.has(name) && name !== 'job_output' && isLookOnly({ name, arguments: prepared.args }),
        card: null, cardStartedAt: 0, result: null,
      };
    });

    const appendRound = () => {
      const toolMessages = calls.map(call => {
        const message = { role: 'tool', tool_call_id: call.id, content: call.result };
        turnResults.push({
          message,
          chars: message.content.length,
          spillPath: call.budget?.spillPath ?? null,
          pruned: false,
        });
        return message;
      });
      getMessages().push(
        {
          role: 'assistant',
          content: typeof streamed?.content === 'string' ? streamed.content : '',
          tool_calls: calls.map(call => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.argsText },
          })),
        },
        ...toolMessages,
      );
      pruneTurnResults(turnResults, resultBudget.turnLimit);
      setPendingRound(null);
      persistTurn('running');
    };

    const applyLoopGuard = call => {
      const outcome = loopGuard.afterCall(call);
      if (outcome?.override) {
        call.result = outcome.override;
        call.budget = { chars: outcome.override.length, spillPath: null };
      }
      return outcome;
    };

    const before = loopGuard.beforeRound(calls);
    if (before.action === 'stop') {
      if (hasUnverifiedEdit()) return unverifiedResult('repeat-calls');
      emit({ type: 'delta', text: `\n\n${REPEAT_STOP_TEXT}`, key: REPEAT_STOP_TEXT, noteReason: 'repeat-calls' });
      return { action: 'break', finalReason: 'stop' };
    }
    const steered = before.action === 'steer' ? (before.results ?? new Map()) : new Map();
    if (steered.size) {
      for (const call of calls) {
        if (!steered.has(call.id)) continue;
        showRunning(call);
        finalizeResult(call, steered.get(call.id));
        showFinished(call);
      }
      if (stopNow()) return cancelledResult();
    }
    const runCalls = calls.filter(call => !steered.has(call.id));
    if (!runCalls.length) {
      loopGuard.commitRound();
      appendRound();
      if (steered.size && provider.local) {
        const repeated = calls
          .filter(call => steered.has(call.id))
          .map(call => call.name === 'read' ? `read ${call.prepared?.args?.file_path ?? ''}`.trim() : call.name)
          .join(', ');
        getMessages().push({
          role: 'user',
          content: `You already called ${repeated || 'the same tool'} and the result is above. Do not call it again. Take the next step now: read a different file or change the buggy source file with edit, then run the check.`,
        });
      }
      incrementRound();
      return { action: 'continue' };
    }

    setPendingRound({
      content: typeof streamed?.content === 'string' ? streamed.content : '',
      calls: calls.map(call => ({ id: call.id, name: call.name, argsText: call.argsText })),
      results: Object.fromEntries(calls.filter(call => typeof call.result === 'string').map(call => [call.id, call.result])),
    });
    persistTurn('running');
    const executions = new Map();
    const parallelDecisions = runCalls.every(call => call.lookOnly) ? runCalls.map(call => gateFor(call)) : null;
    const parallel = !!parallelDecisions && parallelDecisions.every(decision => decision.action === 'allow');
    if (parallel) {
      for (const call of runCalls) showRunning(call);
      if (stopNow()) return cancelledResult();
      const unique = [];
      const seen = new Set();
      for (const call of runCalls) {
        if (!seen.has(call.key)) { seen.add(call.key); unique.push(call); }
      }
      await runPool(unique, parallelLimit, async call => {
        const hookArgs = call.prepared?.args ?? {};
        const pre = await preToolHook(call.name, hookArgs, call.id);
        if (!pre.allow) {
          const safeReason = redact(pre.reason, secrets);
          finalizeResult(call, gateErrorJson(safeReason, 'hook_blocked'));
          applyLoopGuard(call);
          executions.set(call.key, { result: call.result, budget: call.budget, deniedText: safeReason });
          return;
        }
        const parallelCheckpoint = checkpointCall({ name: call.name, args: hookArgs });
        if (parallelCheckpoint && parallelCheckpoint.ok === false) {
          const safeReason = redact(`The change was not made because a restore point could not be created: ${parallelCheckpoint.reason ?? 'unknown error'}`, secrets);
          finalizeResult(call, gateErrorJson(safeReason, 'checkpoint_failed'));
          applyLoopGuard(call);
          executions.set(call.key, { result: call.result, budget: call.budget, deniedText: safeReason });
          return;
        }
        const raw = await registry.runTool(call.name, call.argsText, { ...toolContext, callId: call.id });
        finalizeResult(call, withLocalFileHint(raw));
        await postToolHook(call.name, hookArgs, call.id, call.result);
        applyLoopGuard(call);
        executions.set(call.key, { result: call.result, budget: call.budget });
      });
      for (const call of runCalls) {
        const prior = executions.get(call.key);
        call.result = prior.result;
        call.budget = prior.budget;
        notePendingResult(call);
        if (prior.deniedText) showDenied(call, prior.deniedText);
        else showFinished(call);
      }
    } else {
      for (const call of runCalls) {
        if (stopNow()) return cancelledResult();
        showRunning(call);
        if (!call.prepared.ok) {
          const raw = JSON.stringify({ ok: false, error: { code: call.prepared.code ?? 'invalid_arguments', message: call.prepared.message ?? `The tool "${call.name}" was not called correctly.` } });
          finalizeResult(call, raw);
          applyLoopGuard(call);
          if (call.key) executions.set(call.key, { result: call.result, budget: call.budget });
          notePendingResult(call);
          showFinished(call);
          continue;
        }
        if (call.key && executions.has(call.key)) {
          const prior = executions.get(call.key);
          call.result = prior.result;
          call.budget = prior.budget;
          notePendingResult(call);
          if (prior.deniedText) showDenied(call, prior.deniedText);
          else showFinished(call);
          continue;
        }
        const decision = gateFor(call);
        let protectedApproved = false;
        if (decision.action === 'deny') {
          const safeReason = redact(decision.reason, secrets);
          const result = gateErrorJson(safeReason, gateErrorCode(decision.reason, decision.secret === true));
          finalizeResult(call, result);
          if (call.key) executions.set(call.key, { result: call.result, budget: call.budget, deniedText: safeReason });
          notePendingResult(call);
          showDenied(call, safeReason);
          continue;
        }
        if (decision.action === 'ask') {
          const webCall = decision.web === true || WEB_TOOLS.has(call.name);
          const safeReason = redact(decision.reason, secrets);
          // Register the waiting approval before the card reaches the page, so an immediate answer
          // (the task runner's automatic deny, or a fast click) finds it.
          const approval = askApproval({ chatId, callId: call.id, tool: call.name, reason: safeReason, turn });
          cards.showProposed(call, safeReason);
          const outcome = await approval;
          if (outcome === 'cancelled') {
            showDenied(call, cancelledText);
            return cancelledResult();
          }
          if (outcome === 'rejected') {
            const result = webCall
              ? gateErrorJson(WEB_REFUSAL, 'web-refused')
              : gateErrorJson('The user denied this tool call. Nothing ran.', 'approval-denied');
            finalizeResult(call, result);
            if (call.key) executions.set(call.key, { result: call.result, budget: call.budget, deniedText: deniedText });
            notePendingResult(call);
            showDenied(call, deniedText);
            continue;
          }
          if (outcome === 'plan-refused') {
            const result = gateErrorJson(PLAN_REFUSAL, 'plan-refused');
            finalizeResult(call, result);
            if (call.key) executions.set(call.key, { result: call.result, budget: call.budget, deniedText: PLAN_REFUSAL });
            notePendingResult(call);
            showDenied(call, PLAN_REFUSAL);
            continue;
          }
          if (stopNow()) {
            showDenied(call, cancelledText);
            return cancelledResult();
          }
          if (webCall) webAllowed.add(chatId);
          if (decision.protected === true) protectedApproved = true;
          showApproved(call);
        }
        const hookArgs = call.prepared?.args ?? {};
        const hookCallId = call.id;
        const pre = await preToolHook(call.name, hookArgs, hookCallId);
        if (!pre.allow) {
          const safeReason = redact(pre.reason, secrets);
          finalizeResult(call, gateErrorJson(safeReason, 'hook_blocked'));
          applyLoopGuard(call);
          if (call.key) executions.set(call.key, { result: call.result, budget: call.budget, deniedText: safeReason });
          notePendingResult(call);
          showDenied(call, safeReason);
          continue;
        }
        const checkpoint = checkpointCall({ name: call.name, args: hookArgs });
        if (checkpoint && checkpoint.ok === false) {
          const safeReason = redact(`The change was not made because a restore point could not be created: ${checkpoint.reason ?? 'unknown error'}`, secrets);
          finalizeResult(call, gateErrorJson(safeReason, 'checkpoint_failed'));
          applyLoopGuard(call);
          if (call.key) executions.set(call.key, { result: call.result, budget: call.budget, deniedText: safeReason });
          notePendingResult(call);
          showDenied(call, safeReason);
          continue;
        }
        if (visualCheckOn && (call.name === 'write' || call.name === 'edit')) {
          const visualPath = String(call.prepared?.args?.file_path ?? call.prepared?.args?.path ?? '');
          if (visualPath) {
            const before = await visualBeforeEdit(visualPath);
            if (before?.cancelled) return cancelledResult();
          }
        }
        let verificationBlockedByJobs = false;
        if (checksAfterEditOn && SHELL_TOOLS.has(call.name) && call.prepared?.ok
          && classifyVerificationCommand(call.prepared.args?.command)) {
          // Stop helpers and background jobs first: a check only counts on a stable tree.
          const quiesced = await quiesceForVerification();
          if (stopNow()) return cancelledResult();
          if (quiesced.stopped > 0) invalidateVerification(verifyEvidence);
          verificationBlockedByJobs = quiesced.remaining > 0;
        }
        call.verificationBlocked = verificationBlockedByJobs;
        const raw = await registry.runTool(call.name, call.argsText, {
          ...toolContext, callId: call.id,
          ...(protectedApproved ? { protectedWriteApproved: true } : {}),
        });
        finalizeResult(call, withLocalFileHint(raw));
        if ((call.name === 'write' || call.name === 'edit') && parseObject(call.result)?.ok === true) {
          const editedPath = String(call.prepared?.args?.file_path ?? call.prepared?.args?.path ?? '');
          if (editedPath && isCodePath(editedPath)) markHadCodeEdit();
        }
        await postToolHook(call.name, hookArgs, hookCallId, call.result);
        applyLoopGuard(call);
        if (call.key) executions.set(call.key, { result: call.result, budget: call.budget });
        notePendingResult(call);
        showFinished(call);
      }
    }
    for (const call of calls) if (call.name === 'create_goal' && parseObject(call.result)?.ok === true) setCreatedGoalThisTurn(true);
    if (stopNow()) return cancelledResult();
    const editedCodePaths = [];
    for (const call of calls) {
      if (!call.prepared?.ok) continue;
      if (call.name === 'write' || call.name === 'edit') {
        if (parseObject(call.result)?.ok === true) {
          const filePath = String(call.prepared.args?.file_path ?? call.prepared.args?.path ?? '');
          if (filePath && isCodePath(filePath)) {
            markHadCodeEdit();
            verifyEditPaths.add(filePath);
            editedCodePaths.push(filePath);
          }
        }
      }
      if (SHELL_TOOLS.has(call.name)) {
        const exitCode = Number.isInteger(call.rawExitCode) ? call.rawExitCode : parseObject(call.result)?.exitCode;
        if (Number.isInteger(exitCode) && call.verificationBlocked !== true) {
          noteVerificationCommand(verifyEvidence, call.prepared.args?.command, exitCode);
        }
      }
    }
    if (editedCodePaths.length) noteCodeEditPaths(verifyEvidence, editedCodePaths);
    if (getGuardStopped()) return { action: 'break' };
    loopGuard.commitRound();
    appendRound();
    incrementRound();
    const changedByTool = calls.some(call => (call.name === 'write' || call.name === 'edit') && parseObject(call.result)?.ok === true);
    let lspErrors = 0;
    if (lspDiagnosticsOn) {
      const lspFiles = calls
        .filter(call => (call.name === 'write' || call.name === 'edit') && parseObject(call.result)?.ok === true)
        .map(call => String(call.prepared?.args?.file_path ?? call.prepared?.args?.path ?? ''))
        .filter(isLspSource);
      if (lspFiles.length) {
        const diagnostics = await lspAfterEdits([...new Set(lspFiles)]);
        if (diagnostics?.cancelled) return cancelledResult();
        lspErrors = diagnostics?.ran === true ? Number(diagnostics.errors) || 0 : 0;
        if (diagnostics?.message) getMessages().push({ role: 'user', content: diagnostics.message });
      }
    }
    if (checksAfterEditOn && changedByTool) {
      // A helper or background job still running could change files after the check, so
      // stop and wait for both and run the check only on a stable tree.
      const quiesced = await quiesceForVerification();
      if (stopNow()) return cancelledResult();
      const verification = quiesced.remaining === 0
        ? await verifyAfterEdits()
        : {
            ran: false, passed: null, exitCode: null, blocked: true,
            message: `Project verification after your edit: the project check was not run because ${quiesced.remaining} background job(s) did not stop. No exit code is available; do not claim a check passed.`,
          };
      if (verification?.cancelled) return cancelledResult();
      if (verification?.blocked === true) setVerifyBlocked(true);
      else if (verification?.ran === true) setVerifyBlocked(false);
      if (verification?.ran === true) {
        const pass = verification.passed === true && verification.exitCode === 0;
        noteDirectVerification(verifyEvidence, verification.command, pass, verification.exitCode);
      }
      const passedCheck = verification?.ran === true && verification?.passed === true && verification?.exitCode === 0;
      if (passedCheck && lspErrors === 0) {
        setVerifiedAnswerOnly(true);
        getMessages().push({ role: 'user', content: `Project verification after your edit:\n${verification.output}\n\n${verifiedAnswerPrompt}` });
      } else if (verification?.message) {
        const nextHint = provider.local && verification.output
          ? nextFailingSourceHint(toolContext.workspace, verification.output)
          : '';
        getMessages().push({ role: 'user', content: nextHint ? `${verification.message}\n\n${nextHint}` : verification.message });
      }
    }
    return { action: 'done' };
  };

  return { runToolRound, withLocalFileHint };
}
