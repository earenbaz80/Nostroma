import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createNativeControl } from '../server/native-control.mjs';
import { createControl } from '../server/control-runtime.mjs';

function bridgeFixture({ badLibrary = false, vision = false, startLibrary = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-gguf-bridge-'));
  const install = join(root, 'install'), data = join(root, 'data'), controlDir = join(root, 'control');
  mkdirSync(join(controlDir, 'python'), { recursive: true });
  mkdirSync(join(controlDir, 'serve'), { recursive: true });
  writeFileSync(join(controlDir, 'serve', 'server.py'), '"/v1/responses"\n');
  mkdirSync(join(install), { recursive: true });
  mkdirSync(join(data, 'gguf', 'runs'), { recursive: true });
  const configPath = join(data, 'gguf', 'runs', 'gguf-local-test-1234abcd.json');
  writeFileSync(configPath, JSON.stringify({
    arch: 'gguf', exe: 'component:nostroma-gguf', backend: 'cpu', model_name: 'Test · Q4_K_M',
    args: ['--ctx-size', '8192', '--n-gpu-layers', '0'], tokenizer: join(root, 'Model-Q4_K_M.gguf'),
    context_length: 8192, model_path: join(root, 'Model-Q4_K_M.gguf'), gpu_layers: 0,
    repo: null, revision: null, group_key: null, quant: 'Q4_K_M',
  }));
  const qwenPath = join(install, 'nostroma-iq2_xs.json');
  writeFileSync(qwenPath, JSON.stringify({ exe: 'component:nostroma-engine', tokenizer: join(install, 'tok'), args: ['--max-context', '32768'], model_name: 'Qwen', port: 8080 }));
  const genericId = 'gguf-local-test-1234abcd';
  const genericEntry = { id: genericId, model: genericId, config: `${genericId}.json`, configPath, source_config: configPath,
    title: 'Test · Q4_K_M', name: 'Test · Q4_K_M', model_name: 'Test · Q4_K_M', context: 8192, context_tokens: 8192,
    backend: 'cpu', source: 'gguf', ready: true, missing: [], state: 'ready', component_status: 'present',
    status: 'usable', engine_version: null, quant: 'Q4_K_M', origin: 'local', total_bytes: 10,
    text_only: !vision, vision, projector: vision ? 'mmproj-f16.gguf' : null };
  let genericEntries = startLibrary ? [genericEntry] : [];
  const catalog = { families: [{ family: 'qwen', title: 'Qwen', about: 'x', images: false, sizes: [{ id: 'iq2_xs', model: 'IQ2_XS', download_gb: 1, ram_needed_gb: 1, about: 'x', on_this_pc: 'fits', installed: true }] }], contexts: [8192], recommendation: { family: 'qwen', model: 'IQ2_XS', context: 8192 }, context_note: '' };
  const hardware = { ram_gb: 32, cpu: { name: 'cpu', cores: 8 }, gpus: [] };
  const calls = [], requests = [];
  let startedProfile = null;
  const control = {
    control: { dir: controlDir, python: join(controlDir, 'python', 'python.exe') }, version: '0.2.17',
    async installedModels() { return { install_dir: install, models: [{ id: 'iq2_xs', name: 'Qwen', source_config: qwenPath, component_status: 'present', context_tokens: 32768, backend: 'cpu' }] }; },
    async engine() { return { usable: true, backend: 'cpu', components_dir: join(root, 'components'), engine: { version: '0.1.45', platform: 'windows-x86_64', backend: 'cpu', exe: 'x', root: 'x' } }; },
    async ggufLibrary() { calls.push(['ggufLibrary']); if (badLibrary) throw new Error('Library record is invalid'); return { ok: true, entries: [...genericEntries], models: [], invalid: [] }; },
    async ggufCatalog() { calls.push(['ggufCatalog']); return { ok: true, schema_version: 1, updated: '2026-12-29', count: 1, entries: [{ id: 'owner/repo:Q4_K_M', repo: 'owner/repo', commit: 'a'.repeat(40), group_key: 'Q4_K_M', quant: 'Q4_K_M', title: 'Test · Q4_K_M', license: 'apache-2.0', note: null, vision: false, projector: null, tags: [], total_bytes: 10, files: [{ path: 'Model-Q4_K_M.gguf', size: 10, sha256: 'b'.repeat(64) }], installed: null }] }; },
    async ggufDownload(repo, options) { calls.push(['ggufDownload', repo, options]); genericEntries = [genericEntry]; return { ok: true, record: genericEntry }; },
    async ggufAvailability() { calls.push(['ggufAvailability']); return { ok: true, available: true, downloadable: true, code: 'ready', message: 'Other GGUF models are ready on this computer.', backends: ['cpu'] }; },
    async ggufSettings(id) { calls.push(['ggufSettings', id]); return { ok: true, settings: { id, backend: 'cpu', context_length: 8192, engine_version: null, vision, projector: vision ? 'mmproj-f16.gguf' : null }, engine_choices: { choices: [], clear_pin_label: 'Use newest (clear pin)' } }; },
    async ggufSaveSettings(id, changes) { calls.push(['ggufSaveSettings', id, changes]); return { ok: true, settings: { id, ...changes } }; },
    async ggufPrepare(id, options) { calls.push(['ggufPrepare', id, options]); return { ok: true, profile: id, backend: 'cpu', version: '1.0.0', vision, projector: vision ? 'mmproj-f16.gguf' : null }; },
    async ggufRemove(id) { calls.push(['ggufRemove', id]); return { removed: true }; },
    async stop(name) { calls.push(['stop', name]); return { ok: true }; },
    async start(name, options) { startedProfile = name; calls.push(['start', name]); return { ok: true, state: 'ready', api_url: 'http://127.0.0.1:18999' }; },
    async status() { return { state: 'ready', api_url: 'http://127.0.0.1:18999' }; },
  };
  const spawnProcess = (command, args) => {
    if (!String(args[0]).endsWith('nostroma_mcp.py')) throw new Error('only the installer may be spawned: ' + args.join(' '));
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.exitCode = null;
    child.kill = () => { child.exitCode = 0; queueMicrotask(() => child.emit('exit', 0)); return true; };
    child.stdin = { write(line) {
      const message = JSON.parse(line); if (!message.id) return;
      let result;
      if (message.method === 'initialize') result = { protocolVersion: '2024-11-05' };
      else if (message.method === 'tools/list') result = { tools: ['nostroma_models', 'nostroma_status', 'nostroma_install'].map(name => ({ name })) };
      else if (message.params.name === 'nostroma_models') result = { structuredContent: catalog };
      else if (message.params.name === 'nostroma_status') result = { structuredContent: { installed: { models: [], data_folder: data }, hardware, running: [], summary: 'Fixture' } };
      else result = { structuredContent: { summary: 'x', plan: {}, install: { running: false } } };
      queueMicrotask(() => child.stdout.emit('data', Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\n')));
    } };
    return child;
  };
  const fetcher = async () => Response.json({ status: 'ok' });
  const native = createNativeControl({ control, directory: join(root, 'host'), modelsDirectory: () => data, spawnProcess, fetcher, requests: () => requests });
  return { native, root, data, configPath, genericId, calls, requests, cleanup: async () => { await native.close(); rmSync(root, { recursive: true, force: true }); } };
}
const finish = async (native, id) => { for (let i = 0; i < 400; i++) { const job = native.state().jobs.find(j => j.id === id); if (job.state !== 'running') return job; await new Promise(r => setTimeout(r, 10)); } throw new Error('job did not finish'); };

test('gguf bridge: library entries merge into installed models and /api models; bad library keeps existing models', async () => {
  const f = bridgeFixture();
  try {
    const state = await f.native.refresh(true);
    assert.equal(state.available, true, state.error);
    assert.deepEqual(state.installed.models.map(m => m.model), ['iq2_xs', f.genericId]);
    const generic = state.installed.models[1];
    assert.equal(generic.source, 'gguf');
    assert.equal(generic.ready, true);
    assert.equal(generic.configPath, f.configPath);
    assert.equal(state.capabilities.responses, true, 'no generic model is loaded yet');
  } finally { await f.cleanup(); }
  const bad = bridgeFixture({ badLibrary: true });
  try {
    const state = await bad.native.refresh(true);
    assert.deepEqual(state.installed.models.map(m => m.model), ['iq2_xs'], 'a bad generic library never breaks existing models');
  } finally { await bad.cleanup(); }
});

test('gguf bridge: recordFile allowlist accepts only <data>/gguf/runs/<id>.json with arch gguf; native settings validation is refused', async () => {
  const f = bridgeFixture();
  try {
    await f.native.refresh(true);
    assert.match(f.native.settings(f.genericId).model, /^gguf-local-/);
    assert.throws(() => f.native.save(f.genericId, { values: {} }), /generic settings route/);
    assert.throws(() => f.native.settings('missing-model'), /not installed/);
    const other = join(f.root, 'outside.json');
    writeFileSync(other, JSON.stringify({ arch: 'gguf', exe: 'component:nostroma-gguf' }));
    const g = f.native.state().installed.models.find(m => m.model === f.genericId);
    g.configPath = other;
    assert.throws(() => f.native.settings(f.genericId), /outside the Other GGUF runs folder/);
    g.configPath = f.configPath;
    writeFileSync(f.configPath, JSON.stringify({ arch: 'qwen3', exe: 'component:nostroma-engine' }));
    assert.throws(() => f.native.settings(f.genericId), /generic GGUF run config is invalid/);
  } finally { await f.cleanup(); }
});

test('gguf bridge: load uses Control prepare + runtime start, registers instance for chat/Monitor, unload keeps the run config', async () => {
  const f = bridgeFixture();
  try {
    await f.native.refresh(true);
    const job = await finish(f.native, f.native.operation('load', { model: f.genericId }).id);
    assert.equal(job.state, 'done', job.error);
    const instance = f.native.state().instances[0];
    assert.equal(instance.source, 'gguf');
    assert.equal(instance.profile, f.genericId);
    assert.equal(instance.status, 'ready');
    assert.equal(instance.port, 18999);
    assert.ok(f.calls.some(c => c[0] === 'ggufPrepare' && c[1] === f.genericId));
    assert.ok(f.calls.some(c => c[0] === 'start' && c[1] === f.genericId));
    const state = f.native.state();
    assert.equal(state.capabilities.responses, true, 'a loaded generic model advertises stateless Responses');
    assert.deepEqual(state.capabilities.dialects, ['/v1/chat/completions', '/v1/messages', '/v1/responses', '/v1/messages/count_tokens']);
    assert.equal(state.capabilities.vision, false);
    await f.native.unload(instance.id);
    assert.ok(f.calls.some(c => c[0] === 'stop' && c[1] === f.genericId));
    assert.ok(existsSync(f.configPath), 'unloading a generic model never deletes its run config');
    const result = await f.native.ggufRemove(f.genericId);
    assert.equal(result.removed, true);
    assert.ok(f.calls.some(c => c[0] === 'ggufRemove' && c[1] === f.genericId));
  } finally { await f.cleanup(); }
});

test('gguf bridge: generic settings and routes call Control, never native settings validation', async () => {
  const f = bridgeFixture();
  try {
    await f.native.refresh(true);
    const got = await f.native.ggufSettings(f.genericId);
    assert.equal(got.settings.backend, 'cpu');
    const saved = await f.native.ggufSaveSettings(f.genericId, { backend: 'cuda', engine_version: '1.0.0' });
    assert.equal(saved.settings.backend, 'cuda');
    const availability = await f.native.ggufAvailability({});
    assert.equal(availability.available, true);
    assert.equal(f.calls.filter(c => c[0] === 'ggufSaveSettings').length, 1);
    assert.equal(readFileSync(f.configPath, 'utf8').includes('"arch":"gguf"'), true);
  } finally { await f.cleanup(); }
});

test('gguf bridge: a vision projector entry offers images and a loaded model enables vision capabilities', async () => {
  const f = bridgeFixture({ vision: true });
  try {
    let state = await f.native.refresh(true);
    const entry = state.installed.models.find(m => m.model === f.genericId);
    assert.equal(entry.images, 'yes');
    assert.equal(entry.vision, true);
    assert.equal(entry.projector, 'mmproj-f16.gguf');
    const job = await finish(f.native, f.native.operation('load', { model: f.genericId }).id);
    assert.equal(job.state, 'done', job.error);
    state = f.native.state();
    assert.equal(state.instances[0].vision, true);
    assert.equal(state.capabilities.vision, true);
    await f.native.unload(state.instances[0].id);
    assert.notEqual(f.native.state().capabilities.vision, true);
  } finally { await f.cleanup(); }
});

test('gguf bridge: a downloaded model is refreshed into native state before Load', async () => {
  const f = bridgeFixture({ startLibrary: false });
  try {
    await f.native.refresh(true);
    assert.equal(f.native.state().installed.models.some(m => m.source === 'gguf'), false);
    assert.equal(f.native.ggufIsModel(f.genericId), false);
    await f.native.ggufDownload('owner/repo', { revision: 'main', group: 'Q4_K_M', projector: 'mmproj-f16.gguf' });
    assert.equal(f.native.ggufIsModel(f.genericId), true);
    assert.equal(f.native.state().installed.models.some(m => m.source === 'gguf' && m.id === f.genericId), true);
    assert.ok(f.calls.some(c => c[0] === 'ggufDownload' && c[1] === 'owner/repo' && c[2].projector === 'mmproj-f16.gguf'));
  } finally { await f.cleanup(); }
});

test('gguf bridge: the curated catalog is read through Control and keeps its entries', async () => {
  const f = bridgeFixture();
  try {
    await f.native.refresh(true);
    const catalog = await f.native.ggufCatalog();
    assert.equal(catalog.ok, true);
    assert.equal(catalog.count, 1);
    assert.equal(catalog.entries[0].id, 'owner/repo:Q4_K_M');
    assert.equal(catalog.entries[0].commit, 'a'.repeat(40));
    assert.ok(f.calls.some(c => c[0] === 'ggufCatalog'));
  } finally { await f.cleanup(); }
});

test('gguf control: the curated catalog is read with the catalog command', async () => {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    if (args[0] === 'catalog') return { code: 0, json: { ok: true, entries: [], count: 0 }, stderr: '' };
    return { code: 2, json: null, stderr: '' };
  };
  const control = createControl({ control: { dir: '.', python: 'python', cli: 'nostroma.py' }, env: {}, run });
  const result = await control.ggufCatalog();
  assert.deepEqual(result, { ok: true, entries: [], count: 0 });
  assert.deepEqual(calls, [['catalog']]);
});

test('gguf control: download and import create the default run config for the new model', async () => {
  const calls = [];
  const run = async (args, options = {}) => {
    calls.push({ args, boot: options.boot });
    if (args[0] === 'gguf' && args[1] === 'download') return { code: 0, json: { ok: true, record: { id: 'gguf-download-abcd1234' } }, stderr: '' };
    if (args[0] === 'gguf' && args[1] === 'import') return { code: 0, json: { ok: true, record: { id: 'gguf-local-abcd1234' } }, stderr: '' };
    if (args[0] === 'settings-save') throw new Error('settings cannot be written yet');
    return { code: 2, json: null, stderr: '' };
  };
  const control = createControl({ control: { dir: '.', python: 'python', cli: 'nostroma.py' }, env: {}, run });
  await control.ggufDownload('owner/repo', { revision: 'main', group: 'Q4_K_M' });
  await control.ggufImport('/models/Model-Q4_K_M.gguf');
  assert.deepEqual(calls.filter(c => c.args[0] === 'settings-save').map(c => [c.args[1], c.args[2], c.boot]), [
    ['gguf-download-abcd1234', '{}', 'gguf'],
    ['gguf-local-abcd1234', '{}', 'gguf'],
  ]);
});

test('gguf control: download passes --projector only when one is chosen', async () => {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    if (args[0] === 'gguf' && args[1] === 'download') return { code: 0, json: { ok: true, record: { id: 'gguf-download-abcd1234', projector: { name: 'mmproj-f16.gguf' } } }, stderr: '' };
    if (args[0] === 'settings-save') return { code: 0, json: { ok: true, settings: {} }, stderr: '' };
    return { code: 2, json: null, stderr: '' };
  };
  const control = createControl({ control: { dir: '.', python: 'python', cli: 'nostroma.py' }, env: {}, run });
  await control.ggufDownload('owner/repo', { revision: 'main', group: 'Q4_K_M', projector: 'mmproj-f16.gguf' });
  await control.ggufDownload('owner/repo', { revision: 'main', group: 'Q4_K_M' });
  const downloads = calls.filter(a => a[0] === 'gguf' && a[1] === 'download');
  assert.equal(downloads.length, 2);
  assert.deepEqual(downloads[0].slice(downloads[0].indexOf('--projector'), downloads[0].indexOf('--projector') + 2),
    ['--projector', 'mmproj-f16.gguf']);
  assert.equal(downloads[1].includes('--projector'), false);
  assert.equal(downloads[0][downloads[0].indexOf('--output') + 1], 'json');
  assert.equal(downloads[0].includes('jsonl'), false);
});
