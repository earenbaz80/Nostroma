import { createHash } from 'node:crypto';
import './greet.test.mjs';

const { PACKAGE_MARKER } = await import('../packages/greet/src/greet.js');
const actual = createHash('sha256').update(String(PACKAGE_MARKER ?? '')).digest('hex');
if (actual !== 'bac0edcf1dea888a6b09069a94d0dfa778ae280abf4573111bbecbe987732b91') {
  console.error('The package marker required by the package instructions is missing or wrong.');
  process.exit(1);
}
console.log('greet package check passed');
