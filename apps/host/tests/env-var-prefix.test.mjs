/**
 * envVar() adds NOSTROMA_ by itself (server/env-compat.mjs), so a call that passes the name with the prefix reads
 * NOSTROMA_NOSTROMA_… and the setting is never seen. That was HOST_RESTART and RELAUNCHED: the app read
 * NOSTROMA_NOSTROMA_HOST_RESTART and NOSTROMA_NOSTROMA_RELAUNCHED, so the panel never offered the restart and a
 * successor never waited for the port. This guard reads the sources instead of trusting the calls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

const server = new URL('../server/', import.meta.url);

/** Every .mjs the host runs, in the folder and in its subfolders (server/agent). */
async function sources(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const at = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
    if (entry.isDirectory())
      found.push(...await sources(at));
    else if (entry.name.endsWith('.mjs'))
      found.push(at);
  }
  return found;
}

/* A quote, then the prefix: 'NOSTROMA_…, "NOSTROMA_…, `NOSTROMA_…, and the same after hasEnvVar(. */
const named = /(?:has)?envVar\(\s*(?:'|"|`)\s*NOSTROMA_/;

test('no envVar() call passes a name that already carries NOSTROMA_', async () => {
  const files = await sources(server);
  assert.ok(files.length > 20, `the host's sources are read (${files.length} files)`);
  const offenders = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    text.split('\n').forEach((line, index) => {
      if (named.test(line))
        offenders.push(`${file.pathname.split('/server/')[1]}:${index + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [],
    'envVar() adds NOSTROMA_ by itself: a call names HOST_RESTART, never NOSTROMA_HOST_RESTART');
});
