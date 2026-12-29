import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CONSTELLATIONS } from '../../src/js/data/constellations.js';

test('88 entries whose abbreviations match the star manifest', async () => {
  const url = new URL('../../public/data/stars/manifest.json', import.meta.url);
  const manifest = JSON.parse(await readFile(url, 'utf8'));
  assert.equal(CONSTELLATIONS.length, 88);
  assert.deepEqual(CONSTELLATIONS.map((c) => c.abbr).sort(), [...manifest.constellations].sort());
});

test('names and genitives are unique, with one spot check', () => {
  for (const key of ['abbr', 'name', 'genitive']) {
    const values = CONSTELLATIONS.map((c) => c[key]);
    assert.ok(values.every(Boolean), key);
    assert.equal(new Set(values).size, 88, key);
  }
  const ori = CONSTELLATIONS.find((c) => c.abbr === 'Ori');
  assert.deepEqual([ori.name, ori.genitive], ['Orion', 'Orionis']);
});
