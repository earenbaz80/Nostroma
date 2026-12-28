/**
 * Anthropic Messages adapter for Nostroma's own agent loop.
 *
 * The loop keeps one history shape (OpenAI Chat Completions messages); this module converts it
 * to Anthropic Messages content blocks (`system` separate, `tool_calls` -> `tool_use`,
 * tool results -> `tool_result` user blocks, data-URL pictures -> base64 image sources), builds
 * the request body, and reads the Anthropic SSE stream back into the same result shape as the
 * OpenAI Chat client (`content`, `reasoning`, `finishReason`, `usage`, `toolCalls`, ...).
 *
 * Pure apart from reading the fetch Response stream: no network or filesystem access here.
 */
import { providerFor } from './own-providers.mjs';

const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const STOP_REASONS = Object.freeze({
  end_turn: 'stop',
  stop_sequence: 'stop',
  max_tokens: 'length',
  tool_use: 'tool_calls',
  refusal: 'stop',
});

const textOf = content => (typeof content === 'string'
  ? content
  : Array.isArray(content)
    ? content.map(part => (part?.type === 'text' && typeof part.text === 'string' ? part.text : '')).join('')
    : '');

function parseArgsObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw ?? '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

/** Convert OpenAI-format messages into Anthropic Messages messages plus a system string. */
export function anthropicMessages(messages, { vision = true } = {}) {
  const systemParts = [];
  const out = [];
  const push = (role, blocks) => {
    const normalized = (Array.isArray(blocks) ? blocks : [])
      .filter(block => block && !(block.type === 'text' && !block.text && block.text !== 0));
    if (!normalized.length) return;
    const previous = out.at(-1);
    if (previous && previous.role === role) previous.content.push(...normalized);
    else out.push({ role, content: normalized });
  };

  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object') continue;
    const role = message.role;
    if (role === 'system') {
      const text = textOf(message.content);
      if (text.trim()) systemParts.push(text);
      continue;
    }
    if (role === 'user') {
      const blocks = [];
      if (typeof message.content === 'string') {
        if (message.content) blocks.push({ type: 'text', text: message.content });
      } else if (Array.isArray(message.content)) {
        for (const part of message.content) {
          if (!part || typeof part !== 'object') continue;
          if (part.type === 'text' && typeof part.text === 'string') {
            if (part.text) blocks.push({ type: 'text', text: part.text });
          } else if (part.type === 'image_url' && vision) {
            const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
            const match = IMAGE_DATA_URL.exec(String(url ?? ''));
            if (match) {
              blocks.push({
                type: 'image',
                source: { type: 'base64', media_type: `image/${match[1]}`, data: match[2] },
              });
            }
          }
        }
      }
      push('user', blocks);
      continue;
    }
    if (role === 'assistant') {
      const blocks = [];
      const text = textOf(message.content);
      if (text) blocks.push({ type: 'text', text });
      for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
        const name = String(call?.function?.name ?? call?.name ?? '');
        if (!name) continue;
        blocks.push({
          type: 'tool_use',
          id: String(call?.id ?? call?.tool_call_id ?? `call_${blocks.length}`),
          name,
          input: parseArgsObject(call?.function?.arguments ?? call?.arguments),
        });
      }
      push('assistant', blocks);
      continue;
    }
    if (role === 'tool') {
      const toolUseId = String(message.tool_call_id ?? message.tool_call?.id ?? '');
      if (!toolUseId) continue;
      const text = textOf(message.content);
      let isError = false;
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && parsed.ok === false) isError = true;
      } catch { /* plain text result */ }
      push('user', [{
        type: 'tool_result',
        tool_use_id: toolUseId,
        content: text || '(no output)',
        ...(isError ? { is_error: true } : {}),
      }]);
    }
  }
  return { system: systemParts.join('\n\n'), messages: out };
}

/** Convert OpenAI function-tool schemas into Anthropic `input_schema` tools. */
export function anthropicTools(tools) {
  return (Array.isArray(tools) ? tools : []).map(tool => {
    const fn = tool?.function ?? tool;
    const name = String(fn?.name ?? '');
    if (!name) return null;
    const parameters = fn?.parameters && typeof fn.parameters === 'object'
      ? fn.parameters
      : { type: 'object', properties: {} };
    return {
      name,
      ...(typeof fn?.description === 'string' && fn.description ? { description: fn.description } : {}),
      input_schema: parameters,
    };
  }).filter(Boolean);
}

/** The JSON body sent to `<baseUrl>/v1/messages` (or `<baseUrl>/messages` when the base ends in /v1). */
export function buildAnthropicRequest({ target, messages, tools = null, maxTokens = null, temperature = null, stop = null } = {}) {
  const vision = providerFor(target).pictureInput(target);
  const converted = anthropicMessages(messages, { vision });
  const toolList = anthropicTools(tools);
  return {
    model: target?.modelId,
    max_tokens: Number.isFinite(maxTokens) && maxTokens > 0 ? Math.trunc(maxTokens) : 4096,
    stream: true,
    ...(converted.system ? { system: converted.system } : {}),
    messages: converted.messages,
    ...(toolList.length ? { tools: toolList } : {}),
    ...(Number.isFinite(temperature) && temperature >= 0 ? { temperature } : {}),
    ...(Array.isArray(stop) && stop.length ? { stop_sequences: stop } : {}),
  };
}

