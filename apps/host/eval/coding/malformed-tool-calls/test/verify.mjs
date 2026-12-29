import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = rel => spawnSync(process.execPath, [rel], { cwd: root, stdio: 'inherit' }).status ?? 1;

let failed = 0;
for (const file of ['test/words.test.mjs', 'test/slug.test.mjs']) {
  if (run(file) !== 0) failed += 1;
}
if (failed) {
  console.error(`${failed} test file(s) failed`);
  process.exit(1);
}
console.log('project check passed');
