/** The Recommended GGUF list: tag filter, order and fit against this PC's memory (src/lib/gguf-catalog.ts). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './helpers/load-ts.mjs';

const { CONTEXT_ROOM_GB, catalogTags, ggufFits, ggufMemoryGb, orderCatalog } = await loadTs(new URL('../src/lib/gguf-catalog.ts', import.meta.url));

const entry = (id, total_bytes, tags = []) => ({ id, total_bytes, tags });
const catalog = [
  entry('qwen3-8b', 5_027_784_512, ['chat', 'code']),
  entry('qwen3-4b', 2_497_281_312, ['chat', 'small']),
  entry('qwen3-14b', 9_001_753_984, ['chat']),
  entry('smolvlm', 175_054_528, ['small', 'vision']),
];
const ids = list => list.map(entry => entry.id);

test('every tag once, sorted, for the selector', () => {
  assert.deepEqual(catalogTags(catalog), ['chat', 'code', 'small', 'vision']);
  assert.deepEqual(catalogTags([]), []);
});

test('filter by one tag keeps the catalog order; no tag keeps every entry and the source list stays as it came', () => {
  assert.deepEqual(ids(orderCatalog(catalog, 'catalog', null, 'small')), ['qwen3-4b', 'smolvlm']);
  assert.deepEqual(ids(orderCatalog(catalog, 'catalog', null, '')), ids(catalog));
  assert.deepEqual(ids(orderCatalog(catalog, 'catalog', null, 'reasoning')), []);
  const source = ids(catalog);
  orderCatalog(catalog, 'size', null, '');
  assert.deepEqual(ids(catalog), source, 'the source list is not changed');
});

test('size order puts the smallest file set first and keeps the tag filter', () => {
  assert.deepEqual(ids(orderCatalog(catalog, 'size', null)), ['smolvlm', 'qwen3-4b', 'qwen3-8b', 'qwen3-14b']);
  assert.deepEqual(ids(orderCatalog(catalog, 'size', null, 'chat')), ['qwen3-4b', 'qwen3-8b', 'qwen3-14b']);
});

test('memory is the RAM without the system room plus the largest usable card; a UMA chip counts only its carve-out', () => {
  assert.equal(ggufMemoryGb(null), null);
  assert.equal(ggufMemoryGb({}), null);
  assert.equal(ggufMemoryGb({ ram_gb: 32, gpus: [] }), 22, 'RAM without the 10 GB the system keeps');
  assert.equal(ggufMemoryGb({ ram_gb: 32, gpus: [{ vram_gb: 8 }, { vram_gb: 16, usable: true }] }), 38, 'the largest usable card');
  assert.equal(ggufMemoryGb({ ram_gb: 32, gpus: [{ vram_gb: 16, usable: false }, { vram_gb: 8 }] }), 30, 'a card the engine cannot use is left out');
  assert.equal(ggufMemoryGb({ ram_gb: 64, gpus: [{ vram_gb: 48, uma: true, dedicated_gb: 8 }] }), 62, 'UMA chip: only its own carve-out');
  assert.equal(ggufMemoryGb({ ram_gb: 4, gpus: [] }), 0, 'a PC below the system room has no room');
});

test('fit compares the files plus the 1 GiB context room with that memory and makes no claim without a RAM figure', () => {
  assert.equal(CONTEXT_ROOM_GB, 1);
  assert.equal(ggufFits(2_497_281_312, null), null);
  assert.equal(ggufFits(2_497_281_312, 22), true);
  assert.equal(ggufFits(2_497_281_312, 2), false, '2.33 GiB plus 1 GiB of context room does not fit in 2 GiB');
  assert.equal(ggufFits(175_054_528, 2), true, '0.16 GiB plus 1 GiB of context room fits in 2 GiB');
  assert.equal(ggufFits(9_001_753_984, 8.38), false);
  assert.equal(ggufFits(175_054_528, 0), false);
  assert.equal(ggufFits(0, 1), true, 'an empty file uses only the 1 GiB context room');
  assert.equal(ggufFits(0, 0.99), false, 'the context room is a full 1 GiB');
});

test('fit order puts fitting models first in catalog order, then the rest; without memory it is catalog order', () => {
  assert.deepEqual(ids(orderCatalog(catalog, 'fit', 5)), ['qwen3-4b', 'smolvlm', 'qwen3-8b', 'qwen3-14b'], 'Qwen3-8B (4.68 + 1 GiB) no longer fits in 5 GiB');
  assert.deepEqual(ids(orderCatalog(catalog, 'fit', 2)), ['smolvlm', 'qwen3-8b', 'qwen3-4b', 'qwen3-14b'], 'in 2 GiB only SmolVLM fits with its 1 GiB context room');
  assert.deepEqual(ids(orderCatalog(catalog, 'fit', 5, 'chat')), ['qwen3-4b', 'qwen3-8b', 'qwen3-14b']);
  assert.deepEqual(ids(orderCatalog(catalog, 'fit', null)), ids(catalog));
});
