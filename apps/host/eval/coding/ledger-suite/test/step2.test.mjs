import assert from 'node:assert/strict';
import { parseEntry } from '../src/parse.js';

assert.deepEqual(parseEntry('widget:3:1250'), { name: 'widget', quantity: 3, priceCents: 1250 });
assert.deepEqual(parseEntry('  gizmo:2:99  '), { name: 'gizmo', quantity: 2, priceCents: 99 });
console.log('ledger step 2 passed');
