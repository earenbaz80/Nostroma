import assert from 'node:assert/strict';
import { parseCsvLine } from '../src/csv.js';

assert.deepEqual(parseCsvLine('Ada,Lovelace,10'), ['Ada', 'Lovelace', '10']);
assert.deepEqual(parseCsvLine('"Doe, Jane",Books,25'), ['Doe, Jane', 'Books', '25']);
console.log('csv step 1 passed');
