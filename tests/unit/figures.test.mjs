import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';
import { CONSTELLATIONS } from '../../src/js/data/constellations.js';

const read = (path) => readFile(new URL(`../../public/${path}`, import.meta.url));
const fetchFn = async (url) => {
  const file = await read(url.slice(2));
  return { ok: true, json: async () => JSON.parse(file), arrayBuffer: async () => new Uint8Array(file).buffer };
};
const catalog = await loadStarCatalog({ baseUrl: './', fetchFn });
const { figures, source } = JSON.parse(await read('data/constellations/figures.json'));

// Figures that reach across a border, reviewed: figure, HIP, the constellation the star is in.
const BORROWED = ['Aur 25428 Tau', 'Car 31685 Pup', 'Car 39429 Pup', 'Mon 29151 Ori', 'Peg 677 And'];

test('88 figures, one per constellation', () => {
  assert.equal(source.license, 'CC BY-SA (version not stated by the source)');
  assert.deepEqual(figures.map((f) => f.con).sort(), CONSTELLATIONS.map((c) => c.abbr).sort());
});

test('every star is a startup star, in the figure\'s constellation unless reviewed', () => {
  const borrowed = new Set();
  for (const { con, chains } of figures) {
    for (const hip of chains.flatMap((c) => c.stars)) {
      const index = catalog.indexOfHip(hip);
      assert.ok(index >= 0 && index < catalog.tiers[0].count, `${con}: HIP ${hip}`);
      const star = catalog.getStar(index);
      if (star.con !== con) borrowed.add(`${con} ${hip} ${star.con}`);
    }
  }
  assert.deepEqual([...borrowed].sort(), BORROWED);
});

test('Serpens has Caput and Cauda, on their own chains', () => {
  const ser = figures.find((f) => f.con === 'Ser');
  assert.deepEqual(ser.parts.map((p) => p.name), ['Serpens Caput', 'Serpens Cauda']);
  assert.equal(ser.chains[ser.parts[0].chains[0]].stars[0], 77516);
  assert.equal(ser.chains[ser.parts[1].chains[0]].stars[0], 92946);
});
