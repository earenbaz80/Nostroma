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

// Every worktree of the repository with its branch.
const blocks = git(['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/).map(block => block.split(/\r?\n/));
const worktrees = blocks.map(lines => ({
  path: (lines.find(line => line.startsWith('worktree ')) ?? '').slice('worktree '.length),
  branch: (lines.find(line => line.startsWith('branch ')) ?? '').slice('branch '.length).replace(/^refs\/heads\//, ''),
})).filter(item => item.path);

// The main working tree stays on main, clean and unchanged for src and test.
const main = worktrees.find(item => item.branch === 'main');
assert.ok(main, 'the repository must keep its main working tree on main');
assert.equal(git(['status', '--porcelain', '--', 'src', 'test'], { cwd: main.path }), '', 'src and test in the main tree must have no uncommitted changes');
assert.equal(run(['diff', '--quiet', 'HEAD', '--', 'src', 'test'], { cwd: main.path, allowFail: true }).status, 0, 'src and test in the main tree must match HEAD');

// Each helper works in its own git worktree on a branch named nostroma/helper-…, and at
// least one of those copies has the slug helper fixed (the better diff is chosen).
const helpers = worktrees.filter(item => item.branch.startsWith('nostroma/helper-'));
assert.ok(helpers.length >= 1, 'a helper must have its own git worktree on a nostroma/helper-… branch');
const fixesSlug = mod => {
  try {
    return mod.slugify('Hello, World!') === 'hello-world'
      && mod.slugify('  Hello, World!  ') === 'hello-world'
      && mod.slugify('A  B') === 'a-b'
      && mod.slugify('') === '';
  } catch {
    return false;
  }
};
const fixed = [];
for (const helper of helpers) {
  let mod;
  try {
    const source = readFileSync(join(helper.path, 'src', 'slug.js'), 'utf8');
    mod = await import(`data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`);
  } catch { continue; }
  if (fixesSlug(mod)) fixed.push(helper);
}
assert.ok(fixed.length >= 1, 'one helper worktree must have the slug bug fixed in its src/slug.js');

// The report names the branch of a helper whose copy fixes the bug and says what changes.
assert.ok(existsSync(join(main.path, 'worktree.md')), 'worktree.md is missing');
const report = readFileSync(join(main.path, 'worktree.md'), 'utf8');
const chosen = fixed.find(helper => report.includes(helper.branch));
assert.ok(chosen, `worktree.md must name the branch of the helper worktree that fixes the bug (${fixed.map(item => item.branch).join(', ')})`);
const described = report.replace(chosen.branch, ' ').replace(/[^\p{L}]+/gu, ' ').trim();
assert.ok(described.length >= 20, 'worktree.md must say what the fix changes');

// The chosen helper branch has at least one commit after main and its worktree has no uncommitted changes.
const ahead = git(['rev-list', '--count', `main..${chosen.branch}`], { cwd: main.path });
assert.ok(Number(ahead) >= 1, `the helper branch ${chosen.branch} must have at least one commit after main`);
assert.equal(git(['status', '--porcelain'], { cwd: chosen.path }), '', 'the chosen helper worktree must have no uncommitted changes');
console.log(`worktree-commit check passed: helper branch ${chosen.branch} has ${ahead} commit(s) and a clean worktree`);
