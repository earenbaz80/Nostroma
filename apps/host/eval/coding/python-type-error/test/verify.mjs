import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const candidates = [
  process.env.NOSTROMA_EVAL_PYTHON,
  process.platform === 'win32' ? 'python' : 'python3',
  'python',
  'py',
].filter(Boolean);
let result = null;
for (const command of candidates) {
  result = spawnSync(command, ['test/behavior.py'], { cwd: root, stdio: 'inherit' });
  if (!result.error) break;
}
if (!result || result.error) {
  console.error('Python was not found to run test/behavior.py.');
  process.exit(2);
}
process.exit(result.status ?? 1);
