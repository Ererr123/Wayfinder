import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';
import { createStarSource } from '../../src/js/objects/star-source.js';

// The committed binaries, read from disk.
const requested = [];
const fetchFn = async (url) => {
  requested.push(url);
  const file = await readFile(new URL(`../../public/${url.slice(2)}`, import.meta.url));
  return {
    ok: true,
    json: async () => JSON.parse(file.toString('utf8')),
    arrayBuffer: async () => new Uint8Array(file).buffer,
  };
};
const load = () => loadStarCatalog({ baseUrl: './', fetchFn });

const catalog = await load();
const source = createStarSource(catalog);
const sirius = catalog.indexOfName('Sirius');
const rowsOf = (id) => Object.fromEntries(source.rows(id).map((r) => [r.label, r]));

test('Sirius: title, typed rows, position and magnitude', () => {
  assert.equal(source.kind, 'star');
  assert.ok(source.has(sirius));
  assert.deepEqual(source.title(sirius), { name: 'Sirius', also: ['α CMa', 'HIP 32349', 'HD 48915', 'HR 2491', 'Gl 244A'] });

  const rows = rowsOf(sirius);
  assert.deepEqual(Object.values(rows).map((r) => r.type), ['magnitude', 'number', 'kelvin', 'text', 'parsecs']);
  assert.equal(rows.Magnitude.value, -1.44);
  assert.equal(rows.Distance.value, 2.6371);
  assert.equal(rows.Distance.note, null);
  assert.equal(typeof rows['B-V'].value, 'number');
  assert.equal(rows.Temperature.note, 'derived from B-V');
  assert.ok(rows['Spectral type'].value.startsWith('A'));

  const out = [0, 0, 0];
  assert.equal(source.position(sirius, out), out);
  assert.deepEqual(out, catalog.positionOf(sirius, [0, 0, 0]));
  assert.ok(Math.abs(source.magnitude(sirius) + 1.44) < 1e-6);
  assert.equal(source.constellation(sirius), 'CMa');
});

test('unknown distance is a null value with a note, not a hidden row', () => {
  let id = 0;
  while (catalog.getStar(id).distPc !== null) id++;
  const { Distance } = rowsOf(id);
  assert.equal(Distance.value, null);
  assert.equal(Distance.note, 'unknown');
});

test('bad ids give nothing', () => {
  for (const id of [-1, 1.5, 9026, '0', undefined]) {
    assert.equal(source.has(id), false, String(id));
    assert.equal(source.position(id, [0, 0, 0]), null);
    assert.equal(source.magnitude(id), null);
    assert.equal(source.title(id), null);
    assert.deepEqual(source.rows(id), []);
  }
});

test('search ranks from 1 downwards, with Bayer detail and typo tolerance', () => {
  const [first] = source.search('sirius');
  assert.deepEqual(first, { kind: 'star', id: sirius, label: 'Sirius', detail: 'α CMa', score: 1 });
  const many = source.search('a', 8);
  assert.equal(many.length, 8);
  assert.ok(many.every((h, i) => i === 0 || h.score < many[i - 1].score));
  const typo = source.search('betlgeuse')[0];
  assert.equal(typo.label, 'Betelgeuse');
  assert.ok(typo.score > 0 && typo.score <= 0.7);
  assert.deepEqual(source.search(''), []);
});

test('a deep HIP number loads the deep tier, and only then exists', async () => {
  const full = await load();
  await full.loadDeep();
  let star = null;
  for (let i = 9026; !star?.hip; i++) star = full.getStar(i);

  const fresh = await load();
  const src = createStarSource(fresh);
  requested.length = 0;
  assert.equal(src.has(star.index), false);
  // Text that is not a catalog number never fetches.
  assert.deepEqual(src.search('zzzzzz'), []);
  assert.equal(src.search('hip 32349')[0].label, 'Sirius');
  assert.equal(requested.length, 0);

  const hits = await src.search(`HIP ${star.hip}`);
  assert.ok(hits.some((h) => h.id === star.index));
  assert.ok(src.has(star.index));
  assert.ok(src.position(star.index, [0, 0, 0]));
  assert.equal(src.title(star.index).name, `HIP ${star.hip}`);
  // Loaded now, so the next search answers at once.
  assert.ok(Array.isArray(src.search(`hip ${star.hip}`)));
});
