/** The app's own MCP server over its real stdio protocol: remember, forget, search chats and save a skill. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { resolveHarness } from '../server/agent/harness-runtime.mjs';
import { listCheckpoints, restoreCheckpoint } from '../server/checkpoints.mjs';

const script = fileURLToPath(new URL('../server/agent/nostroma-agent-mcp.mjs', import.meta.url));
const clean = dir => rmSync(dir, { recursive: true, force: true });
const harness = process.env.NOSTROMA_HARNESS_DIR && resolveHarness({ env: process.env }).ok ? false : 'NOSTROMA_HARNESS_DIR is not set to a built Harness';

function start(configFile) {
  const child = spawn(process.execPath, [script, configFile], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.on('error', error => console.error('mcp child:', error.message));
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', text => console.error('mcp stderr:', text.trim()));
  let buffer = '', nextId = 1;
  const waiting = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (!line) continue;
      const message = JSON.parse(line);
      const done = waiting.get(message.id);
      if (done) { waiting.delete(message.id); done(message); }
    }
  });
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    setTimeout(() => { if (waiting.delete(id)) reject(new Error(`no answer to ${method}`)); }, 5000).unref();
  });
  return { child, ask };
}

test('the agent MCP server lists its tools and saves memory, finds a chat and writes a skill', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-agent-mcp-'));
  const configFile = join(dir, 'tools.json');
  const chats = join(dir, 'chats');
  mkdirSync(chats, { recursive: true });
  writeFileSync(join(chats, 's1.json'), JSON.stringify({ v: 1, session: { id: 's1', title: 'Trip', updatedAt: '2026-12-01T00:00:00.000Z', messages: [{ id: 'm1', role: 'user', content: 'The trip is in April.' }] } }));
  writeFileSync(configFile, JSON.stringify({ memoryFile: join(dir, 'memory.json'), chatsDir: chats, createdSkillsDir: join(dir, 'skills'), liveSkillsDir: join(dir, 'live') }));
  const { child, ask } = start(configFile);
  try {
    const init = await ask('initialize', { protocolVersion: '2024-11-05' });
    assert.equal(init.result.serverInfo.name, 'nostroma-agent');
    const list = await ask('tools/list', {});
    assert.deepEqual(list.result.tools.map(tool => tool.name).sort(), ['forget', 'remember', 'save_skill', 'search_chats']);
    const remembered = await ask('tools/call', { name: 'remember', arguments: { text: 'Prefers short answers.' } });
    assert.match(remembered.result.content[0].text, /Remembered/);
    assert.match(readFileSync(join(dir, 'memory.json'), 'utf8'), /short answers/);
    const found = await ask('tools/call', { name: 'search_chats', arguments: { query: 'April' } });
    assert.match(found.result.content[0].text, /Trip/);
    const skill = await ask('tools/call', { name: 'save_skill', arguments: { name: 'Weekly review', description: 'Summarises the week', instructions: '1. Read the notes.\n2. Write five lines.' } });
    assert.match(skill.result.content[0].text, /Saved the skill/);
    assert.match(readFileSync(join(dir, 'skills', 'weekly-review', 'SKILL.md'), 'utf8'), /Read the notes/);
    assert.match(readFileSync(join(dir, 'live', 'weekly-review', 'SKILL.md'), 'utf8'), /Write five lines/);
    const forgotten = await ask('tools/call', { name: 'forget', arguments: { text: 'short answers' } });
    assert.match(forgotten.result.content[0].text, /Forgot/);
  } finally {
    child.kill('SIGKILL');
    clean(dir);
  }
});

test('the real Harness calls the app tools and the gate leaves a restore point', { skip: harness }, async (t) => {
  const worker = await startScriptedWorker({});
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-agent-real-tools-'));
  const ws = join(dir, 'ws');
  mkdirSync(ws, { recursive: true });
  mkdirSync(join(dir, 'chats'), { recursive: true });
  writeFileSync(join(ws, 'note.txt'), 'old text\n');
  writeFileSync(join(dir, 'chats', 'saved.json'), JSON.stringify({ v: 1, session: { id: 'saved', title: 'Earlier plan', updatedAt: '2026-12-01T00:00:00.000Z', messages: [{ id: 'm1', role: 'user', content: 'We chose the blue theme.' }] } }));
  const bridge = createAgentBridge({
    dataDir: dir,
    localInstances: () => [{ id: 'inst-1', label: 'Scripted', baseUrl: worker.url, modelId: 'scripted-model', context: 32768, slots: 2 }],
    connections: () => [], skillsDir: () => join(dir, 'agent', 'skills-live'), env: process.env, startTimeoutMs: 90_000,
  });
  t.after(async () => { await bridge.close(); await worker.close(); clean(dir); });
  const run = async (chatId, message) => {
    const frames = [];
    await bridge.runTurn({ chatId, message, workspacePath: ws, mode: 'bypass', onFrame: frame => frames.push(frame) });
    return frames;
  };
  await run('c1', 'SCRIPT:say hello');
  assert.ok(worker.requests.at(-1).toolNames.includes('mcp__nostroma-agent__remember'), 'the agent is offered the app tools');
  const remember = await run('c1', 'SCRIPT:call mcp__nostroma-agent__remember {"text":"Prefers short answers."}');
  assert.ok(remember.some(frame => frame.type === 'agent-tool' && frame.tool?.name === 'mcp__nostroma-agent__remember' && frame.tool.state === 'done'), 'remember ran');
  assert.match(readFileSync(join(dir, 'memory.json'), 'utf8'), /Prefers short answers/);
  const search = await run('c1', 'SCRIPT:call mcp__nostroma-agent__search_chats {"query":"blue theme"}');
  assert.ok(search.some(frame => frame.type === 'agent-tool' && /Earlier plan/.test(frame.tool?.result ?? '')), 'search returned the saved chat');
  const skill = await run('c1', 'SCRIPT:call mcp__nostroma-agent__save_skill {"name":"Release check","description":"Checks a release","instructions":"1. Run the tests. 2. Read the log."}');
  assert.ok(skill.some(frame => frame.type === 'agent-tool' && frame.tool?.name === 'mcp__nostroma-agent__save_skill' && frame.tool.state === 'done'), 'save_skill ran');
  assert.match(readFileSync(join(dir, 'skills', 'release-check', 'SKILL.md'), 'utf8'), /Run the tests/);

  const sessionId = bridge.sessionOf('c1');
  await run('c1', 'SCRIPT:call read {"file_path":"note.txt"}');
  await run('c1', 'SCRIPT:call write {"file_path":"note.txt","content":"new text"}');
  assert.equal(readFileSync(join(ws, 'note.txt'), 'utf8'), 'new text');
  const points = listCheckpoints({ dir: join(dir, 'checkpoints'), sessionsFile: join(dir, 'agent', 'sessions.json'), chatId: 'c1' });
  assert.ok(points.length > 0, 'a restore point was written');
  assert.equal(points[0].sessionId, sessionId);
  restoreCheckpoint({ dir: join(dir, 'checkpoints'), sessionsFile: join(dir, 'agent', 'sessions.json'), chatId: 'c1', checkpointId: points[0].id });
  assert.equal(readFileSync(join(ws, 'note.txt'), 'utf8'), 'old text\n');
});

test('the learn command saves a skill through the real Harness (scripted model)', { skip: harness }, async (t) => {
  const worker = await startScriptedWorker({});
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-learn-command-'));
  const ws = join(dir, 'ws');
  mkdirSync(ws, { recursive: true });
  const bridge = createAgentBridge({
    dataDir: dir,
    localInstances: () => [{ id: 'inst-1', label: 'Scripted', baseUrl: worker.url, modelId: 'scripted-model', context: 32768, slots: 2 }],
    connections: () => [], skillsDir: () => join(dir, 'agent', 'skills-live'), env: process.env, startTimeoutMs: 90_000,
  });
  t.after(async () => { await bridge.close(); await worker.close(); clean(dir); });
  const frames = [];
  await bridge.learnCommand({ chatId: 'learn1', workspacePath: ws, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.ok(frames.some(frame => frame.type === 'agent-tool' && frame.tool?.name === 'mcp__nostroma-agent__save_skill' && frame.tool.state === 'done'), 'save_skill ran');
  assert.match(readFileSync(join(dir, 'skills', 'conversation-recap', 'SKILL.md'), 'utf8'), /Write five lines/);
});
