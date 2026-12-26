/**
 * Anthropic Messages adapter for Nostroma's own agent loop.
 *
 * The own loop keeps OpenAI-format messages internally. This module converts one request to
 * the Anthropic Messages shape and parses its SSE stream back into the same result shape as the
 * OpenAI Chat client. Explicit prompt caching marks the stable system block and the last tool
 * definition only; conversation messages are never marked because they change every round.
 */

const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

const textOf = content => (typeof content === 'string'
  ? content
  : Array.isArray(content)
    ? content.map(part => (part?.type === 'text' ? String(part.text ?? '') : typeof part?.text === 'string' ? part.text : '')).join('')
    : '');

function contentBlocks(content) {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  if (!Array.isArray(content)) return [];
  const blocks = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text' && typeof part.text === 'string' && part.text) {
      blocks.push({ type: 'text', text: part.text });
    } else if (part.type === 'image_url') {
      const url = typeof part.image_url === 'string' ? part.image_url : part.image_url?.url;
      const match = typeof url === 'string' ? IMAGE_DATA_URL.exec(url) : null;
      if (match) blocks.push({ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } });
    }
  }
  return blocks;
}

function toolSchema(tool) {
  const fn = tool?.function ?? tool;
  const name = typeof fn?.name === 'string' ? fn.name : '';
  if (!name) return null;
  const schema = fn.parameters && typeof fn.parameters === 'object' ? fn.parameters : { type: 'object', properties: {} };
  return {
    name,
    ...(typeof fn.description === 'string' && fn.description ? { description: fn.description } : {}),
    input_schema: schema,
  };
}

function toolResultBlock(message) {
  const raw = textOf(message.content);
  let isError = false;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.ok === false) isError = true;
  } catch { /* plain text result */ }
  return {
    type: 'tool_result',
    tool_use_id: String(message.tool_call_id ?? ''),
    content: raw || '(empty)',
    ...(isError ? { is_error: true } : {}),
  };
}

/** Convert OpenAI-format history to Anthropic messages, merging consecutive same-role blocks. */
export function anthropicMessages(messages = []) {
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  let callSeq = 0;
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== 'object' || message.role === 'system') continue;
    if (message.role === 'assistant') {
      const blocks = [];
      const text = textOf(message.content);
      if (text) blocks.push({ type: 'text', text });
      for (const call of Array.isArray(message.tool_calls) ? message.tool_calls : []) {
        let input = {};
        try {
          const parsed = JSON.parse(String(call?.function?.arguments ?? '{}'));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) input = parsed;
        } catch { /* keep an empty input; the tool gate reports invalid arguments */ }
        callSeq += 1;
        blocks.push({
          type: 'tool_use',
          id: String(call?.id ?? `toolu_${callSeq}`),
          name: String(call?.function?.name ?? ''),
          input,
        });
      }
      push('assistant', blocks);
    } else if (message.role === 'tool') {
      push('user', [toolResultBlock(message)]);
    } else if (message.role === 'user') {
      push('user', contentBlocks(message.content));
    }
  }
  return out;
}

/** Build the JSON body sent to `<baseUrl>/messages`. */
export function buildAnthropicRequest({
  target, messages = [], tools = null, maxTokens = null, temperature = null, stop = null,
  promptCache = false,
} = {}) {
  const system = messages
    .filter(message => message?.role === 'system')
    .map(message => textOf(message.content))
    .filter(Boolean)
    .join('\n\n');
  const body = {
    model: target?.modelId,
    max_tokens: Number.isFinite(maxTokens) && maxTokens > 0 ? Math.trunc(maxTokens) : 4096,
    stream: true,
    messages: anthropicMessages(messages),
  };
  if (system) {
    body.system = [{ type: 'text', text: system, ...(promptCache ? { cache_control: { type: 'ephemeral' } } : {}) }];
  }
  const list = Array.isArray(tools) ? tools.map(toolSchema).filter(Boolean) : [];
  if (list.length) {
    if (promptCache) list[list.length - 1] = { ...list[list.length - 1], cache_control: { type: 'ephemeral' } };
    body.tools = list;
  }
  if (Number.isFinite(temperature) && temperature >= 0) body.temperature = temperature;
  if (Array.isArray(stop) && stop.length) body.stop_sequences = stop;
  return body;
}

function mapStopReason(reason) {
  if (reason === 'max_tokens') return 'length';
  if (reason === 'tool_use') return 'tool_calls';
  if (reason === 'end_turn' || reason === 'stop_sequence' || reason === 'pause_turn' || reason === 'refusal') return 'stop';
  return reason || null;
}

