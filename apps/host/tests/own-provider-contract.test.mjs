/**
 * Stable provider contract: provider-specific request fields and behaviour live behind adapters.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { OWN_PROVIDERS, providerContract, providerFor } from '../server/agent/own-providers.mjs';
import { buildOwnRequest, readsPictures, thinkingKwargs } from '../server/agent/own-request.mjs';
import { buildAnthropicRequest } from '../server/agent/own-anthropic.mjs';

const local = { kind: 'local', provider: 'nostroma-local', modelId: 'local-m', baseUrl: 'http://127.0.0.1:1/v1', vision: true, supportsMedium: true };
const api = { kind: 'api', provider: 'openai-chat', protocol: 'openai-chat', modelId: 'api-m', baseUrl: 'https://api.example/v1', vision: true };
const anthropic = { kind: 'api', provider: 'anthropic', protocol: 'anthropic', modelId: 'claude-m', baseUrl: 'https://api.anthropic.com/v1', vision: true };

test('provider contract: adapter identity and capabilities are frozen and stable', () => {
  assert.deepEqual(Object.keys(OWN_PROVIDERS).sort(), ['anthropic', 'nostroma-local', 'openai-chat', 'unknown']);
  assert.equal(providerFor(local).id, 'nostroma-local');
  assert.equal(providerFor(api).id, 'openai-chat');
  assert.equal(providerFor(anthropic).id, 'anthropic');
  assert.equal(providerFor({ modelId: 'm' }).id, 'unknown');
  assert.equal(providerFor({ kind: 'local', provider: 'openai-chat' }).id, 'openai-chat', 'an explicit provider wins');
  assert.equal(Object.isFrozen(OWN_PROVIDERS), true);
  assert.equal(Object.isFrozen(OWN_PROVIDERS['nostroma-local']), true);
  const contract = providerContract(local);
  assert.equal(Object.isFrozen(contract), true);
  assert.deepEqual(contract, {
    id: 'nostroma-local', kind: 'local', local: true, remote: false, promptCache: 'automatic',
    capabilities: {
      pictureInput: true, thinkingKwargs: true, toolArgumentRepair: true, outputClamping: true,
      promptTokens: true, smallSteps: true, tokenCounting: true,
    },
  });
  assert.equal(providerContract(api).local, false);
  assert.equal(providerContract(api).remote, true);
  assert.equal(providerContract(api).capabilities.thinkingKwargs, false);
  assert.equal(providerContract(api).promptCache, 'automatic');
  assert.equal(providerContract(anthropic).promptCache, 'explicit', 'Anthropic uses explicit cache breakpoints');
  assert.equal(providerContract(anthropic).capabilities.thinkingKwargs, false);
  assert.equal(providerFor(null).id, 'unknown');
});

test('provider contract: request body keeps one core shape and isolates local-only fields', () => {
  const messages = [{ role: 'user', content: 'hi' }];
  const tools = [{ type: 'function', function: { name: 'read', parameters: { type: 'object' } } }];
  const localBody = buildOwnRequest({ target: local, messages, tools, maxTokens: 100, temperature: 0, stop: ['<END>'], thinking: 'High' });
  const apiBody = buildOwnRequest({ target: api, messages, tools, maxTokens: 100, temperature: 0.2, stop: ['<END>'], thinking: 'High' });
  for (const key of ['model', 'stream', 'stream_options', 'messages', 'tools', 'max_tokens', 'temperature', 'stop']) {
    assert.equal(Object.hasOwn(localBody, key), true, `local body has ${key}`);
    assert.equal(Object.hasOwn(apiBody, key), true, `api body has ${key}`);
  }
  assert.deepEqual(localBody.chat_template_kwargs, { enable_thinking: true, reasoning_effort: 'high' });
  assert.equal(Object.hasOwn(apiBody, 'chat_template_kwargs'), false, 'API request body never leaks local kwargs');
  assert.equal(Object.hasOwn(apiBody, 'reasoning_effort'), false);
  assert.deepEqual(thinkingKwargs(local, 'Off'), { enable_thinking: false });
  assert.equal(thinkingKwargs(api, 'High'), null);
  assert.equal(readsPictures(local), true);
  assert.equal(readsPictures({ ...local, vision: false }), false);
  assert.equal(readsPictures(api), true);
  assert.equal(readsPictures({ ...api, reads: false }), false);
  assert.equal(readsPictures(anthropic), true);
  assert.equal(readsPictures({ ...anthropic, reads: false }), false);
  assert.equal(readsPictures({ modelId: 'untyped' }), false);
});

test('provider contract: Anthropic request carries tools, tool results and explicit cache breakpoints', () => {
  const messages = [
    { role: 'system', content: 'stable system' },
    { role: 'user', content: 'fix it' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{"file_path":"src/a.js"}' } }] },
    { role: 'tool', tool_call_id: 'call-1', content: '{"ok":true,"content":"x"}' },
    { role: 'tool', tool_call_id: 'gone', content: '{"ok":false,"error":{"message":"missing"}}' },
  ];
  const tools = [
    { type: 'function', function: { name: 'read', description: 'Read a file', parameters: { type: 'object', properties: { file_path: { type: 'string' } } } } },
    { type: 'function', function: { name: 'edit', description: 'Edit a file', parameters: { type: 'object', properties: {} } } },
  ];
  const body = buildAnthropicRequest({ target: anthropic, messages, tools, maxTokens: 2048, temperature: 0.1, promptCache: true });
  assert.equal(body.model, 'claude-m');
  assert.equal(body.max_tokens, 2048);
  assert.equal(body.stream, true);
  assert.deepEqual(body.system, [{ type: 'text', text: 'stable system', cache_control: { type: 'ephemeral' } }]);
  assert.equal(body.tools.length, 2);
  assert.equal(body.tools[0].name, 'read');
  assert.equal(body.tools[0].input_schema.type, 'object');
  assert.deepEqual(body.tools[1].cache_control, { type: 'ephemeral' }, 'only the last tool marks the stable prefix');
  assert.equal(body.tools[0].cache_control, undefined);
  assert.equal(body.messages.length, 3, 'consecutive tool results merge into one user message');
  assert.equal(body.messages[1].content[0].type, 'tool_use');
  assert.deepEqual(body.messages[1].content[0].input, { file_path: 'src/a.js' });
  assert.equal(body.messages[2].content.length, 2);
  assert.equal(body.messages[2].content[0].type, 'tool_result');
  assert.equal(body.messages[2].content[0].tool_use_id, 'call-1');
  assert.equal(body.messages[2].content[1].is_error, true);
  const noCache = buildAnthropicRequest({ target: anthropic, messages, tools, promptCache: false });
  assert.equal(noCache.system[0].cache_control, undefined);
  assert.equal(noCache.tools[1].cache_control, undefined);
});
