/**
 * Helper agents and helper model choice for Nostroma's own agent loop.
 *
 * A helper is a child run inside the same turn: it uses the chat's workspace and tool
 * registry, the same gate (Manual asks, Plan refuses, Bypass runs), and shares the turn's
 * approval map through a `<childId>:<callId>` key. Its life is shown as an `agent` row via
 * ChildProjector; only an approval becomes an `agent-tool` card, with the child's name.
 *
 * Model choice reuses model-routes.mjs: the helper can inherit the chat model, pick an
 * exact model by name or id (or "local"), or get a plain "Did you mean ...?" answer when
 * the request is close but not exact. Nothing starts unless the model is exact.
 */
import { randomUUID } from 'node:crypto';
import { ChildProjector } from './children.mjs';
import { friendlyFailure } from './events.mjs';
import { PLAN_REFUSAL } from './gate-policy.mjs';
import { modelProblem, resolveModel, routeList } from './model-routes.mjs';
import { listOwnRoutes, resolveOwnRoute } from './own-model.mjs';
import { providerFor } from './own-providers.mjs';
import { repairToolArguments } from './own-local.mjs';
import { LoopGuard } from './own-guardrails.mjs';
import { compactOwnMessages, estimateOwnTokens } from './own-compaction.mjs';
import { fitThreshold, measureOwnUsage } from './own-fit.mjs';
import { classifyModelError, retryDelayMs, MAX_MODEL_RETRIES } from './own-errors.mjs';
import { costUsdFor } from './own-observability.mjs';
import { countTokens } from './context-fit.mjs';
import { SUBAGENT_GUIDANCE } from './plugins/nostroma-models.mjs';

/** At least 4 helpers per chat; more only when the local engine has more request slots. */
import { commitHelperWorktree, createHelperWorktree, isGitRepo } from './own-worktrees.mjs';
export const HELPER_MIN_LOCAL = 4;
/** Helpers when no local instance is configured (API models only). */
export const HELPER_API_LIMIT = 8;
/** Tool rounds one helper may use before it is stopped with a plain failure. */
export const HELPER_MAX_ROUNDS = 64;

const MODEL_WORDS = 'The model to use for the helper: its name as the person knows it ("DeepSeek V3.2"), its id ("deepseek/deepseek-v3.2") or "local" for the model running on this computer. Omit it to use this chat\'s model.';
const PROVIDER_WORDS = 'Optional: the connection the model belongs to ("OpenRouter"). Usually the model alone is enough.';
const LIST_MODELS_DESCRIPTION = 'List the models a helper agent can be started on, by the names the person knows. Call it with no arguments, then give `model` (a name or id from the list, or "local") to the subagent tool.';
const SUBAGENT_DESCRIPTION = 'Start a helper agent on a task in the background. The helper works in this chat’s folder and reports back when it finishes.';
const HELPER_BLOCKED_TOOLS = new Set(['subagent', 'subagent_fork', 'send_message', 'interrupt_agent', 'list_agents']);
const TOOL_NAME = 'subagent';

/** The models a helper can use, in the `model-routes.mjs` shape plus the target to resolve it. */
export function helperRoutes(options = {}) {
  return listOwnRoutes(options).map(route => ({
    provider: route.route,
    model: route.modelId,
    name: route.name,
    connection: route.kind === 'local' ? 'this computer' : (route.connectionName || route.connectionId || 'API'),
    local: route.kind === 'local',
    target: route.kind === 'local'
      ? { instanceId: route.instanceId }
      : { connectionId: route.connectionId, modelId: route.modelId },
  }));
}

/** Maximum helper runs in one chat turn: max(4, largest local slot count), or 8 with no local instance. */
export function helperLimit(routeOptions = {}) {
  const instances = Array.isArray(routeOptions?.localInstances) ? routeOptions.localInstances : [];
  let slots = 0;
  for (const instance of instances) {
    const n = Number(instance?.slots);
    slots = Math.max(slots, Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1);
  }
  return slots > 0 ? Math.max(slots, HELPER_MIN_LOCAL) : HELPER_API_LIMIT;
}

