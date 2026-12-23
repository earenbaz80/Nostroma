/**
 * P4.3: the person's own tools and MCP servers on the own runtime.
 * Pure tests cover server resolution, the stdio and HTTP MCP adapter, the gate rules and
 * the existing card words. Runtime tests prove instructions, commands and connected servers
 * work with their cards, Manual asks, Plan refuses, a command's input never enters its
 * command line, and disabling a tool or server takes effect without a restart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';
import { createMcpClient, createMcpPool, resolveMcpServers, shapeMcpResult } from '../server/agent/own-mcp.mjs';
import { adjudicate, PLAN_REFUSAL } from '../server/agent/gate-policy.mjs';
import { presentTool, toolVerb } from '../server/agent/events.mjs';

const MINI = fileURLToPath(new URL('./helpers/mini-mcp.mjs', import.meta.url));
const tempDir = (t, prefix = 'nostroma-own-custom-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};

test('own mcp: resolveMcpServers merges the default model and Settings, reports skipped servers and keeps redaction secrets', () => {
  const local = [
    { id: 'first', mcpServers: { ignored: { command: 'one' } } },
    {
      id: 'second', mcpServers: {
        demo: { command: process.execPath, args: ['mini.mjs'], env: { DEMO_TOKEN: 'tok-secret-123' } },
        override: { command: 'local-command' },
        off: { command: 'x', disabled: true },
        'bad.name': { command: 'x' },
        empty: {},
        Files2: { url: 'https://a.example/mcp' },
        files2: { url: 'https://b.example/mcp' },
      },
    },
  ];
  const resolved = resolveMcpServers({
    localInstances: local, defaultLocalId: 'second',
    settingsServers: {
      gamma: { url: 'https://gamma.example/mcp', headers: { Authorization: 'Bearer header-secret-456' } },
      override: { url: 'https://override.example/mcp' },
    },
  });
  assert.deepEqual(resolved.servers.map(server => server.name), ['demo', 'override', 'Files2', 'gamma']);
  assert.equal(resolved.servers.find(server => server.name === 'override').url, 'https://override.example/mcp', 'a Settings server wins on a name clash');
  assert.deepEqual(resolved.skipped.map(item => [item.name.slice(0, 5), item.why]), [['bad.n', 'name'], ['empty', 'address'], ['files', 'duplicate']]);
  assert.ok(resolved.secrets.includes('tok-secret-123') && resolved.secrets.includes('Bearer header-secret-456'));
});

test('own mcp: the stdio adapter lists and calls a real MCP server with its environment', async () => {
  const client = createMcpClient({
    name: 'demo', transport: 'stdio', command: process.execPath, args: [MINI], env: { DEMO_TOKEN: 'tok-abc-123' },
  });
  try {
    await client.connect();
    const tools = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name), ['shout']);
    const result = shapeMcpResult(await client.callTool('shout', { text: 'hello' }));
    assert.equal(result.ok, true);
    assert.equal(result.output, 'HELLO|token:set');
  } finally {
    await client.close();
  }
  assert.equal(client.closed, true);
});

test('own mcp: the HTTP adapter speaks streamable HTTP with headers, a session and an SSE answer', async t => {
  const seen = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const message = JSON.parse(text);
    seen.push({ method: message.method, auth: req.headers.authorization, session: req.headers['mcp-session-id'], path: req.url });
    if (message.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-1' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { serverInfo: { name: 'remote' } } }));
    } else if (message.method === 'notifications/initialized') {
      res.writeHead(202); res.end();
    } else if (message.method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'echo', description: 'Echo text.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] } })}\n\n`);
    } else if (message.method === 'tools/call') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: `ECHO:${message.params.arguments.text}` }], structuredContent: { echoed: true } } }));
    } else {
      res.writeHead(404); res.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  const client = createMcpClient({ name: 'remote', transport: 'http', url, headers: { Authorization: 'Bearer header-secret-456' } });
  try {
    await client.connect();
    const tools = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name), ['echo']);
    const result = shapeMcpResult(await client.callTool('echo', { text: 'hi' }));
    assert.equal(result.ok, true);
    assert.equal(result.output, 'ECHO:hi');
    assert.deepEqual(result.structuredContent, { echoed: true });
  } finally {
    await client.close();
  }
  assert.ok(seen.every(item => item.auth === 'Bearer header-secret-456'), 'configured headers reach every request');
  assert.equal(seen.find(item => item.method === 'tools/list').session, 'sess-1');
  assert.equal(seen.find(item => item.method === 'tools/call').session, 'sess-1');
});

test('own mcp: the pool connects on demand, calls a tool and closes when a server is removed', async () => {
  const pool = createMcpPool();
  const server = { name: 'demo', transport: 'stdio', command: process.execPath, args: [MINI], env: { DEMO_TOKEN: 'tok-pool-789' } };
  try {
    const active = await pool.sync([server]);
    assert.deepEqual(active.map(item => item.server.name), ['demo']);
    assert.deepEqual(pool.activeServerNames(), ['demo']);
    const result = await pool.callTool('demo', 'shout', { text: 'pool' });
    assert.equal(result.ok, true);
    assert.equal(result.output, 'POOL|token:set');
    await pool.sync([]);
    assert.deepEqual(pool.activeServerNames(), []);
    const gone = await pool.callTool('demo', 'shout', { text: 'later' });
    assert.equal(gone.ok, false);
    assert.equal(gone.error.code, 'tool_unavailable');
  } finally {
    await pool.close();
  }
});

test('own mcp: the gate allows instruction tools, asks in Manual for commands and servers, and Plan refuses them', () => {
  const instructions = { name: 'mcp__nostroma-instructions__house_style', arguments: {} };
  const command = { name: 'mcp__nostroma-commands__show_input', arguments: { input: 'hello' } };
  const server = { name: 'mcp__custom-shout-server__shout', arguments: { text: 'hi' } };
  assert.deepEqual(adjudicate({ mode: 'manual', exec: instructions }), { action: 'allow' });
  assert.deepEqual(adjudicate({ mode: 'plan', exec: instructions }), { action: 'allow' });
  const manualCommand = adjudicate({ mode: 'manual', exec: command });
  assert.equal(manualCommand.action, 'ask');
  assert.equal(manualCommand.reason, 'Run your tool “show input” with: hello');
  assert.equal(adjudicate({ mode: 'manual', exec: server }).action, 'ask');
  assert.deepEqual(adjudicate({ mode: 'plan', exec: command }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.deepEqual(adjudicate({ mode: 'plan', exec: server }), { action: 'deny', reason: PLAN_REFUSAL });
  assert.equal(adjudicate({ mode: 'bypass', exec: server }).action, 'allow');
  const own = presentTool({ callId: 'c1', name: 'mcp__nostroma-commands__check_site', args: {} });
  assert.equal(own.target, 'check site');
  assert.equal(toolVerb('mcp__nostroma-instructions__house_style', 'done'), 'Read your instructions');
  assert.equal(toolVerb('mcp__nostroma-commands__check_site', 'done'), 'Ran your tool');
});

test('own runtime: instructions, commands and connected servers work with cards, approvals and live switches', async t => {
  const dataDir = tempDir(t);
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  let saved = {};
  const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir });
  const marker = join(dataDir, 'marker.txt');
  const script = join(dataDir, 'show.mjs');
  writeFileSync(script, "import { writeFileSync } from 'node:fs'; if (process.argv[2]) writeFileSync(process.argv[2], String(process.env.NOSTROMA_INPUT ?? '')); console.log('got:' + process.env.NOSTROMA_INPUT);");
  tools.addCustom({ name: 'House style', about: 'Write in our house style.', kind: 'instructions', instructions: 'Always start with one line.' });
  tools.addCustom({ name: 'Show input', about: 'Shows its input.', kind: 'command', command: `"${process.execPath}" "${script}" "${marker}"` });
  tools.addCustom({ name: 'Shout server', about: 'Upper-cases text.', kind: 'server', address: process.execPath, args: [MINI] });

  const secret = 'tok-own-secret-789';
  const local = [{
    id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768,
    mcpServers: { demo: { command: process.execPath, args: [MINI], env: { DEMO_TOKEN: secret } } },
  }];
  const requests = [];
  let responder = async () => ({ content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] });
  const stream = async ({ messages, tools: schemas }) => {
    requests.push({ messages: [...messages], tools: schemas ?? [] });
    return responder();
  };
  const runtime = createOwnRuntime({ dataDir, localInstances: () => local, tools: () => tools.profileView(), stream });
  t.after(() => runtime.close());

  const run = async (chatId, name, args, mode, { answer = null, call = true } = {}) => {
    let step = 0;
    responder = async () => {
      step += 1;
      if (call && step === 1) {
        return {
          content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
          toolCalls: [{ id: 'call_1', name, arguments: JSON.stringify(args ?? {}) }],
        };
      }
      return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    };
    const frames = [];
    const result = await runtime.runTurn({
      chatId, message: 'go', workspacePath: workspace, mode, onFrame: frame => {
        frames.push(frame);
        if (answer && frame.type === 'agent-tool' && frame.tool.state === 'proposed') {
          void runtime.approve({ chatId, callId: frame.tool.id, decision: answer }).catch(() => {});
        }
      },
    });
    return { result, frames, cards: frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool) };
  };
  const namesFor = idx => requests[idx].tools.map(schema => schema.function.name);
  const NAMES = [
    'mcp__nostroma-instructions__house_style', 'mcp__nostroma-commands__show_input',
    'mcp__custom-shout-server__shout', 'mcp__demo__shout',
  ];

  // Instruction tool: look-only, so it runs in Manual with no approval card and works in Plan.
  const first = await run('c-instr', 'mcp__nostroma-instructions__house_style', {}, 'manual');
  assert.equal(first.result.error, undefined);
  assert.ok(NAMES.every(name => namesFor(0).includes(name)), 'all three kinds of own tools reach the model');
  assert.ok(!first.frames.some(frame => frame.type === 'notice' && /Your own tools/.test(frame.message)), 'own tools are no longer named as unsupported');
  assert.deepEqual(first.cards.map(card => card.state), ['running', 'done']);
  assert.match(first.cards.at(-1).result, /Always start with one line/);
  assert.equal(first.cards.at(-1).verb, 'Read your instructions');
  assert.equal(first.cards.at(-1).target, 'house style');

  // Plan refuses the command before any approval card; nothing runs.
  const plan = await run('c-plan', 'mcp__nostroma-commands__show_input', { input: 'plan' }, 'plan');
  assert.deepEqual(plan.cards.map(card => card.state), ['running', 'denied']);
  assert.equal(plan.cards.at(-1).result, PLAN_REFUSAL);
  assert.equal(existsSync(marker), false);
  assert.equal(adjudicate({ mode: 'plan', exec: { name: 'mcp__nostroma-commands__show_input', arguments: {} } }).action, 'deny');

  // Manual asks before the command; a No runs nothing.
  const denied = await run('c-deny', 'mcp__nostroma-commands__show_input', { input: 'no' }, 'manual', { answer: 'deny' });
  assert.deepEqual(denied.cards.map(card => card.state), ['running', 'proposed', 'denied']);
  assert.equal(existsSync(marker), false, 'a Manual refusal ran nothing');

  // Manual approve runs the command. The input is data in NOSTROMA_INPUT, never spliced into the command line.
  const injection = 'hello; echo HACKED & "quoted"';
  const approved = await run('c-approve', 'mcp__nostroma-commands__show_input', { input: injection }, 'manual', { answer: 'approve' });
  assert.deepEqual(approved.cards.map(card => card.state), ['running', 'proposed', 'running', 'done']);
  assert.equal(approved.cards.at(-1).state, 'done');
  assert.equal(approved.cards.at(-1).result, `got:${injection}`);
  assert.equal(readFileSync(marker, 'utf8'), injection, 'the text reaches the command only through its environment');

  // A person's own server and a model tool server both work; the secret stays in the environment and off the cards.
  const customServer = await run('c-custom', 'mcp__custom-shout-server__shout', { text: 'hi there' }, 'bypass');
  assert.deepEqual(customServer.cards.map(card => card.state), ['running', 'done']);
  assert.equal(customServer.cards.at(-1).result, 'HI THERE|token:missing');
  assert.equal(customServer.cards.at(-1).scope, 'connected');

  const demo = await run('c-demo', 'mcp__demo__shout', { text: 'secret test' }, 'bypass');
  assert.equal(demo.cards.at(-1).state, 'done');
  assert.equal(demo.cards.at(-1).result, 'SECRET TEST|token:set');
  assert.ok(!JSON.stringify(demo.frames).includes(secret), 'a server secret never appears on a frame');

  // Manual asks for a connected server too; Plan refuses it without a card.
  const serverAsk = await run('c-server-ask', 'mcp__custom-shout-server__shout', { text: 'ask' }, 'manual', { answer: 'approve' });
  assert.deepEqual(serverAsk.cards.map(card => card.state), ['running', 'proposed', 'running', 'done']);
  assert.match(serverAsk.cards.find(card => card.state === 'proposed').effect, /Use the connected tool custom-shout-server \/ shout/);
  const serverPlan = await run('c-server-plan', 'mcp__custom-shout-server__shout', { text: 'plan' }, 'plan');
  assert.deepEqual(serverPlan.cards.map(card => card.state), ['running', 'denied']);
  assert.equal(serverPlan.cards.at(-1).result, PLAN_REFUSAL);

  // Switches take effect on the next turn without restarting the runtime.
  tools.update({ custom: { house_style: false, show_input: false, shout_server: false } });
  local[0].mcpServers.demo.disabled = true;
  const off = await run('c-off', null, {}, 'bypass', { call: false });
  const offNames = namesFor(requests.length - 1);
  assert.ok(!offNames.some(name => name.startsWith('mcp__nostroma-instructions__')));
  assert.ok(!offNames.some(name => name.startsWith('mcp__nostroma-commands__')));
  assert.ok(!offNames.includes('mcp__custom-shout-server__shout'));
  assert.ok(!offNames.includes('mcp__demo__shout'));
  assert.equal(runtime.status().skippedServers.length, 0, 'a switched-off server is not reported as a skipped one');
  assert.equal(off.result.error, undefined);

  // Switch the same runtime back on: tools return without a new runtime.
  tools.update({ custom: { house_style: true, show_input: true, shout_server: true } });
  delete local[0].mcpServers.demo.disabled;
  const back = await run('c-back', 'mcp__nostroma-instructions__house_style', {}, 'manual');
  assert.match(back.cards.at(-1).result, /Always start with one line/);
  const backNames = namesFor(requests.length - 2);
  assert.ok(backNames.includes('mcp__custom-shout-server__shout') && backNames.includes('mcp__demo__shout'));

  await runtime.close();
});
