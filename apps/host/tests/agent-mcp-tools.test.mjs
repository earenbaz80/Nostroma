/** The app's own MCP server over its real stdio protocol: remember, forget, search chats and save a skill. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { resolveHarness } from '../server/agent/harness-runtime.mjs';
import { listCheckpoints, restoreCheckpoint } from '../server/checkpoints.mjs';

const script = fileURLToPath(new URL('../server/agent/nostroma-agent-mcp.mjs', import.meta.url));
const clean = dir => rmSync(dir, { recursive: true, force: true });
const harness = process.env.NOSTROMA_HARNESS_DIR && resolveHarness({ env: { ...process.env, NOSTROMA_AGENT: 'harness' } }).ok ? false : 'NOSTROMA_HARNESS_DIR is not set to a built Harness';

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

test('the agent MCP server lists its tools, offers suggestions only with the review on, and saves memory, finds a chat and writes a skill', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-agent-mcp-'));
  const configFile = join(dir, 'tools.json');
  const chats = join(dir, 'chats');
  mkdirSync(chats, { recursive: true });
  writeFileSync(join(chats, 's1.json'), JSON.stringify({ v: 1, session: { id: 's1', title: 'Trip', updatedAt: '2026-12-01T00:00:00.000Z', messages: [{ id: 'm1', role: 'user', content: 'The trip is in April.' }] } }));
  const settings = { memoryFile: join(dir, 'memory.json'), chatsDir: chats, createdSkillsDir: join(dir, 'skills'), liveSkillsDir: join(dir, 'live') };
  const saveSettings = extra => writeFileSync(configFile, JSON.stringify({ ...settings, ...extra }));
  saveSettings({ reviewTurn: true });
  const { child, ask } = start(configFile);
  try {
    const init = await ask('initialize', { protocolVersion: '2024-11-05' });
    assert.equal(init.result.serverInfo.name, 'nostroma-agent');
    const list = await ask('tools/list', {});
    assert.deepEqual(list.result.tools.map(tool => tool.name).sort(), ['forget', 'propose_memory', 'propose_skill', 'remember', 'save_skill', 'search_chats']);
    // A suggestion saves nothing: no memory file and no skill folder yet.
    const suggested = await ask('tools/call', { name: 'propose_memory', arguments: { text: 'Prefers short answers.' } });
    assert.match(suggested.result.content[0].text, /Nothing was saved/);
    assert.equal(existsSync(join(dir, 'memory.json')), false, 'propose_memory wrote no file');
    const suggestedSkill = await ask('tools/call', { name: 'propose_skill', arguments: { name: 'Weekly review', description: 'Summarises the week', instructions: '1. Read the notes.' } });
    assert.match(suggestedSkill.result.content[0].text, /Nothing was saved/);
    assert.equal(existsSync(join(dir, 'skills')), false, 'propose_skill wrote no folder');
    const remembered = await ask('tools/call', { name: 'remember', arguments: { text: 'Prefers short answers.' } });
    assert.match(remembered.result.content[0].text, /Remembered/);
    assert.match(readFileSync(join(dir, 'memory.json'), 'utf8'), /short answers/);
    const found = await ask('tools/call', { name: 'search_chats', arguments: { query: 'April' } });
    assert.match(found.result.content[0].text, /Trip/);
    assert.equal(found.result.structuredContent.kind, 'search_chats');
    assert.equal(found.result.structuredContent.results[0].chatId, 's1');
    assert.equal(found.result.structuredContent.results[0].matches.find(match => match.messageId)?.messageId, 'm1');
    const skill = await ask('tools/call', { name: 'save_skill', arguments: { name: 'Weekly review', description: 'Summarises the week', instructions: '1. Read the notes.\n2. Write five lines.' } });
    assert.match(skill.result.content[0].text, /Saved the skill/);
    assert.match(readFileSync(join(dir, 'skills', 'weekly-review', 'SKILL.md'), 'utf8'), /Read the notes/);
    assert.match(readFileSync(join(dir, 'live', 'weekly-review', 'SKILL.md'), 'utf8'), /Write five lines/);
    const forgotten = await ask('tools/call', { name: 'forget', arguments: { text: 'short answers' } });
    assert.match(forgotten.result.content[0].text, /Forgot/);

    saveSettings({ reviewTurn: false });
    const withoutReview = await ask('tools/list', {});
    assert.deepEqual(withoutReview.result.tools.map(tool => tool.name).sort(), ['forget', 'remember', 'save_skill', 'search_chats'], 'the propose tools are not offered when the review is off');
    for (const name of ['propose_memory', 'propose_skill']) {
      const refused = await ask('tools/call', { name, arguments: name === 'propose_memory' ? { text: 'A note.' } : { name: 'A skill', description: 'When needed', instructions: 'Do it.' } });
      assert.equal(refused.result.isError, true, `${name} cannot run with the review off`);
      assert.match(refused.result.content[0].text, /review is off/i);
    }
  } finally {
    child.kill('SIGKILL');
    clean(dir);
  }
});

test('GitHub tools appear only with a saved token, and a bad repository is refused before a request', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-agent-github-'));
  const configFile = join(dir, 'tools.json');
  writeFileSync(configFile, JSON.stringify({ githubToken: 'secret', githubLogin: 'ada', githubWorkspaces: [] }));
  const { child, ask } = start(configFile);
  try {
    await ask('initialize', { protocolVersion: '2024-11-05' });
    const list = await ask('tools/list', {});
    assert.deepEqual(list.result.tools.map(tool => tool.name).sort(), [
      'forget', 'github_comment_pull_request', 'github_create_pull_request', 'github_get_issue', 'github_get_pull_request',
      'github_list_issues', 'github_push_branch', 'remember', 'save_skill', 'search_chats',
    ]);
    const refused = await ask('tools/call', { name: 'github_list_issues', arguments: { repo: 'not a repository' } });
    assert.equal(refused.result.isError, true);
    assert.match(refused.result.content[0].text, /owner\/name/);
    const bare = await ask('tools/call', { name: 'github_create_pull_request', arguments: { repo: 'ada/notes', title: 'Fix start', body: 'Closes #7', head: 'fix-start' } });
    assert.equal(bare.result.isError, true);
    assert.match(bare.result.content[0].text, /CONTRIBUTING\.md/);
    writeFileSync(configFile, JSON.stringify({ githubToken: '', githubWorkspaces: [] }));
    const without = await ask('tools/list', {});
    assert.equal(without.result.tools.some(tool => tool.name.startsWith('github_')), false, 'no token, no GitHub tools');
  } finally {
    child.kill('SIGKILL');
    clean(dir);
  }
});

test('the bridge writes the review choice where the agent MCP server reads it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-agent-review-'));
  let reviewTurn = true;
  const bridge = createAgentBridge({
    dataDir: dir,
    localInstances: () => [],
    connections: () => [],
    tools: () => ({ reviewTurn }),
  });
  try {
    const file = join(dir, 'agent', 'nostroma-tools.json');
    bridge.syncTools();
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).reviewTurn, true);
    reviewTurn = false;
    bridge.syncTools();
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).reviewTurn, false);
  } finally {
    await bridge.close();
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
    connections: () => [], skillsDir: () => join(dir, 'agent', 'skills-live'), env: { ...process.env, NOSTROMA_AGENT: 'harness' }, startTimeoutMs: 90_000,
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
  const meta = JSON.parse(readFileSync(join(dir, 'checkpoints', sessionId, points[0].id, 'meta.json'), 'utf8'));
  assert.equal(meta.sessionId, sessionId, 'the restore point is stored under the chat session');
  restoreCheckpoint({ dir: join(dir, 'checkpoints'), sessionsFile: join(dir, 'agent', 'sessions.json'), chatId: 'c1', checkpointId: points[0].id });
  assert.equal(readFileSync(join(ws, 'note.txt'), 'utf8'), 'old text\n');
});

test('a shell deletion leaves a restore point that puts the files back', { skip: harness }, async (t) => {
  const worker = await startScriptedWorker({});
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-restore-'));
  const ws = join(dir, 'ws');
  mkdirSync(ws, { recursive: true });
  const notes = join(ws, 'notes');
  mkdirSync(notes);
  const one = join(notes, 'one.txt'), two = join(notes, 'two.txt');
  writeFileSync(one, 'keep one\n');
  writeFileSync(two, 'keep two\n');
  const bridge = createAgentBridge({
    dataDir: dir,
    localInstances: () => [{ id: 'inst-1', label: 'Scripted', baseUrl: worker.url, modelId: 'scripted-model', context: 32768, slots: 2 }],
    connections: () => [], skillsDir: () => join(dir, 'agent', 'skills-live'), env: { ...process.env, NOSTROMA_AGENT: 'harness' }, startTimeoutMs: 90_000,
  });
  t.after(async () => { await bridge.close(); await worker.close(); clean(dir); });
  const shell = process.platform === 'win32' ? 'pwsh' : 'bash';
  const command = process.platform === 'win32' ? 'Remove-Item -Recurse notes' : 'rm -rf notes';
  await bridge.runTurn({ chatId: 'delete1', message: `SCRIPT:call ${shell} ${JSON.stringify({ command, description: 'Remove the notes folder' })}`, workspacePath: ws, mode: 'bypass', onFrame: () => {} });
  assert.equal(existsSync(notes), false, 'the shell removed the folder');
  const points = listCheckpoints({ dir: join(dir, 'checkpoints'), sessionsFile: join(dir, 'agent', 'sessions.json'), chatId: 'delete1' });
  const point = points.find(item => item.files.some(file => file.path === one) && item.files.some(file => file.path === two));
  assert.ok(point, 'a restore point holds both deleted files');
  restoreCheckpoint({ dir: join(dir, 'checkpoints'), sessionsFile: join(dir, 'agent', 'sessions.json'), chatId: 'delete1', checkpointId: point.id });
  assert.equal(readFileSync(one, 'utf8'), 'keep one\n');
  assert.equal(readFileSync(two, 'utf8'), 'keep two\n');
});

test('the learn command saves a skill through the real Harness (scripted model)', { skip: harness }, async (t) => {
  const worker = await startScriptedWorker({});
  const dir = mkdtempSync(join(tmpdir(), 'nostroma-learn-command-'));
  const ws = join(dir, 'ws');
  mkdirSync(ws, { recursive: true });
  const bridge = createAgentBridge({
    dataDir: dir,
    localInstances: () => [{ id: 'inst-1', label: 'Scripted', baseUrl: worker.url, modelId: 'scripted-model', context: 32768, slots: 2 }],
    connections: () => [], skillsDir: () => join(dir, 'agent', 'skills-live'), env: { ...process.env, NOSTROMA_AGENT: 'harness' }, startTimeoutMs: 90_000,
  });
  t.after(async () => { await bridge.close(); await worker.close(); clean(dir); });
  const frames = [];
  await bridge.learnCommand({ chatId: 'learn1', workspacePath: ws, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.ok(frames.some(frame => frame.type === 'agent-tool' && frame.tool?.name === 'mcp__nostroma-agent__save_skill' && frame.tool.state === 'done'), 'save_skill ran');
  assert.match(readFileSync(join(dir, 'skills', 'conversation-recap', 'SKILL.md'), 'utf8'), /Write five lines/);
});