/**
 * Parse Anthropic SSE lines. `processLine` accepts raw lines (including blank separators);
 * `finish` flushes a final pending event and returns the same result shape as streamChat.
 */
export function createAnthropicStreamParser({ onDelta, onReasoning, onUsage, onToolCallDelta } = {}) {
  let dataLines = [];
  const content = [];
  let reasoning = '';
  let finishReason = null;
  let usage = null;
  let seq = 0;
  const calls = new Map();

  const mergeUsage = value => {
    if (!value || typeof value !== 'object') return;
    usage = { ...(usage ?? {}), ...value };
    onUsage?.(usage);
  };

  const consume = payload => {
    if (!payload || typeof payload !== 'object') return;
    const type = payload.type;
    if (type === 'error') {
      const error = new Error(payload.error?.message ?? 'The model API sent an error event.');
      error.anthropicError = true;
      throw error;
    }
    if (type === 'message_start') {
      mergeUsage(payload.message?.usage);
      return;
    }
    if (type === 'content_block_start') {
      const block = payload.content_block ?? {};
      const index = Number.isInteger(payload.index) ? payload.index : calls.size;
      if (block.type === 'tool_use') {
        seq += 1;
        const entry = {
          id: String(block.id ?? `toolu_${seq}`),
          name: String(block.name ?? ''),
          arguments: '',
          initialInput: block.input && typeof block.input === 'object' ? block.input : null,
        };
        calls.set(index, entry);
        onToolCallDelta?.({ index, id: entry.id, name: entry.name, argsDelta: '', argumentsDelta: '' });
      } else if (block.type === 'text' && typeof block.text === 'string' && block.text) {
        content.push(block.text);
        onDelta?.(block.text);
      } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking) {
        reasoning += block.thinking;
        onReasoning?.(block.thinking);
      }
      return;
    }
    if (type === 'content_block_delta') {
      const delta = payload.delta ?? {};
      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        content.push(delta.text);
        onDelta?.(delta.text);
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
        reasoning += delta.thinking;
        onReasoning?.(delta.thinking);
      } else if (delta.type === 'input_json_delta') {
        const index = Number.isInteger(payload.index) ? payload.index : 0;
        let entry = calls.get(index);
        if (!entry) {
          seq += 1;
          entry = { id: `toolu_${seq}`, name: '', arguments: '', initialInput: null };
          calls.set(index, entry);
        }
        const piece = typeof delta.partial_json === 'string' ? delta.partial_json : '';
        entry.arguments += piece;
        onToolCallDelta?.({ index, id: entry.id, name: entry.name, argsDelta: piece, argumentsDelta: piece });
      }
      return;
    }
    if (type === 'message_delta') {
      const reason = mapStopReason(payload.delta?.stop_reason);
      if (reason) finishReason = reason;
      mergeUsage(payload.usage);
    }
  };

  const flushEvent = () => {
    if (!dataLines.length) return;
    const raw = dataLines.join('\n');
    dataLines = [];
    if (!raw || raw === '[DONE]') return;
    let payload;
    try { payload = JSON.parse(raw); } catch { return; }
    consume(payload);
  };

  const processLine = line => {
    const trimmed = String(line ?? '').replace(/\r$/, '');
    if (trimmed.startsWith('data:')) {
      dataLines.push(trimmed.slice(5).trimStart());
      return;
    }
    if (!trimmed.trim()) flushEvent();
  };

  const finish = () => {
    flushEvent();
    let incompleteToolCalls = 0;
    const toolCalls = [];
    const ordered = [...calls.entries()].sort((a, b) => a[0] - b[0]);
    for (const [index, entry] of ordered) {
      if (!entry.name) {
        incompleteToolCalls += 1;
        continue;
      }
      const raw = entry.arguments.trim()
        ? entry.arguments
        : JSON.stringify(entry.initialInput && typeof entry.initialInput === 'object' ? entry.initialInput : {});
      try {
        JSON.parse(raw);
        toolCalls.push({ id: entry.id || `toolu_${index + 1}`, name: entry.name, arguments: raw });
      } catch {
        incompleteToolCalls += 1;
      }
    }
    return {
      content: content.join(''),
      reasoning,
      finishReason: finishReason ?? (toolCalls.length ? 'tool_calls' : 'stop'),
      usage,
      toolCalls,
      incompleteToolCalls,
      repairedToolCalls: 0,
      invalidToolCalls: 0,
    };
  };

  return { processLine, finish };
}
