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
import { SUBAGENT_GUIDANCE } from './plugins/nostroma-models.mjs';

/** At least 4 helpers per chat; more only when the local engine has more request slots. */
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
  checkpoint = null,
  allowWeb = () => {},
  onEdit = null,
  canAskNow = () => true,
  redactText = value => String(value ?? ''),
  redactCard = card => card,
  systemPrompt = '',
  toolContext = {},
  now = () => Date.now(),
  log = () => {},
}) {
  const children = new Map(); // childId -> child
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
    const reason = kind === 'aborted'
      ? { kind: 'aborted' }
      : kind === 'failed'
        ? { kind: 'error', error: { message: error?.message ?? String(error ?? 'The helper failed.') } }
        : { kind: 'completed' };
    feed(child, event('turn/end', { reason }));
    child.done = true;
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

  async function runHelper(child, { target, prompt }) {
    const signal = child.controller.signal;
    const helperContext = { ...toolContext, signal, helper: true, helperId: child.id };
    const messages = [
      { role: 'system', content: `${systemPrompt}${systemPrompt ? '\n\n' : ''}You are a helper agent working on one task for this chat. Do the task with the available tools and reply with the result.` },
      { role: 'user', content: prompt },
    ];
    let closing = '';
    let rounds = 0;

    try {
      feed(child, event('step/start', { turn: 1, step: 1 }));
      for (;;) {
        if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
        if (rounds >= HELPER_MAX_ROUNDS) {
          return finishHelper(child, { kind: 'failed', error: new Error('The helper used too many steps and was stopped.') });
        }
        rounds += 1;
        let seenUsage = false;
        const schemas = registry.openAiSchemas(helperContext).filter(schema => !HELPER_BLOCKED_TOOLS.has(schema?.function?.name));
        let streamed;
        try {
          streamed = await stream({
            target,
            messages,
            ...(schemas.length ? { tools: schemas } : {}),
            signal,
            thinking: null,
            onDelta: text => {
              if (!text) return;
              feed(child, { type: 'assistant-stream', frame: { type: 'chunk', chunk: { type: 'text-delta', text } } });
            },
            onReasoning: () => {},
            onUsage: usage => {
              if (!usage) return;
              seenUsage = true;
              feedUsage(child, usage);
            },
            onToolCallDelta: () => {},
          });
        } catch (error) {
          if (signal.aborted || turn?.controller?.signal?.aborted || error?.name === 'AbortError') {
            return finishHelper(child, { kind: 'aborted' });
          }
          return finishHelper(child, { kind: 'failed', error });
        }
        if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
        if (!seenUsage && streamed?.usage) feedUsage(child, streamed.usage);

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

        const provider = providerFor(target);
        const calls = rawCalls.map((raw, index) => {
          const rawName = typeof raw?.name === 'string' ? raw.name : '';
          const name = provider.local ? rawName.trim().replace(/^functions\./, '') : rawName;
          const rawArgsText = typeof raw?.arguments === 'string'
            ? raw.arguments
            : JSON.stringify(raw?.arguments && typeof raw.arguments === 'object' ? raw.arguments : {});
          const repaired = name && provider.repairsToolArguments ? repairToolArguments(rawArgsText, { local: true }) : { ok: false };
          const argsText = repaired.ok ? repaired.text : rawArgsText;
          const id = typeof raw?.id === 'string' && raw.id ? raw.id : `hcall_${rounds}_${index}_${randomUUID().slice(0, 8)}`;
          return { id, name, argsText };
        });
        messages.push({
          role: 'assistant',
          content: typeof streamed?.content === 'string' ? streamed.content : '',
          tool_calls: calls.map(call => ({
            id: call.id, type: 'function', function: { name: call.name, arguments: call.argsText },
          })),
        });

        for (const call of calls) {
          if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
          feed(child, event('tool/call', { callId: call.id, name: call.name, arguments: call.argsText }));
          const prepared = call.name ? registry.prepare(call.name, call.argsText, helperContext) : { ok: false, code: 'unknown_tool', message: 'The tool is not registered.' };
          if (!prepared.ok) {
            const raw = failResult(prepared.message ?? 'The arguments were not valid.', prepared.code ?? 'invalid_arguments');
            const failed = resultFailed(raw);
            feedResult(child, call.id, raw, failed);
            messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
            continue;
          }

          const decision = gateFor({
            name: call.name,
            arguments: prepared.args,
            callId: call.id,
            canAsk: canAskNow({ id: call.id, name: call.name, prepared: { ok: true, args: prepared.args } }),
          });

          if (decision.action === 'deny') {
            const reason = redactText(decision.reason);
            const code = decision.secret === true ? 'secret_blocked' : decision.reason === PLAN_REFUSAL ? 'plan-refused' : 'tool-denied';
            const raw = failResult(reason, code);
            feedResult(child, call.id, raw, true);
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
              messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
              continue;
            }
          }
          if (checkpoint) { try { checkpoint({ name: call.name, args: hookArgs }); } catch { /* restore point is best effort */ } }
          let raw;
          try {
            raw = await registry.runTool(call.name, call.argsText, {
              ...helperContext, callId: hookCallId,
              ...(protectedApproved ? { protectedWriteApproved: true } : {}),
            });
          } catch (error) {
            raw = failResult(error?.message ?? 'The tool failed.', 'tool_error');
          }
          if (hooks?.postToolUse) {
            try { await hooks.postToolUse({ name: call.name, args: hookArgs, callId: hookCallId, result: raw }); }
            catch { /* a post hook cannot undo the call */ }
          }
          if (signal.aborted) return finishHelper(child, { kind: 'aborted' });
          const failed = resultFailed(raw);
          if (!failed && onEdit && (call.name === 'write' || call.name === 'edit')) {
            try {
              const parsed = JSON.parse(String(raw ?? ''));
              const editedPath = String(prepared.args?.file_path ?? prepared.args?.path ?? '');
              if (parsed?.ok === true && editedPath) onEdit({ name: call.name, path: editedPath });
            } catch { /* keep the tool result */ }
          }
          feedResult(child, call.id, raw, failed);
          messages.push({ role: 'tool', tool_call_id: call.id, content: raw });
        }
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

    const active = [...children.values()].filter(child => !child.done).length;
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
    const projector = new ChildProjector({ id, name: desc, task: prompt, now });
    const child = {
      id, name: projector.name, task: prompt, projector,
      controller: new AbortController(), done: false, runner: null,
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
