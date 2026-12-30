import assert from 'node:assert/strict';
import { SAMPLE_LINE, reportLine, sampleTotal } from '../src/usage.js';

assert.equal(sampleTotal, 2565);
assert.equal(reportLine(2850), '$28.50 (total 25.65)');
assert.equal(SAMPLE_LINE, '$28.50 (total 25.65)');
console.log('behavior tests passed');
