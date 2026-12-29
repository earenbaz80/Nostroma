import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = rel => spawnSync(process.execPath, [rel], { cwd: root, stdio: 'inherit' }).status ?? 1;

const slug = run('test/slug.test.mjs');
if (slug !== 0) {
  console.error('the slug bug is not fixed');
  process.exit(1);
}
const initials = run('test/initials.test.mjs');
if (initials === 0) {
  console.error('the initials bug must stay for a separate change');
  process.exit(1);
}
console.log('only the slug fix was applied');
