/**
 * Tool policy, checkpoints and helper creation for one own agent turn: the gate used by tool
 * calls and helpers, the pre-call checkpoint and automatic rollback, and the helper manager.
 * The factory owns the rollback promise for the turn.
 */
import { isAbsolute, relative, resolve } from 'node:path';
import { createOwnHelpers } from './own-helpers.mjs';
import { adjudicate } from './gate-policy.mjs';
import { workspaceShellPolicy } from './own-shell-policy.mjs';
import { prepareCheckpoint, snapshotBeforeCall, restoreTurn } from '../checkpoints.mjs';
import { hasFreshPass, isCodePath } from './own-verification-evidence.mjs';
import { redact } from './redact.mjs';
import { redactCard } from './own-loop-support.mjs';

/** The search service as the person knows it, for the Manual web question (same names as profile.mjs). */
const SEARCH_SERVICE_NAMES = Object.freeze({
  builtin: 'DuckDuckGo, or Bing when DuckDuckGo is busy', exa: 'Exa', perplexity: 'Perplexity', deepseek: 'DeepSeek',
});

export function createTurnHelpers({
  chatId, turn, target, routeOptions, registry, stream, emit, askApproval, canAskNow,
  preToolHook, postToolHook, prompt, toolContext, thinking, now, log, secrets,
  currentToolsView, webAllowed, modelTouched, workspace, noteTouchedPath, onCodeEdit,
  checkpointsDir, dataDir = null, record, turnCheckpoints, changed, verifyEvidence,
  traces = null, sessionId = null, requestId = null, prices = null, sleep = null, summaryTimeoutMs = 30_000,
}) {
  const gateFor = (call, callWorkspace = null) => {
    const activeWorkspace = callWorkspace ?? toolContext.workspace;
    const view = currentToolsView();
    const keyed = ['exa', 'perplexity', 'deepseek'].includes(view?.search?.provider) && view?.search?.key
      ? view.search.provider : 'builtin';
    const decision = adjudicate({
      mode: turn.mode,
      exec: { name: call.name, arguments: call.prepared.args },
      scope: view?.scope,
      workspace: activeWorkspace,
      provider: SEARCH_SERVICE_NAMES[keyed],
      canAsk: canAskNow(call),
      skipAsk: view?.webWithoutAsking === true,
      webAllowed: webAllowed.has(chatId),
    });
    if (decision.action === 'deny') return decision;
    const shellBlock = workspaceShellPolicy(call, activeWorkspace, { touchedPaths: modelTouched });
    if (shellBlock) return { action: 'deny', reason: shellBlock.reason };
    return decision;
  };

  // Edits need a real restore point: if any file is skipped, too large, unreadable or cannot be
  // copied, the tool call is denied with checkpoint_failed and the workspace stays as it was.
  // A helper's own worktree is a separate copy with its own lifecycle: its restore points never
  // join the parent turn, so a parent rollback cannot undo a helper's worktree change.
  const helperWorktreesRoot = dataDir ? resolve(dataDir, 'agent', 'own', 'worktrees') : null;
  const insideHelperWorktree = path => {
    if (!path || !helperWorktreesRoot) return false;
    const rel = relative(helperWorktreesRoot, resolve(String(path)));
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  };
  const checkpointCall = ({ name, args }, callWorkspace = null) => {
    const activeWorkspace = callWorkspace ?? workspace;
    const noteTurnCheckpoint = id => {
      if (id && !insideHelperWorktree(activeWorkspace)) turnCheckpoints.push(id);
      return id;
    };
    try {
      if (name === 'write' || name === 'edit') {
        if (!record?.sessionId) {
          const reason = 'No session is recorded for this chat, so the change was not made without a restore point.';
          log(`own · checkpoint failed: ${redact(reason, secrets)}`);
          return { ok: false, reason };
        }
        const result = prepareCheckpoint({ dir: checkpointsDir, sessionId: record.sessionId, workspace: activeWorkspace, name, args });
        if (!result.ok) {
          const reason = String(result.reason ?? 'No restore point could be made.');
          log(`own · checkpoint failed: ${redact(reason, secrets)}`);
          return { ok: false, reason };
        }
        noteTurnCheckpoint(result.id);
        return { ok: true, id: result.id };
      }
      const id = snapshotBeforeCall({ dir: checkpointsDir, sessionId: record.sessionId, workspace: activeWorkspace, name, args });
      noteTurnCheckpoint(id);
      return { ok: true, id: id ?? null };
    } catch (e) {
      const reason = `No restore point could be made: ${e?.message ?? e}`;
      log(`own · checkpoint failed: ${redact(reason, secrets)}`);
      return { ok: false, reason };
    }
  };

  let rollbackPromise = null;
  const autoRollback = async reason => {
    if (rollbackPromise) return rollbackPromise;
    if (!record?.sessionId || !turnCheckpoints.length || hasFreshPass(verifyEvidence)) return null;
    rollbackPromise = (async () => {
      try {
        const result = restoreTurn({ dir: checkpointsDir, sessionId: record.sessionId, checkpointIds: [...turnCheckpoints] });
        const restored = Number(result?.restored ?? 0) + Number(result?.removed ?? 0);
        changed.clear();
        const note = `\n\nAutomatic rollback: restored ${restored} changed file${restored === 1 ? '' : 's'} because the turn ended without a passing project check (${reason}).`;
        emit({ type: 'delta', text: note, key: 'auto-rollback', noteReason: 'rollback' });
        log(`own · automatic rollback restored ${restored} file(s) after ${reason}`);
        return { restored, backupId: result?.backupId ?? null };
      } catch (e) {
        log(`own · automatic rollback failed: ${redact(String(e?.message ?? e), secrets)}`);
        return null;
      }
    })();
    return rollbackPromise;
  };

  const helpers = createOwnHelpers({
    chatId, turn, parentTarget: target, routeOptions, registry, stream, emit,
    askApproval, canAskNow,
    hooks: { preToolUse: preToolHook, postToolUse: postToolHook },
    checkpoint: checkpointCall,
    worktrees: dataDir ? {
      dataDir,
      enabled: () => currentToolsView()?.helperWorktrees === true,
      commitEnabled: () => currentToolsView()?.helperCommits === true,
    } : null,
    gateFor: ({ name, arguments: args, callId, workspace: callWorkspace }) => {
      const activeWorkspace = callWorkspace ?? toolContext.workspace;
      const view = currentToolsView();
      const keyed = ['exa', 'perplexity', 'deepseek'].includes(view?.search?.provider) && view?.search?.key
        ? view.search.provider : 'builtin';
      const decision = adjudicate({
        mode: turn.mode,
        exec: { name, arguments: args },
        scope: view?.scope,
        workspace: activeWorkspace,
        provider: SEARCH_SERVICE_NAMES[keyed],
        canAsk: canAskNow({ id: callId, name, prepared: { ok: true, args } }),
        skipAsk: view?.webWithoutAsking === true,
        webAllowed: webAllowed.has(chatId),
      });
      if (decision.action === 'deny') return decision;
      const shellBlock = workspaceShellPolicy({ name, args }, activeWorkspace, { touchedPaths: modelTouched });
      return shellBlock ? { action: 'deny', reason: shellBlock.reason } : decision;
    },
    allowWeb: () => webAllowed.add(chatId),
    onEdit: ({ path: editedPath, worktree = false }) => {
      // A helper with its own worktree edits a separate copy, not this workspace: its change
      // must not mark this turn as having an unverified code edit to check and roll back.
      if (!editedPath || worktree) return;
      noteTouchedPath(editedPath);
      if (!isCodePath(editedPath)) return;
      onCodeEdit(editedPath);
    },
    redactText: value => redact(String(value ?? ''), secrets),
    redactCard: card => redactCard(card, secrets),
    systemPrompt: prompt,
    workspace,
    toolContext,
    thinking,
    now,
    log,
    traces,
    sessionId: sessionId ?? record?.sessionId ?? null,
    requestId,
    prices,
    sleep,
    summaryTimeoutMs,
  });

  return { gateFor, checkpointCall, autoRollback, hasRollback: () => Boolean(rollbackPromise), helpers };
}
