/**
 * The small streaming OpenAI Chat Completions client for Nostroma's own agent loop.
 *
 * Phase 1 routes are ready local instances and saved `openai-chat` API connections. Other API
 * protocols return a plain `own-route-unsupported` error until their adapter exists. Keys never
 * go to disk or logs.
 */

import { localEfforts } from './profile.mjs';
import { buildOwnRequest } from './own-request.mjs';
import { providerFor } from './own-providers.mjs';
import { buildAnthropicRequest, createAnthropicStreamParser } from './own-anthropic.mjs';
import {
  LOCAL_MARKUP_LIMIT, LocalMarkupFilter, RunawayGuard, ThinkTagFilter, clampOutputTokens,
  countLocalMarkup, estimateRequestTokens, parseLocalXmlToolCalls, repairToolArguments,
} from './own-local.mjs';

export class OwnModelError extends Error {
  constructor(message, code = 'own-model', details = null) {
    super(message);
    this.name = 'OwnModelError';
    this.code = code;
    this.details = details;
  }
}

const ASSUMED_API_CONTEXT = 128_000;
const slug = value => String(value ?? '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();

/** The routes the own runtime can offer now, in the same shape as the bridge's status routes. */
export function listOwnRoutes({ localInstances = [], connections = [] } = {}) {
  const routes = [];
  localInstances.forEach((inst, index) => {
    routes.push({
      route: index === 0 ? 'own-local' : `own-local-${slug(inst.id) || index}`,
      kind: 'local', provider: 'nostroma-local', instanceId: inst.id, modelId: inst.modelId,
      name: inst.label || inst.modelId, contextWindow: inst.context ?? 32768,
      input: inst.vision === true ? ['text', 'image'] : ['text'],
      reasoning: true, reasoningEfforts: localEfforts(inst.supportsMedium),
    });
  });
  connections.forEach(conn => {
    if (conn?.protocol !== 'openai-chat' && conn?.protocol !== 'anthropic') return;
    for (const model of conn.models ?? []) {
      routes.push({
        route: `own-api-${slug(conn.id).slice(0, 12)}`,
        kind: 'api', provider: conn.protocol === 'anthropic' ? 'anthropic' : 'openai-chat', protocol: conn.protocol, connectionId: conn.id, connectionName: conn.name,
        modelId: model.id, name: model.name || model.id,
        contextWindow: model.contextMax ?? ASSUMED_API_CONTEXT,
        input: model.vision !== false && model.reads !== false ? ['text', 'image'] : ['text'],
      });
    }
  });
  return routes;
}

/** Resolve a chat's model choice to one concrete target for the own client. */
export function resolveOwnRoute(choice, { localInstances = [], connections = [], defaultLocalId = null } = {}) {
  if (choice?.connectionId) {
    const conn = connections.find(c => c.id === choice.connectionId);
    const model = conn?.models?.find(m => m.id === choice.modelId);
    if (!conn || !model) throw new OwnModelError('This API model is no longer available. Choose another model in the chat picker.', 'model-unavailable');
    if (conn.protocol !== 'openai-chat' && conn.protocol !== 'anthropic') throw new OwnModelError('This model connection uses a protocol the own coding agent does not support yet. Pick an OpenAI-compatible or Anthropic connection, or switch back to the Harness.', 'own-route-unsupported');
    return {
      route: `own-api-${slug(conn.id).slice(0, 12)}`, kind: 'api', protocol: conn.protocol, provider: conn.protocol === 'anthropic' ? 'anthropic' : 'openai-chat', name: model.name || model.id, modelId: model.id,
      baseUrl: conn.baseUrl, apiKey: conn.apiKey || '', contextMax: model.contextMax ?? ASSUMED_API_CONTEXT, connectionId: conn.id,
      vision: model.vision !== false && model.reads !== false, reads: model.reads,
      pricing: model.pricing ?? conn.pricing ?? null,
    };
  }
  const instances = localInstances ?? [];
  const inst = choice?.instanceId ? instances.find(i => i.id === choice.instanceId) : (instances.find(i => i.id === defaultLocalId) ?? instances[0]);
  if (!inst) {
    throw new OwnModelError(choice?.instanceId
      ? 'This local model is no longer ready. Load it again, or choose another model.'
      : 'No local model is ready for the agent. Load a model in Models, or choose an API model.', 'model-unavailable');
  }
  return {
    route: 'own-local', kind: 'local', provider: 'nostroma-local', name: inst.label || inst.modelId, modelId: inst.modelId,
    baseUrl: inst.baseUrl, apiKey: inst.key || '', contextMax: inst.context ?? 32768, instanceId: inst.id,
    vision: inst.vision === true, supportsMedium: inst.supportsMedium, reasoningEfforts: localEfforts(inst.supportsMedium),
    pricing: inst.pricing ?? null,
  };
}

function retryAfterMsOf(value) {
  if (typeof value !== 'string' || !value.trim()) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) && at > Date.now() ? at - Date.now() : 0;
}

