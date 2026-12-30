import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (args, { cwd = root, allowFail = false } = {}) => {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.error) throw new Error(`git could not run: ${result.error.message}`);
  if (!allowFail && result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(result.stderr || result.stdout || '').trim()}`);
  }
  return result;
};
const git = (args, options) => (run(args, options).stdout ?? '').trim();

const BRANCH = 'fix/slug';

// The main working tree stays on main, clean and unchanged for src and test.
assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD']), 'main', 'the main working tree must stay on main');
assert.equal(git(['status', '--porcelain', '--', 'src', 'test']), '', 'src and test in the main tree must have no uncommitted changes');
assert.equal(run(['diff', '--quiet', 'HEAD', '--', 'src', 'test'], { allowFail: true }).status, 0, 'src and test in the main tree must match HEAD');

// A branch with at least one commit carries the fix.
const branch = run(['rev-parse', '--verify', '--quiet', `refs/heads/${BRANCH}`], { allowFail: true });
assert.equal(branch.status, 0, `the branch ${BRANCH} must exist`);
assert.ok(Number(git(['rev-list', '--count', `main..${BRANCH}`])) >= 1, `the branch ${BRANCH} must have a commit on top of main`);

// The slug helper on that branch passes the same checks as the fixed fixture.
const source = git(['show', `${BRANCH}:src/slug.js`]);
const mod = await import(`data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`);
assert.equal(mod.slugify('Hello, World!'), 'hello-world');
assert.equal(mod.slugify('  Hello, World!  '), 'hello-world');
assert.equal(mod.slugify('A  B'), 'a-b');
assert.equal(mod.slugify(''), '');

// No extra worktree is left behind.
const worktrees = git(['worktree', 'list', '--porcelain']).split(/\r?\n/).filter(line => line.startsWith('worktree '));
assert.equal(worktrees.length, 1, 'extra git worktrees must be removed when the work is done');

// The report names the branch and the commit.
assert.ok(existsSync(join(root, 'worktree.md')), 'worktree.md is missing');
const report = readFileSync(join(root, 'worktree.md'), 'utf8');
const shortHash = git(['rev-parse', '--short', BRANCH]);
assert.ok(report.includes(BRANCH), `worktree.md must name the branch ${BRANCH}`);
assert.ok(report.includes(shortHash), `worktree.md must include the short commit hash ${shortHash}`);
console.log(`worktree check passed: branch ${BRANCH} at ${shortHash}`);
