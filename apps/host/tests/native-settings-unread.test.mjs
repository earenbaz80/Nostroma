/**
 * A key native-host.json holds that the host does not read is passed over in silence (roadmap 6): the first read
 * after a start names it, with the file it came from, and nothing is held back.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nativeFixture } from './helpers/native-fixture.mjs';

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
