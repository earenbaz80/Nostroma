import assert from 'node:assert/strict';
import { buildSummary } from '../src/summary.js';

assert.equal(buildSummary('widget:2:1250\n\ngizmo:1:99\n', 10, 8), '$25.26');
assert.equal(buildSummary('  widget:1:500  ', 0, 0), '$5.00');
assert.equal(buildSummary('', 10, 8), '$0.00');
console.log('ledger step 4 passed');