/** Read an Anthropic Messages SSE response into the same result shape as the OpenAI client. */
export async function readAnthropicStream(res, { onDelta, onReasoning, onUsage, onToolCallDelta } = {}) {
  let content = '';
  let reasoning = '';
  let finishReason = null;
  let usage = null;
  const blocks = new Map(); // Anthropic block index -> state
  const toolCalls = [];
  let nextToolIndex = 0;

  const emitUsage = () => {
    if (usage) onUsage?.({ ...usage });
  };
  const addUsage = partial => {
    if (!partial || typeof partial !== 'object') return;
    usage = { ...(usage ?? {}) };
    let changed = false;
    for (const key of ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens']) {
      const value = Number(partial[key]);
      if (Number.isFinite(value) && value >= 0) {
        usage[key] = value;
        changed = true;
      }
    }
    if (changed) emitUsage();
  };
  const pushText = text => {
    if (!text) return;
    content += text;
    onDelta?.(text);
  };
  const pushThinking = text => {
    if (!text) return;
    reasoning += text;
    onReasoning?.(text);
  };

  const processEvent = event => {
    if (!event || typeof event !== 'object') return;
    switch (event.type) {
      case 'message_start': {
        addUsage(event.message?.usage);
        break;
      }
      case 'content_block_start': {
        const index = Number.isInteger(event.index) ? event.index : 0;
        const block = event.content_block ?? {};
        if (block.type === 'text') {
          blocks.set(index, { type: 'text' });
          if (typeof block.text === 'string' && block.text) pushText(block.text);
        } else if (block.type === 'thinking') {
          blocks.set(index, { type: 'thinking' });
          if (typeof block.thinking === 'string' && block.thinking) pushThinking(block.thinking);
        } else if (block.type === 'tool_use') {
          const state = {
            type: 'tool_use',
            index: nextToolIndex++,
            id: typeof block.id === 'string' && block.id ? block.id : `toolu_${index}`,
            name: String(block.name ?? ''),
            partialJson: '',
            input: block.input && typeof block.input === 'object' ? block.input : null,
          };
          blocks.set(index, state);
          toolCalls.push(state);
          onToolCallDelta?.({
            index: state.index, id: state.id, name: state.name, argsDelta: '', argumentsDelta: '',
          });
        } else {
          blocks.set(index, { type: String(block.type ?? 'unknown') });
        }
        break;
      }
      case 'content_block_delta': {
        const index = Number.isInteger(event.index) ? event.index : 0;
        const state = blocks.get(index);
        const delta = event.delta ?? {};
        if (delta.type === 'text_delta') {
          pushText(String(delta.text ?? ''));
        } else if (delta.type === 'thinking_delta') {
          pushThinking(String(delta.thinking ?? ''));
        } else if (delta.type === 'input_json_delta' && state?.type === 'tool_use') {
          const piece = String(delta.partial_json ?? '');
          if (!piece) break;
          state.partialJson += piece;
          onToolCallDelta?.({
            index: state.index, id: state.id, name: state.name, argsDelta: piece, argumentsDelta: piece,
          });
        }
        break;
      }
      case 'message_delta': {
        if (event.delta?.stop_reason) finishReason = event.delta.stop_reason;
        addUsage(event.usage);
        break;
      }
      case 'error': {
        const detail = event.error?.message ?? event.message ?? 'Anthropic stream error';
        const error = new Error(String(detail));
        error.code = 'anthropic-stream-error';
        throw error;
      }
      default:
        break;
    }
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let dataLines = [];
  const dispatch = () => {
    if (!dataLines.length) return;
    const raw = dataLines.join('\n').trim();
    dataLines = [];
    if (!raw) return;
    let event;
    try { event = JSON.parse(raw); } catch { return; }
    processEvent(event);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (line === '') dispatch();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
  }
  buffer += decoder.decode();
  if (buffer) {
    for (const line of buffer.replace(/\r$/, '').split('\n')) {
      if (line === '') dispatch();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
  }
  dispatch();

  const reason = STOP_REASONS[finishReason] ?? (toolCalls.length ? 'tool_calls' : 'stop');
  const cut = reason === 'length' && toolCalls.length > 0;
  let incompleteToolCalls = 0;
  const complete = [];
  if (!cut) {
    for (const state of toolCalls) {
      if (!state.name) { incompleteToolCalls += 1; continue; }
      let args = state.partialJson.trim();
      if (!args) args = JSON.stringify(state.input && typeof state.input === 'object' ? state.input : {});
      try {
        const parsed = JSON.parse(args);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          incompleteToolCalls += 1;
          continue;
        }
      } catch {
        incompleteToolCalls += 1;
        continue;
      }
      complete.push({ id: state.id, name: state.name, arguments: args });
    }
  } else {
    incompleteToolCalls = toolCalls.length;
  }
  return {
    content,
    reasoning,
    finishReason: reason,
    usage,
    toolCalls: complete,
    incompleteToolCalls,
    repairedToolCalls: 0,
    invalidToolCalls: 0,
  };
}
