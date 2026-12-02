/**
 * A project's settings are the seed of a new chat only (roadmap 16): the helper returns them when the project names
 * something and nothing when it does not, so a project saved before the change creates chats exactly as before.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';

const { code } = await transform(await readFile(new URL('../src/lib/workspace-defaults.ts', import.meta.url), 'utf8'), { loader: 'ts', format: 'esm' });
const { projectDefaults, workspaceStart } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

test('a project with nothing chosen adds nothing to the chat', () => {
  assert.deepEqual(workspaceStart(undefined), {});
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A' }), {});
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: {} }), {});
});

test('a project model whose connection or model is gone is dropped from the seed', () => {
  const model = { connectionId: 'c1', modelId: 'm1' };
  const project = { id: 'a', name: 'A', path: 'C:\\A', defaults: { model, mode: 'plan', useTools: true } };
  const rest = { preferences: { mode: 'plan', useTools: true } };
  assert.deepEqual(workspaceStart(project, []), rest);
  assert.deepEqual(workspaceStart(project, [{ id: 'c2', models: [{ id: 'm1' }] }]), rest);
  assert.deepEqual(workspaceStart(project, [{ id: 'c1', models: [{ id: 'm2' }] }]), rest);
  assert.deepEqual(workspaceStart(project, [{ id: 'c1', models: [{ id: 'm1' }] }]), {
    preferences: { mode: 'plan', useTools: true, remoteModel: model },
    remoteModel: model,
  });
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: { model } }, []), {});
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
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: { model, mode: 'plan', useTools: true } }), {
    preferences: { mode: 'plan', useTools: true, remoteModel: model },
    remoteModel: model,
  });
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: { mode: 'bypass' } }), { preferences: { mode: 'bypass' } });
  assert.deepEqual(workspaceStart({ id: 'a', name: 'A', path: 'C:\\A', defaults: { useTools: false } }), { preferences: { useTools: false } });
});
