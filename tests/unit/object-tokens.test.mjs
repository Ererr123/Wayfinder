import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createEphemeris } from '../../src/js/astro/ephemeris.js';
import { createSmallBodies } from '../../src/js/astro/small-bodies.js';
import { SHOWERS } from '../../src/js/data/showers.js';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';
import { createBodySource } from '../../src/js/objects/body-source.js';
import { createConstellationSource } from '../../src/js/objects/constellation-source.js';
import { createDeepSkySource } from '../../src/js/objects/deep-sky-source.js';
import { createObjectRegistry } from '../../src/js/objects/registry.js';
import { createShowerSource } from '../../src/js/objects/shower-source.js';
import { createSmallBodySource } from '../../src/js/objects/small-body-source.js';
import { createStarSource } from '../../src/js/objects/star-source.js';

const read = (path) => readFile(new URL(`../../public/${path}`, import.meta.url));
const json = async (path) => JSON.parse(await read(path));
const fetchFn = async (url) => {
  const file = await read(url.slice(2));
  return { ok: true, json: async () => JSON.parse(file), arrayBuffer: async () => new Uint8Array(file).buffer };
};

const catalog = await loadStarCatalog({ baseUrl: './', fetchFn });
const figures = await json('data/constellations/figures.json');
const elements = await json('data/small-bodies/elements.json');
const dsoFile = await json('data/deep-sky/objects.json');
const ephemeris = createEphemeris();

const registry = (stars) => createObjectRegistry([
  createStarSource(stars),
  createBodySource(ephemeris),
  createSmallBodySource(createSmallBodies(elements), elements),
  createDeepSkySource(() => dsoFile),
  createConstellationSource(stars, figures),
  createShowerSource(),
]);
const all = registry(catalog);

async function survives(kind, id) {
  const token = all.token({ kind, id });
  assert.match(token, /^[a-z]+:[^\s:]{1,128}$/i, `${kind} ${id}`);
  assert.deepEqual(await all.resolve(token), { kind, id }, token);
  return token;
}

test('every object that can be selected survives object, token, object', async () => {
  const others = [
    ['body', ephemeris.bodies.map((b) => b.id)],
    ['smallbody', elements.bodies.map((b) => b.id)],
    ['constellation', figures.figures.map((f) => f.con)],
    ['shower', SHOWERS.map((s) => s.code)],
    ['dso', dsoFile.objects.map((o) => o.id)],
  ];
  await all.get('dso').ready();
  for (const [kind, ids] of others) {
    assert.ok(ids.length > 0, kind);
    for (const id of ids) await survives(kind, id);
  }
});

test('every star survives, with the startup stars alone and with all of them', async () => {
  const startup = new Map();
  for (let i = 0; i < catalog.tiers[0].count; i++) startup.set(i, await survives('star', i));
  await catalog.loadDeep();
  const tokens = new Set();
  for (let i = 0; i < catalog.total; i++) tokens.add(await survives('star', i));
  assert.equal(tokens.size, catalog.total);
  // Loading the deep tier changes no token.
  for (const [i, token] of startup) assert.equal(all.token({ kind: 'star', id: i }), token);
});

test('a star token holds a catalog number, and a deep one loads the tier it needs', async () => {
  await catalog.loadDeep();
  assert.equal(all.token({ kind: 'star', id: catalog.indexOfName('Sirius') }), 'star:hip32349');
  const deep = catalog.tiers[1];
  for (const id of [deep.offset, deep.offset + deep.count - 1]) {
    const token = all.token({ kind: 'star', id });
    const fresh = await loadStarCatalog({ baseUrl: './', fetchFn });
    const found = await registry(fresh).resolve(token);
    assert.equal(fresh.deepState, 'ready');
    assert.equal(fresh.getStar(found.id).id, catalog.getStar(id).id);
  }
});

test('anything else gives null and never throws', async () => {
  const bad = ['', ':', 'star', 'star:', ':hip1', 'nope:M31', '__proto__:x', 'constructor:x',
    'star:hip0', 'star:hip99999999', 'star:hyg999999999', 'star:12', 'star:hip-1', 'star:HIP32349',
    'dso:' + 'M'.repeat(10000), 'x'.repeat(100000), null, undefined, 42, {}];
  for (const kind of ['star', 'body', 'smallbody', 'dso', 'constellation', 'shower']) {
    for (const token of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'zzz', 'a:b', ' ']) {
      bad.push(`${kind}:${token}`);
    }
  }
  for (const text of bad) assert.equal(await all.resolve(text), null, String(text).slice(0, 40));
  assert.equal(all.token(null), null);
  assert.equal(all.token({ kind: 'nope', id: 1 }), null);
  assert.equal(all.token({ kind: 'star', id: -1 }), null);
  // A source that cannot load is not an error.
  const broken = createObjectRegistry([createDeepSkySource(() => { throw new Error('offline'); })]);
  assert.equal(await broken.resolve('dso:M31'), null);
});
