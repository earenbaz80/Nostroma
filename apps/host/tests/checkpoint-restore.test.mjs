/** Restore points: choose the files, and undo the restore with the copy made first. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UNDO_MAX_BYTES, latestUndoCopy, listCheckpoints, restoreCheckpoint, restoreTurn, retentionForChat, turnForPoint, turnsFromMessages } from '../server/checkpoints.mjs';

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

test('a new restore replaces the old undo copy, and undo removes the copy it used', () => {
    const { dir, sessions, checkpoints, changed } = rig();
    try {
        const first = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1' });
        const firstFolder = join(checkpoints, 'sess_1', first.backupId);
        assert.ok(existsSync(firstFolder), 'the first restore made an undo copy');

        writeFileSync(changed, 'second');
        const second = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1' });
        const secondFolder = join(checkpoints, 'sess_1', second.backupId);
        assert.notEqual(second.backupId, first.backupId, 'the new restore made a new copy');
        assert.equal(existsSync(firstFolder), false, 'the old copy is gone');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).id, second.backupId, 'only the newest copy is offered');
        assert.equal(readFileSync(changed, 'utf8'), 'before', 'the new restore put the point back');

        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: second.backupId });
        assert.equal(readFileSync(changed, 'utf8'), 'second', 'undo put back what the second restore replaced');
        assert.equal(existsSync(secondFolder), false, 'the used copy is gone');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }), null, 'no copy remains after undo');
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
        assert.deepEqual(failure.files, [changed], 'the error lists the file changed before the failure');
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
        assert.deepEqual(failure.files, [changed, created], 'the error lists every file changed before the failure');
        assert.equal(readFileSync(changed, 'utf8'), 'before', 'the first file changed before the failure');
        assert.equal(existsSync(created), false, 'the created file was removed before the failure');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).id, failure.backupId, 'the undo copy is still in the dialog');
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: failure.backupId });
        assert.equal(readFileSync(changed, 'utf8'), 'after', 'undo put back the file the failed turn changed');
        assert.equal(readFileSync(created, 'utf8'), 'made by the assistant', 'undo put back the file the failed turn removed');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }), null, 'the used copy is gone');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an undo copy saves a small current file and marks one over 8 MB as not undoable', () => {
    const { dir, sessions, checkpoints, changed } = rig();
    try {
        const large = join(dir, 'large.bin');
        const point = join(checkpoints, 'sess_1', 'point-1');
        const pointLarge = join(point, 'blob-large');
        writeFileSync(pointLarge, 'restored');
        truncateSync(pointLarge, UNDO_MAX_BYTES + 1);
        const metaPath = join(point, 'meta.json');
        const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        meta.files.push({ path: large, existed: true, size: UNDO_MAX_BYTES + 1, bytes: UNDO_MAX_BYTES + 1, stored: 'blob-large' });
        writeFileSync(metaPath, JSON.stringify(meta));
        writeFileSync(large, 'current');
        truncateSync(large, UNDO_MAX_BYTES + 1);

        const restored = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1', files: [changed, large] });
        assert.deepEqual([restored.restored, restored.removed], [2, 0], 'both files were put back');
        const copy = latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' });
        assert.equal(copy.id, restored.backupId);
        const small = copy.files.find(file => file.path === changed);
        const big = copy.files.find(file => file.path === large);
        assert.ok(small, 'the small file is in the undo copy');
        assert.equal(small.undoable, true, 'the small file is backed up');
        assert.ok(big, 'the large file is listed in the undo copy');
        assert.equal(big.undoable, false, 'the large file is not undoable');
        assert.equal(big.size, UNDO_MAX_BYTES + 1);

        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: restored.backupId });
        assert.equal(readFileSync(changed, 'utf8'), 'after', 'undo put the small file back');
        assert.equal(readFileSync(large).subarray(0, 8).toString(), 'restored', 'undo left the large file as the restore made it');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }), null, 'the used copy is gone');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a restore point that did not save a file lists it as not restorable and never copies another file into its place', () => {
    const { dir, sessions, checkpoints, changed } = rig();
    try {
        const point = join(checkpoints, 'sess_1', 'point-1');
        const missing = join(dir, 'missing.bin');
        const metaPath = join(point, 'meta.json');
        const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        meta.files.push({ path: missing, existed: true, size: 12, bytes: 0, skipped: 'too large' });
        writeFileSync(metaPath, JSON.stringify(meta));

        const listed = listCheckpoints({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' })[0];
        const skipped = listed.files.find(file => file.path === missing);
        assert.ok(skipped, 'the point lists the file it did not save');
        assert.equal(skipped.undoable, false, 'the listed file cannot be put back');

        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-1' });
        assert.equal(readFileSync(changed, 'utf8'), 'before', 'the saved file still goes back');
        assert.equal(existsSync(missing), false, 'the skipped file was not recreated from another file’s blob');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a restore point is incomplete when a copy is missing or the wrong size, and restore leaves it alone', () => {
    const { dir, sessions, checkpoints, changed } = rig();
    try {
        const wrong = join(checkpoints, 'sess_1', 'point-wrong-size');
        mkdirSync(wrong, { recursive: true });
        writeFileSync(join(wrong, 'blob'), 'bef');
        writeFileSync(join(wrong, 'meta.json'), JSON.stringify({
            at: '2026-12-11T10:02:00.000Z',
            sessionId: 'sess_1',
            files: [{ path: changed, existed: true, size: 6, bytes: 6, stored: 'blob' }],
        }));
        const missing = join(checkpoints, 'sess_1', 'point-missing-blob');
        mkdirSync(missing, { recursive: true });
        writeFileSync(join(missing, 'meta.json'), JSON.stringify({
            at: '2026-12-11T10:03:00.000Z',
            sessionId: 'sess_1',
            files: [{ path: changed, existed: true, size: 6, bytes: 6, stored: 'blob' }],
        }));

        const points = listCheckpoints({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' });
        const wrongSize = points.find(point => point.id === 'point-wrong-size');
        const missingBlob = points.find(point => point.id === 'point-missing-blob');
        assert.equal(wrongSize.incomplete, true, 'a truncated copy marks the point incomplete');
        assert.equal(wrongSize.files[0].undoable, false, 'a truncated copy cannot be put back');
        assert.equal(missingBlob.incomplete, true, 'a missing copy marks the point incomplete');
        assert.equal(points.find(point => point.id === 'point-1').incomplete, false, 'a complete point stays complete');

        assert.throws(() => restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-wrong-size' }), /Nothing in that restore point could be put back/);
        assert.throws(() => restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-missing-blob' }), /Nothing in that restore point could be put back/);
        assert.equal(readFileSync(changed, 'utf8'), 'after', 'no file changed for a point whose copies are not usable');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an undo copy stops at its total space limit and lists the files it did not copy', () => {
    const { dir, sessions, checkpoints } = rig();
    try {
        const point = join(checkpoints, 'sess_1', 'point-total');
        mkdirSync(point, { recursive: true });
        const names = ['a.txt', 'b.txt', 'c.txt'];
        const paths = names.map(name => join(dir, name));
        writeFileSync(join(point, 'blob-0'), 'before-0');
        writeFileSync(join(point, 'blob-1'), 'before-1');
        writeFileSync(join(point, 'blob-2'), 'before-2');
        paths.forEach((path, i) => writeFileSync(path, `current-${i}`));
        writeFileSync(join(point, 'meta.json'), JSON.stringify({
            at: '2026-12-11T10:03:00.000Z',
            sessionId: 'sess_1',
            files: paths.map((path, i) => ({ path, existed: true, size: 8, bytes: 8, stored: `blob-${i}` })),
        }));

        const restored = restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: 'point-total', undoLimitBytes: 20 });
        assert.equal(restored.restored, 3, 'the restore still put every file back');
        const copy = latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' });
        assert.deepEqual(copy.files.map(file => [file.name, file.undoable]), [
            ['a.txt', true],
            ['b.txt', true],
            ['c.txt', false],
        ], 'the third file did not fit and is listed as not undoable');

        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: restored.backupId });
        assert.equal(readFileSync(paths[0], 'utf8'), 'current-0');
        assert.equal(readFileSync(paths[1], 'utf8'), 'current-1');
        assert.equal(readFileSync(paths[2], 'utf8'), 'before-2', 'the file that did not fit keeps the restored content');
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
                { path: created, existed: true, size: 22, bytes: 22, stored: 'blob-1' },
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
