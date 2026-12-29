import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';
import { CONSTELLATION_LINES } from '../../src/js/data/constellation-lines.js';

const requested = [];
const fetchFn = async (url) => {
  requested.push(url);
  const body = await readFile(new URL('../../public/data/named-stars.json', import.meta.url), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(body) };
};
const catalog = await loadStarCatalog({ baseUrl: './', fetchFn });

test('loads the interim JSON as one tier of unit vectors', () => {
  assert.deepEqual(requested, ['./data/named-stars.json']);
  assert.equal(catalog.total, 498);
  const [tier] = catalog.tiers;
  assert.equal(tier.count, 498);
  assert.equal(tier.pos.length, 498 * 3);
  assert.equal(tier.rgb.length, 498 * 3);
  for (let i = 0; i < tier.count; i++) {
    assert.ok(Math.abs(Math.hypot(...tier.pos.subarray(i * 3, i * 3 + 3)) - 1) < 1e-6);
  }
});

test('records carry parsecs and light-years', () => {
  const sirius = catalog.getStar(catalog.indexOfName('Sirius'));
  assert.equal(sirius.distPc, 2.6371);
  assert.equal(sirius.distLy.toFixed(1), '8.6');
  assert.equal(sirius.ci, null);
  assert.equal(catalog.getStar(-1), null);
  assert.equal(catalog.getStar(498), null);
});

test('lookup and search', () => {
  assert.equal(catalog.getStar(catalog.indexOfHip(27989)).name, 'Betelgeuse');
  assert.equal(catalog.indexOfHip(999999), -1);
  assert.equal(catalog.indexOfName('sirius'), -1);
  assert.equal(catalog.search('  SIRI ')[0].label, 'Sirius');
  assert.equal(catalog.search('a', 3).length, 3);
  assert.deepEqual(catalog.search(''), []);
  assert.equal(catalog.setEpoch(26), false);
});

test('every constellation line endpoint resolves', () => {
  for (const { name, lines } of CONSTELLATION_LINES) {
    for (const hip of lines.flat()) assert.ok(catalog.indexOfHip(hip) >= 0, `${name}: HIP ${hip}`);
  }
});

test('a failed request rejects', async () => {
  await assert.rejects(loadStarCatalog({ baseUrl: './', fetchFn: async () => ({ ok: false, status: 404 }) }), /404/);
});
