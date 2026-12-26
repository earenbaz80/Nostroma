/**
 * Tool policy, checkpoints and helper creation for one own agent turn: the gate used by tool
 * calls and helpers, the pre-call checkpoint and automatic rollback, and the helper manager.
 * The factory owns the rollback promise for the turn.
 */
import { createOwnHelpers } from './own-helpers.mjs';
import { adjudicate } from './gate-policy.mjs';
import { workspaceShellPolicy } from './own-shell-policy.mjs';
import { snapshotBeforeCall, restoreTurn } from '../checkpoints.mjs';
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
  checkpointsDir, record, turnCheckpoints, changed, verifyEvidence,
}) {
  const gateFor = call => {
    const view = currentToolsView();
    const keyed = ['exa', 'perplexity', 'deepseek'].includes(view?.search?.provider) && view?.search?.key
      ? view.search.provider : 'builtin';
    const decision = adjudicate({
      mode: turn.mode,
      exec: { name: call.name, arguments: call.prepared.args },
      scope: view?.scope,
      workspace: toolContext.workspace,
      provider: SEARCH_SERVICE_NAMES[keyed],
      canAsk: canAskNow(call),
      skipAsk: view?.webWithoutAsking === true,
      webAllowed: webAllowed.has(chatId),
    });
    if (decision.action === 'deny') return decision;
    const shellBlock = workspaceShellPolicy(call, toolContext.workspace, { touchedPaths: modelTouched });
    if (shellBlock) return { action: 'deny', reason: shellBlock.reason };
    return decision;
  };

  const checkpointCall = ({ name, args }) => {
    try {
      const id = snapshotBeforeCall({ dir: checkpointsDir, sessionId: record.sessionId, workspace, name, args });
      if (id) turnCheckpoints.push(id);
      return id;
    } catch (e) {
      log(`own · checkpoint failed: ${redact(String(e?.message ?? e), secrets)}`);
      return null;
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
    gateFor: ({ name, arguments: args, callId }) => {
      const view = currentToolsView();
      const keyed = ['exa', 'perplexity', 'deepseek'].includes(view?.search?.provider) && view?.search?.key
        ? view.search.provider : 'builtin';
      const decision = adjudicate({
        mode: turn.mode,
        exec: { name, arguments: args },
        scope: view?.scope,
        workspace: toolContext.workspace,
        provider: SEARCH_SERVICE_NAMES[keyed],
        canAsk: canAskNow({ id: callId, name, prepared: { ok: true, args } }),
        skipAsk: view?.webWithoutAsking === true,
        webAllowed: webAllowed.has(chatId),
      });
      if (decision.action === 'deny') return decision;
      const shellBlock = workspaceShellPolicy({ name, args }, toolContext.workspace, { touchedPaths: modelTouched });
      return shellBlock ? { action: 'deny', reason: shellBlock.reason } : decision;
    },
    allowWeb: () => webAllowed.add(chatId),
    onEdit: ({ path: editedPath }) => {
      if (!editedPath) return;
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
  });

  return { gateFor, checkpointCall, autoRollback, hasRollback: () => Boolean(rollbackPromise), helpers };
}
