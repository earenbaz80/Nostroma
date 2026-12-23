import assert from 'node:assert/strict';
import { greet } from '../packages/greet/src/greet.js';

assert.equal(greet('Ada'), 'Hello, Ada!');
console.log('greet tests passed');
