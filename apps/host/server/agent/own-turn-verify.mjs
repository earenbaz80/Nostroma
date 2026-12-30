/**
 * Automatic project verification after edits for one own agent turn.
 * Runs through the same gate, approval card, hooks and sandbox as a shell call, and returns the
 * verification result to the turn loop.
 */
import { randomUUID } from 'node:crypto';
import { isUiFile } from './own-visual.mjs';

export function createTurnVerify({
  stopNow, turn, chatId, platform, toolContext, changed, secrets,
  getRound, turnNumber, cards, gateFor, askApproval, preToolHook, postToolHook,
  discoverProjectCheck, runProjectVerification, runLspDiagnostics, jobs, log, redact,
  visualCheckOn, visualView, runVisualCapture, dataDir,
  cancelledText, deniedText, planRefusal,
}) {
  /**
   * Stop and wait for helpers and background jobs of this chat before a project check
   * runs or a verified answer is accepted. A helper edit bumps the verification revision
   * on its own; a background job can change files with no edit callback, so any pass
   * recorded while a job could run is not trusted.
   */
  const quiesceForVerification = async () => {
    if (turn.helpers) await turn.helpers.stopAll();
    const result = await jobs.quiesceOwner(chatId, { reason: 'Stopped before verification' });
    if (result.remaining > 0) log(`own · ${result.remaining} background job(s) stayed alive before verification`);
    return result;
  };

  /**
   * Run the project's checks after a successful write/edit when Settings -> Tools -> Project checks is on.
   * The check runs through the same gate and approval card as a shell call, so Manual still asks.
   * The result goes back to the model as a user message; a pass is claimed only after exit code 0.
   */
  const verifyAfterEdits = async () => {
    if (stopNow()) return { cancelled: true };
    const discovered = discoverProjectCheck(toolContext.workspace);
    if (!discovered.found) {
      return {
        ran: false, passed: null, exitCode: null, command: null,
        message: `Project checks are on, but no check ran: ${discovered.reason} No exit code is available; do not claim a check passed.`,
      };
    }
    const command = discovered.checks.map(item => item.command).join(' && ');
    const args = { command, description: 'Run the project checks after an edit' };
    const verifyCall = {
      id: `verify-${turnNumber}-${getRound()}-${randomUUID().slice(0, 8)}`,
      name: platform === 'win32' ? 'pwsh' : 'bash',
      argsText: JSON.stringify(args),
      prepared: { ok: true, args },
      lookOnly: false,
      card: null, cardStartedAt: 0, result: null,
    };
    cards.showRunning(verifyCall);
    verifyCall.card = { ...verifyCall.card, projectCheck: true };
    const decision = gateFor(verifyCall);
    if (decision.action === 'deny') {
      const safeReason = redact(decision.reason, secrets);
      cards.showDenied(verifyCall, safeReason);
      return {
        ran: false, passed: null, exitCode: null, command, blocked: true,
        message: `Project verification after your edit: the project check was not run (${safeReason}) No exit code is available; do not claim a check passed.`,
      };
    }
    if (decision.action === 'ask') {
      const safeReason = redact(decision.reason, secrets);
      const approval = askApproval({ chatId, callId: verifyCall.id, tool: verifyCall.name, reason: safeReason, turn });
      cards.showProposed(verifyCall, safeReason);
      const outcome = await approval;
      if (outcome === 'cancelled') { cards.showDenied(verifyCall, cancelledText); return { cancelled: true }; }
      if (outcome === 'rejected') {
        cards.showDenied(verifyCall, deniedText);
        return {
          ran: false, passed: null, exitCode: null, command, blocked: true,
          message: 'Project verification after your edit: the project check was denied, so nothing ran. No exit code is available; do not claim a check passed.',
        };
      }
      if (outcome === 'plan-refused') {
        cards.showDenied(verifyCall, planRefusal);
        return {
          ran: false, passed: null, exitCode: null, command, blocked: true,
          message: `Project verification after your edit: the project check was not run (${planRefusal}) No exit code is available; do not claim a check passed.`,
        };
      }
      if (stopNow()) { cards.showDenied(verifyCall, cancelledText); return { cancelled: true }; }
      cards.showApproved(verifyCall);
    }
    const verifyHookArgs = verifyCall.prepared.args;
    const verifyPre = await preToolHook(verifyCall.name, verifyHookArgs, verifyCall.id);
    if (!verifyPre.allow) {
      const safeReason = redact(verifyPre.reason, secrets);
      cards.showDenied(verifyCall, safeReason);
      return {
        ran: false, passed: null, exitCode: null, command, blocked: true,
        message: `Project verification after your edit: the project check was not run (${safeReason}) No exit code is available; do not claim a check passed.`,
      };
    }
    const verification = await runProjectVerification({
      workspace: toolContext.workspace,
      changedFiles: [...changed.values()],
      signal: turn.controller.signal,
      platform,
    });
    if (verification.cancelled || stopNow()) {
      cards.showDenied(verifyCall, cancelledText);
      return { cancelled: true };
    }
    verifyCall.card = {
      ...verifyCall.card,
      projectCheck: true,
      projectCheckRan: verification.ran === true,
      projectCheckPassed: verification.passed === true && verification.exitCode === 0,
      projectCheckExitCode: verification.exitCode ?? null,
    };
    cards.finalizeResult(verifyCall, JSON.stringify(verification));
    await postToolHook(verifyCall.name, verifyHookArgs, verifyCall.id, verifyCall.result);
    cards.showFinished(verifyCall);
    const message = verification.ran
      ? `Project verification after your edit:\n${verification.output}\n\nIf the check failed, fix it before you finish. Never say a check passed unless the result shows exit code 0.`
      : `Project verification after your edit: no check ran (${verification.reason ?? 'no usable check'}). No exit code is available; do not claim a check passed.`;
    return { ...verification, message };
  };

  /**
   * Ask the project's TypeScript language service for the diagnostics of the files the round
   * changed, when Settings -> Tools -> Editor diagnostics is on. The call goes through the same
   * gate, card, traces and hooks as the project check; it reads files only. With no server the
   * turn goes on: the message and the log say that no diagnostics ran.
   */
  const lspAfterEdits = async (files = []) => {
    if (stopNow()) return { cancelled: true };
    const targets = (Array.isArray(files) ? files : []).map(String).filter(Boolean);
    const args = { file_path: targets[0] ?? '', files: targets };
    const lspCall = {
      id: `lsp-${turnNumber}-${getRound()}-${randomUUID().slice(0, 8)}`,
      name: 'lsp',
      argsText: JSON.stringify(args),
      prepared: { ok: true, args },
      lookOnly: true,
      card: null, cardStartedAt: 0, result: null,
    };
    cards.showRunning(lspCall);
    lspCall.card = { ...lspCall.card, lsp: true };
    const decision = gateFor(lspCall);
    if (decision.action === 'deny') {
      const safeReason = redact(decision.reason, secrets);
      cards.showDenied(lspCall, safeReason);
      return {
        ran: false, passed: null, errors: 0, warnings: 0, blocked: true,
        message: `Editor diagnostics after your edit: they did not run (${safeReason}) Do not claim the editor found no errors.`,
      };
    }
    if (decision.action === 'ask') {
      const safeReason = redact(decision.reason, secrets);
      const approval = askApproval({ chatId, callId: lspCall.id, tool: lspCall.name, reason: safeReason, turn });
      cards.showProposed(lspCall, safeReason);
      const outcome = await approval;
      if (outcome === 'cancelled') { cards.showDenied(lspCall, cancelledText); return { cancelled: true }; }
      if (outcome === 'rejected') {
        cards.showDenied(lspCall, deniedText);
        return {
          ran: false, passed: null, errors: 0, warnings: 0, blocked: true,
          message: 'Editor diagnostics after your edit: the person denied the check, so nothing ran. Do not claim the editor found no errors.',
        };
      }
      if (outcome === 'plan-refused') {
        cards.showDenied(lspCall, planRefusal);
        return {
          ran: false, passed: null, errors: 0, warnings: 0, blocked: true,
          message: `Editor diagnostics after your edit: they did not run (${planRefusal}) Do not claim the editor found no errors.`,
        };
      }
      if (stopNow()) { cards.showDenied(lspCall, cancelledText); return { cancelled: true }; }
      cards.showApproved(lspCall);
    }
    const pre = await preToolHook(lspCall.name, args, lspCall.id);
    if (!pre.allow) {
      const safeReason = redact(pre.reason, secrets);
      cards.showDenied(lspCall, safeReason);
      return {
        ran: false, passed: null, errors: 0, warnings: 0, blocked: true,
        message: `Editor diagnostics after your edit: they did not run (${safeReason}) Do not claim the editor found no errors.`,
      };
    }
    const diagnostics = await runLspDiagnostics({
      workspace: toolContext.workspace,
      changedFiles: targets,
      signal: turn.controller.signal,
      platform,
    });
    if (diagnostics.cancelled || stopNow()) {
      cards.showDenied(lspCall, cancelledText);
      return { cancelled: true };
    }
    lspCall.card = {
      ...lspCall.card,
      lsp: true,
      lspRan: diagnostics.ran === true,
      lspPassed: diagnostics.ran === true ? diagnostics.errors === 0 : null,
      lspErrors: diagnostics.ran === true ? diagnostics.errors : null,
      lspWarnings: diagnostics.ran === true ? diagnostics.warnings : null,
      lspDurationMs: diagnostics.durationMs ?? null,
      lspServer: diagnostics.server ?? null,
    };
    cards.finalizeResult(lspCall, JSON.stringify(diagnostics));
    await postToolHook(lspCall.name, args, lspCall.id, lspCall.result);
    cards.showFinished(lspCall);
    if (diagnostics.ran !== true) {
      log(`own · lsp: no diagnostics ran after the edit: ${diagnostics.reason ?? 'no usable server'}`);
    }
    const message = diagnostics.ran === true
      ? `Editor diagnostics after your edit:\n${diagnostics.output}\n\nIf there are errors, fix them with edit and run the check again. Never say the code is clean unless the diagnostics show 0 errors.`
      : `Editor diagnostics after your edit: no diagnostics ran (${diagnostics.reason ?? 'no usable server'}). Continue with the task; do not claim the editor found no errors.`;
    return { ...diagnostics, message };
  };

  /**
   * Take one before or after picture of the project page when Settings -> Tools -> Automatic
   * visual check is on. The call goes through the same gate, card, traces and hooks as the
   * other automatic checks; it reads the page only. A missing browser or page never stops the turn.
   */
  const visualState = { edited: false, before: null, after: null, beforeFile: '' };
  const runVisual = async (side, file) => {
    if (stopNow()) return { cancelled: true };
    const args = { side, file_path: file };
    const visualCall = {
      id: `visual-${turnNumber}-${getRound()}-${randomUUID().slice(0, 8)}`,
      name: 'visual',
      argsText: JSON.stringify(args),
      prepared: { ok: true, args },
      lookOnly: true,
      card: null, cardStartedAt: 0, result: null,
    };
    cards.showRunning(visualCall);
    visualCall.card = { ...visualCall.card, visual: true, visualSide: side };
    const blocked = reason => ({
      ran: false, reason, side, page: null, file: null, bytes: 0, durationMs: 0,
    });
    const decision = gateFor(visualCall);
    if (decision.action === 'deny') {
      const safeReason = redact(decision.reason, secrets);
      cards.showDenied(visualCall, safeReason);
      return blocked(safeReason);
    }
    if (decision.action === 'ask') {
      const safeReason = redact(decision.reason, secrets);
      const approval = askApproval({ chatId, callId: visualCall.id, tool: visualCall.name, reason: safeReason, turn });
      cards.showProposed(visualCall, safeReason);
      const outcome = await approval;
      if (outcome === 'cancelled') { cards.showDenied(visualCall, cancelledText); return { cancelled: true }; }
      if (outcome === 'rejected') { cards.showDenied(visualCall, deniedText); return blocked('denied'); }
      if (outcome === 'plan-refused') { cards.showDenied(visualCall, planRefusal); return blocked(planRefusal); }
      if (stopNow()) { cards.showDenied(visualCall, cancelledText); return { cancelled: true }; }
      cards.showApproved(visualCall);
    }
    const pre = await preToolHook(visualCall.name, args, visualCall.id);
    if (!pre.allow) {
      const safeReason = redact(pre.reason, secrets);
      cards.showDenied(visualCall, safeReason);
      return blocked(safeReason);
    }
    const capture = await runVisualCapture({
      workspace: toolContext.workspace,
      view: visualView?.(),
      dataDir,
      chatId,
      turnNumber,
      name: side,
      signal: turn.controller.signal,
    });
    if (capture.cancelled || stopNow()) {
      cards.showDenied(visualCall, cancelledText);
      return { cancelled: true };
    }
    visualCall.card = {
      ...visualCall.card,
      visual: true,
      visualSide: side,
      visualRan: capture.ran === true,
      visualReason: capture.reason ?? null,
      visualFile: capture.file ?? null,
      visualBytes: Number(capture.bytes) || 0,
      visualDurationMs: Number(capture.durationMs) || 0,
    };
    cards.finalizeResult(visualCall, JSON.stringify(capture));
    await postToolHook(visualCall.name, args, visualCall.id, visualCall.result);
    cards.showFinished(visualCall);
    if (capture.ran !== true) {
      log(`own · visual: no ${side} picture was taken: ${capture.reason ?? 'unknown'}`);
    }
    return capture;
  };
  /** Before the first edit of a UI file: take the before picture once per turn. */
  const visualBeforeEdit = async file => {
    if (!visualCheckOn || !isUiFile(file)) return null;
    visualState.edited = true;
    if (!visualState.before) {
      visualState.beforeFile = String(file);
      visualState.before = await runVisual('before', visualState.beforeFile);
    }
    return visualState.before?.cancelled ? visualState.before : null;
  };
  /** When the turn closes after a UI edit: take the after picture and build the notice. */
  const visualAfterTurn = async () => {
    if (!visualCheckOn || !visualState.edited) return null;
    if (!visualState.after) visualState.after = await runVisual('after', visualState.beforeFile);
    if (visualState.after?.cancelled) return { skipped: true, notice: null };
    const before = visualState.before;
    const after = visualState.after;
    let notice;
    if (before?.ran === true && after?.ran === true) {
      notice = 'Visual check: the before and after pictures of this change are in the turn.';
    } else if (after?.ran === true) {
      notice = `Visual check: the after picture was taken, but the before picture was not (${before?.reason ?? 'not taken'}).`;
    } else if (before?.ran === true) {
      notice = `Visual check: the before picture was taken, but the after picture was not (${after?.reason ?? 'not taken'}).`;
    } else {
      notice = `Visual check: no picture was taken (${after?.reason ?? before?.reason ?? 'no page to capture'}).`;
    }
    return { before, after, notice };
  };

  return { quiesceForVerification, verifyAfterEdits, lspAfterEdits, visualBeforeEdit, visualAfterTurn };
}
