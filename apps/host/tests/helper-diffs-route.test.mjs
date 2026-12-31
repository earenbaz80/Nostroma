/** Helper worktree HTTP replies (step 5): list diffs, apply with 409 on conflict, and remove only with force when work stays. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHelperWorktree } from '../server/agent/own-worktrees.mjs';
import { applyHelperDiffReply, helperDiffsReply, removeHelperWorktreeReply } from '../server/checkpoint-route.mjs';

const hasGit = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
const git = (cwd, args) => {
    const done = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(done.status, 0, `git ${args.join(' ')}: ${done.stderr || done.stdout}`);
};

function rig() {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-helper-routes-'));
    const ws = join(dir, 'project');
    mkdirSync(ws, { recursive: true });
    git(ws, ['init', '-q']);
    git(ws, ['config', 'user.email', 'test@example.com']);
    git(ws, ['config', 'user.name', 'Test']);
    writeFileSync(join(ws, 'app.txt'), 'one\ntwo\n');
    git(ws, ['add', '-A']);
    git(ws, ['commit', '-q', '-m', 'Base']);
    const dataDir = join(dir, 'data');
    const sessionsFile = join(dir, 'sessions.json');
    writeFileSync(sessionsFile, JSON.stringify({ 'chat-1': { sessionId: 'sess-1' } }));
    return { dir, ws, dataDir, sessionsFile, dirCheckpoints: join(dataDir, 'checkpoints'), chatId: 'chat-1' };
}

test('helper worktree routes: list, apply, 409 on a changed main tree and remove with confirmation', { skip: !hasGit && 'no git here' }, () => {
    const r = rig();
    try {
        const a = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-a', name: 'A', workspace: r.ws });
        writeFileSync(join(a.worktree.path, 'new.txt'), 'from A\n');

        const listed = helperDiffsReply({ chatId: r.chatId, dataDir: r.dataDir });
        assert.equal(listed.status, 200);
        assert.equal(listed.body.worktrees.length, 1);
        assert.equal(listed.body.worktrees[0].name, 'A');
        assert.deepEqual(listed.body.worktrees[0].files.map(file => file.rel), ['new.txt']);
        assert.ok(listed.body.worktrees[0].files[0].hunks.length > 0);

        const applied = applyHelperDiffReply({
            body: { chatId: r.chatId, helperId: 'helper-a' }, dataDir: r.dataDir, dir: r.dirCheckpoints, sessionsFile: r.sessionsFile,
        });
        assert.equal(applied.status, 200);
        assert.ok(applied.body.backupId);
        assert.equal(applied.body.worktreeRemoved, true);
        assert.equal(readFileSync(join(r.ws, 'new.txt'), 'utf8'), 'from A\n');
        git(r.ws, ['add', '-A']);
        git(r.ws, ['commit', '-q', '-m', 'Keep A']);

        const b = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-b', name: 'B', workspace: r.ws });
        writeFileSync(join(b.worktree.path, 'other.txt'), 'from B\n');
        writeFileSync(join(r.ws, 'dirty.txt'), 'changed by hand\n');
        const conflict = applyHelperDiffReply({
            body: { chatId: r.chatId, helperId: 'helper-b' }, dataDir: r.dataDir, dir: r.dirCheckpoints, sessionsFile: r.sessionsFile,
        });
        assert.equal(conflict.status, 409);
        assert.match(conflict.body.error, /changed after the helper started/);
        assert.equal(existsSync(join(r.ws, 'other.txt')), false, 'nothing is applied on a conflict');
        rmSync(join(r.ws, 'dirty.txt'));

        const first = removeHelperWorktreeReply({ body: { chatId: r.chatId, helperId: 'helper-b' }, dataDir: r.dataDir });
        assert.equal(first.status, 200);
        assert.equal(first.body.needsConfirm, true);
        assert.equal(existsSync(b.worktree.path), true, 'a worktree with changes stays without force');
        const forced = removeHelperWorktreeReply({ body: { chatId: r.chatId, helperId: 'helper-b', force: true }, dataDir: r.dataDir });
        assert.equal(forced.status, 200);
        assert.equal(forced.body.removed, true);

        const missing = applyHelperDiffReply({
            body: { chatId: r.chatId, helperId: 'helper-a' }, dataDir: r.dataDir, dir: r.dirCheckpoints, sessionsFile: r.sessionsFile,
        });
        assert.equal(missing.status, 400);
        assert.match(missing.body.error, /no longer there/);
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
});
