/**
 * Nostroma's own agent loop: the Phase 1 runtime behind the agent bridge facade.
 *
 * It owns the own session records, the model client, the turn state and the frames the chat
 * already renders. It knows nothing about HTTP routes, NDJSON sockets or chat storage. The first
 * slice is a text turn; tool rounds and approvals arrive in P1.5 and P1.6.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createOwnSessions } from './own-sessions.mjs';
import { listOwnRoutes, resolveOwnRoute, streamChat, OwnModelError } from './own-model.mjs';
import { startFrame } from './events.mjs';
import { modeOf } from './profile.mjs';

/** A failure the person can read, with a stable code for the caller. */
export class OwnAgentError extends Error {
  constructor(message, code = 'own-unavailable', details = null) {
    super(message);
    this.name = 'AgentUnavailable';
    this.code = code;
    this.details = details;
  }
}

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

const OS = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';
const SHELL = process.platform === 'win32' ? 'PowerShell' : 'bash';

/** The stable Phase 1 system prompt; project instructions arrive in P2.1. */
export function systemPrompt(cwd) {
  return [
    `You are Nostroma, a coding assistant inside the Nostroma app. You are working in the folder ${cwd || '(no folder selected)'} on ${OS} with ${SHELL}.`,
    'Use the available tools to inspect or change files. Never claim to have read, changed or run anything unless a tool result says so.',
    "Reply in the user's language, clearly and briefly.",
  ].join(' ');
}