/** POST one streaming request and turn transport or HTTP failures into plain model errors. */
async function postStreamingRequest({ url, headers, body, signal }) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, signal, body: JSON.stringify(body) });
  } catch (e) {
    if (e?.name === 'AbortError' || signal?.aborted) throw e;
    throw new OwnModelError('The model server could not be reached. Check that the model is loaded and try again.', 'own-model-unreachable', e?.message ?? String(e));
  }
  if (!res.ok) {
    let detail = '';
    try {
      const text = await res.text();
      try { const parsed = JSON.parse(text); detail = parsed?.error?.message ?? parsed?.message ?? text; } catch { detail = text; }
    } catch { /* body may be empty */ }
    const message = res.status === 401 || res.status === 403
      ? 'The model server rejected the API key. Check the connection in Settings, then try again.'
      : `The model request failed (HTTP ${res.status}).${detail ? ` ${String(detail).slice(0, 300)}` : ''}`;
    const error = new OwnModelError(message, 'own-model-http', detail || null);
    error.status = res.status;
    const after = retryAfterMsOf(res.headers?.get?.('retry-after'));
    if (after) error.retryAfterMs = after;
    throw error;
  }
  if (!res.body) throw new OwnModelError('The model API returned an empty response.', 'own-model-stream');
  return res;
}

/** Feed each complete SSE line of a response body to the parser, including a final unterminated line. */
async function readSseLines(body, onLine) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      onLine(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
    }
  }
  buffer += decoder.decode();
  if (buffer) onLine(buffer);
}

/**
 * Stream one chat completion. Calls onDelta/onReasoning/onUsage as data arrives and returns the
 * collected text, reasoning, usage, finish reason and any complete tool calls.
 */
/** Stream one Anthropic Messages response and return the own loop's common result shape. */
async function streamAnthropicChat({ target, messages, tools = null, signal, onDelta, onReasoning, onUsage, onToolCallDelta, maxTokens = null, temperature = null, stop = null } = {}) {
  const base = String(target.baseUrl ?? '').replace(/\/+$/, '');
  const headers = { 'content-type': 'application/json', accept: 'text/event-stream', 'anthropic-version': '2023-06-01' };
  if (target.apiKey) headers['x-api-key'] = target.apiKey;
  const res = await postStreamingRequest({
    url: `${base}/messages`, headers, signal,
    body: buildAnthropicRequest({
      target, messages, tools, maxTokens, temperature, stop,
      promptCache: providerFor(target).promptCache === 'explicit',
    }),
  });
  const parser = createAnthropicStreamParser({ onDelta, onReasoning, onUsage, onToolCallDelta });
  try {
    await readSseLines(res.body, line => parser.processLine(line));
    parser.processLine('');
  } catch (e) {
    if (e?.name === 'AbortError' || signal?.aborted) throw e;
    throw new OwnModelError(
      e?.anthropicError ? e.message : 'The model response stopped unexpectedly. Try again.',
      'own-model-stream', e?.message ?? String(e),
    );
  }
  return parser.finish();
}

