/** Helper worktrees (step 5): one worktree per helper, side-by-side diffs, apply the chosen one and safe cleanup. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    applyHelperDiff, cleanupChatWorktrees, commitHelperWorktree, createHelperWorktree, helperWorktreeDiff, isGitRepo,
    listHelperDiffs, listHelperWorktrees, removeHelperWorktree,
} from '../server/agent/own-worktrees.mjs';
import { restoreCheckpoint } from '../server/checkpoints.mjs';
import { createAgentTools } from '../server/agent/tools-settings.mjs';

const root = resolve(import.meta.dirname, '..');

const hasGit = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
const BASE = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n';

function git(cwd, args) {
    const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr || result.stdout}`);
    return result.stdout.trim();
}

function rig() {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-worktrees-'));
    const ws = join(dir, 'project');
    mkdirSync(ws, { recursive: true });
    git(ws, ['init', '-q']);
    git(ws, ['config', 'user.email', 'test@example.com']);
    git(ws, ['config', 'user.name', 'Test']);
    writeFileSync(join(ws, 'app.txt'), BASE);
    writeFileSync(join(ws, 'old.txt'), 'gone\n');
    git(ws, ['add', '-A']);
    git(ws, ['commit', '-q', '-m', 'Base']);
    const dataDir = join(dir, 'data');
    const checkpointsDir = join(dataDir, 'checkpoints');
    const sessionsFile = join(dir, 'sessions.json');
    writeFileSync(sessionsFile, JSON.stringify({ 'chat-1': { sessionId: 'sess-1' } }));
    return { dir, ws, dataDir, checkpointsDir, sessionsFile, chatId: 'chat-1', sessionId: 'sess-1' };
}

test('helper worktrees: two helpers get separate folders and branches and the main tree stays untouched', { skip: !hasGit && 'no git here' }, () => {
    const r = rig();
    try {
        assert.equal(isGitRepo(r.ws), true);
        assert.equal(isGitRepo(r.dir), false);
        const a = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-a', name: 'Helper A', workspace: r.ws });
        const b = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-b', name: 'Helper B', workspace: r.ws });
        assert.equal(a.ok, true);
        assert.equal(b.ok, true);
        assert.notEqual(a.worktree.path, b.worktree.path);
        assert.notEqual(a.worktree.branch, b.worktree.branch);
        assert.ok(a.worktree.path.startsWith(join(r.dataDir, 'agent', 'own', 'worktrees', r.chatId)), 'the worktree lives in the app data folder');
        assert.equal(existsSync(join(a.worktree.path, 'app.txt')), true);
        assert.equal(git(r.ws, ['status', '--porcelain']), '', 'the main tree is clean');
        assert.equal(listHelperWorktrees({ dataDir: r.dataDir, chatId: r.chatId }).length, 2);

        // The helpers edit their own copies; the main tree keeps its text.
        writeFileSync(join(a.worktree.path, 'app.txt'), BASE.replace('two', 'two from A'));
        writeFileSync(join(b.worktree.path, 'app.txt'), BASE.replace('two', 'two from B'));
        assert.equal(readFileSync(join(r.ws, 'app.txt'), 'utf8'), BASE);
        assert.match(readFileSync(join(a.worktree.path, 'app.txt'), 'utf8'), /from A/);
        assert.match(readFileSync(join(b.worktree.path, 'app.txt'), 'utf8'), /from B/);

        // A plain folder is refused.
        const plain = join(r.dir, 'plain');
        mkdirSync(plain, { recursive: true });
        const refused = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-c', workspace: plain });
        assert.equal(refused.ok, false);
        assert.match(refused.reason, /not a git repository/);

        // A dirty main tree is refused before making anything.
        writeFileSync(join(r.ws, 'app.txt'), 'edited by hand\n');
        const dirty = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-d', workspace: r.ws });
        assert.equal(dirty.ok, false);
        assert.match(dirty.reason, /uncommitted changes/);
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test('helper worktrees: a chat folder inside a repository applies changes at the repository root', { skip: !hasGit && 'no git here' }, () => {
    const r = rig();
    try {
        mkdirSync(join(r.ws, 'sub'), { recursive: true });
        writeFileSync(join(r.ws, 'sub', 'note.txt'), 'inside\n');
        git(r.ws, ['add', '-A']);
        git(r.ws, ['commit', '-q', '-m', 'Subfolder']);
        const made = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-sub', workspace: join(r.ws, 'sub') });
        assert.equal(made.ok, true);
        assert.equal(made.worktree.workspace, resolve(r.ws), 'the main tree is the repository root');
        writeFileSync(join(made.worktree.path, 'sub', 'note.txt'), 'changed in worktree\n');
        const applied = applyHelperDiff({
            dataDir: r.dataDir, chatId: r.chatId, sessionsFile: r.sessionsFile, checkpointsDir: r.checkpointsDir, helperId: 'helper-sub',
        });
        assert.equal(applied.restored, 1);
        assert.equal(readFileSync(join(r.ws, 'sub', 'note.txt'), 'utf8'), 'changed in worktree\n', 'the change lands in the repository file');
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test('helper worktrees: the side-by-side diffs show each helper and applying the chosen one keeps exactly that diff', { skip: !hasGit && 'no git here' }, () => {
    const r = rig();
    try {
        const a = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-a', name: 'Fix from A', workspace: r.ws });
        const b = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-b', name: 'Fix from B', workspace: r.ws });
        const afterA = BASE.replace('two', 'two from A');
        const afterB = BASE.replace('two', 'two from B') + 'eleven\n';
        writeFileSync(join(a.worktree.path, 'app.txt'), afterA);
        writeFileSync(join(b.worktree.path, 'app.txt'), afterB.replace('eleven\n', ''));
        writeFileSync(join(b.worktree.path, 'new.txt'), 'new file from B\n');
        writeFileSync(join(b.worktree.path, 'old.txt'), '');

        const listed = listHelperDiffs({ dataDir: r.dataDir, chatId: r.chatId }).worktrees;
        assert.equal(listed.length, 2);
        const diffA = listed.find(item => item.helperId === 'helper-a');
        const diffB = listed.find(item => item.helperId === 'helper-b');
        assert.equal(diffA.hasChanges, true);
        assert.deepEqual(diffA.files.map(file => [file.rel, file.status]), [['app.txt', 'changed']]);
        assert.ok(diffA.files[0].hunks.length >= 1, 'the helper diff has change blocks');
        assert.deepEqual(diffB.files.map(file => [file.rel, file.status]).sort(), [['app.txt', 'changed'], ['new.txt', 'added'], ['old.txt', 'changed']]);

        const appliedA = applyHelperDiff({
            dataDir: r.dataDir, chatId: r.chatId, sessionsFile: r.sessionsFile, checkpointsDir: r.checkpointsDir, helperId: 'helper-a',
        });
        assert.equal(appliedA.restored, 1);
        assert.ok(appliedA.backupId, 'applying a helper diff makes one undo copy');
        assert.equal(appliedA.worktreeRemoved, true, 'the chosen worktree is removed after its change is kept');
        assert.equal(readFileSync(join(r.ws, 'app.txt'), 'utf8'), afterA, 'the main file is exactly the chosen helper change');
        assert.equal(listHelperWorktrees({ dataDir: r.dataDir, chatId: r.chatId }).map(item => item.helperId).join(','), 'helper-b', 'the other worktree stays until the person decides');

        restoreCheckpoint({ dir: r.checkpointsDir, sessionsFile: r.sessionsFile, chatId: r.chatId, checkpointId: appliedA.backupId });
        assert.equal(readFileSync(join(r.ws, 'app.txt'), 'utf8'), BASE, 'Undo put the main file back');

        const appliedB = applyHelperDiff({
            dataDir: r.dataDir, chatId: r.chatId, sessionsFile: r.sessionsFile, checkpointsDir: r.checkpointsDir, helperId: 'helper-b',
        });
        assert.equal(appliedB.restored, 3, 'app.txt, new.txt and old.txt are written');
        assert.equal(appliedB.removed, 0, 'deleting the helper copy of old.txt is a write, not a removal');
        assert.equal(readFileSync(join(r.ws, 'app.txt'), 'utf8'), afterB.replace('eleven\n', ''));
        assert.equal(readFileSync(join(r.ws, 'new.txt'), 'utf8'), 'new file from B\n');
        assert.equal(readFileSync(join(r.ws, 'old.txt'), 'utf8'), '', 'the helper emptied old.txt and that change was kept');
        assert.equal(git(r.ws, ['status', '--porcelain']).includes('new.txt'), true);
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test('helper worktrees: removing a deleted file and a conflict with the main tree', { skip: !hasGit && 'no git here' }, () => {
    const r = rig();
    try {
        const a = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-del', name: 'Delete old', workspace: r.ws });
        rmSync(join(a.worktree.path, 'old.txt'));
        const listed = listHelperDiffs({ dataDir: r.dataDir, chatId: r.chatId }).worktrees[0];
        assert.deepEqual(listed.files.map(file => [file.rel, file.status]), [['old.txt', 'removed']]);
        const applied = applyHelperDiff({
            dataDir: r.dataDir, chatId: r.chatId, sessionsFile: r.sessionsFile, checkpointsDir: r.checkpointsDir, helperId: 'helper-del',
        });
        assert.equal(applied.removed, 1);
        assert.equal(existsSync(join(r.ws, 'old.txt')), false, 'the chosen helper deletion removed the main file');
        restoreCheckpoint({ dir: r.checkpointsDir, sessionsFile: r.sessionsFile, chatId: r.chatId, checkpointId: applied.backupId });
        assert.equal(readFileSync(join(r.ws, 'old.txt'), 'utf8'), 'gone\n');

        const b = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-c', name: 'Change', workspace: r.ws });
        writeFileSync(join(b.worktree.path, 'app.txt'), BASE.replace('nine', 'nine from helper'));
        writeFileSync(join(r.ws, 'app.txt'), 'changed by hand\n');
        assert.throws(() => applyHelperDiff({
            dataDir: r.dataDir, chatId: r.chatId, sessionsFile: r.sessionsFile, checkpointsDir: r.checkpointsDir, helperId: 'helper-c',
        }), error => error.status === 409 && /changed after the helper started/.test(error.message));
        assert.equal(readFileSync(join(r.ws, 'app.txt'), 'utf8'), 'changed by hand\n', 'nothing was applied on conflict');
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test('helper worktrees: a helper with no changes cannot be applied, and a binary change carries its reason', { skip: !hasGit && 'no git here' }, () => {
    const r = rig();
    try {
        const idle = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-idle', workspace: r.ws });
        assert.equal(helperWorktreeDiff(listHelperWorktrees({ dataDir: r.dataDir, chatId: r.chatId })[0]).hasChanges, false);
        assert.throws(() => applyHelperDiff({
            dataDir: r.dataDir, chatId: r.chatId, sessionsFile: r.sessionsFile, checkpointsDir: r.checkpointsDir, helperId: 'helper-idle',
        }), /made no changes/);
        assert.equal(idle.ok, true);

        const binary = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-bin', workspace: r.ws });
        writeFileSync(join(binary.worktree.path, 'image.bin'), Buffer.from([1, 0, 2, 3]));
        const listed = listHelperDiffs({ dataDir: r.dataDir, chatId: r.chatId }).worktrees.find(item => item.helperId === 'helper-bin');
        const entry = listed.files.find(file => file.rel === 'image.bin');
        assert.equal(entry.reason, 'It is a binary file.');
        assert.deepEqual(entry.hunks, []);
        assert.throws(() => applyHelperDiff({
            dataDir: r.dataDir, chatId: r.chatId, sessionsFile: r.sessionsFile, checkpointsDir: r.checkpointsDir, helperId: 'helper-bin',
        }), /cannot be applied: It is a binary file/);
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test('helper worktree switch: off by default, saved only as a boolean, and shown in the panel and guide', t => {
    const dir = mkdtempSync(join(tmpdir(), 'nostroma-worktree-settings-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    let saved = {};
    const tools = createAgentTools({ read: () => saved, write: value => { saved = value; }, dataDir: dir });
    assert.equal(tools.view().helperWorktrees, false, 'helper worktrees are off unless turned on');
    assert.equal(tools.profileView().helperWorktrees, false);
    tools.update({ helperWorktrees: true });
    assert.equal(saved.helperWorktrees, true);
    assert.equal(tools.view().helperWorktrees, true);
    assert.equal(tools.profileView().helperWorktrees, true);
    tools.update({ helperWorktrees: 'yes' });
    assert.equal(saved.helperWorktrees, true, 'only a real boolean changes the switch');
    tools.update({ helperWorktrees: false });
    assert.equal(tools.view().helperWorktrees, false);

    // Helper commits is a separate switch, off by default and saved only as a boolean.
    assert.equal(tools.view().helperCommits, false, 'helper commits are off unless turned on');
    assert.equal(tools.profileView().helperCommits, false);
    tools.update({ helperCommits: true });
    assert.equal(saved.helperCommits, true);
    assert.equal(saved.helperWorktrees, false, 'the commit switch does not turn helper worktrees on');
    assert.equal(tools.view().helperCommits, true);
    assert.equal(tools.profileView().helperCommits, true);
    tools.update({ helperCommits: 'yes' });
    assert.equal(saved.helperCommits, true, 'only a real boolean changes the commit switch');
    tools.update({ helperCommits: false });
    assert.equal(tools.view().helperCommits, false);
    const panel = readFileSync(join(root, 'src', 'components', 'SettingsTools.tsx'), 'utf8');
    assert.match(panel, /helperWorktrees: boolean;/, 'the panel knows the switch');
    assert.match(panel, /<Collapse id="helper-worktrees" title="Helper worktrees"/);
    assert.match(panel, /save\(\{ helperWorktrees: !state\.helperWorktrees \}\)/);
    assert.match(panel, /helperCommits: boolean;/, 'the panel knows the commit switch');
    assert.match(panel, /<Collapse id="helper-commits" title="Helper commits"/);
    assert.match(panel, /save\(\{ helperCommits: !state\.helperCommits \}\)/);
    const guide = readFileSync(join(root, 'src', 'components', 'AppGuide.tsx'), 'utf8');
    assert.match(guide, /name: 'Helper worktrees'/);
    assert.match(guide, /name: 'Helper commits'/);
});

test('helper commits: the host commits one helper worktree on its branch and keeps the main tree untouched', { skip: !hasGit && 'no git here' }, () => {
    const r = rig();
    try {
        const base = git(r.ws, ['rev-parse', 'HEAD']);
        const made = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-commit', name: 'Fix slug', workspace: r.ws });
        assert.equal(made.ok, true, made.reason);
        // A clean worktree makes no commit.
        const clean = commitHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-commit', message: 'Helper: Fix slug' });
        assert.equal(clean.ok, true);
        assert.equal(clean.committed, false);
        assert.equal(clean.commit, null);
        assert.equal(git(r.ws, ['rev-list', '--count', `${base}..${made.worktree.branch}`]), '0');
        // With changes, one commit lands on the helper branch with the fixed message and identity.
        writeFileSync(join(made.worktree.path, 'app.txt'), BASE.replace('two', 'two from helper'));
        writeFileSync(join(made.worktree.path, 'new.txt'), 'new from helper\n');
        const committed = commitHelperWorktree({
            dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-commit', message: 'Helper: Fix slug\nsecond line',
        });
        assert.equal(committed.ok, true, committed.reason);
        assert.equal(committed.committed, true);
        assert.ok(committed.commit, 'the new commit hash is reported');
        assert.equal(git(made.worktree.path, ['rev-list', '--count', `${base}..HEAD`]), '1');
        assert.equal(git(made.worktree.path, ['status', '--porcelain']), '', 'the worktree is clean after the commit');
        assert.equal(git(made.worktree.path, ['log', '-1', '--format=%s']), 'Helper: Fix slug second line', 'the message stays on one line');
        assert.equal(git(made.worktree.path, ['log', '-1', '--format=%an <%ae>']), 'Nostroma <nostroma@local>');
        assert.equal(readFileSync(join(r.ws, 'app.txt'), 'utf8'), BASE, 'the main tree is untouched');
        assert.equal(existsSync(join(r.ws, 'new.txt')), false);
        // Keeping the diff applies the same change and removes the worktree and its branch, commits included.
        const applied = applyHelperDiff({
            dataDir: r.dataDir, chatId: r.chatId, sessionsFile: r.sessionsFile, checkpointsDir: r.checkpointsDir, helperId: 'helper-commit',
        });
        assert.equal(applied.restored, 2);
        assert.equal(applied.worktreeRemoved, true, 'the kept worktree is removed after Keep');
        assert.equal(existsSync(made.worktree.path), false, 'the worktree folder is gone after Keep');
        assert.equal(git(r.ws, ['branch', '--list', made.worktree.branch]), '', 'the branch with its commit is gone after Keep');
        assert.equal(readFileSync(join(r.ws, 'new.txt'), 'utf8'), 'new from helper\n');
        const gone = commitHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-commit' });
        assert.equal(gone.ok, false, 'a removed worktree reports a failure instead of throwing');

        // Cleanup without force keeps a committed worktree; forcing it away keeps the branch.
        const second = rig();
        try {
            const keptBranch = createHelperWorktree({ dataDir: second.dataDir, chatId: second.chatId, helperId: 'helper-keep', name: 'Keep branch', workspace: second.ws });
            assert.equal(keptBranch.ok, true, keptBranch.reason);
            writeFileSync(join(keptBranch.worktree.path, 'app.txt'), BASE.replace('three', 'three kept'));
            const committedKeep = commitHelperWorktree({ dataDir: second.dataDir, chatId: second.chatId, helperId: 'helper-keep', message: 'Helper: Keep branch' });
            assert.equal(committedKeep.committed, true, committedKeep.reason);
            const cleaned = cleanupChatWorktrees({ dataDir: second.dataDir, chatId: second.chatId });
            assert.deepEqual(cleaned.kept, ['helper-keep']);
            assert.equal(existsSync(keptBranch.worktree.path), true);
            const forced = removeHelperWorktree({ dataDir: second.dataDir, chatId: second.chatId, helperId: 'helper-keep', force: true });
            assert.equal(forced.ok, true);
            assert.equal(forced.branchKept, true, 'the branch with its commit stays');
            assert.ok(git(second.ws, ['branch', '--list', keptBranch.worktree.branch]), 'the branch is still there');
        } finally { rmSync(second.dir, { recursive: true, force: true }); }
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test('helper worktrees: cleanup removes clean worktrees and never deletes unmerged work without asking', { skip: !hasGit && 'no git here' }, () => {
    const r = rig();
    try {
        const clean = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-clean', workspace: r.ws });
        const dirty = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-dirty', workspace: r.ws });
        writeFileSync(join(dirty.worktree.path, 'app.txt'), BASE.replace('one', 'one dirty'));
        const cleaned = cleanupChatWorktrees({ dataDir: r.dataDir, chatId: r.chatId });
        assert.deepEqual(cleaned.removed, ['helper-clean']);
        assert.deepEqual(cleaned.kept, ['helper-dirty']);
        assert.equal(existsSync(clean.worktree.path), false);
        assert.equal(existsSync(dirty.worktree.path), true, 'a worktree with unmerged changes stays');

        const refused = removeHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-dirty' });
        assert.equal(refused.ok, false);
        assert.equal(refused.needsConfirm, true);
        assert.equal(existsSync(dirty.worktree.path), true, 'without force the worktree is still there');
        const forced = removeHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-dirty', force: true });
        assert.equal(forced.ok, true);
        assert.equal(forced.removed, true);
        assert.equal(existsSync(dirty.worktree.path), false);

        // A branch with commits is kept when its worktree is forced away.
        const committed = createHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-commit', workspace: r.ws });
        writeFileSync(join(committed.worktree.path, 'app.txt'), BASE.replace('two', 'two committed'));
        git(committed.worktree.path, ['add', '-A']);
        git(committed.worktree.path, ['commit', '-q', '-m', 'Helper work']);
        const keptBranch = removeHelperWorktree({ dataDir: r.dataDir, chatId: r.chatId, helperId: 'helper-commit', force: true });
        assert.equal(keptBranch.branchKept, true, 'the branch with its commit stays');
        assert.ok(git(r.ws, ['branch', '--list', committed.worktree.branch]), 'the branch is still there');
        assert.equal(listHelperWorktrees({ dataDir: r.dataDir, chatId: r.chatId }).length, 0);
        // The main tree was never touched by any helper.
        assert.equal(readFileSync(join(r.ws, 'app.txt'), 'utf8'), BASE);
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
});
