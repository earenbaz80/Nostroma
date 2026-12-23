/**
 * P2.1: project instructions are opt-in, read only from the chat folder, capped at 64 KB, and the
 * built system prompt is frozen for the chat so it stays byte-stable across turns.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime, systemPrompt } from '../server/agent/own-loop.mjs';
import { baseSystemPrompt, readProjectInstructions } from '../server/agent/own-prompt.mjs';
import { INSTRUCTIONS_MAX_BYTES } from '../server/agent/project-instructions.mjs';

const tempDir = (t, prefix = 'nostroma-own-prompt-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];

function ownRuntime(t, { stream, tools } = {}) {
  const dataDir = tempDir(t);
  const runtime = createOwnRuntime({
    dataDir,
    localInstances: () => LOCAL,
    ...(stream ? { stream } : {}),
    ...(tools ? { tools } : {}),
  });
  t.after(() => runtime.close());
  return { runtime, dataDir };
}
const echoStream = requests => async ({ messages }) => {
  requests.push(structuredClone(messages));
  return { content: 'ok', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
};

test('own prompt: base prompt names folder, OS and shell, and has no instructions when the switch is off', t => {
  const dir = tempDir(t);
  writeFileSync(join(dir, 'AGENTS.md'), 'SECRET-PROJECT-WORD\n');
  const base = systemPrompt(dir);
  assert.equal(base, baseSystemPrompt(dir));
  assert.ok(base.includes(dir));
  assert.match(base, /Windows|macOS|Linux/);
  assert.match(base, /PowerShell|bash/);
  assert.equal(base.includes('SECRET-PROJECT-WORD'), false, 'off: nothing is read into the prompt');
  assert.equal(systemPrompt(dir, { projectInstructions: false }), base);
  assert.equal(systemPrompt(null), baseSystemPrompt(null));
});

test('own prompt: project instructions come only from the chat folder, both files in order, capped at 64 KB', t => {
  const root = tempDir(t);
  const project = join(root, 'project');
  const nested = join(project, 'nested');
  const outside = join(root, 'outside');
  mkdirSync(nested, { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(root, 'AGENTS.md'), 'PARENT-WORD\n');
  writeFileSync(join(project, 'AGENTS.md'), 'AGENTS-WORD\n');
  writeFileSync(join(project, 'CLAUDE.md'), 'CLAUDE-WORD\n');
  writeFileSync(join(outside, 'README.md'), 'not instructions\n');

  const files = readProjectInstructions(project);
  assert.deepEqual(files.map(file => file.name), ['AGENTS.md', 'CLAUDE.md']);
  assert.equal(files[0].text, 'AGENTS-WORD\n');
  assert.equal(files[0].clipped, false);

  const prompt = systemPrompt(project, { projectInstructions: true });
  assert.ok(prompt.includes('AGENTS-WORD'));
  assert.ok(prompt.includes('CLAUDE-WORD'));
  assert.ok(prompt.indexOf('AGENTS-WORD') < prompt.indexOf('CLAUDE-WORD'));
  assert.ok(prompt.includes('--- AGENTS.md ---'));
  assert.ok(prompt.includes('--- CLAUDE.md ---'));
  assert.equal(prompt.includes('PARENT-WORD'), false, 'parent folders are never read');

  assert.equal(systemPrompt(nested, { projectInstructions: true }), baseSystemPrompt(nested), 'a folder without its own files gets nothing, even under a project with instructions');
  assert.equal(systemPrompt(outside, { projectInstructions: true }), baseSystemPrompt(outside), 'a chat outside a project gets nothing');
  assert.equal(systemPrompt(null, { projectInstructions: true }), baseSystemPrompt(null), 'no folder gets nothing');

  const big = `${'A'.repeat(INSTRUCTIONS_MAX_BYTES)}TAIL-AFTER-CAP`;
  writeFileSync(join(project, 'AGENTS.md'), big);
  const capped = readProjectInstructions(project).find(file => file.name === 'AGENTS.md');
  assert.equal(capped.clipped, true);
  assert.equal(capped.text.length, INSTRUCTIONS_MAX_BYTES);
  assert.equal(capped.text.includes('TAIL-AFTER-CAP'), false, 'only the first 64 KB is read');
  const cappedPrompt = systemPrompt(project, { projectInstructions: true });
  assert.ok(cappedPrompt.includes('Only the first 64 KB of AGENTS.md is included.'));
  assert.equal(cappedPrompt.includes('TAIL-AFTER-CAP'), false);
});

test('own prompt: switch off reads nothing; switch on sends the project file to the model', async t => {
  const project = tempDir(t);
  writeFileSync(join(project, 'AGENTS.md'), 'The project word is TULIP-427.\n');

  const offRequests = [];
  const off = ownRuntime(t, { stream: echoStream(offRequests), tools: () => ({ projectInstructions: false }) });
  await off.runtime.runTurn({ chatId: 'chat-off', message: 'hi', workspacePath: project, onFrame: () => {} });
  const offPrompt = offRequests[0][0].content;
  assert.equal(offPrompt, baseSystemPrompt(project));
  assert.equal(offPrompt.includes('TULIP-427'), false);

  const onRequests = [];
  const on = ownRuntime(t, { stream: echoStream(onRequests), tools: () => ({ projectInstructions: true }) });
  await on.runtime.runTurn({ chatId: 'chat-on', message: 'hi', workspacePath: project, onFrame: () => {} });
  assert.equal(onRequests[0][0].role, 'system');
  assert.ok(onRequests[0][0].content.includes('TULIP-427'));
  assert.ok(onRequests[0][0].content.includes('AGENTS.md'));
});

test('own prompt: the system prompt stays byte-stable for the chat even if the file or switch changes', async t => {
  const project = tempDir(t);
  writeFileSync(join(project, 'AGENTS.md'), 'FIRST-WORD\n');
  const requests = [];
  let instructionsOn = true;
  const { runtime } = ownRuntime(t, {
    stream: echoStream(requests),
    tools: () => ({ projectInstructions: instructionsOn }),
  });

  await runtime.runTurn({ chatId: 'chat-stable', message: 'first', workspacePath: project, onFrame: () => {} });
  const firstPrompt = requests[0][0].content;
  assert.ok(firstPrompt.includes('FIRST-WORD'));

  writeFileSync(join(project, 'AGENTS.md'), 'SECOND-WORD\n');
  instructionsOn = false;
  await runtime.runTurn({ chatId: 'chat-stable', message: 'second', workspacePath: project, onFrame: () => {} });
  assert.equal(requests[1][0].content, firstPrompt, 'the prompt does not change mid-chat');
  assert.ok(requests[1][0].content.includes('FIRST-WORD'));
  assert.equal(requests[1][0].content.includes('SECOND-WORD'), false);

  writeFileSync(join(project, 'AGENTS.md'), 'THIRD-WORD\n');
  instructionsOn = true;
  await runtime.runTurn({ chatId: 'chat-new', message: 'new chat', workspacePath: project, onFrame: () => {} });
  assert.ok(requests[2][0].content.includes('THIRD-WORD'), 'a new chat reads the current file');

  instructionsOn = false;
  await runtime.runTurn({ chatId: 'chat-new-off', message: 'new chat off', workspacePath: project, onFrame: () => {} });
  assert.equal(requests[3][0].content, baseSystemPrompt(project), 'with the switch off a new chat gets no instructions');

  runtime.forget('chat-stable');
  instructionsOn = true;
  writeFileSync(join(project, 'AGENTS.md'), 'FOURTH-WORD\n');
  await runtime.runTurn({ chatId: 'chat-stable', message: 'new session', workspacePath: project, onFrame: () => {} });
  assert.ok(requests[4][0].content.includes('FOURTH-WORD'), 'forget clears the frozen prompt for a fresh session');
});

test('own prompt: nested instruction paths are hinted when on, contents stay out and the added cost is bounded', t => {
  const project = tempDir(t);
  mkdirSync(join(project, 'packages', 'app'), { recursive: true });
  mkdirSync(join(project, 'ignored'), { recursive: true });
  writeFileSync(join(project, '.gitignore'), 'ignored/\n');
  writeFileSync(join(project, 'AGENTS.md'), 'ROOT-RULE\n');
  writeFileSync(join(project, 'packages', 'app', 'AGENTS.md'), 'NESTED-SECRET-RULE\n');
  writeFileSync(join(project, 'ignored', 'AGENTS.md'), 'IGNORED-RULE\n');

  const off = systemPrompt(project, { projectInstructions: false });
  const on = systemPrompt(project, { projectInstructions: true });
  assert.equal(off, baseSystemPrompt(project));
  assert.ok(on.includes('ROOT-RULE'));
  assert.ok(on.includes('packages/app/AGENTS.md'));
  assert.equal(on.includes('NESTED-SECRET-RULE'), false, 'nested contents are read by the read tool, not injected into the prompt');
  assert.equal(on.includes('IGNORED-RULE'), false);
  assert.equal(on.includes('ignored/AGENTS.md'), false, 'ignored instruction files are not hinted');
  const addedChars = on.length - off.length;
  assert.ok(addedChars > 0);
  assert.ok(addedChars < 2_000, `nested hints stay compact (added ${addedChars} characters)`);

  const nestedOnly = tempDir(t);
  mkdirSync(join(nestedOnly, 'packages', 'app'), { recursive: true });
  writeFileSync(join(nestedOnly, 'packages', 'app', 'CLAUDE.md'), 'NESTED-ONLY-RULE\n');
  const nestedPrompt = systemPrompt(nestedOnly, { projectInstructions: true });
  assert.ok(nestedPrompt.includes('packages/app/CLAUDE.md'));
  assert.equal(nestedPrompt.includes('NESTED-ONLY-RULE'), false);
  assert.equal(systemPrompt(nestedOnly, { projectInstructions: false }), baseSystemPrompt(nestedOnly));
});

test('own prompt: read tool results carry the nested instruction hint only when the switch is on', async t => {
  const project = tempDir(t);
  mkdirSync(join(project, 'packages', 'app', 'src'), { recursive: true });
  writeFileSync(join(project, 'packages', 'app', 'AGENTS.md'), 'APP-RULES\n');
  writeFileSync(join(project, 'packages', 'app', 'src', 'x.js'), 'export const x = 1;\n');
  const makeStream = requests => async ({ messages, tools }) => {
    requests.push(structuredClone(messages));
    if (messages.some(message => message.role === 'tool')) {
      return { content: 'Read it.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
    }
    assert.ok(Array.isArray(tools) && tools.some(tool => tool.function?.name === 'read'));
    return {
      content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
      toolCalls: [{ id: 'read-1', name: 'read', arguments: JSON.stringify({ file_path: 'packages/app/src/x.js' }) }],
    };
  };
  const offRequests = [];
  const off = ownRuntime(t, { stream: makeStream(offRequests), tools: () => ({ projectInstructions: false }) });
  await off.runtime.runTurn({ chatId: 'hint-off', message: 'look', workspacePath: project, onFrame: () => {} });
  const offResult = offRequests[1]?.find(message => message.role === 'tool');
  assert.ok(offResult, 'the read result was sent back to the model');
  assert.equal(offResult.content.includes('projectHint'), false);

  const onRequests = [];
  const on = ownRuntime(t, { stream: makeStream(onRequests), tools: () => ({ projectInstructions: true }) });
  await on.runtime.runTurn({ chatId: 'hint-on', message: 'look', workspacePath: project, onFrame: () => {} });
  const onResult = onRequests[1]?.find(message => message.role === 'tool');
  assert.ok(onResult, 'the read result was sent back to the model');
  const parsed = JSON.parse(onResult.content);
  assert.equal(parsed.instructionFile, 'packages/app/AGENTS.md');
  assert.match(parsed.projectHint, /packages\/app\/AGENTS\.md/);
});

test('own prompt: no folder and a folder without instruction files send the base prompt even with the switch on', async t => {
  const outside = tempDir(t);
  const requests = [];
  const { runtime, dataDir } = ownRuntime(t, { stream: echoStream(requests), tools: () => ({ projectInstructions: true }) });
  await runtime.runTurn({ chatId: 'chat-none', message: 'hi', workspacePath: null, onFrame: () => {} });
  assert.equal(requests[0][0].content, baseSystemPrompt(null));
  await runtime.runTurn({ chatId: 'chat-outside', message: 'hi', workspacePath: outside, onFrame: () => {} });
  assert.equal(requests[1][0].content, baseSystemPrompt(outside));
  assert.equal(requests[1][0].content.includes(dataDir), false, 'no other chat folder leaks into the prompt');
});
