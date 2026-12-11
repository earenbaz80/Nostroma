/** Restore points: choose the files, and undo the restore with the copy made first. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { latestUndoCopy, listCheckpoints, restoreCheckpoint, restoreTurn, retentionForChat, turnForPoint, turnsFromMessages } from '../server/checkpoints.mjs';

function rig() {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-restore-choice-'));
    const sessions = join(dir, 'sessions.json');
    const checkpoints = join(dir, 'checkpoints');
    const point = join(checkpoints, 'sess_1', 'point-1');
    mkdirSync(point, { recursive: true });
    writeFileSync(sessions, JSON.stringify({ chat1: { sessionId: 'sess_1' } }));
    const changed = join(dir, 'notes.txt');
    const created = join(dir, 'created.txt');
    writeFileSync(changed, 'after');
    writeFileSync(created, 'made by the assistant');
    writeFileSync(join(point, 'blob'), 'before');
    writeFileSync(join(point, 'meta.json'), JSON.stringify({
        at: '2026-12-11T10:00:00.000Z',
        sessionId: 'sess_1',
        files: [
            { path: changed, existed: true, size: 6, bytes: 6, stored: 'blob' },
            { path: created, existed: false, size: 0, bytes: 0 },
        ],
    }));
    return { dir, sessions, checkpoints, changed, created };
}

test('a restore changes only the files the person chose, and its backup undoes it', () => {
    const { dir, sessions, checkpoints, changed, created } = rig();
    try {
        assert.equal(listCheckpoints({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).length, 1);
        const first = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1', files: [changed] });
        assert.deepEqual([first.restored, first.removed], [1, 0], 'only the chosen file changed');
        assert.equal(readFileSync(changed, 'utf8'), 'before');
        assert.equal(readFileSync(created, 'utf8'), 'made by the assistant', 'the unselected file was left alone');
        assert.ok(first.backupId, 'the restore returned a backup');
        assert.equal(listCheckpoints({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).length, 1, 'the undo copy is not listed as another point');
        const copy = latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' });
        assert.equal(copy.id, first.backupId, 'the restore leaves one undo copy for the dialog');
        assert.deepEqual(copy.files.map(file => file.path), [changed], 'it holds the file the restore replaced');
        const undo = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: first.backupId });
        assert.deepEqual([undo.restored, undo.removed], [1, 0]);
        assert.equal(readFileSync(changed, 'utf8'), 'after', 'undo put the file back as it was');
        assert.equal(undo.backupId, null, 'undo does not make another backup');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }), null, 'undo removes the copy it used');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a restore that stops halfway keeps its undo copy and the files it already changed', () => {
    const { dir, sessions, checkpoints, changed } = rig();
    try {
        const blocked = join(dir, 'blocked');
        const nested = join(blocked, 'child.txt');
        writeFileSync(blocked, 'not a folder');
        const point = join(checkpoints, 'sess_1', 'point-partial');
        mkdirSync(point, { recursive: true });
        writeFileSync(join(point, 'blob-0'), 'before');
        writeFileSync(join(point, 'blob-1'), 'nested before');
        writeFileSync(join(point, 'meta.json'), JSON.stringify({
            at: '2026-12-11T10:02:00.000Z',
            sessionId: 'sess_1',
            files: [
                { path: changed, existed: true, size: 6, bytes: 6, stored: 'blob-0' },
                { path: nested, existed: true, size: 13, bytes: 13, stored: 'blob-1' },
            ],
        }));
        let failure = null;
        try { restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-partial' }); }
        catch (error) { failure = error; }
        assert.ok(failure, 'the restore stopped on the blocked path');
        assert.ok(failure.backupId, 'the error keeps the undo copy id');
        assert.equal(readFileSync(changed, 'utf8'), 'before', 'the first file changed before the failure');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).id, failure.backupId, 'the undo copy is still in the dialog');
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: failure.backupId });
        assert.equal(readFileSync(changed, 'utf8'), 'after', 'undo put back what the failed restore changed');
        assert.equal(existsSync(nested), false, 'undo left the blocked path alone');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }), null, 'the used copy is gone');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a turn restore that stops halfway keeps its undo copy and the files it already changed', () => {
    const { dir, sessions, checkpoints, changed, created } = rig();
    try {
        const blocked = join(dir, 'blocked');
        const nested = join(blocked, 'child.txt');
        writeFileSync(blocked, 'not a folder');
        const second = join(checkpoints, 'sess_1', 'point-2');
        mkdirSync(second, { recursive: true });
        writeFileSync(join(second, 'blob-0'), 'nested before');
        writeFileSync(join(second, 'meta.json'), JSON.stringify({
            at: '2026-12-11T10:01:00.000Z',
            sessionId: 'sess_1',
            files: [{ path: nested, existed: true, size: 13, bytes: 13, stored: 'blob-0' }],
        }));
        let failure = null;
        try { restoreTurn({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['point-1', 'point-2'] }); }
        catch (error) { failure = error; }
        assert.ok(failure, 'the turn restore stopped on the blocked path');
        assert.match(failure.message, /could not be put back/);
        assert.ok(failure.backupId, 'the error keeps the undo copy id');
        assert.equal(readFileSync(changed, 'utf8'), 'before', 'the first file changed before the failure');
        assert.equal(existsSync(created), false, 'the created file was removed before the failure');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).id, failure.backupId, 'the undo copy is still in the dialog');
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: failure.backupId });
        assert.equal(readFileSync(changed, 'utf8'), 'after', 'undo put back the file the failed turn changed');
        assert.equal(readFileSync(created, 'utf8'), 'made by the assistant', 'undo put back the file the failed turn removed');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }), null, 'the used copy is gone');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a large current file gets an undo copy and does not stop the restore', () => {
    const { dir, sessions, checkpoints, changed } = rig();
    try {
        truncateSync(changed, 8 * 1024 * 1024 + 1);
        const restored = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1', files: [changed] });
        assert.deepEqual([restored.restored, restored.removed], [1, 0], 'the large file was put back');
        assert.equal(readFileSync(changed, 'utf8'), 'before');
        assert.ok(restored.backupId, 'the large file is copied for undo');
        assert.deepEqual(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).files.map(file => file.path), [changed]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('undo removes a file the restore recreated when it was missing before', () => {
    const { dir, sessions, checkpoints, changed } = rig();
    try {
        rmSync(changed);
        const restored = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1', files: [changed] });
        assert.equal(readFileSync(changed, 'utf8'), 'before', 'the restore recreated the missing file');
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: restored.backupId });
        assert.equal(existsSync(changed), false, 'undo removed it again, because it was absent before the restore');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a whole turn goes back with the oldest record of every file, and one undo copy puts it all back', () => {
    const { dir, sessions, checkpoints, changed, created } = rig();
    try {
        const second = join(checkpoints, 'sess_1', 'point-2');
        mkdirSync(second, { recursive: true });
        writeFileSync(join(second, 'blob-0'), 'middle');
        writeFileSync(join(second, 'blob-1'), 'made later in the turn');
        writeFileSync(join(second, 'meta.json'), JSON.stringify({
            at: '2026-12-11T10:01:00.000Z',
            sessionId: 'sess_1',
            files: [
                { path: changed, existed: true, size: 6, bytes: 6, stored: 'blob-0' },
                { path: created, existed: true, size: 20, bytes: 20, stored: 'blob-1' },
            ],
        }));
        assert.equal(readFileSync(created, 'utf8'), 'made by the assistant');
        const undone = restoreTurn({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['point-2', 'point-1'] });
        assert.deepEqual([undone.restored, undone.removed], [1, 1], 'the file edited twice went back once, and the created file was removed');
        assert.equal(readFileSync(changed, 'utf8'), 'before', 'the oldest record won');
        assert.equal(existsSync(created), false);
        assert.ok(undone.backupId, 'the whole turn has one undo copy');
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: undone.backupId });
        assert.equal(readFileSync(changed, 'utf8'), 'after');
        assert.equal(readFileSync(created, 'utf8'), 'made by the assistant', 'undo brought the whole turn back');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }), null, 'the used copy is gone');
        assert.throws(() => restoreTurn({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: [] }), /Choose at least one restore point/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the retention marker names the newest point the gate deleted', () => {
    const { dir, sessions, checkpoints } = rig();
    try {
        mkdirSync(join(checkpoints, '.pruned'), { recursive: true });
        writeFileSync(join(checkpoints, '.pruned', 'sess_1.json'), JSON.stringify({ at: '2026-12-11T10:05:00.000Z' }));
        assert.deepEqual(retentionForChat({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }), { at: '2026-12-11T10:05:00.000Z' });
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the list returns every point the gate kept, so it never hides a cut turn', () => {
    const { dir, sessions, checkpoints } = rig();
    try {
        for (let i = 2; i <= 13; i++) {
            const folder = join(checkpoints, 'sess_1', `point-${i}`);
            mkdirSync(folder, { recursive: true });
            writeFileSync(join(folder, 'meta.json'), JSON.stringify({
                at: `2026-12-11T10:${String(i).padStart(2, '0')}:00.000Z`,
                sessionId: 'sess_1',
                files: [{ path: join(dir, `file-${i}.txt`), existed: false, size: 0, bytes: 0 }],
            }));
        }
        assert.equal(listCheckpoints({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).length, 13);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('restore points follow the person\'s messages as turns', () => {
    const turns = turnsFromMessages([
        { id: 'u1', role: 'user', content: 'Make the landing page\nUse the blue style.', at: '2026-12-11T10:00:00.000Z' },
        { id: 'a1', role: 'assistant', content: 'Done.', at: '2026-12-11T10:00:00.000Z' },
        { id: 'u2', role: 'user', content: 'Change the title', at: '2026-12-11T10:10:00.000Z' },
    ]);
    assert.deepEqual(turns.map(turn => turn.id), ['u1', 'u2']);
    assert.equal(turns[0].title, 'Make the landing page');
    assert.equal(turnForPoint('2026-12-11T10:05:00.000Z', turns)?.id, 'u1');
    assert.equal(turnForPoint('2026-12-11T10:11:00.000Z', turns)?.id, 'u2');
    assert.equal(turnForPoint('2026-12-11T09:59:00.000Z', turns), null);
});

test('undoing a full restore puts back a file the restore removed, and an empty choice changes nothing', () => {
    const { dir, sessions, checkpoints, changed, created } = rig();
    try {
        const restored = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1' });
        assert.deepEqual([restored.restored, restored.removed], [1, 1]);
        assert.equal(existsSync(created), false, 'the created file was removed');
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: restored.backupId });
        assert.equal(readFileSync(changed, 'utf8'), 'after');
        assert.equal(readFileSync(created, 'utf8'), 'made by the assistant', 'undo brought the removed file back');
        assert.throws(() => restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1', files: [] }), /Choose at least one file/);
        assert.equal(readFileSync(changed, 'utf8'), 'after', 'nothing changed after the empty choice');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
