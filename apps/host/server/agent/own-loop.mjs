/**
 * Nostroma's own agent loop: the Phase 1 runtime behind the agent bridge facade.
 *
 * It owns the own session records, the model client, the turn state and the frames the chat
 * already renders. It knows nothing about HTTP routes, NDJSON sockets or chat storage. Tool
 * rounds run the canonical file and shell tools; approvals and modes arrive in P1.6.
 */
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createOwnSessions } from './own-sessions.mjs';
import { listOwnRoutes, resolveOwnRoute, streamChat, OwnModelError } from './own-model.mjs';
import { startFrame, presentTool, toolVerb, parseArguments } from './events.mjs';
import { createOwnTools } from './own-tools.mjs';
import { createFileTools } from './own-tools-fs.mjs';
import { createShellTools } from './own-tools-shell.mjs';
import { isLookOnly, SHELL_TOOLS } from './gate-policy.mjs';
import { modeOf } from './profile.mjs';

/** Tool rounds in one turn, followed by one final no-tools call. */
export const MAX_TOOL_ROUNDS = 64;
/** At most this many look-only calls run at the same time. */
export const TOOL_PARALLEL_LIMIT = 4;
/** Added before the final no-tools call when the tool-round limit is reached. */
export const TOOL_LIMIT_NOTE = 'You have reached the tool limit for this turn. Do not call any more tools. Answer with what you know now, and say plainly what is still unfinished.';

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

const CARD_RESULT_LIMIT = 4000;
const clipText = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};
const parseObject = text => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
};

/** Text for one tool card: a tool error's own sentence, or a command's output, else the JSON result. */
function toolCardText(raw) {
  const parsed = parseObject(raw);
  const failed = parsed?.ok === false;
  const text = failed
    ? (typeof parsed?.error?.message === 'string' && parsed.error.message ? parsed.error.message : raw)
    : (typeof parsed?.output === 'string' && parsed.output.length ? parsed.output : raw);
  return { failed, text: clipText(text, CARD_RESULT_LIMIT) };
}

function addUsage(turn, usage) {
  if (!usage || typeof usage !== 'object') return;
  const prompt = Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : null;
  const completion = Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : null;
  const total = Number.isFinite(usage.total_tokens) ? usage.total_tokens : (prompt != null && completion != null ? prompt + completion : null);
  if (prompt == null && completion == null && total == null) return;
  turn.usageSeen = true;
  if (prompt != null) turn.tokensIn = (turn.tokensIn ?? 0) + prompt;
  if (completion != null) turn.tokensOut = (turn.tokensOut ?? 0) + completion;
  if (total != null) turn.contextTokens = total;
  else if (prompt != null || completion != null) turn.contextTokens = (prompt ?? 0) + (completion ?? 0);
}

