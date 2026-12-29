import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStarSearch } from '../../src/js/data/star-search.js';

const search = createStarSearch([
  { index: 0, mag: 0, keys: ['xantares'] },
  { index: 1, mag: 1, keys: ['beta antares'] },
  { index: 2, mag: 2, keys: ['antares b'] },
  { index: 3, mag: 6, keys: ['antares'] },
  { index: 4, mag: 5, keys: ['other', 'antares'] },
]);
const indices = (q, limit) => search.query(q, limit).map((e) => e.index);

test('ranks exact, prefix, word prefix, substring, then magnitude', () => {
  assert.deepEqual(indices('Antares'), [4, 3, 2, 1, 0]);
});

test('respects the limit and ignores blank or unmatched text', () => {
  assert.deepEqual(indices('antares', 2), [4, 3]);
  assert.deepEqual(indices('   '), []);
  assert.deepEqual(indices('vega'), []);
});
