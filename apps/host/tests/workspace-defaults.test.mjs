/**
 * A project's settings are the seed of a new chat only (roadmap 16): the helper returns them when the project names
 * something and nothing when it does not, so a project saved before the change creates chats exactly as before.
 * Saved values that no longer apply (a model whose connection is gone, a tools choice saved next to an API model) are
 * cleaned, so the seed and the stored copy agree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const built = await build({
  entryPoints: [fileURLToPath(new URL('../src/lib/workspace-defaults.ts', import.meta.url))],
  bundle: true, format: 'esm', platform: 'node', write: false,
});
const { projectDefaults, workspaceStart } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
const { cleanDefaults } = await import('../shared/workspace-defaults.mjs');

test('a project with nothing chosen adds nothing to the chat', () => {
  assert.deepEqual(workspaceStart(undefined), {});
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A' }), {});
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: {} }), {});
});

test('a project model whose connection or model is gone is dropped from the seed, and its tools choice with it', () => {
  const model = { connectionId: 'c1', modelId: 'm1' };
  const project = { id: 'a', name: 'A', path: 'C:\\A', defaults: { model, mode: 'plan', useTools: true } };
  // The tools choice was saved next to an API model, where it never applied, so nothing of that pair survives.
  const rest = { preferences: { mode: 'plan' } };
  assert.deepEqual(workspaceStart(project, []), rest);
  assert.deepEqual(workspaceStart(project, [{ id: 'c2', models: [{ id: 'm1' }] }]), rest);
  assert.deepEqual(workspaceStart(project, [{ id: 'c1', models: [{ id: 'm2' }] }]), rest);
  assert.deepEqual(workspaceStart(project, [{ id: 'c1', models: [{ id: 'm1' }] }]), {
    preferences: { mode: 'plan', remoteModel: model },
    remoteModel: model,
  });
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: { model } }, []), {});
});

test('saved defaults lose a model whose connection is gone and tools next to an API model', () => {
  const model = { connectionId: 'c1', modelId: 'm1' };
  assert.deepEqual(
    cleanDefaults({ mode: 'plan', useTools: true, model }, [{ id: 'c1', models: [{ id: 'm1' }] }]),
    { defaults: { model, mode: 'plan' }, changed: true },
    'an API model takes no tools choice',
  );
  assert.deepEqual(
    cleanDefaults({ mode: 'plan', model }, [{ id: 'c1', models: [{ id: 'm2' }] }]),
    { defaults: { mode: 'plan' }, changed: true },
    'the model whose connection or model is gone is dropped',
  );
  assert.deepEqual(
    cleanDefaults({ mode: 'plan', useTools: true }, []),
    { defaults: { mode: 'plan', useTools: true }, changed: false },
    'what still applies is kept, and nothing is written back',
  );
  assert.deepEqual(cleanDefaults({ model }, []), { defaults: null, changed: true }, 'nothing left means nothing');
  assert.deepEqual(cleanDefaults(undefined, []), { defaults: null, changed: false });
});

test('the dialog does not save a tools choice that cannot apply to an API model', () => {
  const model = { connectionId: 'c1', modelId: 'm1' };
  assert.deepEqual(projectDefaults({ model, mode: 'plan', useTools: true }), { model, mode: 'plan' });
  assert.deepEqual(projectDefaults({ model, mode: 'manual', useTools: true }), { model });
  assert.deepEqual(projectDefaults({ model: null, mode: 'plan', useTools: true }), { mode: 'plan', useTools: true });
  assert.deepEqual(projectDefaults({ model: null, mode: 'manual', useTools: false }), null);
});

test('a project names the model, the mode and the tools its new chats start with', () => {
  const model = { connectionId: 'c1', modelId: 'm1' };
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: { model, mode: 'plan' } }), {
    preferences: { mode: 'plan', remoteModel: model },
    remoteModel: model,
  });
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: { mode: 'bypass' } }), { preferences: { mode: 'bypass' } });
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: { useTools: false } }), { preferences: { useTools: false } });
});
