import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVersionFrom, hostVersionFrom } from '../server/app-version.mjs';

const here = fileURLToPath(new URL('../server', import.meta.url));

test('the shell passes the version; a bad value is ignored', () => {
  assert.equal(appVersionFrom({ env: { NOSTROMA_APP_VERSION: '0.2.0-beta' }, here: '/nowhere/a/b' }), '0.2.0-beta');
  assert.equal(appVersionFrom({ env: { NOSTROMA_APP_VERSION: ' 1.2.3 ' }, here: '/nowhere/a/b' }), '1.2.3');
  assert.equal(appVersionFrom({ env: { NOSTROMA_APP_VERSION: 'latest' }, here: '/nowhere/a/b' }), 'dev');
  assert.equal(appVersionFrom({ env: {}, here: '/nowhere/a/b' }), 'dev');
});

test('the host reports its own package version, which the audit sets beside the app\'s', async () => {
  const declared = JSON.parse(await readFile(join(here, '..', 'package.json'), 'utf8')).version;
  assert.equal(hostVersionFrom({ here }), declared);
  assert.equal(hostVersionFrom({ here: '/nowhere/a/b' }), 'dev', 'no package file is not a version');
  const dir = await mkdtemp(join(tmpdir(), 'nostroma-hostver-'));
  try {
    await mkdir(join(dir, 'host', 'server'), { recursive: true });
    await writeFile(join(dir, 'host', 'package.json'), JSON.stringify({ name: 'nostroma', version: '7.6.5' }));
    assert.equal(hostVersionFrom({ here: join(dir, 'host', 'server') }), '7.6.5');
    await writeFile(join(dir, 'host', 'package.json'), JSON.stringify({ name: 'nostroma', version: 'latest' }));
    assert.equal(hostVersionFrom({ here: join(dir, 'host', 'server') }), 'dev', 'a value that is not a version is not shown as one');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('in a checkout the same file the shell is built from is read, so there is one source', async () => {
  const toml = await readFile(join(here, '..', '..', 'desktop', 'src-tauri', 'Cargo.toml'), 'utf8');
  const declared = /^version\s*=\s*"([^"]+)"/m.exec(toml)[1];
  assert.equal(appVersionFrom({ env: {}, here }), declared);
  assert.notEqual(declared, '0.1.0', 'the app version is the product version, not the 0.1.0 placeholder');
  const dir = await mkdtemp(join(tmpdir(), 'nostroma-appver-'));
  try {
    await mkdir(join(dir, 'host', 'server'), { recursive: true });
    await mkdir(join(dir, 'desktop', 'src-tauri'), { recursive: true });
    await writeFile(join(dir, 'desktop', 'src-tauri', 'Cargo.toml'), '[package]\nname = "x"\nversion = "9.8.7-rc.1"\n');
    assert.equal(appVersionFrom({ env: {}, here: join(dir, 'host', 'server') }), '9.8.7-rc.1');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
