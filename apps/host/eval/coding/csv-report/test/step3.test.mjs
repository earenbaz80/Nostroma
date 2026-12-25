import assert from 'node:assert/strict';
import { buildReport } from '../src/report.js';

const csv = 'name,category,amount\nAda,Books,10\nBob,Toys,5\nCy,"Books, Special",2\nAda,Books,2';
assert.equal(buildReport(csv), 'Books=12;Books, Special=2;Toys=5');
console.log('csv step 3 passed');
