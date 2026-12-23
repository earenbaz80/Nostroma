/**
 * P2.4: reasoning effort and pictures through the own route. Local models receive the chat's
 * effort as `chat_template_kwargs`; API connections keep their provider default; unknown or
 * unsupported levels are dropped silently; and a model with pictures off receives no image.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';
import { listOwnRoutes, resolveOwnRoute, streamChat } from '../server/agent/own-model.mjs';
import {
  buildOwnRequest, cleanOwnHistory, readsPictures, thinkingKwargs, userContent,
} from '../server/agent/own-request.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-req-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=';
const localFor = (worker, extra = {}) => [{
  id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768, ...extra,
}];
const bodyOf = request => JSON.parse(request.raw);
const lastMessage = body => body.messages.at(-1);

test('own request: local effort maps to chat_template_kwargs, API keeps its default, unknown levels drop silently', () => {
  const target = { kind: 'local', modelId: 'm', baseUrl: 'http://127.0.0.1:1/v1', vision: true, supportsMedium: true };
  const req = (thinking, t = target) => buildOwnRequest({ target: t, messages: [], thinking });

  assert.deepEqual(req('Off').chat_template_kwargs, { enable_thinking: false });
  assert.equal(Object.hasOwn(req('Off').chat_template_kwargs, 'reasoning_effort'), false);
  assert.deepEqual(req('Low').chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'low' });
  assert.deepEqual(req('Medium').chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'medium' });
  assert.deepEqual(req(null).chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'medium' }, 'the menu default is Medium');
  assert.deepEqual(req('High').chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'high' });
  assert.deepEqual(req('Max').chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'high' });
  assert.deepEqual(req('OFF').chat_template_kwargs, { enable_thinking: false }, 'level names ignore case');
  assert.equal(Object.hasOwn(req('turbo'), 'chat_template_kwargs'), false, 'an unknown level is dropped silently');
  assert.equal(Object.hasOwn(req('turbo'), 'reasoning_effort'), false, 'no top-level effort is sent');

  const noMedium = { ...target, supportsMedium: false };
  assert.deepEqual(req('Medium', noMedium).chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'high' });
  const onlyLow = { ...target, reasoningEfforts: { off: null, low: 'low' } };
  assert.equal(Object.hasOwn(req('High', onlyLow), 'chat_template_kwargs'), false, 'a level the route does not have is dropped');

  const api = { kind: 'api', modelId: 'm', baseUrl: 'https://api.example/v1', vision: true };
  for (const level of ['Off', 'Low', 'Medium', 'High', 'Max', 'turbo']) {
    const body = req(level, api);
    assert.equal(Object.hasOwn(body, 'chat_template_kwargs'), false, `API keeps its default (${level})`);
    assert.equal(Object.hasOwn(body, 'reasoning_effort'), false);
    assert.equal(Object.hasOwn(body, 'enable_thinking'), false);
  }
  assert.equal(req('High', { modelId: 'm' }).chat_template_kwargs, undefined, 'an untyped target never gets local kwargs');

  assert.deepEqual(buildOwnRequest({ target, messages: [{ role: 'user', content: 'hi' }] }), {
    model: 'm', stream: true, stream_options: { include_usage: true }, messages: [{ role: 'user', content: 'hi' }],
    chat_template_kwargs: { enable_thinking: true, reasoning_effort: 'medium' },
  });
  assert.equal(thinkingKwargs(api, 'High'), null);
});

test('own request: routes declare picture input and pictures reach only models that read them', () => {
  const connections = [
    { id: 'c-on', name: 'On', protocol: 'openai-chat', baseUrl: 'https://api.example/v1', models: [{ id: 'm1', name: 'M1' }] },
    { id: 'c-off', name: 'Off', protocol: 'openai-chat', baseUrl: 'https://api.example/v1', models: [{ id: 'm2', name: 'M2', vision: false }] },
    { id: 'c-reads', name: 'Reads', protocol: 'openai-chat', baseUrl: 'https://api.example/v1', models: [{ id: 'm3', name: 'M3', reads: false }] },
  ];
  const local = [
    { id: 'l-on', label: 'On', modelId: 'local-on', baseUrl: 'http://127.0.0.1:1/v1', context: 8192, vision: true, supportsMedium: false },
    { id: 'l-off', label: 'Off', modelId: 'local-off', baseUrl: 'http://127.0.0.1:1/v1', context: 8192, vision: false },
  ];
  const routes = listOwnRoutes({ localInstances: local, connections });
  const byRoute = route => routes.find(r => r.route === route);
  assert.deepEqual(byRoute('own-local').input, ['text', 'image']);
  assert.equal(byRoute('own-local').reasoning, true);
  assert.equal(byRoute('own-local').reasoningEfforts.medium, 'high');
  assert.deepEqual(byRoute('own-local-l-off').input, ['text']);
  assert.deepEqual(byRoute('own-api-c-on').input, ['text', 'image']);
  assert.deepEqual(byRoute('own-api-c-off').input, ['text']);
  assert.deepEqual(byRoute('own-api-c-reads').input, ['text']);
  assert.equal(Object.hasOwn(byRoute('own-api-c-on'), 'reasoningEfforts'), false, 'API routes keep their default');

  const localOn = resolveOwnRoute({ instanceId: 'l-on' }, { localInstances: local, connections });
  const localOff = resolveOwnRoute({ instanceId: 'l-off' }, { localInstances: local, connections });
  const apiOn = resolveOwnRoute({ connectionId: 'c-on', modelId: 'm1' }, { localInstances: local, connections });
  const apiOff = resolveOwnRoute({ connectionId: 'c-off', modelId: 'm2' }, { localInstances: local, connections });
  assert.equal(readsPictures(localOn), true);
  assert.equal(readsPictures(localOff), false);
  assert.equal(readsPictures(apiOn), true, 'pictures are on by default for an API model');
  assert.equal(readsPictures(apiOff), false);
  assert.equal(readsPictures(resolveOwnRoute({ connectionId: 'c-reads', modelId: 'm3' }, { localInstances: local, connections })), false);

  const image = { url: PNG, name: 'one.png' };
  assert.deepEqual(userContent('look', [image], localOn), [
    { type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: PNG } },
  ]);
  assert.equal(userContent('look', [image], localOff), 'look');
  assert.equal(userContent('look', [image], apiOff), 'look');
  assert.equal(userContent('look', [{ url: 'https://example.test/a.png' }], localOn), 'look', 'only validated image data addresses go out');
  assert.deepEqual(userContent('look', [{ url: PNG }, { url: 'data:image/gif;base64,AAAA' }], localOn), [
    { type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: PNG } },
  ]);

  const history = [
    { role: 'user', content: 'old text' },
    { role: 'user', content: [{ type: 'text', text: 'with picture' }, { type: 'image_url', image_url: { url: PNG } }] },
    { role: 'assistant', content: [{ type: 'text', text: 'old answer' }] },
    { role: 'tool', content: 'ignored' },
  ];
  const onHistory = cleanOwnHistory(history, localOn);
  assert.equal(onHistory.length, 3);
  assert.equal(onHistory[0].content, 'old text');
  assert.deepEqual(onHistory[1].content, [
    { type: 'text', text: 'with picture' }, { type: 'image_url', image_url: { url: PNG } },
  ]);
  assert.equal(onHistory[2].content, 'old answer');
  const offHistory = cleanOwnHistory(history, localOff);
  assert.equal(offHistory[1].content, 'with picture', 'a text history message stays, without its picture');
  assert.equal(JSON.stringify(offHistory).includes('image_url'), false);
  assert.equal(JSON.stringify(cleanOwnHistory(history)).includes('image_url'), false);
});

test('own runtime: a local turn sends the chosen effort and picture, and Off turns thinking off', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const runtime = createOwnRuntime({ dataDir, localInstances: () => localFor(worker, { vision: true, supportsMedium: true }) });
  t.after(() => runtime.close());

  const frames = [];
  const first = await runtime.runTurn({
    chatId: 'chat-local-pic', message: 'SCRIPT:echo seen picture', workspacePath: dataDir,
    thinking: 'High', images: [{ url: PNG, name: 'one.png' }], onFrame: frame => frames.push(frame),
  });
  assert.equal(first.error, undefined);
  assert.equal(worker.requests.length, 1);
  const body = bodyOf(worker.requests[0]);
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'high' });
  assert.equal(Object.hasOwn(body, 'reasoning_effort'), false, 'the effort is only in the local format');
  assert.equal(Object.hasOwn(body, 'enable_thinking'), false);
  assert.deepEqual(lastMessage(body), {
    role: 'user',
    content: [
      { type: 'text', text: 'SCRIPT:echo seen picture' },
      { type: 'image_url', image_url: { url: PNG } },
    ],
  });
  assert.equal(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), 'seen picture');
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');

  const second = await runtime.runTurn({
    chatId: 'chat-local-pic', message: 'SCRIPT:echo no picture', workspacePath: dataDir,
    thinking: 'Off', onFrame: () => {},
  });
  assert.equal(second.error, undefined);
  const secondBody = bodyOf(worker.requests[1]);
  assert.deepEqual(secondBody.chat_template_kwargs, { enable_thinking: false });
  assert.equal(Object.hasOwn(secondBody.chat_template_kwargs, 'reasoning_effort'), false);
  assert.equal(lastMessage(secondBody).content, 'SCRIPT:echo no picture');
  assert.equal(worker.requests[1].raw.includes('image_url'), false);

  const third = await runtime.runTurn({
    chatId: 'chat-local-pic', message: 'SCRIPT:echo bad level', workspacePath: dataDir,
    thinking: 'Turbo', onFrame: () => {},
  });
  assert.equal(third.error, undefined);
  const thirdBody = bodyOf(worker.requests[2]);
  assert.equal(Object.hasOwn(thirdBody, 'chat_template_kwargs'), false, 'an unsupported level drops silently');
});

test('own runtime: a local model with pictures off receives no image, including history pictures', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const runtime = createOwnRuntime({ dataDir, localInstances: () => localFor(worker, { vision: false }) });
  t.after(() => runtime.close());

  const frames = [];
  const result = await runtime.runTurn({
    chatId: 'chat-local-off', message: 'SCRIPT:echo text only', workspacePath: dataDir,
    images: [{ url: PNG, name: 'one.png' }],
    history: [
      { role: 'user', content: [{ type: 'text', text: 'earlier words' }, { type: 'image_url', image_url: { url: PNG } }] },
      { role: 'assistant', content: 'earlier reply' },
    ],
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(worker.requests.length, 1);
  const raw = worker.requests[0].raw;
  assert.equal(raw.includes('image_url'), false, 'no picture part is sent');
  assert.equal(raw.includes(PNG), false, 'no picture bytes are sent');
  const body = bodyOf(worker.requests[0]);
  assert.equal(lastMessage(body).content, 'SCRIPT:echo text only');
  assert.equal(body.messages.find(m => m.role === 'user' && m.content === 'earlier words')?.content, 'earlier words', 'history text is kept');
  assert.equal(frames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), 'text only');
  assert.equal(frames.filter(frame => frame.type === 'done').at(-1).finishReason, 'stop');
});

test('own runtime: an API route keeps its reasoning default and sends pictures only when it reads them', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const dataDir = tempDir(t);
  const connections = [{
    id: 'api-1', name: 'API', protocol: 'openai-chat', baseUrl: worker.url, apiKey: '',
    models: [
      { id: 'scripted-off', name: 'Off', contextMax: 32768, vision: false },
      { id: 'scripted-on', name: 'On', contextMax: 32768 },
    ],
  }];
  const runtime = createOwnRuntime({ dataDir, localInstances: () => [], connections: () => connections });
  t.after(() => runtime.close());

  const offFrames = [];
  const off = await runtime.runTurn({
    chatId: 'chat-api-off', choice: { connectionId: 'api-1', modelId: 'scripted-off' },
    message: 'SCRIPT:echo api text', workspacePath: dataDir, thinking: 'High',
    images: [{ url: PNG, name: 'one.png' }],
    history: [{ role: 'user', content: [{ type: 'text', text: 'old api words' }, { type: 'image_url', image_url: { url: PNG } }] }],
    onFrame: frame => offFrames.push(frame),
  });
  assert.equal(off.error, undefined);
  const offBody = bodyOf(worker.requests[0]);
  assert.equal(Object.hasOwn(offBody, 'chat_template_kwargs'), false, 'API route keeps its default');
  assert.equal(Object.hasOwn(offBody, 'reasoning_effort'), false);
  assert.equal(Object.hasOwn(offBody, 'enable_thinking'), false);
  assert.equal(worker.requests[0].raw.includes('image_url'), false);
  assert.equal(worker.requests[0].raw.includes(PNG), false);
  assert.equal(lastMessage(offBody).content, 'SCRIPT:echo api text');
  assert.equal(offBody.messages.some(m => m.content === 'old api words'), true, 'history text survives');
  assert.equal(offFrames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), 'api text');

  const onFrames = [];
  const on = await runtime.runTurn({
    chatId: 'chat-api-on', choice: { connectionId: 'api-1', modelId: 'scripted-on' },
    message: 'SCRIPT:echo api picture', workspacePath: dataDir, thinking: 'High',
    images: [{ url: PNG, name: 'one.png' }], onFrame: frame => onFrames.push(frame),
  });
  assert.equal(on.error, undefined);
  const onBody = bodyOf(worker.requests[1]);
  assert.equal(Object.hasOwn(onBody, 'chat_template_kwargs'), false);
  assert.deepEqual(lastMessage(onBody).content, [
    { type: 'text', text: 'SCRIPT:echo api picture' },
    { type: 'image_url', image_url: { url: PNG } },
  ]);
  assert.equal(onFrames.filter(frame => frame.type === 'delta').map(frame => frame.text).join(''), 'api picture');
});

test('own model: streamChat sends local reasoning kwargs only for a local target', async t => {
  const worker = await startScriptedWorker({ chunkDelayMs: 1 });
  t.after(() => worker.close());
  const result = await streamChat({
    target: { kind: 'local', baseUrl: worker.url, modelId: 'scripted-model', thinkingEffort: true },
    messages: [{ role: 'user', content: 'SCRIPT:echo local stream' }],
    thinking: 'Low',
  });
  assert.equal(result.content, 'local stream');
  assert.deepEqual(bodyOf(worker.requests[0]).chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'low' });

  const apiResult = await streamChat({
    target: { kind: 'api', baseUrl: worker.url, modelId: 'scripted-model' },
    messages: [{ role: 'user', content: 'SCRIPT:echo api stream' }],
    thinking: 'Low',
  });
  assert.equal(apiResult.content, 'api stream');
  assert.equal(Object.hasOwn(bodyOf(worker.requests[1]), 'chat_template_kwargs'), false);
});
