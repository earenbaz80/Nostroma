/**
 * P2.6: confirmed edits and changed files. File tools return the hash verified on disk and
 * refuse stale versions without touching the file. The own runtime reports changed files as
 * `deliverable` frames (before the closing frame) and returns them as `changedFiles`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentBridge } from '../server/agent/agent-bridge.mjs';
import { createFileTools } from '../server/agent/own-tools-fs.mjs';
import { createOwnTools } from '../server/agent/own-tools.mjs';
import { startScriptedWorker } from './helpers/scripted-worker.mjs';

const tempDir = (t, prefix = 'nostroma-own-files-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* best effort */ } });
  return dir;
};
const sha256 = value => createHash('sha256').update(value).digest('hex');
const envOwn = () => {
  const { NOSTROMA_AGENT: _ignored, ...env } = process.env;
  return { ...env, NOSTROMA_AGENT: 'own' };
};
const localScripted = worker => [{ id: 'local-1', label: 'Scripted', modelId: 'scripted-model', baseUrl: worker.url, key: '', context: 32768 }];

test('own file tools: write and edit report the verified on-disk hash, and stale versions leave the file untouched', async t => {
  const base = tempDir(t);
  const workspace = join(base, 'project');
  mkdirSync(workspace, { recursive: true });
  const registry = createOwnTools({ definitions: createFileTools(), tools: () => ({ off: new Set() }) });
  const context = { workspace, sessionId: 'session-files' };
  const call = async (name, args) => JSON.parse(await registry.runTool(name, args, context));
  const target = join(workspace, 'changed.txt');

  const wrote = await call('write', { file_path: 'changed.txt', content: 'first\n' });
  assert.equal(wrote.ok, true);
  assert.equal(wrote.hash, sha256(readFileSync(target)));
  assert.equal(wrote.hash, sha256('first\n'));

  await call('read', { file_path: 'changed.txt' });
  const edited = await call('edit', { file_path: 'changed.txt', old_string: 'first', new_string: 'second' });
  assert.equal(edited.ok, true);
  assert.equal(edited.hash, sha256(readFileSync(target)));
  assert.equal(edited.hash, sha256('second\n'));
  assert.equal(readFileSync(target, 'utf8'), 'second\n');

  writeFileSync(target, 'changed outside\n');
  const staleEdit = await call('edit', { file_path: 'changed.txt', old_string: 'second', new_string: 'third' });
  assert.equal(staleEdit.ok, false);
  assert.equal(staleEdit.error.code, 'stale_read');
  assert.equal(readFileSync(target, 'utf8'), 'changed outside\n', 'the stale edit leaves the file untouched');
  const staleWrite = await call('write', { file_path: 'changed.txt', content: 'overwrite' });
  assert.equal(staleWrite.ok, false);
  assert.equal(staleWrite.error.code, 'stale_read');
  assert.equal(readFileSync(target, 'utf8'), 'changed outside\n', 'the stale write leaves the file untouched');
  assert.deepEqual(readdirSync(workspace), ['changed.txt'], 'no temporary file is left behind');
});

test('own runtime: writes and edits emit deliverable frames and return the changed-file list', async t => {
  const dir = tempDir(t);
  const project = join(dir, 'project');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'editme.txt'), 'old line\n');
  const worker = await startScriptedWorker({ chunkDelayMs: 2 });
  const bridge = createAgentBridge({
    dataDir: join(dir, 'data'),
    localInstances: () => localScripted(worker),
    connections: () => [],
    env: envOwn(),
  });
  t.after(async () => { await bridge.close().catch(() => {}); await worker.close(); });

  const calls = [
    ['read', { file_path: 'editme.txt' }],
    ['edit', { file_path: 'editme.txt', old_string: 'old line', new_string: 'new line' }],
    ['write', { file_path: 'new.txt', content: 'fresh\n' }],
  ];
  const message = `SCRIPT:multi ${JSON.stringify({ calls, say: 'All done.' })}`;
  const frames = [];
  const result = await bridge.runTurn({
    chatId: 'chat-changed-files', message, workspacePath: project, mode: 'bypass',
    onFrame: frame => frames.push(frame),
  });
  assert.equal(result.error, undefined);
  assert.equal(readFileSync(join(project, 'editme.txt'), 'utf8'), 'new line\n');
  assert.equal(readFileSync(join(project, 'new.txt'), 'utf8'), 'fresh\n');
  assert.deepEqual(readdirSync(project).sort(), ['editme.txt', 'new.txt']);

  const delivered = frames.filter(frame => frame.type === 'deliverable');
  assert.deepEqual(delivered.map(frame => [frame.path, frame.status, frame.name, frame.kind]), [
    ['editme.txt', 'changed', 'editme.txt', 'text'],
    ['new.txt', 'created', 'new.txt', 'text'],
  ]);
  assert.equal(delivered[0].abs, join(project, 'editme.txt'));
  assert.equal(delivered[1].abs, join(project, 'new.txt'));
  assert.deepEqual(result.changedFiles.map(file => [file.path, file.status]), [
    ['editme.txt', 'changed'],
    ['new.txt', 'created'],
  ]);

  const doneIndex = frames.findIndex(frame => frame.type === 'done');
  assert.ok(doneIndex > 0);
  for (const deliverable of delivered) assert.ok(frames.indexOf(deliverable) < doneIndex, 'changed files arrive before the closing frame');
  const writeCards = frames.filter(frame => frame.type === 'agent-tool' && frame.tool.state === 'done' && ['write', 'edit'].includes(frame.tool.name));
  assert.equal(writeCards.length, 2);
  for (const card of writeCards) {
    const parsed = JSON.parse(card.tool.result);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.hash, sha256(readFileSync(join(project, card.tool.args.file_path))), 'the tool result carries the on-disk hash');
  }
});
