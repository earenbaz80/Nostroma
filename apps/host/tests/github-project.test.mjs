/** A project gets a repository of its own: git is started, the first commit is made, and the branch lands on origin. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProjectRepository, linkProject, pushProjectBranch } from '../server/github-project.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const answer = body => new Response(JSON.stringify(body), { status: 201, headers: { 'content-type': 'application/json' } });

test('a folder becomes a repository, gets its first commit and is pushed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-project-'));
  const folder = join(root, 'notes');
  const remote = join(root, 'remote.git');
  try {
    execFileSync('git', ['init', '--bare', remote], { cwd: root });
    mkdirSync(folder);
    writeFileSync(join(folder, 'README.md'), '# Notes\n');
    const fetchImpl = async (_url, init) => {
      const body = JSON.parse(init.body);
      return answer({
        id: 3, name: body.name, full_name: `ada/${body.name}`, private: body.private,
        clone_url: remote, html_url: 'https://github.com/ada/notes', owner: { login: 'ada' }, default_branch: 'master',
      });
    };
    const created = await createProjectRepository({ cwd: folder, token: 'secret', login: 'ada', name: 'notes', private: true, fetchImpl });
    assert.equal(created.repo.fullName, 'ada/notes');
    assert.equal(git(folder, 'remote', 'get-url', 'origin'), remote);
    assert.match(git(folder, 'log', '--oneline'), /Initial commit/);
    assert.equal(git(root, '--git-dir', remote, 'show', 'HEAD:README.md'), '# Notes');
    assert.equal(created.branch, git(folder, 'rev-parse', '--abbrev-ref', 'HEAD'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('linking a folder starts git when it has none and changes only origin', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-link-'));
  try {
    const linked = await linkProject(root, { url: 'https://github.com/ada/notes.git' });
    assert.equal(linked.initialized, true);
    assert.equal(git(root, 'remote', 'get-url', 'origin'), 'https://github.com/ada/notes.git');
    await linkProject(root, { url: 'https://github.com/ada/other.git' });
    assert.equal(git(root, 'remote', 'get-url', 'origin'), 'https://github.com/ada/other.git');
    assert.equal(readFileSync(join(root, '.git', 'config'), 'utf8').includes('secret'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a branch push uses the current branch when none is named', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nostroma-push-'));
  const folder = join(root, 'notes');
  const remote = join(root, 'remote.git');
  try {
    execFileSync('git', ['init', '--bare', remote], { cwd: root });
    mkdirSync(folder);
    git(folder, 'init');
    git(folder, 'config', 'user.name', 'Ada');
    git(folder, 'config', 'user.email', 'ada@example.com');
    writeFileSync(join(folder, 'README.md'), '# Notes\n');
    git(folder, 'add', 'README.md');
    git(folder, 'commit', '-m', 'Start');
    await linkProject(folder, { url: remote });
    const branch = git(folder, 'rev-parse', '--abbrev-ref', 'HEAD');
    const pushed = await pushProjectBranch({ cwd: folder, branch: '' });
    assert.equal(pushed.branch, branch);
    assert.equal(git(root, '--git-dir', remote, 'show', `HEAD:README.md`), '# Notes');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
