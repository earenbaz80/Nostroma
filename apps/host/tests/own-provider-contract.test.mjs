/**
 * Stable provider contract: provider-specific request fields and behaviour live behind adapters.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { OWN_PROVIDERS, providerContract, providerFor } from '../server/agent/own-providers.mjs';
import { buildOwnRequest, readsPictures, thinkingKwargs } from '../server/agent/own-request.mjs';

const local = { kind: 'local', provider: 'nostroma-local', modelId: 'local-m', baseUrl: 'http://127.0.0.1:1/v1', vision: true, supportsMedium: true };
const api = { kind: 'api', provider: 'openai-chat', protocol: 'openai-chat', modelId: 'api-m', baseUrl: 'https://api.example/v1', vision: true };
const anthropic = { kind: 'api', provider: 'anthropic', protocol: 'anthropic', modelId: 'claude-m', baseUrl: 'https://api.anthropic.com', vision: true };

test('provider contract: adapter identity and capabilities are frozen and stable', () => {
  assert.deepEqual(Object.keys(OWN_PROVIDERS).sort(), ['anthropic', 'nostroma-local', 'openai-chat', 'unknown']);
  assert.equal(providerFor(local).id, 'nostroma-local');
  assert.equal(providerFor(api).id, 'openai-chat');
  assert.equal(providerFor(anthropic).id, 'anthropic');
  assert.equal(providerFor({ kind: 'api', protocol: 'anthropic' }).id, 'anthropic');
  assert.equal(providerFor(anthropic).local, false);
  assert.equal(providerFor(anthropic).remote, true);
  assert.equal(Object.isFrozen(OWN_PROVIDERS.anthropic), true);
  assert.equal(providerFor({ modelId: 'm' }).id, 'unknown');
  assert.equal(providerFor({ kind: 'local', provider: 'openai-chat' }).id, 'openai-chat', 'an explicit provider wins');
  assert.equal(Object.isFrozen(OWN_PROVIDERS), true);
  assert.equal(Object.isFrozen(OWN_PROVIDERS['nostroma-local']), true);
  const contract = providerContract(local);
  assert.equal(Object.isFrozen(contract), true);
  assert.deepEqual(contract, {
    id: 'nostroma-local', kind: 'local', local: true, remote: false,
    capabilities: {
      pictureInput: true, thinkingKwargs: true, toolArgumentRepair: true, outputClamping: true,
      promptTokens: true, smallSteps: true, tokenCounting: true,
    },
  });
  assert.equal(providerContract(api).local, false);
  assert.equal(providerContract(api).remote, true);
  assert.equal(providerContract(api).capabilities.thinkingKwargs, false);
  assert.deepEqual(providerContract(anthropic).capabilities, {
    pictureInput: true, thinkingKwargs: false, toolArgumentRepair: false, outputClamping: false,
    promptTokens: false, smallSteps: false, tokenCounting: false,
  });
  assert.equal(providerContract({ ...anthropic, vision: false }).capabilities.pictureInput, false);
  assert.equal(readsPictures({ ...anthropic, reads: false }), false);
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
  assert.equal(readsPictures({ modelId: 'untyped' }), false);
});
