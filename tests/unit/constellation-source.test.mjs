import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';
import { createConstellationSource } from '../../src/js/objects/constellation-source.js';
import { createObjectRegistry } from '../../src/js/objects/registry.js';

const read = (path) => readFile(new URL(`../../public/${path}`, import.meta.url));
const fetchFn = async (url) => {
  const file = await read(url.slice(2));
  return { ok: true, json: async () => JSON.parse(file), arrayBuffer: async () => new Uint8Array(file).buffer };
};
const catalog = await loadStarCatalog({ baseUrl: './', fetchFn });
const source = createConstellationSource(catalog, JSON.parse(await read('data/constellations/figures.json')));
const registry = createObjectRegistry([source]);

const apart = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180 / Math.PI;
const at = (name) => catalog.positionOf(catalog.indexOfName(name), [0, 0, 0]);
// World up is the second row.
const env = (up) => ({ sky: { eqjToWorld: [0, 0, 0, ...up, 0, 0, 0] } });

test('search by name, code, genitive and English name', async () => {
  for (const [query, id] of [['Orion', 'Ori'], ['ori', 'Ori'], ['Orionis', 'Ori'], ['great bear', 'UMa'],
    ['bootes', 'Boo'], ['cassiopiea', 'Cas']]) {
    assert.equal((await registry.search(query))[0]?.id, id, query);
  }
  assert.deepEqual(await registry.search(''), []);
});

test('label points sit on their figures', () => {
  const p = [0, 0, 0];
  assert.ok(apart(source.position('Ori', p), at('Alnilam')) < 8);
  for (const { id } of source.search('a', 88)) {
    assert.ok(Math.abs(Math.hypot(...source.position(id, p)) - 1) < 1e-6, id);
  }
  assert.deepEqual(source.partNames('Ser'), ['Serpens Caput', 'Serpens Cauda']);
  assert.ok(apart(source.position('Ser', p), at('Unukalhai')) < 10);
  assert.ok(apart(source.labelPoint('Ser', 1, [0, 0, 0]), p) > 30);
  assert.equal(source.labelPoint('Ori', 1, p), null);
});

test('a bent figure is labelled on one of its stars or near one', () => {
  const figure = ['Eri', 'Dra', 'Hya'];
  for (const id of figure) {
    const point = source.position(id, [0, 0, 0]);
    let nearest = 180;
    for (let i = 0; i < catalog.tiers[0].count; i++) {
      if (catalog.getStar(i).con === id) nearest = Math.min(nearest, apart(point, catalog.positionOf(i, [0, 0, 0])));
    }
    assert.ok(nearest <= 6, `${id}: ${nearest}`);
  }
});

test('describe: rows, no events, no marker', () => {
  const info = registry.describe({ kind: 'constellation', id: 'Ori' }, env([0, 0, 1]));
  assert.equal(info.title.name, 'Orion');
  assert.deepEqual(info.rows.map((r) => r.label), ['English name', 'Abbreviation', 'Genitive', 'Brightest star']);
  assert.equal(info.rows[3].value, 'Rigel');
  assert.equal(info.events, null);
  const wrapped = registry.get('constellation');
  assert.equal(wrapped.marker, false);
  assert.equal(wrapped.highlight, true);
  assert.equal(wrapped.constellation('Ori'), 'Ori');
});

test('horizon notice', () => {
  assert.equal(source.notice('UMi', env([0, 0, 1])), null);
  assert.equal(source.notice('UMi', env([0, 0, -1])), 'Below the horizon');
  assert.equal(source.notice('Ori', env([0, 0, 1])), 'Partly below the horizon');
});
