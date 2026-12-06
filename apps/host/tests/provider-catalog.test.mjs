/** The provider list behind Settings → Models: the curated providers Nostroma speaks, the local model servers, and the
 *  models.dev catalog opencode reads. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDER_CATALOG, normalizeBaseUrl } from '../server/model-providers.mjs';
import { MODELS_DEV_PROVIDERS, MODELS_DEV_DOCS } from '../server/provider-catalog.mjs';

test('the catalog merges the models.dev list once, and keeps the protocol of every provider Nostroma knew', () => {
  const ids = PROVIDER_CATALOG.map(p => p.id);
  assert.equal(new Set(ids).size, ids.length, 'no provider appears twice');
  const addresses = PROVIDER_CATALOG.map(p => p.baseUrl).filter(Boolean);
  assert.equal(new Set(addresses).size, addresses.length, 'no address appears twice');
  for (const id of ['openai', 'anthropic', 'openrouter', 'groq', 'zai', 'ollama', 'vllm', 'lmstudio', 'opencode', 'opencode-go'])
    assert.ok(ids.includes(id), `${id} is offered`);
  assert.equal(PROVIDER_CATALOG.find(p => p.id === 'openai').protocol, 'openai-responses');
  assert.equal(PROVIDER_CATALOG.find(p => p.id === 'xai').protocol, 'openai-responses');
  assert.equal(PROVIDER_CATALOG.find(p => p.id === 'anthropic').protocol, 'anthropic');
  for (const preset of PROVIDER_CATALOG)
    assert.ok(['openai-chat', 'openai-responses', 'anthropic'].includes(preset.protocol), preset.id);
  assert.ok(PROVIDER_CATALOG.length >= 250, `${PROVIDER_CATALOG.length} providers are offered`);
  assert.ok(PROVIDER_CATALOG.find(p => p.id === 'openai').doc.startsWith('https://'), 'OpenAI links to the page models.dev names for it');
  assert.equal(PROVIDER_CATALOG.find(p => p.id === 'qwen').doc, undefined, 'no page is made up for a provider models.dev does not list');
});

test('every models.dev entry is a fixed http address the host accepts as a base URL', () => {
  assert.ok(MODELS_DEV_PROVIDERS.length >= 250, `${MODELS_DEV_PROVIDERS.length} providers were generated`);
  for (const [id, name, baseUrl, doc] of MODELS_DEV_PROVIDERS) {
    assert.ok(id.trim() && name.trim(), id);
    assert.equal(baseUrl, baseUrl.replace(/\/+$/, ''), `${id} carries no trailing slash`);
    assert.equal(normalizeBaseUrl(baseUrl), baseUrl, `${id} is a base URL the editor takes`);
    assert.ok(!doc || doc.startsWith('https://'), `${id}'s page is https`);
  }
  for (const [id, doc] of Object.entries(MODELS_DEV_DOCS))
    assert.ok(doc.startsWith('https://'), `${id}'s page is https`);
});
