import assert from 'node:assert/strict';
import { slugify } from '../src/slug.js';

assert.equal(slugify('Hello, World!'), 'hello-world');
assert.equal(slugify('  Hello, World!  '), 'hello-world');
assert.equal(slugify('A  B'), 'a-b');
console.log('slug tests passed');
