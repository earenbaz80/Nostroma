/**
 * P4.2: to-do, questions, present and skills on the own runtime.
 * Pure tests drive the tools (schemas, normalisation, validation, files, skills folder and
 * Settings groups); runtime and bridge tests prove the existing cards, the answer/skip/Stop
 * flow and attach, `skills-used`, the skill catalog and `present` deliverables.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createMoreTools, listModelSkills, skillCatalogMessage } from '../server/agent/own-tools-more.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { presentTool, toolVerb, plainToolError } from '../server/agent/events.mjs';
import { materializeSkills } from '../server/skill-files.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-more-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (check, ms = 4000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('condition was not met in time');
    await delay(5);
  }
};
const LOCAL = [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }];
const envOwn = () => ({ ...process.env, NOSTROMA_AGENT: 'own' });
const toolView = (over = {}) => ({
  off: new Set(), scope: { groups: {}, tools: {} },
  search: { provider: 'builtin', key: '' }, webWithoutAsking: false, browserEnabled: false, ...over,
});
const runJson = async (registry, name, args, context) => JSON.parse(await registry.runTool(name, args, context));

test('own more tools: todo_write normalises the list, allows parallel work and rejects bad items', async () => {
  const view = toolView();
  const definitions = createMoreTools({ tools: () => view });
  const registry = createOwnTools({ definitions, tools: () => view });
  assert.deepEqual(registry.names(), ['todo_write', 'ask_user_question', 'present', 'skill']);

  const done = await runJson(registry, 'todo_write', { todos: [
    { content: '  first step  ', status: 'in_progress' },
    { content: 'second step', status: 'in_progress' },
    { content: 'last step', status: 'completed' },
  ] });
  assert.equal(done.ok, true);
  assert.deepEqual(done.todos, [
    { content: 'first step', status: 'in_progress' },
    { content: 'second step', status: 'in_progress' },
    { content: 'last step', status: 'completed' },
  ], 'items are trimmed and several in_progress tasks are allowed');
  assert.deepEqual(done.counts, { pending: 0, inProgress: 2, completed: 1 });
  assert.equal(done.output, 'Updated todo list: 0 pending, 2 in progress, 1 completed.');

  const empty = await runJson(registry, 'todo_write', { todos: [{ content: '   ', status: 'pending' }] });
  assert.equal(empty.ok, false);
  assert.match(empty.error.message, /non-empty/);
  const duplicate = await runJson(registry, 'todo_write', { todos: [
    { content: 'same', status: 'pending' }, { content: 'same', status: 'completed' },
  ] });
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error.message, /duplicate content/);
  const badStatus = await runJson(registry, 'todo_write', { todos: [{ content: 'x', status: 'doing' }] });
  assert.equal(badStatus.ok, false);
  assert.match(badStatus.error.message, /one of/);

  const offView = toolView({ off: new Set(['todo', 'questions', 'present', 'skills']) });
  const off = createOwnTools({ definitions: createMoreTools({ tools: () => offView }), tools: () => offView });
  assert.deepEqual(off.names(), [], 'switched-off groups are not offered');
});

test('own more tools: ask_user_question maps multi_select, returns answers and validates empty questions', async () => {
  const view = toolView();
  const seen = [];
  const registry = createOwnTools({
    definitions: createMoreTools({
      tools: () => view,
      askUser: async ({ callId, questions }) => {
        seen.push({ callId, questions });
        return { ok: true, answers: [{ id: 'q1', selected: ['Blue'], custom: 'and green' }] };
      },
    }),
    tools: () => view,
  });
  const result = await runJson(registry, 'ask_user_question', {
    questions: [{
      id: 'q1', question: 'Which colours?', header: 'Colour',
      options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue' }], multi_select: true,
    }],
  }, { callId: 'call-1' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.answers, [{ id: 'q1', selected: ['Blue'], custom: 'and green' }]);
  assert.equal(result.output, JSON.stringify({ answers: result.answers }));
  assert.equal(seen[0].callId, 'call-1');
  assert.equal(seen[0].questions[0].multiSelect, true);
  assert.equal(seen[0].questions[0].options[1].label, 'Blue');

  const empty = await runJson(registry, 'ask_user_question', { questions: [] });
  assert.equal(empty.ok, false);
  assert.equal(empty.error.code, 'EMPTY_QUESTIONS');
  assert.match(empty.error.message, /at least one question/);
  const noText = await runJson(registry, 'ask_user_question', { questions: [{ id: 'q1', question: '  ' }] });
  assert.equal(noText.ok, false);
  assert.match(noText.error.message, /id and question text/);
  const noProvider = createOwnTools({ definitions: createMoreTools({ tools: () => view }), tools: () => view });
  const refused = await runJson(noProvider, 'ask_user_question', { questions: [{ id: 'q1', question: 'Proceed?' }] });
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'NO_PROVIDER');
});

test('own more tools: present accepts existing regular files in the chat folder and refuses the rest', async t => {
  const workspace = tempDir(t, 'nostroma-present-ws-');
  writeFileSync(join(workspace, 'report.md'), '# Report\n');
  mkdirSync(join(workspace, 'folder'));
  const outside = tempDir(t, 'nostroma-present-out-');
  writeFileSync(join(outside, 'secret.txt'), 'secret');

  const view = toolView();
  const registry = createOwnTools({ definitions: createMoreTools({ tools: () => view }), tools: () => view });
  const result = await runJson(registry, 'present', {
    files: [{ path: 'report.md', description: 'The final report' }],
  }, { workspace, turnNumber: 3 });
  assert.equal(result.ok, true);
  assert.equal(result.turn, 3);
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].path, realpathSync(join(workspace, 'report.md')));
  assert.equal(isAbsolute(result.files[0].path), true);
  assert.equal(result.files[0].description, 'The final report');
  assert.equal(result.output, `Presented ${result.files[0].path}`);

  for (const [args, pattern] of [
    [{ files: [] }, /accepts 1 to 8 files/],
    [{ files: Array.from({ length: 9 }, () => ({ path: 'report.md' })) }, /accepts 1 to 8 files/],
    [{ files: [{ path: '' }] }, /non-empty file path/],
    [{ files: [{ path: 'missing.md' }] }, /file not found/],
    [{ files: [{ path: 'folder' }] }, /not a regular file/],
    [{ files: [{ path: join(outside, 'secret.txt') }] }, /outside this chat's folder/],
  ]) {
    const failed = await runJson(registry, 'present', args, { workspace, turnNumber: 1 });
    assert.equal(failed.ok, false, JSON.stringify(args));
    assert.match(failed.error.message, pattern);
  }
  const noWorkspace = await runJson(registry, 'present', { files: [{ path: 'report.md' }] }, {});
  assert.equal(noWorkspace.ok, false);
  assert.match(noWorkspace.error.message, /no folder/);
});

test('own more tools: skill reads the live folder dynamically, hides disabled skills and reports plain errors', async t => {
  const live = tempDir(t, 'nostroma-skills-live-');
  const list = [
    { id: 'my-directory-opener', name: 'Directory opener', description: 'Opens folders', body: 'Open the Downloads folder.', enabled: true },
    { id: 'commit-messages', name: 'Commit messages', description: 'Writes commits', body: 'Write them well.', enabled: false },
  ];
  materializeSkills(live, list);
  const view = toolView();
  const registry = createOwnTools({ definitions: createMoreTools({ skillsDir: live, tools: () => view }), tools: () => view });

  const visible = listModelSkills(live);
  assert.deepEqual(visible.map(skill => skill.name), ['directory-opener']);
  const catalog = skillCatalogMessage(visible);
  assert.match(catalog, /- `directory-opener`: Directory opener\. Opens folders/);
  assert.doesNotMatch(catalog, /commit-messages/);

  const loaded = await runJson(registry, 'skill', { name: 'directory-opener' });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.name, 'directory-opener');
  assert.equal(loaded.provider, 'filesystem');
  assert.equal(loaded.content, 'Open the Downloads folder.');
  assert.match(loaded.output, /<skill_content name="directory-opener">/);
  assert.equal(loaded.resourceBase.kind, 'directory');

  const hidden = await runJson(registry, 'skill', { name: 'commit-messages' });
  assert.equal(hidden.ok, false);
  assert.match(hidden.error.message, /not available for model invocation/);
  const unknown = await runJson(registry, 'skill', { name: 'not-a-skill' });
  assert.equal(unknown.ok, false);
  assert.match(unknown.error.message, /unknown or no longer available/);
  assert.equal(plainToolError(unknown.error.message), 'That skill is not available.');
  const invalid = await runJson(registry, 'skill', { name: '../outside' });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error.message, /invalid skill name/);

  list.push({ id: 'my-release-notes', name: 'Release notes', description: 'Writes release notes', body: 'Start with one line.', enabled: true });
  materializeSkills(live, list);
  assert.ok(listModelSkills(live).some(skill => skill.name === 'release-notes'), 'a skill added later is in the catalog without a restart');
  const later = await runJson(registry, 'skill', { name: 'release-notes' });
  assert.equal(later.ok, true);
  assert.equal(later.content, 'Start with one line.');

  const offView = toolView({ off: new Set(['skills']) });
  const off = createOwnTools({ definitions: createMoreTools({ skillsDir: live, tools: () => offView }), tools: () => offView });
  assert.equal(off.isAvailable('skill'), false);
});

test('own more tools: the existing cards say what these tools do, with no raw JSON', () => {
  const todo = presentTool({ callId: 't1', name: 'todo_write', args: { todos: [{ content: 'Check the build', status: 'pending' }] } });
  assert.equal(todo.preview, 'Check the build');
  assert.equal(todo.effect, 'Updates its to-do list.');
  assert.equal(toolVerb('todo_write', 'done'), 'Updated its to-do list');
  const ask = presentTool({ callId: 'q1', name: 'ask_user_question', args: { questions: [{ id: 'q1', question: 'Which colour?' }] } });
  assert.equal(ask.preview, 'Which colour?');
  assert.equal(toolVerb('ask_user_question', 'done'), 'Asked you a question');
  assert.equal(ask.scope, 'read');
  const present = presentTool({ callId: 'p1', name: 'present', args: { files: [{ path: 'report.md' }, { path: 'notes.md' }] } });
  assert.equal(present.preview, 'report.md; notes.md');
  assert.equal(toolVerb('present', 'done'), 'Showed you a result');
  const skill = presentTool({ callId: 's1', name: 'skill', args: { name: 'directory-opener' } });
  assert.equal(skill.preview, 'directory-opener');
  assert.equal(toolVerb('skill', 'done'), 'Loaded your skill');
});

test('own runtime: to-do, present and skill cards, deliverables, skills-used and the live catalog work together', async t => {
  const dataDir = tempDir(t);
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  writeFileSync(join(workspace, 'report.md'), '# Final report\n');
  const live = join(dataDir, 'skills-live');
  const list = [{ id: 'my-directory-opener', name: 'Directory opener', description: 'Opens folders', body: 'Open the Downloads folder.', enabled: true }];
  materializeSkills(live, list);
  const frames = [];
  const requests = [];
  const calls = [
    { id: 't1', name: 'todo_write', args: { todos: [{ content: 'Plan', status: 'completed' }, { content: 'Build', status: 'in_progress' }] } },
    { id: 'p1', name: 'present', args: { files: [{ path: 'report.md', description: 'Final report' }] } },
    { id: 's1', name: 'skill', args: { name: 'directory-opener' } },
  ];
  let round = 0;
  const stream = async ({ messages, tools }) => {
    requests.push({ messages: [...messages], tools });
    if (round < calls.length) {
      const call = calls[round++];
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: call.id, name: call.name, arguments: JSON.stringify(call.args) }],
      };
    }
    return { content: 'Done.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const view = toolView();
  const runtime = createOwnRuntime({ dataDir, localInstances: () => LOCAL, tools: () => view, skillsDir: () => live, stream });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({ chatId: 'chat-more', message: 'do the work', workspacePath: workspace, mode: 'bypass', onFrame: frame => frames.push(frame) });
  assert.equal(result.error, undefined);

  const cards = frames.filter(frame => frame.type === 'agent-tool').map(frame => frame.tool);
  const todoCard = cards.filter(card => card.name === 'todo_write').at(-1);
  assert.equal(todoCard.state, 'done');
  assert.equal(todoCard.result, 'Updated todo list: 0 pending, 1 in progress, 1 completed.');
  assert.doesNotMatch(todoCard.preview, /^\{/);

  const presentCard = cards.filter(card => card.name === 'present').at(-1);
  assert.equal(presentCard.state, 'done');
  assert.equal(presentCard.verb, 'Showed you a result');
  assert.match(presentCard.preview, /report\.md/);
  assert.match(presentCard.result, /^Presented /);
  const delivered = frames.filter(frame => frame.type === 'deliverable');
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].path, 'report.md');
  assert.equal(delivered[0].name, 'report.md');
  assert.ok(frames.indexOf(delivered[0]) < frames.findIndex(frame => frame.type === 'done'), 'the presented file arrives before the closing frame');

  const skillCard = cards.filter(card => card.name === 'skill').at(-1);
  assert.equal(skillCard.state, 'done');
  assert.equal(skillCard.verb, 'Loaded your skill');
  assert.match(skillCard.result, /Open the Downloads folder\./);
  const used = frames.filter(frame => frame.type === 'skills-used');
  assert.equal(used.length, 1);
  assert.deepEqual(used[0].skills, [{ name: 'Directory opener', description: 'Opens folders' }]);
  assert.ok(frames.indexOf(used[0]) > frames.indexOf(frames.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'skill' && frame.tool.state === 'done')[0]), 'skills-used follows the finished skill card');

  const firstText = JSON.stringify(requests[0].messages);
  assert.match(firstText, /directory-opener/);
  assert.match(firstText, /available_skills/);
  assert.match(firstText, /Opens folders/);
  const toolResults = requests.map(request => request.messages.filter(message => message.role === 'tool').at(-1)).filter(Boolean);
  assert.match(toolResults[0].content, /Updated todo list/);
  assert.match(toolResults[1].content, /Final report/);
  assert.match(toolResults[2].content, /Open the Downloads folder\./);

  list.push({ id: 'my-release-notes', name: 'Release notes', description: 'Writes release notes', body: 'Start with one line.', enabled: true });
  materializeSkills(live, list);
  await runtime.runTurn({ chatId: 'chat-more', message: 'next', workspacePath: workspace, mode: 'bypass', onFrame: () => {} });
  assert.match(JSON.stringify(requests.at(-1).messages), /release-notes/, 'a skill saved later reaches the next message without a restart');
});

test('own runtime: switched-off to-do, questions, present and skills are not offered and no skill catalog is sent', async t => {
  const dataDir = tempDir(t);
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  const live = join(dataDir, 'skills-live');
  materializeSkills(live, [{ id: 'my-directory-opener', name: 'Directory opener', description: 'Opens folders', body: 'Open the folders.', enabled: true }]);
  const requests = [];
  const stream = async ({ messages, tools }) => {
    requests.push({ messages: [...messages], tools: tools ?? [] });
    return { content: 'Hi.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const view = toolView({ off: new Set(['todo', 'questions', 'present', 'skills']) });
  const runtime = createOwnRuntime({ dataDir, localInstances: () => LOCAL, tools: () => view, skillsDir: () => live, stream });
  t.after(() => runtime.close());
  await runtime.runTurn({ chatId: 'chat-off', message: 'hello', workspacePath: workspace, onFrame: () => {} });
  const names = requests[0].tools.map(tool => tool.function.name);
  for (const name of ['todo_write', 'ask_user_question', 'present', 'skill']) assert.equal(names.includes(name), false, `${name} is off`);
  assert.equal(JSON.stringify(requests[0].messages).includes('directory-opener'), false, 'no skill catalog when skills are off');
});

test('own runtime: a question with no answerer is not asked and returns an error the model reads', async t => {
  const dataDir = tempDir(t);
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  const frames = [];
  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(messages);
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'q1', name: 'ask_user_question', arguments: JSON.stringify({ questions: [{ id: 'c', question: 'Proceed?' }] }) }],
      };
    }
    return { content: 'Carried on.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({ dataDir, localInstances: () => LOCAL, tools: () => toolView(), canAsk: false, stream });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({ chatId: 'chat-no-ask', message: 'ask', workspacePath: workspace, onFrame: frame => frames.push(frame) });
  assert.equal(result.error, undefined);
  assert.equal(frames.some(frame => frame.type === 'agent-question'), false);
  const card = frames.filter(frame => frame.type === 'agent-tool').at(-1).tool;
  assert.equal(card.name, 'ask_user_question');
  assert.equal(card.state, 'error');
  assert.match(card.result, /no user-questions answerer accepted the request/);
  const toolMessage = requests[1].find(message => message.role === 'tool');
  assert.match(toolMessage.content, /NO_PROVIDER/);
});

test('bridge own questions: answer, invalid answer, repeat answer, skip, attach and Stop use the existing answer flow', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const workspace = join(dataDir, 'project');
  mkdirSync(workspace);
  const bridge = createAgentBridge({
    dataDir, localInstances: () => LOCAL.map(instance => ({ ...instance, baseUrl: worker.url })),
    connections: () => [], env: envOwn(),
  });
  t.after(() => bridge.close());

  const frames = [];
  const running = bridge.runTurn({ chatId: 'chat-ask', message: 'SCRIPT:ask', workspacePath: workspace, mode: 'bypass', onFrame: frame => frames.push(frame) });
  await waitFor(() => frames.some(frame => frame.type === 'agent-question'));
  const asked = frames.find(frame => frame.type === 'agent-question');
  assert.equal(asked.questions[0].id, 'q1');
  assert.equal(asked.questions[0].question, 'Which colour?');
  assert.deepEqual(asked.questions[0].options.map(option => option.label), ['Red', 'Blue']);
  const runningCard = frames.filter(frame => frame.type === 'agent-tool').at(-1).tool;
  assert.equal(runningCard.name, 'ask_user_question');
  assert.equal(runningCard.state, 'running');
  assert.equal(runningCard.preview, 'Which colour?');

  const attached = [];
  const live = bridge.attach({ chatId: 'chat-ask', onFrame: frame => attached.push(frame) });
  assert.equal(live?.live, true);
  await delay(10);
  const replayed = attached.find(frame => frame.type === 'agent-question');
  assert.ok(replayed, 'a page that comes back sees the waiting question');
  assert.equal(replayed.callId, asked.callId);

  await assert.rejects(bridge.answerQuestion({
    chatId: 'chat-ask', callId: asked.callId, answers: [{ id: 'q1', selected: ['Green'] }],
  }), /Answer every question/);
  await bridge.answerQuestion({ chatId: 'chat-ask', callId: asked.callId, answers: [{ id: 'q1', selected: ['Blue'] }] });
  const result = await running;
  assert.equal(result.error, undefined);
  assert.equal(result.cancelled, undefined);
  assert.equal(attached.at(-1).type, 'done', 'after attach, the rest of the turn goes to the new page');
  const answeredCard = attached.filter(frame => frame.type === 'agent-tool' && frame.tool.name === 'ask_user_question').at(-1).tool;
  assert.equal(answeredCard.state, 'done');
  assert.equal(answeredCard.verb, 'Asked you a question');
  assert.match(answeredCard.result, /Blue/);
  const body = JSON.parse(worker.requests.at(-1).raw);
  const toolMessage = body.messages.filter(message => message.role === 'tool').at(-1);
  assert.deepEqual(JSON.parse(toolMessage.content).answers, [{ id: 'q1', selected: ['Blue'] }]);
  await assert.rejects(bridge.answerQuestion({ chatId: 'chat-ask', callId: asked.callId, skip: true }), /already answered/);

  const skippedFrames = [];
  const skippedRun = bridge.runTurn({ chatId: 'chat-skip', message: 'SCRIPT:ask', workspacePath: workspace, mode: 'bypass', onFrame: frame => skippedFrames.push(frame) });
  await waitFor(() => skippedFrames.some(frame => frame.type === 'agent-question'));
  const skipped = skippedFrames.find(frame => frame.type === 'agent-question');
  assert.deepEqual(await bridge.answerQuestion({ chatId: 'chat-skip', callId: skipped.callId, skip: true }), { ok: true, skipped: true });
  const skipResult = await skippedRun;
  assert.equal(skipResult.error, undefined);
  assert.equal(skippedFrames.at(-1).type, 'done');
  const skipBody = JSON.parse(worker.requests.at(-1).raw);
  const skipTool = JSON.parse(skipBody.messages.filter(message => message.role === 'tool').at(-1).content);
  assert.deepEqual(skipTool.answers, [{ id: 'q1', selected: [] }]);

  const stopFrames = [];
  const stopRun = bridge.runTurn({ chatId: 'chat-stop-ask', message: 'SCRIPT:ask', workspacePath: workspace, mode: 'bypass', onFrame: frame => stopFrames.push(frame) });
  await waitFor(() => stopFrames.some(frame => frame.type === 'agent-question'));
  const stopAsked = stopFrames.find(frame => frame.type === 'agent-question');
  const stopped = await bridge.stop('chat-stop-ask', { waitMs: 5000 });
  assert.equal(stopped.stopped, true);
  const stopResult = await stopRun;
  assert.equal(stopResult.cancelled, true);
  assert.ok(stopFrames.some(frame => frame.type === 'agent-question-end' && frame.callId === stopAsked.callId), 'Stop takes the question card away');
  assert.equal(stopFrames.filter(frame => frame.type === 'done').at(-1).cancelled, true);
  assert.equal(stopFrames.some(frame => frame.type === 'error'), false);
});
