/**
 * state-2: own-loop restore points. Before a write, edit or shell call that changes files, the
 * own loop copies the file under the chat's own session id in <dataDir>/checkpoints, and the
 * shared checkpoint module lists and restores it for own chats as well as Harness chats.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  listCheckpoints, restoreCheckpoint, sessionForChat, snapshotBeforeCall,
} from '../server/checkpoints.mjs';
import { createOwnRuntime } from '../server/agent/own-loop.mjs';

const tempDir = (t, prefix = 'nostroma-own-checkpoints-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } });
  return dir;
};

test('snapshotBeforeCall copies a file before write/edit and records a new file as absent', t => {
  const base = tempDir(t);
  const workspace = join(base, 'work');
  const dir = join(base, 'checkpoints');
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, 'a.txt'), 'one\n');
  const sessionsFile = join(base, 'agent', 'own', 'sessions.json');
  mkdirSync(join(base, 'agent', 'own'), { recursive: true });
  writeFileSync(sessionsFile, JSON.stringify({ chat: { sessionId: 'sess-own' } }));

  const id = snapshotBeforeCall({ dir, sessionId: 'sess-own', workspace, name: 'write', args: { file_path: 'a.txt' } });
  assert.ok(id);
  const folder = join(dir, 'sess-own', id);
  const meta = JSON.parse(readFileSync(join(folder, 'meta.json'), 'utf8'));
  assert.equal(meta.sessionId, 'sess-own');
  assert.equal(meta.files.length, 1);
  assert.equal(meta.files[0].existed, true);
  assert.equal(readFileSync(join(folder, meta.files[0].stored), 'utf8'), 'one\n');

  const newId = snapshotBeforeCall({ dir, sessionId: 'sess-own', workspace, name: 'edit', args: { file_path: 'new-dir/new.txt' } });
  const newMeta = JSON.parse(readFileSync(join(dir, 'sess-own', newId, 'meta.json'), 'utf8'));
  assert.equal(newMeta.files[0].existed, false);

  // A shell command that removes a file copies it as well.
  writeFileSync(join(workspace, 'b.txt'), 'bee\n');
  const shellId = snapshotBeforeCall({ dir, sessionId: 'sess-own', workspace, name: 'bash', args: { command: 'rm b.txt' } });
  assert.ok(shellId);
  const shellMeta = JSON.parse(readFileSync(join(dir, 'sess-own', shellId, 'meta.json'), 'utf8'));
  assert.ok(shellMeta.files.some(file => file.path.endsWith('b.txt') && file.existed === true));

  // sessionForChat accepts one file or a list; a list keeps the Harness file first.
  assert.equal(sessionForChat(sessionsFile, 'chat'), 'sess-own');
  const harnessFile = join(base, 'agent', 'sessions.json');
  writeFileSync(harnessFile, JSON.stringify({ chat: { sessionId: 'sess-harness' } }));
  assert.equal(sessionForChat([harnessFile, sessionsFile], 'chat'), 'sess-harness');
  assert.equal(sessionForChat(sessionsFile, 'missing'), null);
});

test('own loop snapshots a file before a real write and the shared restore puts it back', async t => {
  const base = tempDir(t);
  const dataDir = join(base, 'data');
  const workspace = join(base, 'work');
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, 'a.txt'), 'one\n');

  const requests = [];
  const stream = async ({ messages }) => {
    requests.push(messages);
    if (requests.length === 1) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'r1', name: 'read', arguments: JSON.stringify({ file_path: 'a.txt' }) }],
      };
    }
    if (requests.length === 2) {
      return {
        content: '', finishReason: 'tool_calls', incompleteToolCalls: 0,
        toolCalls: [{ id: 'w1', name: 'write', arguments: JSON.stringify({ file_path: 'a.txt', content: 'two\n' }) }],
      };
    }
    return { content: 'Changed a.txt.', finishReason: 'stop', incompleteToolCalls: 0, toolCalls: [] };
  };
  const runtime = createOwnRuntime({
    dataDir, stream,
    localInstances: () => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: 'http://127.0.0.1:9/v1', key: '', context: 32768 }],
  });
  t.after(() => runtime.close());
  const result = await runtime.runTurn({
    chatId: 'checkpoint-chat', message: 'change a.txt', workspacePath: workspace, mode: 'bypass', onFrame: () => {},
  });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(workspace, 'a.txt'), 'utf8'), 'two\n');

  const sessionId = runtime.sessionOf('checkpoint-chat');
  assert.ok(sessionId);
  const dir = join(dataDir, 'checkpoints');
  assert.ok(existsSync(join(dir, sessionId)));
  const sessionsFile = join(dataDir, 'agent', 'own', 'sessions.json');
  assert.equal(sessionForChat(sessionsFile, 'checkpoint-chat'), sessionId);
  // The API passes both session files; the own session is found from the list too.
  const points = listCheckpoints({ dir, sessionsFile: [join(dataDir, 'agent', 'sessions.json'), sessionsFile], chatId: 'checkpoint-chat' });
  assert.equal(points.length, 1);
  assert.equal(points[0].files[0].existed, true);
  assert.ok(points[0].files[0].path.endsWith('a.txt'));

  const restored = restoreCheckpoint({ dir, sessionsFile, chatId: 'checkpoint-chat', checkpointId: points[0].id });
  assert.equal(restored.restored, 1);
  assert.equal(readFileSync(join(workspace, 'a.txt'), 'utf8'), 'one\n');
  assert.ok(readdirSync(join(dir, sessionId)).some(name => name.startsWith('backup-')));
});