async function runPool(items, limit, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      await worker(items[index]);
    }
  });
  await Promise.all(runners);
}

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
  tools = () => undefined,
  toolDefinitions = null,
  platform = process.platform,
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

  const definitions = typeof toolDefinitions === 'function'
    ? toolDefinitions()
    : toolDefinitions ?? [...createFileTools({ platform }), ...createShellTools({ platform })];
  const registry = createOwnTools({ definitions, tools });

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

  function doneFrame(turn, target, { cancelled = false, finishReason = 'stop', durationMs = 0 } = {}) {
    const promptTokens = turn.usageSeen ? turn.tokensIn : null;
    const completionTokens = turn.usageSeen ? turn.tokensOut : null;
    const total = turn.usageSeen ? turn.contextTokens : null;
    const elapsed = Math.max(0, durationMs);
    const genMs = Math.max(1, elapsed - (turn.ttftMs ?? 0));
    const tps = completionTokens != null && elapsed > 0 ? Number((completionTokens / (genMs / 1000)).toFixed(1)) : null;
    return {
      type: 'done',
      finishReason: cancelled ? 'aborted' : finishReason === 'length' ? 'length' : 'stop',
      ...(cancelled ? { cancelled: true } : {}),
      tokensIn: promptTokens,
      tokensOut: completionTokens,
      usageSource: turn.usageSeen ? 'reported' : 'unavailable',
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
      ended: deferred(), ttftMs: 0, usageSeen: false, tokensIn: null, tokensOut: null, contextTokens: null,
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

      const stopNow = () => turn.stopping || turn.controller.signal.aborted;
      const finishCancelled = () => {
        emit(doneFrame(turn, target, { cancelled: true, durationMs: now() - startedAt }));
        return { cancelled: true };
      };

      if (stopNow()) return finishCancelled();

      emit(startFrame({
        model: target.name, contextMax: target.contextMax, mode: turn.mode,
        sessionId: turn.sessionId, requestId, remoteModel: target.kind === 'api',
      }));

      const workspace = workspacePath ?? record.cwd ?? null;
      const messages = [
        { role: 'system', content: systemPrompt(workspace) },
        ...cleanHistory(history),
        { role: 'user', content: String(message ?? '') },
      ];
      const toolContext = { workspace, sessionId: record.sessionId, chatId, signal: turn.controller.signal, mode: turn.mode };

      const showRunning = call => {
        const previewArgs = parseArguments(call.argsText);
        call.card = { ...presentTool({ callId: call.id, name: call.name, args: previewArgs }), state: 'running' };
        call.cardStartedAt = now();
        emit({ type: 'agent-tool', tool: call.card });
      };
      const showFinished = call => {
        const { failed, text } = toolCardText(call.result);
        const state = failed ? 'error' : 'done';
        const card = {
          ...call.card, state, verb: toolVerb(call.name, state), result: text,
          durationMs: Math.max(0, now() - call.cardStartedAt),
        };
        emit({ type: 'agent-tool', tool: card });
      };

      let toolRounds = 0;
      let finalReason = 'stop';
      for (;;) {
        if (stopNow()) return finishCancelled();
        const allowTools = toolRounds < MAX_TOOL_ROUNDS;
        if (!allowTools) messages.push({ role: 'user', content: TOOL_LIMIT_NOTE });
        const schemas = allowTools ? registry.openAiSchemas(toolContext) : [];
        let callUsage = null;
        const streamed = await stream({
          target,
          messages,
          ...(schemas.length ? { tools: schemas } : {}),
          signal: turn.controller.signal,
          onDelta: text => {
            if (!text) return;
            if (!turn.ttftMs) turn.ttftMs = now() - startedAt;
            emit({ type: 'delta', text });
          },
          onReasoning: text => { if (text) emit({ type: 'reasoning', text }); },
          onUsage: usage => { callUsage = usage; },
        });
        addUsage(turn, streamed?.usage ?? callUsage);

        if (stopNow()) return finishCancelled();

        const rawCalls = Array.isArray(streamed?.toolCalls) ? streamed.toolCalls : [];
        const incomplete = Number(streamed?.incompleteToolCalls) || 0;
        if (!allowTools && (rawCalls.length || incomplete)) {
          const text = 'The assistant kept calling tools after the turn limit, so the turn was stopped.';
          emit({ type: 'error', message: text, code: 'tool-limit' });
          return { error: text };
        }
        if (incomplete > 0 || (streamed?.finishReason === 'length' && rawCalls.length)) {
          const text = 'The assistant’s tool call was cut off before it finished. Send the message again or ask for a smaller change.';
          emit({ type: 'error', message: text, code: 'tool-call-incomplete' });
          return { error: text };
        }

        if (!rawCalls.length) {
          finalReason = streamed?.finishReason === 'length' ? 'length' : 'stop';
          break;
        }

        const calls = rawCalls.map((raw, index) => {
          const name = typeof raw?.name === 'string' ? raw.name : '';
          const argsText = typeof raw?.arguments === 'string'
            ? raw.arguments
            : JSON.stringify(raw?.arguments && typeof raw.arguments === 'object' ? raw.arguments : {});
          const id = typeof raw?.id === 'string' && raw.id ? raw.id : `call_${toolRounds}_${index}_${randomUUID().slice(0, 8)}`;
          const prepared = name ? registry.prepare(name, argsText, toolContext) : { ok: false };
          return {
            id, name, argsText,
            key: prepared.ok ? prepared.key : null,
            lookOnly: prepared.ok && !SHELL_TOOLS.has(name) && isLookOnly({ name, arguments: prepared.args }),
            card: null, cardStartedAt: 0, result: null,
          };
        });

        const executions = new Map();
        const parallel = calls.every(call => call.lookOnly);
        if (parallel) {
          for (const call of calls) showRunning(call);
          if (stopNow()) return finishCancelled();
          const unique = [];
          const seen = new Set();
          for (const call of calls) {
            if (!seen.has(call.key)) { seen.add(call.key); unique.push(call); }
          }
          await runPool(unique, TOOL_PARALLEL_LIMIT, async call => {
            executions.set(call.key, await registry.runTool(call.name, call.argsText, toolContext));
          });
          for (const call of calls) {
            call.result = executions.get(call.key);
            showFinished(call);
          }
        } else {
          for (const call of calls) {
            if (stopNow()) return finishCancelled();
            showRunning(call);
            if (call.key && executions.has(call.key)) call.result = executions.get(call.key);
            else {
              const result = await registry.runTool(call.name, call.argsText, toolContext);
              if (call.key) executions.set(call.key, result);
              call.result = result;
            }
            showFinished(call);
          }
        }
        if (stopNow()) return finishCancelled();

        messages.push(
          {
            role: 'assistant',
            content: typeof streamed?.content === 'string' ? streamed.content : '',
            tool_calls: calls.map(call => ({
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: call.argsText },
            })),
          },
          ...calls.map(call => ({ role: 'tool', tool_call_id: call.id, content: call.result })),
        );
        toolRounds += 1;
      }

      const frame = doneFrame(turn, target, { finishReason: finalReason, durationMs: now() - startedAt });
      emit(frame);
      return { tokensOut: frame.tokensOut, durationMs: frame.durationMs, ...(finalReason === 'length' ? { finishReason: finalReason } : {}) };
    } catch (e) {
      if (turn.stopping || turn.controller.signal.aborted || e?.name === 'AbortError') {
        const frame = doneFrame(turn, target, { cancelled: true, durationMs: now() - startedAt });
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
