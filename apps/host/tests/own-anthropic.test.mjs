/**
 * Anthropic Messages adapter: request conversion (system, tool_use/tool_result, base64 pictures),
 * the streaming parser against a real local HTTP SSE server, HTTP error mapping and a full own
 * loop turn that calls a tool over an Anthropic connection.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { anthropicMessages, anthropicTools, buildAnthropicRequest, readAnthropicStream } from '../server/agent/own-anthropic.mjs';
import { streamChat } from '../server/agent/own-model.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';

const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-anthropic-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};

async function startServer(t, handler) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    const entry = { method: req.method, url: req.url, headers: req.headers, body };
    requests.push(entry);
    try { await handler(entry, res, requests.length); }
    catch (error) { res.writeHead(500, { 'content-type': 'text/plain' }); res.end(String(error?.message ?? error)); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { port: server.address().port, requests };
}

function writeSse(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  for (const [event, data] of events) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  res.end();
}

const anthropicTarget = (port, extra = {}) => ({
  kind: 'api', protocol: 'anthropic', provider: 'anthropic', modelId: 'claude-test',
  baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'sk-ant-test', contextMax: 200000, vision: true, ...extra,
});

test('anthropic adapter: request body separates the system, keeps tool pairs, marks errors and converts base64 pictures', () => {
  const target = anthropicTarget(9);
  const tools = [{
    type: 'function',
    function: {
      name: 'read', description: 'Read a file.',
      parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] },
    },
  }];
  assert.deepEqual(anthropicTools(tools), [{
    name: 'read', description: 'Read a file.',
    input_schema: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] },
  }]);
  const messages = [
    { role: 'system', content: 'You are Nostroma.' },
    { role: 'system', content: [{ type: 'text', text: 'Second system.' }] },
    { role: 'user', content: [
      { type: 'text', text: 'Look at this' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
    ] },
    { role: 'assistant', content: 'Checking.', tool_calls: [
      { id: 'toolu_1', type: 'function', function: { name: 'read', arguments: '{"file_path":"a.txt"}' } },
    ] },
    { role: 'tool', tool_call_id: 'toolu_1', content: '{"ok":false,"error":"missing"}' },
    { role: 'user', content: 'Next.' },
  ];
  const body = buildAnthropicRequest({ target, messages, tools, maxTokens: 512, temperature: 0.2, stop: ['END'] });
  assert.equal(body.model, 'claude-test');
  assert.equal(body.max_tokens, 512);
  assert.equal(body.stream, true);
  assert.equal(body.system, 'You are Nostroma.\n\nSecond system.');
  assert.equal(body.temperature, 0.2);
  assert.deepEqual(body.stop_sequences, ['END']);
  assert.equal(Object.hasOwn(body, 'chat_template_kwargs'), false);
  assert.deepEqual(body.tools, anthropicTools(tools));
  assert.equal(body.messages.length, 3);
  assert.deepEqual(body.messages[0], {
    role: 'user',
    content: [
      { type: 'text', text: 'Look at this' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
    ],
  });
  assert.deepEqual(body.messages[1], {
    role: 'assistant',
    content: [
      { type: 'text', text: 'Checking.' },
      { type: 'tool_use', id: 'toolu_1', name: 'read', input: { file_path: 'a.txt' } },
    ],
  });
  assert.deepEqual(body.messages[2], {
    role: 'user',
    content: [
      { type: 'tool_result', tool_use_id: 'toolu_1', content: '{"ok":false,"error":"missing"}', is_error: true },
      { type: 'text', text: 'Next.' },
    ],
  });
  const noVision = anthropicMessages(messages, { vision: false });
  assert.equal(noVision.messages[0].content.some(block => block.type === 'image'), false, 'text-only models get no image block');
  assert.equal(buildAnthropicRequest({ target, messages }).max_tokens, 4096);
});

test('anthropic adapter: streamChat reads text, thinking, tool_use and usage from a real SSE response', async t => {
  const { port, requests } = await startServer(t, (entry, res) => writeSse(res, [
    ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-test', usage: { input_tokens: 12, output_tokens: 0, cache_read_input_tokens: 5 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Plan first.' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hel' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'lo' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 1 }],
    ['content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_abc', name: 'read', input: {} } }],
    ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"file_path":' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"a.txt"}' } }],
    ['content_block_stop', { type: 'content_block_stop', index: 2 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 7 } }],
    ['message_stop', { type: 'message_stop' }],
  ]));
  const deltas = [];
  const reasoning = [];
  const toolDeltas = [];
  const usages = [];
  const result = await streamChat({
    target: anthropicTarget(port),
    messages: [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Read a.txt.' },
    ],
    tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object', properties: { file_path: { type: 'string' } } } } }],
    maxTokens: 300,
    onDelta: text => deltas.push(text),
    onReasoning: text => reasoning.push(text),
    onToolCallDelta: delta => toolDeltas.push(delta),
    onUsage: usage => usages.push(usage),
  });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].url, '/v1/messages');
  assert.equal(requests[0].headers['x-api-key'], 'sk-ant-test');
  assert.equal(requests[0].headers['anthropic-version'], '2023-06-01');
  assert.equal(requests[0].headers.accept, 'text/event-stream');
  assert.equal(requests[0].body.system, 'Be brief.');
  assert.equal(requests[0].body.max_tokens, 300);
  assert.equal(requests[0].body.tools[0].input_schema.properties.file_path.type, 'string');
  assert.equal(result.content, 'Hello');
  assert.equal(result.reasoning, 'Plan first.');
  assert.equal(result.finishReason, 'tool_calls');
  assert.deepEqual(result.toolCalls, [{ id: 'toolu_abc', name: 'read', arguments: '{"file_path":"a.txt"}' }]);
  assert.equal(result.incompleteToolCalls, 0);
  assert.equal(result.usage.input_tokens, 12);
  assert.equal(result.usage.output_tokens, 7);
  assert.equal(result.usage.cache_read_input_tokens, 5);
  assert.equal(deltas.join(''), 'Hello');
  assert.equal(reasoning.join(''), 'Plan first.');
  assert.equal(toolDeltas.map(delta => delta.argsDelta).join(''), '{"file_path":"a.txt"}');
  assert.equal(toolDeltas[0].name, 'read');
  assert.equal(usages.at(-1).output_tokens, 7);

  const parsed = await readAnthropicStream(new Response(
    'data: {"type":"message_start","message":{"usage":{"input_tokens":2}}}\n\n' +
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":"Direct."}}\n\n' +
    'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":9}}\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  ));
  assert.equal(parsed.content, 'Direct.');
  assert.equal(parsed.finishReason, 'length');
  assert.equal(parsed.usage.input_tokens, 2);
  assert.equal(parsed.usage.output_tokens, 9);
});

test('anthropic adapter: baseUrl without /v1 gets /v1/messages and HTTP errors keep status and retry-after', async t => {
  const { port, requests } = await startServer(t, (entry, res) => {
    if (requests.length === 1) {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '2' });
      res.end(JSON.stringify({ error: { type: 'rate_limit_error', message: 'Too many requests' } }));
      return;
    }
    writeSse(res, [
      ['message_start', { type: 'message_start', message: { usage: { input_tokens: 1 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'ok' } }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }],
    ]);
  });
  await assert.rejects(
    () => streamChat({ target: anthropicTarget(port, { baseUrl: `http://127.0.0.1:${port}` }), messages: [{ role: 'user', content: 'hi' }] }),
    error => {
      assert.equal(error.code, 'own-model-http');
      assert.equal(error.status, 429);
      assert.equal(error.retryAfterMs, 2000);
      assert.match(error.message, /HTTP 429.*Too many requests/);
      return true;
    },
  );
  assert.equal(requests[0].url, '/v1/messages');
  const second = await streamChat({
    target: anthropicTarget(port, { baseUrl: `http://127.0.0.1:${port}`, apiKey: '' }),
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(second.content, 'ok');
  assert.equal(requests[1].url, '/v1/messages');
  assert.equal(Object.hasOwn(requests[1].headers, 'x-api-key'), false, 'an empty key sends no x-api-key header');
});

test('anthropic adapter: an own loop turn calls a tool, sends the tool_result back and finishes with text', async t => {
  const { port, requests } = await startServer(t, (entry, res, count) => {
    if (count === 1) {
      writeSse(res, [
        ['message_start', { type: 'message_start', message: { id: 'msg_tool', role: 'assistant', model: 'claude-test', usage: { input_tokens: 30, output_tokens: 0 } } }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_read', name: 'read', input: {} } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"file_path":"note.txt"}' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 8 } }],
        ['message_stop', { type: 'message_stop' }],
      ]);
      return;
    }
    writeSse(res, [
      ['message_start', { type: 'message_start', message: { id: 'msg_text', role: 'assistant', model: 'claude-test', usage: { input_tokens: 40, output_tokens: 0 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'The note says hello.' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 6 } }],
      ['message_stop', { type: 'message_stop' }],
    ]);
  });
  const dataDir = tempDir(t);
  const workspace = tempDir(t);
  writeFileSync(join(workspace, 'note.txt'), 'hello from note\n');
  const executed = [];
  const connection = {
    id: 'conn-anth-1', name: 'Anthropic', baseUrl: `http://127.0.0.1:${port}/v1`, protocol: 'anthropic', apiKey: 'sk-ant-runtime',
    models: [{ id: 'claude-test', name: 'Claude Test', contextMax: 200000 }],
  };
  const runtime = createOwnRuntime({
    dataDir, localInstances: () => [], connections: () => [connection],
    toolDefinitions: [{
      name: 'read', group: 'files', description: 'Read a file.',
      parameters: { type: 'object', properties: { file_path: { type: 'string' } }, required: ['file_path'] },
      execute: async args => {
        executed.push(args);
        return { ok: true, content: readFileSync(join(workspace, args.file_path), 'utf8') };
      },
    }],
  });
  t.after(() => runtime.close());
  const frames = [];
  const result = await runtime.runTurn({
    chatId: 'anthropic-turn', message: 'Read note.txt and summarize.', workspacePath: workspace, mode: 'bypass',
    choice: { connectionId: connection.id, modelId: 'claude-test' },
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.deepEqual(executed, [{ file_path: 'note.txt' }]);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.url, '/v1/messages');
    assert.equal(request.headers['x-api-key'], 'sk-ant-runtime');
    assert.equal(request.headers['anthropic-version'], '2023-06-01');
    assert.equal(typeof request.body.system, 'string');
    assert.equal(request.body.stream, true);
  }
  const readTool = requests[0].body.tools.find(tool => tool.name === 'read');
  assert.ok(readTool, 'the read tool is sent with input_schema');
  assert.equal(readTool.input_schema.properties.file_path.type, 'string');
  const secondBlocks = requests[1].body.messages.flatMap(message => message.content);
  const toolUse = secondBlocks.find(block => block.type === 'tool_use');
  assert.deepEqual(toolUse, { type: 'tool_use', id: 'toolu_read', name: 'read', input: { file_path: 'note.txt' } });
  const toolResult = secondBlocks.find(block => block.type === 'tool_result');
  assert.equal(toolResult.tool_use_id, 'toolu_read');
  assert.match(toolResult.content, /hello from note/);
  const done = frames.filter(frame => frame.type === 'done').at(-1);
  assert.equal(done.finishReason, 'stop');
  const deltas = frames.filter(frame => frame.type === 'delta').map(frame => frame.text ?? '').join('');
  assert.match(deltas, /The note says hello\./);
});
