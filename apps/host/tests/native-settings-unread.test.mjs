/**
 * A setting under the name it had before the rename is simply unset, and nothing says so (roadmap 6): a script from
 * before the rename keeps STRATA_* in the environment, and native-host.json may keep a key the host no longer reads.
 * The first read after a start names each one with the file it came from, and nothing is held back.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nativeFixture } from './helpers/native-fixture.mjs';

test('a start names the setting under its old name that the environment kept', async () => {
  const before = process.env.STRATA_PCIE_FRAC_DEFAULT;
  process.env.STRATA_PCIE_FRAC_DEFAULT = '1';
  const f = nativeFixture();
  try {
    await f.control.refresh(true);
    const lines = f.control.logs().map(entry => entry.line);
    const line = lines.find(text => text.includes('STRATA_PCIE_FRAC_DEFAULT'));
    assert.ok(line, `the start names the setting:\n${lines.join('\n')}`);
    assert.match(line, /^Settings: the environment sets STRATA_PCIE_FRAC_DEFAULT, /);
    assert.match(line, /Nostroma reads NOSTROMA_PCIE_FRAC_DEFAULT\./);
  } finally {
    if (before === undefined) delete process.env.STRATA_PCIE_FRAC_DEFAULT;
    else process.env.STRATA_PCIE_FRAC_DEFAULT = before;
    await f.cleanup();
  }
});

test('a start names an unknown key in native-host.json and the file it came from', async () => {
  const f = nativeFixture();
  try {
    writeFileSync(join(f.directory, 'native-host.json'), JSON.stringify({ repo: f.repo, download_directory: '/models' }, null, 2));
    await f.control.refresh(true);
    const lines = f.control.logs().map(entry => entry.line);
    const line = lines.find(text => text.includes('download_directory'));
    assert.ok(line, `the start names the key:\n${lines.join('\n')}`);
    assert.match(line, /^Settings: native-host\.json sets "download_directory", which Nostroma does not read, so it is ignored\./);
    assert.match(line, /Did you mean "downloadDirectory"\?/);
  } finally {
    await f.cleanup();
  }
});
