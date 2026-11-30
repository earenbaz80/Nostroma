// Plan 14, item 5: every operation longer than two seconds says how long it has left. The image model's download
// reports a percentage and no sizes, so its estimate comes from the observed rate of that percentage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const load = async name => {
  const built = await build({ stdin: { contents: `export * from './src/${name}';`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'esm', platform: 'node', loader: { '.json': 'json' } });
  return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
};

test('a stalled run, or one too short to judge, has no estimate', async () => {
  const { percentEtaMinutes } = await load('lib/download-eta.ts');
  assert.equal(percentEtaMinutes([]), null);
  assert.equal(percentEtaMinutes([{ at: 0, pct: 10 }]), null);
  assert.equal(percentEtaMinutes([{ at: 0, pct: 10 }, { at: 5000, pct: 40 }]), null, 'under ten seconds of samples');
  assert.equal(percentEtaMinutes([{ at: 0, pct: 10 }, { at: 20000, pct: 10 }]), null, 'nothing moved');
});

test('the estimate comes from the rate of the percentage', async () => {
  const { percentEtaMinutes } = await load('lib/download-eta.ts');
  assert.equal(percentEtaMinutes([{ at: 0, pct: 0 }, { at: 20000, pct: 50 }]), 1, 'half left at 2.5% a second is 20 s, said as a minute');
  assert.equal(percentEtaMinutes([{ at: 0, pct: 0 }, { at: 60000, pct: 1 }]), 99, '1% a minute leaves about 99 minutes');
  assert.equal(percentEtaMinutes([{ at: 0, pct: 90 }, { at: 30000, pct: 99 }]), 1);
});

test('the image model download uses it, and the other long operations keep theirs', () => {
  const image = src('components/RunImageModel.tsx');
  assert.match(image, /import \{ usePercentEta \} from '\.\.\/lib\/download-eta';/);
  assert.match(image, /const eta = usePercentEta\(downloading\?\.progress\?\.pct, downloading\?\.id\);/);
  assert.match(image, /\{eta \? <span className="small muted"> · \{eta\}<\/span> : null\}/);
  for (const file of ['components/GuidedSetup.tsx', 'components/NativeModels.tsx', 'components/EngineFirstRun.tsx']) {
    assert.match(src(file), /useDownloadEta\(/, `${file} keeps its size-based estimate`);
  }
});
