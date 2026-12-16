/** The password route of the real host: a wrong current password is a 401 even when the new one is too short. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const delay = ms => new Promise(r => setTimeout(r, ms));
async function freePort() { const s = net.createServer(); await new Promise(r => s.listen(0, '127.0.0.1', r)); const p = s.address().port; await new Promise(r => s.close(r)); return p; }

async function startHost(home) {
  const port = await freePort();
  const env = {
    ...process.env, NOSTROMA_HOME: home, NOSTROMA_MODELS_DIR: join(home, 'models'), NOSTROMA_PORT: String(port),
    NOSTROMA_SHARE_PORT: String(await freePort()), NOSTROMA_TUNNEL_PORT: String(await freePort()), NOSTROMA_REAL_ENGINE: '1',
    NOSTROMA_SETTINGS_FILE: join(home, 'app-settings.json'), NOSTROMA_COMPONENTS_DIR: join(home, 'components'),
    LOCALAPPDATA: join(home, 'Local'), APPDATA: join(home, 'Roaming'), XDG_DATA_HOME: join(home, 'xdg-data'),
    XDG_STATE_HOME: join(home, 'xdg-state'), XDG_CONFIG_HOME: join(home, 'xdg-config'),
  };
  const host = spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: 'ignore', env });
  const exit = new Promise(r => host.once('exit', (code, signal) => r({ code, signal })));
  let up = false;
  for (let i = 0; i < 300 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${port}/api/health`)).ok; } catch { await delay(100); } }
  if (!up) { host.kill('SIGKILL'); await exit; }
  assert.ok(up, 'host started');
  return { base: `http://127.0.0.1:${port}`, stop: async () => { host.kill('SIGKILL'); await exit; } };
}

test('a wrong current password is a 401 even when the new one is too short, and a short new password with the right current is a 400', async () => {
  const home = await mkdtemp(join(tmpdir(), 'nostroma-profiles-api-'));
  const host = await startHost(home);
  const post = async (path, body) => {
    const answer = await fetch(`${host.base}${path}`, { method: 'POST', headers: { 'x-nostroma-client': 'ui', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: answer.status, body: await answer.json() };
  };
  try {
    const made = await post('/api/profiles', { name: 'Beto', password: 'secreto' });
    assert.equal(made.status, 200, 'Beto is created with a password');
    const id = made.body.profile.id;

    const wrongAndShort = await post('/api/profile/password', { id, password: 'mal', current: 'mal' });
    assert.equal(wrongAndShort.status, 401, 'the wrong current password is the answer, not the length of the new one');

    const rightButShort = await post('/api/profile/password', { id, password: 'mal', current: 'secreto' });
    assert.equal(rightButShort.status, 400, 'with the right current password, the new one is measured');
    assert.match(rightButShort.body.error, /at least/);

    const changed = await post('/api/profile/password', { id, password: 'otra cosa', current: 'secreto' });
    assert.equal(changed.status, 200, 'a new password of the right length is taken');

    /* Beto is chosen for the next start, but this host opened as the default profile: its password is still
       someone else's until the host starts again, so leaving it out is a 401. */
    const choseBeto = await post('/api/profile/choose', { id, password: 'otra cosa' });
    assert.equal(choseBeto.status, 200, 'Beto is chosen for the next start');
    const chosenWithoutCurrent = await post('/api/profile/password', { id, password: 'otra vez' });
    assert.equal(chosenWithoutCurrent.status, 401, 'a profile chosen for the next start still asks for its password');
  } finally {
    await host.stop();
    await rm(home, { recursive: true, force: true });
  }
});

test('the profile this run opened as keeps its password free, even after another one is chosen for the next start', async () => {
  const home = await mkdtemp(join(tmpdir(), 'nostroma-profiles-api-'));
  let host = await startHost(home);
  const post = async (path, body) => {
    const answer = await fetch(`${host.base}${path}`, { method: 'POST', headers: { 'x-nostroma-client': 'ui', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: answer.status, body: await answer.json() };
  };
  try {
    const ana = (await post('/api/profiles', { name: 'Ana' })).body.profile.id;
    const beto = (await post('/api/profiles', { name: 'Beto', password: 'secreto' })).body.profile.id;
    assert.equal((await post('/api/profile/choose', { id: beto, password: 'secreto' })).status, 200, 'Beto is chosen for the next start');

    /* The host starts again: this run opened as Beto, whose password was typed just now. */
    await host.stop();
    host = await startHost(home);
    assert.equal((await post('/api/profile/unlock', { password: 'secreto' })).status, 200, 'Beto is open for this run');
    assert.equal((await post('/api/profile/choose', { id: ana })).status, 200, 'Ana is chosen for the next start');

    /* Beto is still the profile this run works in, so its own password is not asked again. */
    const withoutCurrent = await post('/api/profile/password', { id: beto, password: 'otra cosa' });
    assert.equal(withoutCurrent.status, 200, 'the profile this run opened as sets its password without the old one');
  } finally {
    await host.stop();
    await rm(home, { recursive: true, force: true });
  }
});
