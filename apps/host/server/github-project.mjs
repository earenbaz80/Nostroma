import { spawn } from 'node:child_process';
import { tokenEnv } from './github-repo.mjs';
import { githubCreateRepository } from './github-api.mjs';

/**
 * The git side of a GitHub project: put the folder on a repository, and push a
 * branch. The token reaches git through the environment (github-repo.mjs), never
 * through an argument or .git/config.
 */

const run = (cwd, args, { token = '', timeoutMs = 120000 } = {}) => new Promise(done => {
  const child = spawn('git', args, {
    cwd,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...tokenEnv(token) },
  });
  let out = '', err = '';
  const stop = setTimeout(() => { try { child.kill(); } catch { /* already gone */ } }, timeoutMs);
  child.stdout.on('data', chunk => { out += chunk; });
  child.stderr.on('data', chunk => { err += chunk; });
  child.on('error', () => { clearTimeout(stop); done({ ok: false, out, err: 'git is not installed on this computer.' }); });
  child.on('close', code => { clearTimeout(stop); done({ ok: code === 0, out: out.trim(), err: err.trim() }); });
});

const lastLine = text => String(text ?? '').split('\n').map(line => line.trim()).filter(Boolean).at(-1) ?? '';

/** The branch that has the files, creating `main` on a folder with no commits. */
async function branchFor(cwd) {
  const head = await run(cwd, ['symbolic-ref', '--short', 'HEAD']);
  if (head.ok && head.out) return head.out;
  const named = await run(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (named.ok && named.out && named.out !== 'HEAD') return named.out;
  const main = await run(cwd, ['checkout', '-B', 'main']);
  return main.ok ? 'main' : 'main';
}

/** Keep the person's git identity; a new folder gets the GitHub account's. */
async function ensureIdentity(cwd, login) {
  const name = await run(cwd, ['config', 'user.name']);
  if (!name.ok || !name.out) {
    const set = await run(cwd, ['config', 'user.name', login || 'Nostroma']);
    if (!set.ok) throw new Error('git could not set the author name.');
  }
  const email = await run(cwd, ['config', 'user.email']);
  if (!email.ok || !email.out) {
    const address = login ? `${login}@users.noreply.github.com` : 'nostroma@users.noreply.github.com';
    const set = await run(cwd, ['config', 'user.email', address]);
    if (!set.ok) throw new Error('git could not set the author email.');
  }
}

/** Set `origin`, starting a repository in the folder when it has none. */
export async function linkProject(cwd, repo) {
  const inside = await run(cwd, ['rev-parse', '--is-inside-work-tree']);
  let initialized = false;
  if (!inside.ok || inside.out !== 'true') {
    const init = await run(cwd, ['init']);
    if (!init.ok) throw new Error('git could not start a repository in that folder.');
    initialized = true;
  }
  const existing = await run(cwd, ['remote', 'get-url', 'origin']);
  const wrote = await run(cwd, ['remote', existing.ok ? 'set-url' : 'add', 'origin', repo.url]);
  if (!wrote.ok) throw new Error('git could not use that address as origin.');
  return { remote: repo.url, initialized };
}

/**
 * Create an empty GitHub repository for a folder and push its files.
 *
 * The repository is created first. If the commit or push then fails, the
 * repository stays on GitHub and the folder keeps its new origin: the person
 * can fix git and push again instead of losing the name to a half-done flow.
 */
export async function createProjectRepository({ cwd, token, login, name, private: isPrivate = true, description = '', fetchImpl = fetch }) {
  const existing = await run(cwd, ['remote', 'get-url', 'origin']);
  if (existing.ok && existing.out) throw new Error('That folder already has an origin. Link it to the existing repository instead of creating a new one.');
  const repo = await githubCreateRepository(token, { name, private: isPrivate, description }, { fetchImpl });
  const linked = await linkProject(cwd, { url: repo.cloneUrl });
  const branch = await branchFor(cwd);
  await ensureIdentity(cwd, login || repo.owner);

  const added = await run(cwd, ['add', '-A']);
  if (!added.ok) throw new Error(`git could not add the files: ${lastLine(added.err) || 'unknown error'}`);
  const changes = await run(cwd, ['diff', '--cached', '--quiet']);
  const head = await run(cwd, ['rev-parse', 'HEAD']);
  if (!changes.ok || !head.ok) {
    const commit = await run(cwd, ['commit', '--allow-empty', '-m', 'Initial commit']);
    if (!commit.ok) throw new Error(`git could not commit the files: ${lastLine(commit.err) || 'unknown error'}`);
  }
  const pushed = await run(cwd, ['push', '-u', 'origin', branch], { token, timeoutMs: 10 * 60 * 1000 });
  if (!pushed.ok) throw Object.assign(new Error(`The repository was created, but the first push failed: ${lastLine(pushed.err) || 'unknown error'}`), { repo, linked, branch });
  return { repo, initialized: linked.initialized, branch };
}

/** Push one branch of a folder to its origin. Used by the agent before it opens a PR. */
export async function pushProjectBranch({ cwd, token, branch }) {
  const checkBranchName = value => {
    if (/[\s\x00-\x1f]/.test(value)) throw new Error('A branch name cannot contain spaces or control characters.');
    if (value.startsWith('-')) throw new Error('A branch name cannot start with a dash.');
  };
  let named = String(branch ?? '').trim();
  checkBranchName(named);
  const inside = await run(cwd, ['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.out !== 'true') throw new Error('That folder is not a Git repository.');
  if (!named) {
    const head = await run(cwd, ['symbolic-ref', '--short', 'HEAD']);
    if (!head.ok || !head.out) throw new Error('That folder has no branch to push.');
    named = head.out;
    checkBranchName(named);
  }
  const remote = await run(cwd, ['remote', 'get-url', 'origin']);
  if (!remote.ok || !remote.out) throw new Error('That folder has no origin repository. Link it to GitHub first.');
  const pushed = await run(cwd, ['push', '-u', 'origin', named], { token, timeoutMs: 10 * 60 * 1000 });
  if (!pushed.ok) throw new Error(`git could not push: ${lastLine(pushed.err) || 'unknown error'}`);
  return { remote: remote.out, branch: named };
}
