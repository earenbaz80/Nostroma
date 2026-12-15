/** A shell command that removes files leaves a restore point, with no real Harness needed. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../server/agent/plugins/nostroma-gate.mjs';
import { CHECKPOINT_MAX_BYTES, UNDO_MAX_BYTES, listCheckpoints, restoreCheckpoint, retentionForChat } from '../server/checkpoints.mjs';

const shell = process.platform === 'win32' ? 'bash' : 'sh';
const shellHasSed = spawnSync(shell, ['-c', 'command -v sed >/dev/null 2>&1'], { windowsHide: true }).status === 0;

test('a real sed -i and redirect are copied, and restore puts them back', { skip: shellHasSed ? false : `${shell} with sed is not available` }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-real-'));
    const ws = join(dir, 'ws'), checkpoints = join(dir, 'checkpoints');
    const sessionsFile = join(dir, 'sessions.json'), note = join(ws, 'note.txt'), fresh = join(ws, 'fresh.txt');
    mkdirSync(ws, { recursive: true });
    writeFileSync(note, 'before\n');
    writeFileSync(sessionsFile, JSON.stringify({ chat1: { sessionId: 'chat1' } }));
    try {
        let handler;
        const session = { id: 'chat1', cwd: ws, header: {}, append: () => {} };
        apply({
            sessions: { get: () => null },
            permissionPresets: { current: () => 'nostroma-bypass' },
            approval: { overrideOf: () => null, request: async () => 'allowed-once' },
            on: (event, next) => { if (event === 'tools/pre-execute') handler = next; },
            inject: () => {},
        }, { checkpoints: { dir: checkpoints, sessionsFile }, sessionsFile });
        const sedEdit = process.platform === 'darwin'
            ? "sed -i '' 's/before/after/' note.txt"
            : "sed -i 's/before/after/' note.txt";
        const command = `${sedEdit} && echo made > fresh.txt`;
        const result = await handler({
            name: 'bash',
            arguments: { command, description: 'Change the note and make a new file' },
            agent: { session },
        }, async () => ({ kind: 'allow' }));
        assert.equal(result.kind, 'allow');
        const points = listCheckpoints({ dir: checkpoints, sessionsFile, chatId: 'chat1' });
        assert.equal(points.length, 1);
        assert.equal(points[0].files.find(file => file.name === 'fresh.txt')?.existed, false, 'the redirect target is recorded as absent');
        const run = spawnSync(shell, ['-c', command], { cwd: ws, encoding: 'utf8', windowsHide: true });
        assert.equal(run.status, 0, run.stderr || run.stdout);
        assert.equal(readFileSync(note, 'utf8'), 'after\n', 'sed changed the file');
        assert.equal(readFileSync(fresh, 'utf8'), 'made\n', 'the redirect made the new file');
        restoreCheckpoint({ dir: checkpoints, sessionsFile, chatId: 'chat1', checkpointId: points[0].id });
        assert.equal(readFileSync(note, 'utf8'), 'before\n', 'the real sed edit went back');
        assert.equal(existsSync(fresh), false, 'the file the redirect made was removed');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the gate copies files a shell command overwrites, and remembers a file the command creates', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-overwrite-checkpoint-'));
    const ws = join(dir, 'ws'), checkpoints = join(dir, 'checkpoints');
    const sessionsFile = join(dir, 'sessions.json'), note = join(ws, 'note.txt'), fresh = join(ws, 'fresh.txt');
    mkdirSync(ws, { recursive: true });
    writeFileSync(note, 'before\n');
    writeFileSync(sessionsFile, JSON.stringify({ chat1: { sessionId: 'chat1' } }));
    try {
        let handler;
        const preset = 'nostroma-bypass';
        const session = { id: 'chat1', cwd: ws, header: {}, append: () => {} };
        apply({
            sessions: { get: () => null },
            permissionPresets: { current: () => preset },
            approval: { overrideOf: () => null, request: async () => 'allowed-once' },
            on: (event, next) => { if (event === 'tools/pre-execute') handler = next; },
            inject: () => {},
        }, { checkpoints: { dir: checkpoints, sessionsFile }, sessionsFile });
        const result = await handler({
            name: 'bash',
            arguments: { command: "sed -i 's/before/after/' note.txt && echo hi > fresh.txt", description: 'Change the note and make a new file' },
            agent: { session },
        }, async () => ({ kind: 'allow' }));
        assert.equal(result.kind, 'allow');
        const points = listCheckpoints({ dir: checkpoints, sessionsFile, chatId: 'chat1' });
        assert.equal(points.length, 1);
        assert.deepEqual(points[0].files.map(file => file.name).sort(), ['fresh.txt', 'note.txt']);
        assert.equal(points[0].files.find(file => file.name === 'fresh.txt')?.existed, false, 'the new file is recorded as absent');
        // What the command does to the two files.
        writeFileSync(note, 'after\n');
        writeFileSync(fresh, 'hi\n');
        restoreCheckpoint({ dir: checkpoints, sessionsFile, chatId: 'chat1', checkpointId: points[0].id });
        assert.equal(readFileSync(note, 'utf8'), 'before\n', 'the overwritten file went back');
        assert.equal(existsSync(fresh), false, 'the file the command created was removed');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the gate copies both files a move touches, and the restore point puts the overwritten destination back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-move-checkpoint-'));
    const ws = join(dir, 'ws'), checkpoints = join(dir, 'checkpoints');
    const sessionsFile = join(dir, 'sessions.json'), source = join(ws, 'old.txt'), destination = join(ws, 'new.txt');
    mkdirSync(ws, { recursive: true });
    writeFileSync(source, 'moved text\n');
    writeFileSync(destination, 'overwritten text\n');
    writeFileSync(sessionsFile, JSON.stringify({ chat1: { sessionId: 'chat1' } }));
    try {
        let handler;
        const preset = 'nostroma-bypass';
        const session = { id: 'chat1', cwd: ws, header: {}, append: () => {} };
        apply({
            sessions: { get: () => null },
            permissionPresets: { current: () => preset },
            approval: { overrideOf: () => null, request: async () => 'allowed-once' },
            on: (event, next) => { if (event === 'tools/pre-execute') handler = next; },
            inject: () => {},
        }, { checkpoints: { dir: checkpoints, sessionsFile }, sessionsFile });
        const result = await handler({
            name: 'bash',
            arguments: { command: 'mv old.txt new.txt', description: 'Replace the new note with the old one' },
            agent: { session },
        }, async () => ({ kind: 'allow' }));
        assert.equal(result.kind, 'allow');
        const points = listCheckpoints({ dir: checkpoints, sessionsFile, chatId: 'chat1' });
        assert.equal(points.length, 1);
        assert.deepEqual(points[0].files.map(file => file.name).sort(), ['new.txt', 'old.txt']);
        // What `mv old.txt new.txt` does: the source is gone and the destination holds its text.
        rmSync(source);
        writeFileSync(destination, 'moved text\n');
        restoreCheckpoint({ dir: checkpoints, sessionsFile, chatId: 'chat1', checkpointId: points[0].id });
        assert.equal(readFileSync(source, 'utf8'), 'moved text\n', 'the moved file went back');
        assert.equal(readFileSync(destination, 'utf8'), 'overwritten text\n', 'the overwritten destination went back');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the gate records the file a move puts into a folder, and the restore removes it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-move-folder-checkpoint-'));
    const ws = join(dir, 'ws'), archive = join(ws, 'archive'), checkpoints = join(dir, 'checkpoints');
    const sessionsFile = join(dir, 'sessions.json'), source = join(ws, 'old.txt'), moved = join(archive, 'old.txt');
    mkdirSync(archive, { recursive: true });
    writeFileSync(source, 'moved text\n');
    writeFileSync(sessionsFile, JSON.stringify({ chat1: { sessionId: 'chat1' } }));
    try {
        let handler;
        const preset = 'nostroma-bypass';
        const session = { id: 'chat1', cwd: ws, header: {}, append: () => {} };
        apply({
            sessions: { get: () => null },
            permissionPresets: { current: () => preset },
            approval: { overrideOf: () => null, request: async () => 'allowed-once' },
            on: (event, next) => { if (event === 'tools/pre-execute') handler = next; },
            inject: () => {},
        }, { checkpoints: { dir: checkpoints, sessionsFile }, sessionsFile });
        const result = await handler({
            name: 'bash',
            arguments: { command: 'mv old.txt archive', description: 'File the old note in the archive' },
            agent: { session },
        }, async () => ({ kind: 'allow' }));
        assert.equal(result.kind, 'allow');
        const points = listCheckpoints({ dir: checkpoints, sessionsFile, chatId: 'chat1' });
        assert.equal(points.length, 1);
        assert.deepEqual(points[0].files.map(file => file.path).sort(), [source, moved].sort(), 'the point names the file the folder receives');
        // What `mv old.txt archive` does: the source is gone and the file appears in the folder.
        rmSync(source);
        writeFileSync(moved, 'moved text\n');
        restoreCheckpoint({ dir: checkpoints, sessionsFile, chatId: 'chat1', checkpointId: points[0].id });
        assert.equal(readFileSync(source, 'utf8'), 'moved text\n', 'the moved file went back');
        assert.equal(existsSync(moved), false, 'the file the move put in the folder was removed');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the gate keeps the old points when it cannot write the retention marker', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-marker-failure-'));
    const ws = join(dir, 'ws'), checkpoints = join(dir, 'checkpoints');
    const sessionsFile = join(dir, 'sessions.json'), note = join(ws, 'note.txt');
    mkdirSync(ws, { recursive: true });
    mkdirSync(checkpoints, { recursive: true });
    writeFileSync(note, 'before\n');
    writeFileSync(sessionsFile, JSON.stringify({ chat1: { sessionId: 'chat1' } }));
    try {
        let handler;
        const preset = 'nostroma-bypass';
        const session = { id: 'chat1', cwd: ws, header: {}, append: () => {} };
        apply({
            sessions: { get: () => null },
            permissionPresets: { current: () => preset },
            approval: { overrideOf: () => null, request: async () => 'allowed-once' },
            on: (event, next) => { if (event === 'tools/pre-execute') handler = next; },
            inject: () => {},
        }, { checkpoints: { dir: checkpoints, sessionsFile }, sessionsFile });
        for (let i = 0; i < 12; i++) mkdirSync(join(checkpoints, 'chat1', `2025-01-01T00-00-00-000Z-old-${i}`), { recursive: true });
        // A file where the marker folder should be makes the marker impossible to write.
        writeFileSync(join(checkpoints, '.pruned'), 'not a folder');
        const result = await handler({
            name: 'bash',
            arguments: { command: "sed -i 's/before/after/' note.txt", description: 'Change the note' },
            agent: { session },
        }, async () => ({ kind: 'allow' }));
        assert.equal(result.kind, 'allow');
        assert.equal(readdirSync(join(checkpoints, 'chat1')).filter(name => !name.startsWith('backup-')).length, 13, 'the gate kept the old points instead of cutting without a marker');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the gate and the undo copy use the same 8 MB per-file limit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-large-file-'));
    const ws = join(dir, 'ws'), checkpoints = join(dir, 'checkpoints');
    const sessionsFile = join(dir, 'sessions.json'), large = join(ws, 'large.bin');
    mkdirSync(ws, { recursive: true });
    writeFileSync(large, '');
    truncateSync(large, CHECKPOINT_MAX_BYTES + 1);
    writeFileSync(sessionsFile, JSON.stringify({ chat1: { sessionId: 'chat1' } }));
    try {
        assert.equal(UNDO_MAX_BYTES, CHECKPOINT_MAX_BYTES, 'the two limits are one constant');
        let handler;
        const session = { id: 'chat1', cwd: ws, header: {}, append: () => {} };
        apply({
            sessions: { get: () => null },
            permissionPresets: { current: () => 'nostroma-bypass' },
            approval: { overrideOf: () => null, request: async () => 'allowed-once' },
            on: (event, next) => { if (event === 'tools/pre-execute') handler = next; },
            inject: () => {},
        }, { checkpoints: { dir: checkpoints, sessionsFile }, sessionsFile });
        const result = await handler({
            name: 'write',
            arguments: { file_path: large, content: 'after' },
            agent: { session },
        }, async () => ({ kind: 'allow' }));
        assert.equal(result.kind, 'allow');
        const points = listCheckpoints({ dir: checkpoints, sessionsFile, chatId: 'chat1' });
        assert.equal(points.length, 1);
        const file = points[0].files.find(entry => entry.path === large);
        assert.ok(file, 'the large file is still listed');
        assert.equal(file.undoable, false, 'the large file is not copied');
        assert.equal(file.size, CHECKPOINT_MAX_BYTES + 1);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the gate copies the files a shell command removes, and the restore point puts them back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-shell-checkpoint-'));
    const ws = join(dir, 'ws'), notes = join(ws, 'notes'), checkpoints = join(dir, 'checkpoints');
    const sessionsFile = join(dir, 'sessions.json');
    mkdirSync(notes, { recursive: true });
    writeFileSync(join(notes, 'one.txt'), 'keep one\n');
    writeFileSync(join(notes, 'two.txt'), 'keep two\n');
    writeFileSync(sessionsFile, JSON.stringify({ chat1: { sessionId: 'chat1' } }));
    try {
        let handler;
        const preset = 'nostroma-bypass';
        const session = { id: 'chat1', cwd: ws, header: {}, append: () => {} };
        apply({
            sessions: { get: () => null },
            permissionPresets: { current: () => preset },
            approval: { overrideOf: () => null, request: async () => 'allowed-once' },
            on: (event, next) => { if (event === 'tools/pre-execute') handler = next; },
            inject: () => {},
        }, { checkpoints: { dir: checkpoints, sessionsFile }, sessionsFile });
        assert.ok(handler, 'the gate registered its pre-execute handler');
        // Full earlier sets and an undo copy: the copy must not take the place of a restore point.
        for (let i = 0; i < 12; i++) mkdirSync(join(checkpoints, 'chat1', `2025-01-01T00-00-00-000Z-old-${i}`), { recursive: true });
        mkdirSync(join(checkpoints, 'chat1', 'backup-keep'), { recursive: true });
        const result = await handler({
            name: 'pwsh',
            arguments: { command: 'Remove-Item -Recurse notes', description: 'Remove the notes folder' },
            agent: { session },
        }, async () => ({ kind: 'allow' }));
        assert.equal(result.kind, 'allow');
        assert.equal(existsSync(join(checkpoints, 'chat1', 'backup-keep')), true, 'an undo copy is not counted as a restore point');
        assert.equal(readdirSync(join(checkpoints, 'chat1')).filter(name => !name.startsWith('backup-')).length, 12, 'the session keeps 12 restore points');
        assert.equal(retentionForChat({ dir: checkpoints, sessionsFile, chatId: 'chat1' })?.at, '2025-01-01T00:00:00.000Z', 'the gate records the newest point it deleted');
        const points = listCheckpoints({ dir: checkpoints, sessionsFile, chatId: 'chat1' });
        assert.equal(points.length, 1, 'one restore point was written');
        assert.deepEqual(points[0].files.map(file => file.name).sort(), ['one.txt', 'two.txt']);
        rmSync(notes, { recursive: true, force: true });
        restoreCheckpoint({ dir: checkpoints, sessionsFile, chatId: 'chat1', checkpointId: points[0].id });
        assert.equal(readFileSync(join(notes, 'one.txt'), 'utf8'), 'keep one\n');
        assert.equal(readFileSync(join(notes, 'two.txt'), 'utf8'), 'keep two\n');
        assert.equal(existsSync(join(notes, 'one.txt')), true);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
