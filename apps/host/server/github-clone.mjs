import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { cloneArgs, tokenEnv } from './github-repo.mjs';

/* ----------------------------------------------------------------- GitHub ---
   The saved token is the whole of the GitHub access: the guided sign-in or a
   personal token puts it there, and it is what lets a clone read a private
   repository. It stays in the host's state file, on this computer, and no route
   sends it back out. */
export const githubStatus = store => ({ connected: !!store.get().github?.token, login: store.get().github?.login ?? '' });

/** One shallow clone into Projects. The token reaches git through the environment, never the arguments. */
export function cloneRepository({ repo, token, projectsDir }) {
  const target = join(projectsDir, repo.name);
  return new Promise((done, fail) => {
    const child = spawn('git', cloneArgs(repo, target), {
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...tokenEnv(token) },
    });
    let tail = '';
    const stop = setTimeout(() => { child.kill(); fail(Object.assign(new Error('timeout'), { timeout: true })); }, 15 * 60 * 1000);
    child.stderr.on('data', chunk => { tail = (tail + chunk).slice(-4000); });
    child.on('error', cause => { clearTimeout(stop); fail(cause); });
    child.on('close', code => {
      clearTimeout(stop);
      if (code === 0) done(tail);
      else fail(Object.assign(new Error('clone failed'), { stderr: tail }));
    });
  });
}