/** The subagent and list_subagent_models tools, grouped under Settings -> Tools -> helpers. */
export function createHelperTools({ routes = () => [], spawn = async () => 'A helper could not start.' } = {}) {
  const subagent = {
    name: TOOL_NAME,
    group: 'helpers',
    description: `${SUBAGENT_DESCRIPTION}${SUBAGENT_GUIDANCE}`,
    parameters: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'A short description of the task, shown as the helper’s name.' },
        prompt: { type: 'string', description: 'What the helper should do. It starts with no conversation history; give it the task and the details it needs.' },
        model: { type: 'string', description: MODEL_WORDS },
        provider: { type: 'string', description: PROVIDER_WORDS },
      },
      required: ['description', 'prompt'],
    },
    execute: async (args, context) => await spawn(args, context),
  };

  const list = {
    name: 'list_subagent_models',
    group: 'helpers',
    description: LIST_MODELS_DESCRIPTION,
    parameters: { type: 'object', properties: {} },
    execute: async () => {
      const listRoutes = routes();
      return listRoutes.length
        ? `Models a helper can use:\n${routeList(listRoutes)}\nStart one with the subagent tool: model = its name or id.`
        : 'No other model is set up. A helper agent uses this chat\'s own model.';
    },
  };

  return [subagent, list];
}

/**
 * One turn's helper coordinator. It starts children, shows their rows and approval cards,
 * wakes the parent with their reports, and stops every child on Stop.
 */