/** Clean host history: user and assistant text only, bounded. */
export function cleanHistory(history) {
  return (Array.isArray(history) ? history : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map(m => ({ role: m.role, content: m.content.length > 8000 ? `${m.content.slice(0, 7999)}…` : m.content }));
}

export function createOwnRuntime({
  dataDir,
  localInstances = () => [],
  connections = () => [],
  defaultLocalId = () => null,
  log = () => {},
  onTurn = () => {},
  stream = streamChat,
  sessions = null,
  now = Date.now,
} = {}) {
  const ownDir = join(dataDir, 'agent', 'own');
  const store = sessions ?? createOwnSessions(ownDir);
  const turns = new Map(); // chatId -> live turn
  let closed = false;

  const routeOptions = () => ({
    localInstances: localInstances() ?? [],
    connections: connections() ?? [],
    defaultLocalId: defaultLocalId() ?? null,
  });

  function status() {
    const routes = listOwnRoutes(routeOptions());
    return {
      state: routes.length ? 'ready' : 'idle',
      reason: null,
      detail: null,
      routes,
      skippedServers: [],
      activeTurns: turns.size,
      pendingApprovals: 0,
    };
  }

  function doneFrame(turn, target, { usage = null, cancelled = false, finishReason = 'stop', durationMs = 0 } = {}) {
    const promptTokens = Number.isFinite(usage?.prompt_tokens) ? usage.prompt_tokens : null;
    const completionTokens = Number.isFinite(usage?.completion_tokens) ? usage.completion_tokens : null;
    const total = Number.isFinite(usage?.total_tokens) ? usage.total_tokens : (promptTokens != null && completionTokens != null ? promptTokens + completionTokens : null);
    const elapsed = Math.max(0, durationMs);
    const genMs = Math.max(1, elapsed - (turn.ttftMs ?? 0));
    const tps = completionTokens != null && elapsed > 0 ? Number((completionTokens / (genMs / 1000)).toFixed(1)) : null;
    return {
      type: 'done',
      finishReason: cancelled ? 'aborted' : finishReason === 'length' ? 'length' : 'stop',
      ...(cancelled ? { cancelled: true } : {}),
      tokensIn: promptTokens,
      tokensOut: completionTokens,
      usageSource: usage ? 'reported' : 'unavailable',
      durationMs: elapsed,
      model: target?.name ?? '',
      contextMax: target?.contextMax ?? 0,
      contextTokens: total,
      tps,
      ttftMs: turn.ttftMs ?? 0,
    };
  }

  async function runTurn(options) {
    if (closed) throw new OwnAgentError('The host is shutting down.', 'closed');
    const {
      chatId, message, workspacePath = null, choice = null, mode = null, history = [],
      onFrame, requestId = `req-${randomUUID()}`, signal,
    } = options ?? {};
    if (!chatId) throw new OwnAgentError('The chat is missing.', 'bad-request');
    if (turns.has(chatId)) throw new OwnAgentError('This chat is still working. Stop it or wait for it to finish.', 'turn-active');

    const sendRef = {
      detached: false,
      send: frame => { try { onFrame?.(frame); } catch { sendRef.detached = true; } },
    };
    if (signal?.aborted) sendRef.detached = true;
    signal?.addEventListener('abort', () => { sendRef.detached = true; }, { once: true });
    const emit = frame => { if (!sendRef.detached) sendRef.send(frame); };
    const startedAt = now();

    let record;
    try {
      record = store.ensure(chatId, workspacePath ?? null);
    } catch (e) {
      const text = 'Nostroma could not save this chat’s agent session. Check free space in the app’s data folder and try again.';
      log(`own · session record failed: ${e?.message ?? e}`);
      emit({ type: 'error', message: text, code: 'own-session-write' });
      return { error: text };
    }

    const turn = {
      chatId, sessionId: record.sessionId, requestId, startedAt, mode: modeOf(mode),
      stopping: false, finished: false, controller: new AbortController(),
      ended: deferred(), ttftMs: 0, usage: null,
    };
    turns.set(chatId, turn);
    onTurn(chatId, 'running', startedAt);
    emit({ type: 'queued', requestId });

    let target = null;
    try {
      try {
        target = resolveOwnRoute(choice, routeOptions());
      } catch (e) {
        const text = e instanceof OwnModelError ? e.message : 'The model could not be selected. Pick a model and try again.';
        emit({ type: 'error', message: text, code: e?.code ?? 'model-unavailable' });
        return { error: text };
      }

      if (turn.stopping || turn.controller.signal.aborted) {
        emit(doneFrame(turn, target, { cancelled: true, durationMs: now() - startedAt }));
        return { cancelled: true };
      }

      emit(startFrame({
        model: target.name, contextMax: target.contextMax, mode: turn.mode,
        sessionId: turn.sessionId, requestId, remoteModel: target.kind === 'api',
      }));

      const messages = [
        { role: 'system', content: systemPrompt(workspacePath ?? record.cwd ?? null) },
        ...cleanHistory(history),
        { role: 'user', content: String(message ?? '') },
      ];
      const streamed = await stream({
        target,
        messages,
        signal: turn.controller.signal,
        onDelta: text => {
          if (!text) return;
          if (!turn.ttftMs) turn.ttftMs = now() - startedAt;
          emit({ type: 'delta', text });
        },
        onReasoning: text => { if (text) emit({ type: 'reasoning', text }); },
        onUsage: usage => { turn.usage = usage; },
      });
      turn.usage = streamed?.usage ?? turn.usage ?? null;

      if (turn.stopping || turn.controller.signal.aborted) {
        emit(doneFrame(turn, target, { usage: turn.usage, cancelled: true, durationMs: now() - startedAt }));
        return { cancelled: true };
      }

      const finishReason = streamed?.finishReason === 'length' ? 'length' : 'stop';
      const frame = doneFrame(turn, target, { usage: turn.usage, finishReason, durationMs: now() - startedAt });
      emit(frame);
      return { tokensOut: frame.tokensOut, durationMs: frame.durationMs, ...(finishReason === 'length' ? { finishReason } : {}) };
    } catch (e) {
      if (turn.stopping || turn.controller.signal.aborted || e?.name === 'AbortError') {
        const frame = doneFrame(turn, target, { usage: turn.usage, cancelled: true, durationMs: now() - startedAt });
        emit(frame);
        return { cancelled: true };
      }
      const text = e instanceof OwnModelError ? e.message : 'The coding assistant could not finish this message. Try again.';
      emit({
        type: 'error', message: text, code: e?.code ?? 'own-error',
        ...(typeof e?.details === 'string' && e.details ? { details: e.details } : {}),
      });
      return { error: text };
    } finally {
      turn.finished = true;
      if (turns.get(chatId) === turn) turns.delete(chatId);
      onTurn(chatId, 'ended');
      turn.ended.resolve({ reason: { kind: turn.stopping ? 'aborted' : 'completed' } });
    }
  }

  async function stop(chatId, { waitMs = 20_000 } = {}) {
    const turn = turns.get(chatId);
    if (!turn) return { stopped: false, reason: 'no active turn' };
    const t0 = now();
    turn.stopping = true;
    turn.controller.abort();
    let timer;
    const outcome = await Promise.race([
      turn.ended.promise,
      new Promise(resolve => { timer = setTimeout(() => resolve(null), waitMs); timer.unref?.(); }),
    ]);
    clearTimeout(timer);
    if (!outcome) return { stopped: false, pending: true, reason: 'the turn is still stopping' };
    return { stopped: true, ended: 'aborted', ms: now() - t0 };
  }

  function turnOf(chatId) {
    const turn = turns.get(chatId);
    if (!turn || turn.finished) return null;
    return {
      chatId, sessionId: turn.sessionId, requestId: turn.requestId,
      startedAt: turn.startedAt ?? null, mode: turn.mode, stopping: !!turn.stopping, pending: [],
    };
  }

  const runningTurns = () => [...turns.keys()].map(turnOf).filter(Boolean);
  const pendingFor = () => [];
  const pendingAll = () => [];
  async function approve() { throw new OwnAgentError('That question is no longer waiting for an answer.', 'approval-gone'); }

  function forget(chatId) {
    if (turns.has(chatId)) return false;
    return store.forget(chatId);
  }

  async function close() {
    closed = true;
    const live = [...turns.values()];
    for (const turn of live) { turn.stopping = true; turn.controller.abort(); }
    await Promise.allSettled(live.map(turn => turn.ended.promise));
  }

  return {
    status,
    runTurn,
    stop,
    approve,
    pendingFor,
    pendingAll,
    turnOf,
    runningTurns,
    isRunning: chatId => turns.has(chatId),
    sessionOf: chatId => store.get(chatId)?.sessionId ?? null,
    workingFolder: chatId => store.get(chatId)?.cwd ?? null,
    forget,
    close,
    sessions: store,
  };
}
