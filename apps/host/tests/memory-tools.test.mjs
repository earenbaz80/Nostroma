/** Memory, chat recall and restore points: the three new stores the agent tools use, without a model or a Harness. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addMemory, memoryList, memoryPrompt, removeMemory, updateMemory } from '../server/memory.mjs';
import { searchChats, snippetAround } from '../server/chat-search.mjs';
import { listCheckpoints, restoreCheckpoint, sessionForChat } from '../server/checkpoints.mjs';
import { buildProfile } from '../server/agent/profile.mjs';

const temp = () => mkdtempSync(join(tmpdir(), 'nostroma-memory-tools-'));
const clean = dir => rmSync(dir, { recursive: true, force: true });

test('memory keeps short notes, refuses duplicates and a full store, and can be edited and forgotten', () => {
  const dir = temp();
  try {
    const file = join(dir, 'memory.json');
    assert.deepEqual(memoryList(file), { entries: [], chars: 0, maxChars: 2200 });
    const first = addMemory(file, 'Prefers short answers.');
    assert.equal(first.entries.length, 1);
    assert.ok(memoryPrompt(file).includes('Prefers short answers.'));
    assert.equal(addMemory(file, 'prefers short answers.').duplicate, true);
    const second = addMemory(file, 'Works on Windows.');
    assert.equal(second.entries.length, 2);
    updateMemory(file, second.entries[0].id, 'Works on Windows and Linux.');
    assert.ok(memoryList(file).entries.some(entry => entry.text === 'Works on Windows and Linux.'));
    const removed = removeMemory(file, 'Windows and Linux');
    assert.equal(removed.removed.text, 'Works on Windows and Linux.');
    assert.equal(memoryList(file).entries.length, 1);
    assert.throws(() => addMemory(file, 'x'.repeat(601)), /600 characters/);
  } finally { clean(dir); }
});

test('a full memory store refuses one more note instead of silently dropping the oldest', () => {
  const dir = temp();
  try {
    const file = join(dir, 'memory.json');
    for (let i = 0; i < 30; i++) addMemory(file, `Note ${i} ${'x'.repeat(60)}`);
    assert.throws(() => addMemory(file, 'y'.repeat(400)), /notes are full/);
  } finally { clean(dir); }
});

test('chat search finds a title and a message, and returns a short snippet', () => {
  const dir = temp();
  try {
    const chats = join(dir, 'chats');
    mkdirSync(chats, { recursive: true });
    const session = {
      id: 's_one', title: 'Holiday plans', createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z',
      messages: [
        { id: 'm1', role: 'user', content: 'We decided the trip is in April.' },
        { id: 'm2', role: 'assistant', content: 'I will look at trains to Berlin.' },
      ],
    };
    writeFileSync(join(chats, 's_one.json'), JSON.stringify({ v: 1, session }));
    const found = searchChats({ dir: chats, query: 'April' });
    assert.equal(found.length, 1);
    assert.equal(found[0].chatId, 's_one');
    assert.match(found[0].matches[0].snippet, /April/);
    assert.equal(searchChats({ dir: chats, query: 'Berlin' })[0].matches[0].role, 'assistant');
    assert.equal(searchChats({ dir: chats, query: 'x' }).length, 0, 'one character is not a search');
    assert.match(snippetAround('a '.repeat(100) + 'needle' + ' b'.repeat(100), 'needle'), /needle/);
  } finally { clean(dir); }
});

test('restore points put a changed file back and remove a file that did not exist', () => {
  const dir = temp();
  try {
    const sessions = join(dir, 'sessions.json');
    writeFileSync(sessions, JSON.stringify({ chat1: { sessionId: 'sess_1', cwd: dir } }));
    const checkpoints = join(dir, 'checkpoints');
    const point = join(checkpoints, 'sess_1', 'point-1');
    mkdirSync(point, { recursive: true });
    const changed = join(dir, 'notes.txt');
    writeFileSync(changed, 'new text');
    const blob = join(point, 'blob');
    writeFileSync(blob, 'old text');
    writeFileSync(join(point, 'meta.json'), JSON.stringify({ at: '2026-12-11T10:00:00.000Z', sessionId: 'sess_1', files: [
      { path: changed, existed: true, size: 8, bytes: 8, stored: 'blob' },
      { path: join(dir, 'created.txt'), existed: false, size: 0, bytes: 0 },
    ] }));
    writeFileSync(join(dir, 'created.txt'), 'made by the assistant');
    assert.equal(sessionForChat(sessions, 'chat1'), 'sess_1');
    assert.equal(listCheckpoints({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' })[0].files.length, 2);
    const result = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1' });
    assert.deepEqual([result.restored, result.removed], [1, 1]);
    assert.equal(readFileSync(changed, 'utf8'), 'old text');
    assert.equal(existsSync(join(dir, 'created.txt')), false);
  } finally { clean(dir); }
});

test('the agent profile carries memory, its own tools and the restore-point folder', () => {
  const entries = JSON.parse(buildProfile({ local: [], connections: [], memory: 'Prefers short answers.', agentToolsFile: '/data/agent/tools.json', checkpointDir: '/data/checkpoints' }).patch.split('\n').slice(1).join('\n'));
  // The preset replaces the row's plugins, so the persona is read through the preset's first plugin.
  const preset = entries.find(entry => entry.id === 'preset-standard');
  assert.match(preset.config.plugins[0].config.prefix, /Prefers short answers/);
  const inserted = entries.flatMap(entry => entry.insert ?? []);
  const gate = inserted.find(entry => entry.id === 'nostroma-gate');
  assert.equal(gate.config.checkpoints.dir, '/data/checkpoints');
  const row = inserted.find(entry => entry.id === 'mcp-nostroma-agent');
  assert.equal(row.config.serverName, 'nostroma-agent');
  assert.ok(row.config.args.includes('/data/agent/tools.json'));
});