export function createOwnHelpers({
  chatId,
  turn,
  parentTarget,
  routeOptions = () => ({}),
  registry,
  stream,
  emit,
  askApproval,
  gateFor,
  hooks = null,
  checkpoint = null, worktrees = null,
  allowWeb = () => {},
  onEdit = null,
  canAskNow = () => true,
  redactText = value => String(value ?? ''),
  redactCard = card => card,
  systemPrompt = '',
  toolContext = {},
  now = () => Date.now(),
  log = () => {},
  traces = null,
  sessionId = null,
  requestId = null,
  prices = null,
  sleep = null,
  summaryTimeoutMs = 30_000,
}) {
  const children = new Map(); // childId -> child
  const wait = async ms => {
    if (typeof sleep === 'function') return sleep(ms);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  };
  const recordTrace = (child, data) => {
    if (!sessionId || typeof traces?.record !== 'function') return;
    try {
      traces.record(sessionId, {
        helper: true, helperId: child.id, agentName: child.name, chatId, requestId, ...data,
      });
    } catch { /* trace writes never break a helper */ }
  };
  const reports = [];
  let waiters = [];
  let disposed = false;

  const wake = () => {
    const list = waiters;
    waiters = [];
    for (const resolve of list) {
      try { resolve(); } catch { /* page gone */ }
    }
  };
  const onParentAbort = () => {
    for (const child of children.values()) {
      if (!child.done) child.controller.abort();
    }
  };
  const parentSignal = turn?.controller?.signal;
  if (parentSignal) {
    if (parentSignal.aborted) onParentAbort();
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  const safeEmit = frame => {
    try { emit(frame); } catch (e) { log(`own helper · frame failed: ${redactText(e?.message ?? e)}`); }
  };

  const emitRow = child => {
    safeEmit({ type: 'agent', agent: child.projector.agent() });
  };

  const feed = (child, item) => {
    const result = child.projector.consume(item);
    for (const frame of result.frames ?? []) {
      if (frame?.type === 'agent-tool' && frame.tool) safeEmit({ ...frame, tool: redactCard(frame.tool) });
      else safeEmit(frame);
    }
    if (result.row) emitRow(child);
    return result;
  };

  const event = (type, data) => ({ type: 'event', event: { seq: 1, time: now(), type, data } });

  const feedUsage = (child, usage) => {
    const input = Number(usage?.prompt_tokens ?? usage?.input_tokens ?? usage?.inputTokens ?? 0) || 0;
    const output = Number(usage?.completion_tokens ?? usage?.output_tokens ?? usage?.outputTokens ?? 0) || 0;
    if (!input && !output) return;
    feed(child, {
      type: 'assistant-stream',
      frame: { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: input, outputTokens: output } } },
    });
  };

  const feedResult = (child, callId, raw, isError) => {
    feed(child, event('tool/result', {
      message: {
        toolCallId: callId,
        isError: !!isError,
        content: [{ type: 'text', text: String(raw ?? '') }],
      },
    }));
  };

  const queueReport = (child, text) => {
    if (!text || disposed || turn?.stopping || turn?.controller?.signal?.aborted || child.controller.signal.aborted) return;
    reports.push(text);
    wake();
  };

  const finishHelper = (child, { kind = 'completed', error = null, closing = '' } = {}) => {
    if (child.done) return;
    const totals = child.totals ?? { tokensIn: 0, tokensOut: 0, costUsd: 0, costKnown: true, retries: 0 };
    recordTrace(child, {
      kind: 'turn', status: kind, durationMs: Math.max(0, now() - (child.startedAt ?? now())),
      tokensIn: totals.tokensIn, tokensOut: totals.tokensOut, retries: totals.retries,
      costUsd: totals.costKnown ? Number((Number(totals.costUsd) || 0).toFixed(6)) : null,
      ...(kind === 'failed' ? { errorCode: error?.code ?? 'helper_error', error: String(error?.message ?? error ?? '') } : {}),
    });
    const reason = kind === 'aborted'
      ? { kind: 'aborted' }
      : kind === 'failed'
        ? { kind: 'error', error: { message: error?.message ?? String(error ?? 'The helper failed.') } }
        : { kind: 'completed' };
    feed(child, event('turn/end', { reason }));
    child.done = true;
    // With helper commits on, the host commits a completed helper's work on its own branch. The model never
    // runs git commit itself, and a failed commit keeps the report and leaves the files uncommitted.
    if (kind === 'completed' && child.worktree && worktrees && typeof worktrees.commitEnabled === 'function' && worktrees.commitEnabled()) {
      try {
        const made = commitHelperWorktree({
          dataDir: worktrees.dataDir, chatId, helperId: child.id, message: `Helper: ${child.description ?? child.name}`,
        });
        if (!made.ok) log(`own helper "${child.name}" · commit failed: ${redactText(made.reason ?? 'git failed')}`);
      } catch (error) {
        log(`own helper "${child.name}" · commit failed: ${redactText(error?.message ?? error)}`);
      }
    }
    if (kind === 'completed') {
      queueReport(child, `Background subagent "${child.name}" completed.\nResult:\n${closing || 'Finished.'}`);
    } else if (kind === 'failed') {
      queueReport(child, `Background subagent "${child.name}" failed.\n${friendlyFailure(reason.error)}`);
    }
    wake();
  };

  const resultFailed = raw => {
    try {
      const parsed = JSON.parse(String(raw ?? ''));
      return parsed && typeof parsed === 'object' && parsed.ok === false;
    } catch { return false; }
  };

  const failResult = (message, code = 'tool-denied') => JSON.stringify({ ok: false, error: { code, message } });

  const exitCodeOf = raw => {
    try {
      const parsed = JSON.parse(String(raw ?? ''));
      return Number.isInteger(parsed?.exitCode) ? parsed.exitCode : null;
    } catch { return null; }
  };

  async function runHelper(child, { target, prompt }) {
    const signal = child.controller.signal;
    const provider = providerFor(target);
    const helperContext = { ...toolContext, signal, helper: true, helperId: child.id, ...(child.worktree ? { workspace: child.worktree.path } : {}) };
    const messages = [
      { role: 'system', content: `${systemPrompt}${systemPrompt ? '\n\n' : ''}You are a helper agent working on one task for this chat. Do the task with the available tools and reply with the result.${child.worktree ? ` Your own copy of the project is at ${child.worktree.path}. Read and change files only inside that folder, never in another folder.` : ''}` },
      { role: 'user', content: prompt },
    ];
    const guard = new LoopGuard();
    const summaryState = { failures: 0, pauseUntil: 0 };
    let closing = '';
    let rounds = 0;
    let contextTokens = 0;

    const traceTool = (call, state, startedAt, raw = null) => {
      const exitCode = exitCodeOf(raw);
      recordTrace(child, {
        kind: 'tool', round: rounds, callId: call.id, name: call.name, state,
        durationMs: Math.max(0, now() - startedAt),
        ...(exitCode == null ? {} : { exitCode }),
      });
    };

    try {
      feed(child, event('step/start', { turn: 1, step: 1 }));
      for (;;) {
        if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
        if (rounds >= HELPER_MAX_ROUNDS) {
          return finishHelper(child, { kind: 'failed', error: new Error('The helper used too many steps and was stopped.') });
        }
        rounds += 1;

        // Compact earlier helper turns when the window fills, using the same rule and summary path
        // as the main loop; the newest tool-call/result pair stays whole.
        if (Number(target?.contextMax) > 0 && messages.length > 2) {
          const pressure = Math.max(contextTokens, estimateOwnTokens(messages));
          if (pressure >= fitThreshold(target.contextMax)) {
            const compacted = await compactOwnMessages({
              messages, target, window: target.contextMax, stream, signal,
              summaryTimeoutMs, summaryState,
              ...(provider.countsTokens ? {
                count: ({ text }) => countTokens({ baseUrl: target.baseUrl, key: target.apiKey ?? '', model: target.modelId ?? '', text }),
              } : {}),
            }).catch(() => null);
            if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
            if (compacted?.changed) {
              messages.splice(0, messages.length, ...compacted.messages);
              contextTokens = estimateOwnTokens(messages);
            }
          }
        }

        const schemas = registry.openAiSchemas(helperContext).filter(schema => !HELPER_BLOCKED_TOOLS.has(schema?.function?.name));
        const roundStartedAt = now();
        let streamed = null;
        let retriesThisCall = 0;
        let callUsage = null;
        let usageCallbackSeen = false;
        let textSeen = false;
        for (;;) {
          callUsage = null;
          usageCallbackSeen = false;
          textSeen = false;
          try {
            streamed = await stream({
              target,
              messages,
              ...(schemas.length ? { tools: schemas } : {}),
              signal,
              thinking: null,
              onDelta: text => {
                if (!text) return;
                textSeen = true;
                feed(child, { type: 'assistant-stream', frame: { type: 'chunk', chunk: { type: 'text-delta', text } } });
              },
              onReasoning: () => {},
              onUsage: usage => {
                if (!usage) return;
                usageCallbackSeen = true;
                callUsage = usage;
                const measuredNow = measureOwnUsage(usage);
                if (measuredNow?.context) contextTokens = measuredNow.context;
                feedUsage(child, usage);
              },
              onToolCallDelta: () => {},
            });
            break;
          } catch (error) {
            if (signal.aborted || turn?.controller?.signal?.aborted || error?.name === 'AbortError') {
              return finishHelper(child, { kind: 'aborted' });
            }
            const failure = classifyModelError(error);
            if (!failure.retryable || textSeen || retriesThisCall >= MAX_MODEL_RETRIES) {
              recordTrace(child, {
                kind: 'model', round: rounds, model: target?.name ?? target?.modelId ?? '', local: provider.local,
                latencyMs: Math.max(0, now() - roundStartedAt), tokensIn: null, tokensOut: null,
                retries: retriesThisCall, costUsd: null, ok: false,
                errorCode: failure.code ?? error?.code ?? null,
                status: Number.isInteger(error?.status) ? error.status : null,
              });
              return finishHelper(child, { kind: 'failed', error });
            }
            retriesThisCall += 1;
            child.totals.retries += 1;
            const delay = retryDelayMs(retriesThisCall, failure);
            recordTrace(child, {
              kind: 'retry', round: rounds, attempt: retriesThisCall, delayMs: delay,
              code: failure.code ?? error?.code ?? null,
              status: Number.isInteger(error?.status) ? error.status : null,
              message: redactText(failure.message ?? String(error?.message ?? error)),
            });
            log(`own helper "${child.name}" · model request failed; retry ${retriesThisCall}/${MAX_MODEL_RETRIES} in ${delay} ms (${redactText(failure.details || failure.message)})`);
            await wait(delay);
            if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
          }
        }
        if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
        if (!usageCallbackSeen && streamed?.usage) {
          feedUsage(child, streamed.usage);
          const measuredNow = measureOwnUsage(streamed.usage);
          if (measuredNow?.context) contextTokens = measuredNow.context;
        }
        const measured = measureOwnUsage(streamed?.usage ?? callUsage);
        if (measured) {
          child.totals.tokensIn += measured.prompt ?? 0;
          child.totals.tokensOut += measured.completion ?? 0;
          if (measured.context) contextTokens = measured.context;
        }
        const callCost = costUsdFor({
          target, tokensIn: measured?.prompt ?? null, tokensOut: measured?.completion ?? null, prices,
        });
        if (callCost == null) {
          if (!provider.local && measured) child.totals.costKnown = false;
        } else child.totals.costUsd += callCost;
        recordTrace(child, {
          kind: 'model', round: rounds, model: target?.name ?? target?.modelId ?? '', local: provider.local,
          latencyMs: Math.max(0, now() - roundStartedAt), tokensIn: measured?.prompt ?? null,
          tokensOut: measured?.completion ?? null, retries: retriesThisCall, costUsd: callCost, ok: true,
          ...(measured?.cacheRead != null ? { cachedTokens: measured.cacheRead, cacheHitRate: measured.cacheHitRate } : {}),
        });

        if (typeof streamed?.content === 'string' && streamed.content) {
          closing = streamed.content;
          feed(child, event('assistant/message', { message: { content: [{ type: 'text', text: streamed.content }] } }));
        }
        const rawCalls = Array.isArray(streamed?.toolCalls) ? streamed.toolCalls : [];
        if (!rawCalls.length) {
          if (Number(streamed?.incompleteToolCalls) > 0) {
            return finishHelper(child, { kind: 'failed', error: new Error('The helper’s tool call was cut off before it finished.') });
          }
          return finishHelper(child, { kind: 'completed', closing });
        }
        if (Number(streamed?.incompleteToolCalls) > 0) {
          return finishHelper(child, { kind: 'failed', error: new Error('The helper’s tool call was cut off before it finished.') });
        }

        const calls = rawCalls.map((raw, index) => {
          const rawName = typeof raw?.name === 'string' ? raw.name : '';
          const name = provider.local ? rawName.trim().replace(/^functions\./, '') : rawName;
          const rawArgsText = typeof raw?.arguments === 'string'
            ? raw.arguments
            : JSON.stringify(raw?.arguments && typeof raw.arguments === 'object' ? raw.arguments : {});
          const repaired = name && provider.repairsToolArguments ? repairToolArguments(rawArgsText, { local: true }) : { ok: false };
          const argsText = repaired.ok ? repaired.text : rawArgsText;
          const id = typeof raw?.id === 'string' && raw.id ? raw.id : `hcall_${rounds}_${index}_${randomUUID().slice(0, 8)}`;
          const prepared = name ? registry.prepare(name, argsText, helperContext)
            : { ok: false, code: 'unknown_tool', message: 'The tool is not registered.' };
          return { id, name, argsText, prepared };
        });
        const before = guard.beforeRound(calls);
        if (before.action === 'stop') {
          return finishHelper(child, { kind: 'failed', error: new Error('The helper repeated the same tool calls too many times and was stopped.') });
        }
        const steered = before.action === 'steer' ? (before.results ?? new Map()) : new Map();
        messages.push({
          role: 'assistant',
          content: typeof streamed?.content === 'string' ? streamed.content : '',
          tool_calls: calls.map(call => ({
            id: call.id, type: 'function', function: { name: call.name, arguments: call.argsText },
          })),
        });

        for (const call of calls) {
          if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
          const callStartedAt = now();
          feed(child, event('tool/call', { callId: call.id, name: call.name, arguments: call.argsText }));
          if (steered.has(call.id)) {
            const raw = String(steered.get(call.id) ?? failResult('The helper repeated the same call. Take a different step.', 'repeat_call'));
            feedResult(child, call.id, raw, true);
            traceTool(call, 'denied', callStartedAt, raw);
            messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
            continue;
          }
          const prepared = call.prepared;
          if (!prepared.ok) {
            const raw = failResult(prepared.message ?? 'The arguments were not valid.', prepared.code ?? 'invalid_arguments');
            feedResult(child, call.id, raw, true);
            traceTool(call, 'error', callStartedAt, raw);
            messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
            continue;
          }

          const decision = gateFor({
            name: call.name,
            arguments: prepared.args,
            callId: call.id,
            canAsk: canAskNow({ id: call.id, name: call.name, prepared: { ok: true, args: prepared.args } }),
            workspace: helperContext.workspace,
          });

          if (decision.action === 'deny') {
            const reason = redactText(decision.reason);
            const code = decision.secret === true ? 'secret_blocked' : decision.reason === PLAN_REFUSAL ? 'plan-refused' : 'tool-denied';
            const raw = failResult(reason, code);
            feedResult(child, call.id, raw, true);
            traceTool(call, 'denied', callStartedAt, raw);
            messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
            continue;
          }

          let protectedApproved = false;
          if (decision.action === 'ask') {
            const approvalId = `appr_${randomUUID()}`;
            const safeReason = redactText(decision.reason);
            const approval = askApproval({
              chatId,
              callId: `${child.id}:${call.id}`,
              tool: call.name,
              reason: safeReason,
              turn,
            });
            feed(child, event('approval/asked', { id: approvalId, callId: call.id, reason: safeReason }));
            const outcome = await approval;
            if (signal.aborted || outcome === 'cancelled') {
              return finishHelper(child, { kind: 'aborted' });
            }
            if (outcome === 'allowed-once') {
              feed(child, event('approval/decided', { id: approvalId, outcome }));
              if (decision.protected === true) protectedApproved = true;
              if (decision.web === true || call.name === 'web_search' || call.name === 'web_fetch') {
                try { allowWeb(); } catch { /* already allowed */ }
              }
            } else {
              const refused = outcome === 'plan-refused';
              feed(child, event('approval/decided', { id: approvalId, outcome: refused ? 'rejected' : outcome }));
              const raw = failResult(refused ? PLAN_REFUSAL : 'The user denied this tool call. Nothing ran.', refused ? 'plan-refused' : 'approval-denied');
              feedResult(child, call.id, raw, true);
              traceTool(call, 'denied', callStartedAt, raw);
              messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
              continue;
            }
          }

          const hookArgs = prepared.args && typeof prepared.args === 'object' ? prepared.args : {};
          const hookCallId = `${child.id}:${call.id}`;
          if (hooks?.preToolUse) {
            let pre;
            try { pre = await hooks.preToolUse({ name: call.name, args: hookArgs, callId: hookCallId }); }
            catch (error) { pre = { allow: false, reason: `The hook failed: ${error?.message ?? error}` }; }
            if (!pre?.allow) {
              const raw = failResult(`A hook blocked this tool call: ${pre?.reason ?? 'no reason was given'}`, 'hook_blocked');
              feedResult(child, call.id, raw, true);
              traceTool(call, 'denied', callStartedAt, raw);
              messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
              continue;
            }
          }
          if (checkpoint) {
            let point;
            try { point = checkpoint({ name: call.name, args: hookArgs }, helperContext.workspace); }
            catch (error) { point = { ok: false, reason: error?.message ?? String(error) }; }
            if (point === false || (point && typeof point === 'object' && point.ok === false)) {
              const reason = point?.reason ?? 'No restore point could be made.';
              const raw = failResult(`The change was not made because a restore point could not be created: ${reason}`, 'checkpoint_failed');
              feedResult(child, call.id, raw, true);
              traceTool(call, 'denied', callStartedAt, raw);
              messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
              continue;
            }
          }
          let raw;
          try {
            raw = await registry.runTool(call.name, call.argsText, {
              ...helperContext, callId: hookCallId,
              ...(protectedApproved ? { protectedWriteApproved: true } : {}),
            });
          } catch (error) {
            raw = failResult(error?.message ?? 'The tool failed.', 'tool_error');
          }
          const toolRaw = raw;
          if (hooks?.postToolUse) {
            try { await hooks.postToolUse({ name: call.name, args: hookArgs, callId: hookCallId, result: toolRaw }); }
            catch { /* a post hook cannot undo the call */ }
          }
          if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
          const toolFailed = resultFailed(toolRaw);
          if (!toolFailed && onEdit && (call.name === 'write' || call.name === 'edit')) {
            try {
              const parsed = JSON.parse(String(toolRaw ?? ''));
              const editedPath = String(prepared.args?.file_path ?? prepared.args?.path ?? '');
              if (parsed?.ok === true && editedPath) onEdit({ name: call.name, path: editedPath, worktree: Boolean(child.worktree) });
            } catch { /* keep the tool result */ }
          }
          const exitCode = exitCodeOf(toolRaw);
          const outcome = guard.afterCall({
            id: call.id, name: call.name, prepared, argsText: call.argsText, result: toolRaw,
            ...(exitCode == null ? {} : { rawExitCode: exitCode }),
          });
          if (outcome?.override) raw = outcome.override;
          const failed = resultFailed(raw);
          feedResult(child, call.id, raw, failed);
          traceTool(call, failed ? 'error' : 'done', callStartedAt, raw);
          messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
        }
        guard.commitRound();
      }
    } catch (error) {
      if (signal.aborted || turn?.controller?.signal?.aborted || error?.name === 'AbortError') {
        return finishHelper(child, { kind: 'aborted' });
      }
      return finishHelper(child, { kind: 'failed', error });
    }
  }

  async function spawn(request = {}) {
    const args = request && typeof request === 'object' ? request : {};
    const routes = helperRoutes(routeOptions());
    const choice = { provider: args.provider, model: args.model };
    const problem = modelProblem(routes, choice);
    if (problem) return problem;
    const resolved = resolveModel(routes, choice);
    const desc = typeof args.description === 'string' && args.description.trim() ? args.description.trim() : 'Helper';
    const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
    if (!prompt) return 'A helper needs a prompt. Nothing was started.';

    const activeChildren = [...children.values()].filter(child => !child.done);
    // With helper worktrees on, each helper gets its own copy and branch: keep one helper at a time so a
    // parent that keeps starting helpers cannot pile up worktrees and run out of time before they report.
    const worktreesOn = Boolean(worktrees && typeof worktrees.enabled === 'function' && worktrees.enabled() && isGitRepo(toolContext.workspace));
    if (worktreesOn && activeChildren.length >= 1) {
      return 'A helper is already running in this chat, and helper worktrees are on: only one helper can run at a time. Nothing was started. End your turn without calling more tools and wait for its report before you start another helper.';
    }
    const active = activeChildren.length;
    const limit = helperLimit(routeOptions());
    if (active >= limit) {
      return `No more helpers can start: ${limit} helpers are already running in this chat. Nothing was started. Wait for one to finish, or ask the person to continue.`;
    }

    let target = parentTarget;
    if (resolved.status === 'exact') {
      try {
        target = resolveOwnRoute(resolved.route.target, routeOptions());
      } catch (error) {
        return error?.message ? String(error.message) : 'That helper model is no longer available. Nothing was started.';
      }
    }
    if (!target) return 'No model is ready to start a helper. Nothing was started.';

    const id = randomUUID();
    let worktree = null;
    if (worktrees && typeof worktrees.enabled === 'function' && worktrees.enabled() && isGitRepo(toolContext.workspace)) {
      const made = createHelperWorktree({ dataDir: worktrees.dataDir, chatId, helperId: id, name: desc, workspace: toolContext.workspace });
      if (!made.ok) return `The helper was not started: ${made.reason}`;
      worktree = made.worktree;
    }
    const projector = new ChildProjector({ id, name: desc, task: prompt, now });
    if (worktree && typeof worktree.branch === 'string') projector.branch = worktree.branch;
    const child = {
      id, name: projector.name, description: desc, task: prompt, projector,
      controller: new AbortController(), done: false, runner: null, worktree,
      startedAt: now(), totals: { tokensIn: 0, tokensOut: 0, costUsd: 0, costKnown: true, retries: 0 },
    };
    children.set(id, child);
    emitRow(child);
    child.runner = runHelper(child, { target, prompt }).catch(error => {
      if (!child.done) finishHelper(child, { kind: 'failed', error });
    });
    return `started subagent ${id}`;
  }

  const busy = () => reports.length > 0 || [...children.values()].some(child => !child.done);
  const pendingReports = () => reports.length > 0;
  const takeReports = () => {
    if (!reports.length) return '';
    return reports.splice(0, reports.length).join('\n\n');
  };
  const waitChange = signal => {
    if (reports.length || !busy() || signal?.aborted) return Promise.resolve();
    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        const index = waiters.indexOf(finish);
        if (index >= 0) waiters.splice(index, 1);
        signal?.removeEventListener?.('abort', finish);
        resolve();
      };
      waiters.push(finish);
      signal?.addEventListener?.('abort', finish, { once: true });
    });
  };
  const stopAll = async () => {
    for (const child of children.values()) {
      if (!child.done) child.controller.abort();
    }
    await Promise.allSettled([...children.values()].map(child => child.runner).filter(Boolean));
    wake();
  };
  const dispose = () => {
    disposed = true;
    parentSignal?.removeEventListener?.('abort', onParentAbort);
    wake();
  };

  return {
    spawn,
    busy,
    pendingReports,
    takeReports,
    waitChange,
    stopAll,
    dispose,
    rows: () => [...children.values()].map(child => child.projector.agent()),
    activeCount: () => [...children.values()].filter(child => !child.done).length,
  };
}
