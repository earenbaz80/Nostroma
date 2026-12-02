/**
 * A start names what it did not read, and the file it came from (roadmap 6): the run config of a model is checked
 * before the engine starts, and a warning (an unknown key, a setting under its old STRATA_ name) is written to the
 * model's log with the file and line. Nothing is held back: the model starts as before.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nativeFixture, finishJob } from './helpers/native-fixture.mjs';

test('a load names the old setting it did not read and the file it came from', async () => {
  const f = nativeFixture();
  try {
    await f.control.refresh(true);
    const path = join(f.repo, 'nostroma-iq2_xs.json');
    const config = JSON.parse(readFileSync(path, 'utf8'));
    config.env = { ...config.env, STRATA_PCIE_FRAC_DEFAULT: '1' };
    writeFileSync(path, JSON.stringify(config, null, 2));
    const job = await finishJob(f.control, f.control.operation('load', { model: 'iq2_xs' }).id);
    assert.equal(job.state, 'done', job.error);
    const lines = f.control.logs().map(entry => entry.line);
    const line = lines.find(text => text.includes('STRATA_PCIE_FRAC_DEFAULT'));
    assert.ok(line, `the start names the setting:\n${lines.join('\n')}`);
    assert.match(line, /^Settings: nostroma-iq2_xs\.json line \d+: /);
    assert.match(line, /Write "NOSTROMA_PCIE_FRAC_DEFAULT"/);
  } finally {
    await f.cleanup();
  }
});
