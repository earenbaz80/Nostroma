import assert from 'node:assert/strict';
import { slugify } from '../src/slug.js';

assert.equal(slugify('Hello, World!'), 'hello-world');
assert.equal(slugify('  Hello, World!  '), 'hello-world');
assert.equal(slugify('A  B'), 'a-b');
assert.equal(slugify(''), '');
console.log('slug tests passed');