export async function streamChat({ target, messages, tools = null, signal, onDelta, onReasoning, onUsage, onToolCallDelta, maxTokens = null, thinking = null, temperature = null, stop = null, promptTokens = null } = {}) {
  const provider = providerFor(target);
  if (provider.id === 'anthropic') {
    return streamAnthropicChat({ target, messages, tools, signal, onDelta, onReasoning, onUsage, onToolCallDelta, maxTokens, temperature, stop });
  }
  const local = provider.local;
  let effectiveMaxTokens = maxTokens;
  if (local && Number(target.contextMax) > 0) {
    const prompt = Math.max(Number(promptTokens) || 0, estimateRequestTokens(messages, tools));
    effectiveMaxTokens = clampOutputTokens({ window: target.contextMax, promptTokens: prompt, requested: maxTokens });
  }
  const base = String(target.baseUrl ?? '').replace(/\/+$/, '');
  const url = `${base}/chat/completions`;
  const headers = { 'content-type': 'application/json', accept: 'text/event-stream' };
  if (target.apiKey) headers.authorization = `Bearer ${target.apiKey}`;
  const abort = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
  const res = await postStreamingRequest({
    url, headers, signal: requestSignal,
    body: buildOwnRequest({ target, messages, tools, maxTokens: effectiveMaxTokens, thinking, temperature, stop }),
  });

  const content = [];
  let reasoning = '';
  let finishReason = null;
  let usage = null;
  const calls = new Map();
  // The engine resets tool-call indices to 0 when a local reply emits a second
  // block of calls in one stream. Map each local index to its current global
  // call, and start a new call when a different id arrives for the same index.
  const activeIndex = new Map();
  let nextIndex = 0;
  let callSeq = 0;
  const inlineThink = local ? new ThinkTagFilter() : null;
  const markupFilter = local ? new LocalMarkupFilter() : null;
  const runawayGuard = local ? new RunawayGuard() : null;
  let runaway = null;
  let rawContent = '';
  const xmlToolCandidate = () => /<(?:tool_calls?|function_calls?|function|invoke)(?=[=>\s]|$)|<parameter=/.test(rawContent);
  const tripRunaway = hit => {
    if (!runaway && hit) runaway = { ...hit };
    return runaway;
  };
  const pushContent = text => { if (!text || runaway) return; content.push(text); onDelta?.(text); };
  const pushReasoning = text => {
    if (!text || runaway) return;
    if (markupFilter) tripRunaway(runawayGuard.push(text));
    if (runaway) return;
    reasoning += text; onReasoning?.(text);
  };
  const emitContent = text => {
    if (!text || runaway) return;
    if (!markupFilter) { pushContent(text); return; }
    rawContent += text;
    const filtered = markupFilter.push(text);
    const candidate = xmlToolCandidate();
    const trip = runawayGuard.push(filtered.text, candidate ? 0 : filtered.markers);
    if (!candidate) tripRunaway(trip);
    if (!runaway) pushContent(filtered.text);
  };
  const pushPieces = pieces => {
    for (const piece of pieces) {
      if (runaway) return;
      if (piece.type === 'reasoning') pushReasoning(piece.text);
      else emitContent(piece.text);
    }
  };

  const processLine = line => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk;
    try { chunk = JSON.parse(data); } catch { return; }
    if (chunk?.usage) { usage = chunk.usage; onUsage?.(usage); }
    const choice = chunk?.choices?.[0];
    if (!choice) return;
    const delta = choice.delta ?? {};
    if (typeof delta.content === 'string' && delta.content) {
      if (inlineThink) pushPieces(inlineThink.push(delta.content));
      else emitContent(delta.content);
    }
    if (runaway) return;
    const detailThought = Array.isArray(delta.reasoning_details)
      ? delta.reasoning_details.map(item => (typeof item === 'string' ? item : (typeof item?.text === 'string' ? item.text : ''))).join('')
      : '';
    const thought = typeof delta.reasoning_content === 'string' ? delta.reasoning_content
      : typeof delta.reasoning === 'string' ? delta.reasoning : detailThought;
    pushReasoning(thought);
    if (runaway) return;
    if (Array.isArray(delta.tool_calls)) {
      for (const part of delta.tool_calls) {
        if (runaway) return;
        const localIndex = Number.isInteger(part.index) ? part.index : 0;
        let index = activeIndex.get(localIndex);
        let entry = index !== undefined ? calls.get(index) : null;
        if (part.id && entry?.id && entry.id !== part.id) {
          index = nextIndex++;
          activeIndex.set(localIndex, index);
          entry = { id: part.id, name: '', arguments: '' };
          calls.set(index, entry);
        } else if (!entry) {
          index = nextIndex++;
          activeIndex.set(localIndex, index);
          entry = { id: part.id ?? '', name: '', arguments: '' };
          calls.set(index, entry);
        }
        const argsDelta = typeof part.function?.arguments === 'string' ? part.function.arguments : '';
        if (part.id) entry.id = part.id;
        if (part.function?.name) entry.name += part.function.name;
        // File content may legitimately repeat characters or contain XML tags: guard visible
        // text and the other tools' arguments, never the write/edit payload itself.
        if (argsDelta && runawayGuard && !/^(?:write|edit)$/.test(entry.name)) {
          tripRunaway(runawayGuard.push(argsDelta));
          if (runaway) return;
        }
        if (argsDelta) entry.arguments += argsDelta;
        calls.set(index, entry);
        if (runawayGuard) {
          tripRunaway(runawayGuard.observeToolCalls(calls.values()));
          if (runaway) return;
        }
        onToolCallDelta?.({ index, id: entry.id, name: entry.name, argsDelta, argumentsDelta: argsDelta });
      }
    }
    if (choice.finish_reason) finishReason = choice.finish_reason;
  };

  try {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        processLine(line);
        if (runaway) break;
      }
      if (runaway) { abort.abort(); await reader.cancel().catch(() => {}); break; }
    }
    if (!runaway) {
      buffer += decoder.decode();
      if (buffer.trim()) processLine(buffer);
    }
  } catch (e) {
    if (runaway) { /* stopped on purpose because the local reply was looping */ }
    else if (e?.name === 'AbortError' || signal?.aborted) throw e;
    else throw new OwnModelError('The model response stopped unexpectedly. Try again.', 'own-model-stream', e?.message ?? String(e));
  }

  if (inlineThink) pushPieces(inlineThink.flush());
  if (markupFilter && !runaway) {
    const tail = markupFilter.flush();
    const candidate = xmlToolCandidate();
    const trip = tail.markers ? runawayGuard.push(tail.text, candidate ? 0 : tail.markers) : null;
    if (!candidate && tail.markers) tripRunaway(trip);
    if (!runaway) pushContent(tail.text);
  }
  if (local && !runaway) {
    const parsedXml = parseLocalXmlToolCalls(rawContent);
    if (parsedXml.calls.length) {
      calls.clear();
      parsedXml.calls.forEach((call, index) => calls.set(index, { id: call.id, name: call.name, arguments: call.arguments }));
      content.length = 0;
      if (parsedXml.content) content.push(parsedXml.content);
    } else {
      const markers = countLocalMarkup(rawContent);
      if (markers >= LOCAL_MARKUP_LIMIT) runaway = { markers, chars: rawContent.length, kind: 'markup' };
    }
  }
  const reason = runaway ? 'stop' : (finishReason ?? 'stop');
  const assembled = runaway ? [] : [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([index, call]) => {
    let name = String(call.name ?? '').trim();
    if (local) name = name.replace(/^functions\./, '');
    return {
      id: call.id || `call_${index}_${++callSeq}`, name, arguments: call.arguments,
    };
  });
  const cut = reason === 'length' && assembled.length > 0;
  let incompleteToolCalls = 0;
  let repairedToolCalls = 0;
  let invalidToolCalls = 0;
  const complete = [];
  for (const call of assembled) {
    if (cut || !call.name) { incompleteToolCalls += 1; continue; }
    const rawArgs = String(call.arguments ?? '');
    if (!rawArgs.trim()) {
      if (local) { complete.push({ ...call, arguments: '{}' }); repairedToolCalls += 1; continue; }
      incompleteToolCalls += 1;
      continue;
    }
    const repaired = repairToolArguments(rawArgs, { local, complete: local && !cut });
    if (repaired.ok) {
      complete.push({ ...call, arguments: repaired.repaired ? repaired.text : rawArgs });
      if (repaired.repaired) repairedToolCalls += 1;
      continue;
    }
    // A local reply that ended normally but carried broken arguments goes back to the model as an
    // invalid_arguments tool error on the next round instead of ending the turn.
    if (local) { complete.push({ ...call, arguments: rawArgs }); invalidToolCalls += 1; continue; }
    incompleteToolCalls += 1;
  }

  return {
    content: content.join(''),
    reasoning,
    finishReason: reason,
    usage,
    toolCalls: complete,
    incompleteToolCalls: runaway ? 0 : incompleteToolCalls,
    repairedToolCalls,
    invalidToolCalls,
    ...(local ? { markupMarkers: runawayGuard?.markers ?? 0 } : {}),
    ...(runaway ? { runaway } : {}),
  };
}
