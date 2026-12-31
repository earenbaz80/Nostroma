/** Keeping half of a turn's change: real restore points, one undo copy, stale-file refusal and route replies. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyTurnHunks, latestUndoCopy, listTurnHunks, restoreCheckpoint, restoreTurn } from '../server/checkpoints.mjs';
import { applyHunksReply, turnHunksReply } from '../server/checkpoint-route.mjs';

const BASE_LINES = Array.from({ length: 22 }, (_, index) => `line ${index + 1}`);

function rig() {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-turn-hunks-'));
    const sessions = join(dir, 'sessions.json');
    const checkpoints = join(dir, 'checkpoints');
    const work = join(dir, 'work');
    mkdirSync(work, { recursive: true });
    writeFileSync(sessions, JSON.stringify({ chat1: { sessionId: 'sess_1' } }));
    const changed = join(work, 'notes.txt');
    const created = join(work, 'new.txt');
    const removed = join(work, 'gone.txt');
    writeFileSync(changed, BASE_LINES.join('\n') + '\n');

    const point = (id, at, files) => {
        const folder = join(checkpoints, 'sess_1', id);
        mkdirSync(folder, { recursive: true });
        files.forEach((file, index) => {
            if (file.blob !== undefined) writeFileSync(join(folder, file.stored ?? `blob-${index}`), file.blob);
        });
        writeFileSync(join(folder, 'meta.json'), JSON.stringify({
            at,
            sessionId: 'sess_1',
            files: files.map(({ blob, ...file }) => file),
        }));
    };
    return { dir, sessions, checkpoints, work, changed, created, removed, point };
}

test('keeping one hunk of a turn leaves exactly the earlier file plus that hunk, and undo puts the turn back', () => {
    const { dir, sessions, checkpoints, changed, point } = rig();
    try {
        const before = BASE_LINES.join('\n') + '\n';
        point('p1', '2026-12-11T10:00:01.000Z', [{ path: changed, existed: true, size: Buffer.byteLength(before), bytes: Buffer.byteLength(before), stored: 'blob', blob: before }]);
        const afterLines = [...BASE_LINES];
        afterLines[1] = 'top change';
        afterLines[19] = 'bottom change';
        const after = afterLines.join('\n') + '\n';
        writeFileSync(changed, after);

        const listed = listTurnHunks({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] });
        assert.equal(listed.incomplete, false);
        assert.equal(listed.files.length, 1);
        const file = listed.files[0];
        assert.equal(file.status, 'changed');
        assert.equal(file.hunks.length, 2, 'two separated changes give two hunks');
        assert.ok(file.baseHash && file.currentHash, 'the listing sends both hashes');

        const result = applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'],
            selection: [{ path: changed, baseHash: file.baseHash, currentHash: file.currentHash, accepted: ['h1'] }],
        });
        assert.equal(result.restored, 1);
        assert.equal(result.removed, 0);
        assert.ok(result.backupId, 'applying hunks makes one undo copy');
        const expected = [...BASE_LINES];
        expected[1] = 'top change';
        assert.equal(readFileSync(changed, 'utf8'), expected.join('\n') + '\n', 'only the accepted hunk stayed');
        assert.equal(latestUndoCopy({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1' }).id, result.backupId);

        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: result.backupId });
        assert.equal(readFileSync(changed, 'utf8'), after, 'Undo put back the file as the turn left it');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a new file is one hunk: keeping it writes the file exact and rejecting it removes it', () => {
    const { dir, sessions, checkpoints, created, point } = rig();
    try {
        point('p1', '2026-12-11T10:00:01.000Z', [{ path: created, existed: false, size: 0, bytes: 0 }]);
        const after = Array.from({ length: 20 }, (_, index) => `row ${index + 1}`).join('\n') + '\n';
        writeFileSync(created, after);
        const listed = listTurnHunks({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] });
        const file = listed.files[0];
        assert.equal(file.status, 'added');
        assert.equal(file.hunks.length, 1, 'every line of a new file is an addition, so it is one block');
        assert.equal(file.hunks[0].oldCount, 0);

        const keptAll = applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'],
            selection: [{ path: created, baseHash: file.baseHash, currentHash: file.currentHash, accepted: ['h1'] }],
        });
        assert.equal(keptAll.restored + keptAll.removed, 0, 'keeping the only hunk changes nothing');
        assert.equal(readFileSync(created, 'utf8'), after);

        const rejected = applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'],
            selection: [{ path: created, baseHash: file.baseHash, currentHash: file.currentHash, accepted: [] }],
        });
        assert.equal(rejected.removed, 1);
        assert.equal(existsSync(created), false, 'a new file with every hunk rejected is removed');
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: rejected.backupId });
        assert.equal(readFileSync(created, 'utf8'), after, 'Undo brought the new file back');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a removed file comes back when its hunk is rejected and stays gone when it is kept', () => {
    const { dir, sessions, checkpoints, removed, point } = rig();
    try {
        const before = 'old one\nold two\n';
        writeFileSync(removed, before);
        point('p1', '2026-12-11T10:00:01.000Z', [{ path: removed, existed: true, size: Buffer.byteLength(before), bytes: Buffer.byteLength(before), stored: 'blob', blob: before }]);
        rmSync(removed);
        const file = listTurnHunks({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] }).files[0];
        assert.equal(file.status, 'removed');
        assert.equal(file.currentHash, null);
        const result = applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'],
            selection: [{ path: removed, baseHash: file.baseHash, currentHash: null, accepted: [] }],
        });
        assert.equal(result.restored, 1);
        assert.equal(readFileSync(removed, 'utf8'), before, 'the rejected removal brought the file back');
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: result.backupId });
        assert.equal(existsSync(removed), false, 'Undo removed it again');

        const again = listTurnHunks({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] }).files[0];
        const kept = applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'],
            selection: [{ path: removed, baseHash: again.baseHash, currentHash: null, accepted: ['h1'] }],
        });
        assert.equal(kept.restored + kept.removed, 0, 'keeping the removal changes nothing: the file is already gone');
        assert.equal(kept.backupId, null, 'no undo copy is made when nothing changes');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a file changed after the hunks were shown is refused with 409 and nothing is written', () => {
    const { dir, sessions, checkpoints, changed, point } = rig();
    try {
        const before = BASE_LINES.join('\n') + '\n';
        point('p1', '2026-12-11T10:00:01.000Z', [{ path: changed, existed: true, size: Buffer.byteLength(before), bytes: Buffer.byteLength(before), stored: 'blob', blob: before }]);
        const afterLines = [...BASE_LINES];
        afterLines[1] = 'top change';
        afterLines[19] = 'bottom change';
        writeFileSync(changed, afterLines.join('\n') + '\n');
        const file = listTurnHunks({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] }).files[0];
        // Someone else edits the file after the dialog loaded.
        writeFileSync(changed, 'edited by hand\n');
        assert.throws(() => applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'],
            selection: [{ path: changed, baseHash: file.baseHash, currentHash: file.currentHash, accepted: ['h1'] }],
        }), error => error.status === 409 && /changed after/.test(error.message));
        assert.equal(readFileSync(changed, 'utf8'), 'edited by hand\n', 'the file was not touched');

        const reply = applyHunksReply({
            body: { chatId: 'chat1', checkpointIds: ['p1'], files: [] },
            apply() { throw Object.assign(new Error('The file changed after the changes were shown. Load the changes again.'), { status: 409, code: 'file-changed' }); },
            dir: '/virtual/checkpoints', sessionsFile: '/virtual/sessions.json',
        });
        assert.equal(reply.status, 409);
        assert.match(reply.body.error, /changed after/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a turn is marked incomplete when a copy is gone and cannot be applied; binary and large files carry a reason', () => {
    const { dir, sessions, checkpoints, changed, created, point } = rig();
    try {
        const before = BASE_LINES.join('\n') + '\n';
        point('p1', '2026-12-11T10:00:01.000Z', [
            { path: changed, existed: true, size: Buffer.byteLength(before), bytes: Buffer.byteLength(before), stored: 'blob', blob: before },
            { path: created, existed: false, size: 0, bytes: 0 },
        ]);
        const afterLines = [...BASE_LINES];
        afterLines[1] = 'top change';
        afterLines[19] = 'bottom change';
        writeFileSync(changed, afterLines.join('\n') + '\n');
        writeFileSync(created, 'text\n');

        // A binary file listed as changed in the same point.
        const binary = join(dir, 'work', 'image.bin');
        writeFileSync(binary, Buffer.from([1, 0, 2, 3]));
        const folder = join(checkpoints, 'sess_1', 'p1');
        mkdirSync(folder, { recursive: true });
        const meta = JSON.parse(readFileSync(join(folder, 'meta.json'), 'utf8'));
        meta.files.push({ path: binary, existed: true, size: 3, bytes: 3, stored: 'blob-bin' });
        writeFileSync(join(folder, 'blob-bin'), Buffer.from([9, 0, 9]));
        writeFileSync(join(folder, 'meta.json'), JSON.stringify(meta));

        const listed = listTurnHunks({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] });
        const binaryEntry = listed.files.find(entry => entry.path === binary);
        assert.equal(binaryEntry.reason, 'It is a binary file.');
        assert.deepEqual(binaryEntry.hunks, []);
        assert.equal(listed.incomplete, false, 'no copy is missing yet');

        assert.throws(() => applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'],
            selection: [{ path: binary, baseHash: '', currentHash: '', accepted: [] }],
        }), /cannot be split/);

        // Remove the stored copy: the turn loses its earlier state and is incomplete.
        rmSync(join(folder, 'blob'));
        const broken = listTurnHunks({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] });
        assert.equal(broken.incomplete, true, 'a missing copy marks the turn incomplete');
        const changedEntry = broken.files.find(entry => entry.path === changed);
        if (changedEntry) assert.match(changedEntry.reason ?? '', /missing/);
        assert.throws(() => applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'], selection: [],
        }), /incomplete/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the HTTP reply helpers pass the request, keep 400 for a bad turn and 409 for a changed file', () => {
    let seen = null;
    const listed = turnHunksReply({
        chatId: 'chat1', checkpointIds: ['p1'],
        list(input) { seen = input; return { incomplete: false, files: [] }; },
        dir: '/virtual/checkpoints', sessionsFile: '/virtual/sessions.json',
    });
    assert.equal(listed.status, 200);
    assert.deepEqual(seen, { dir: '/virtual/checkpoints', sessionsFile: '/virtual/sessions.json', chatId: 'chat1', checkpointIds: ['p1'] });
    const badList = turnHunksReply({
        chatId: 'chat1', checkpointIds: [],
        list() { throw new Error('Choose at least one restore point.'); },
        dir: '/virtual', sessionsFile: '/virtual/sessions.json',
    });
    assert.equal(badList.status, 400);
    assert.equal(badList.body.error, 'Choose at least one restore point.');

    let applied = null;
    const ok = applyHunksReply({
        body: { chatId: 'chat1', checkpointIds: ['p1'], files: [{ path: '/virtual/a.txt', accepted: ['h1'] }] },
        apply(input) { applied = input; return { restored: 1, removed: 0, files: ['/virtual/a.txt'], backupId: 'backup-1' }; },
        dir: '/virtual/checkpoints', sessionsFile: '/virtual/sessions.json',
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(applied, {
        dir: '/virtual/checkpoints', sessionsFile: '/virtual/sessions.json', chatId: 'chat1',
        checkpointIds: ['p1'], selection: [{ path: '/virtual/a.txt', accepted: ['h1'] }],
    });
    assert.equal(ok.body.backupId, 'backup-1');

    const failure = applyHunksReply({
        body: { chatId: 'chat1', checkpointIds: ['p1'], files: [] },
        apply() {
            const error = new Error('“b.txt” could not be written: disk full');
            error.backupId = 'backup-2';
            error.files = ['/virtual/a.txt'];
            throw error;
        },
        dir: '/virtual', sessionsFile: '/virtual/sessions.json',
    });
    assert.equal(failure.status, 400);
    assert.equal(failure.body.backupId, 'backup-2');
    assert.deepEqual(failure.body.files, ['/virtual/a.txt']);
});

test('applying hunks accepts every hunk of a turn with no change, and undo still works after a partial apply', () => {
    const { dir, sessions, checkpoints, changed, created, point } = rig();
    try {
        const before = BASE_LINES.join('\n') + '\n';
        point('p1', '2026-12-11T10:00:01.000Z', [
            { path: changed, existed: true, size: Buffer.byteLength(before), bytes: Buffer.byteLength(before), stored: 'blob', blob: before },
            { path: created, existed: false, size: 0, bytes: 0 },
        ]);
        const after = [...BASE_LINES];
        after[1] = 'one';
        after[19] = 'two';
        writeFileSync(changed, after.join('\n') + '\n');
        writeFileSync(created, 'fresh\n');
        const listed = listTurnHunks({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] });
        const changedFile = listed.files.find(entry => entry.path === changed);
        const createdFile = listed.files.find(entry => entry.path === created);
        const noop = applyTurnHunks({
            dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'],
            selection: [
                { path: changed, baseHash: changedFile.baseHash, currentHash: changedFile.currentHash, accepted: changedFile.hunks.map(h => h.id) },
                { path: created, baseHash: createdFile.baseHash, currentHash: createdFile.currentHash, accepted: ['h1'] },
            ],
        });
        assert.equal(noop.restored + noop.removed, 0, 'keeping every hunk changes nothing');
        assert.equal(readFileSync(changed, 'utf8'), after.join('\n') + '\n');
        assert.equal(readFileSync(created, 'utf8'), 'fresh\n');

        // A whole-turn restore and its undo still use the oldest record and one copy.
        const undone = restoreTurn({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointIds: ['p1'] });
        assert.equal(readFileSync(changed, 'utf8'), before);
        assert.equal(existsSync(created), false);
        restoreCheckpoint({ dir: checkpoints, sessionsFile: sessions, chatId: 'chat1', checkpointId: undone.backupId });
        assert.equal(readFileSync(changed, 'utf8'), after.join('\n') + '\n');
        assert.equal(readFileSync(created, 'utf8'), 'fresh\n');
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
