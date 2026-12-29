import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';
import { CONSTELLATION_LINES } from '../../src/js/data/constellation-lines.js';
import { CONSTELLATIONS } from '../../src/js/data/constellations.js';

// Serves the committed binaries from disk, recording what was asked for.
function server(fail = () => false) {
  const requested = [];
  const fetchFn = async (url) => {
    requested.push(url);
    if (fail(url)) return { ok: false, status: 404 };
    const file = await readFile(new URL(`../../public/${url.slice(2)}`, import.meta.url));
    return {
      ok: true,
      status: 200,
      json: async () => JSON.parse(file.toString('utf8')),
      arrayBuffer: async () => new Uint8Array(file).buffer,
    };
  };
  return { requested, fetchFn };
}
const load = (s = server()) => loadStarCatalog({ baseUrl: './', fetchFn: s.fetchFn });

const startup = server();
const catalog = await load(startup);
const full = await load();
await full.loadDeep();

const named = (name) => catalog.getStar(catalog.indexOfName(name));
const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected}, got ${actual}`);
const first = (query) => catalog.search(query)[0];

test('startup requests the manifest, then the core binary and text', () => {
  assert.deepEqual(startup.requested, [
    './data/stars/manifest.json', './data/stars/core.bin', './data/stars/core-meta.json',
  ]);
  assert.equal(catalog.total, 9026);
  assert.equal(catalog.tiers.length, 1);
  assert.equal(catalog.deepState, 'idle');
});

test('Sirius and Vega decode to their HYG values', () => {
  const sirius = named('Sirius');
  assert.equal(sirius.index, 0);
  assert.equal(sirius.raHours, 6.752481);
  assert.equal(sirius.decDeg, -16.716116);
  assert.equal(sirius.hip, 32349);
  assert.equal(sirius.hd, 48915);
  assert.equal(sirius.con, 'CMa');
  assert.equal(sirius.designation, 'α CMa');
  near(sirius.mag, -1.44, 0.001);
  const vega = named('Vega');
  near(vega.raHours, 18.61564, 1e-5);
  near(vega.decDeg, 38.783692, 1e-5);
  assert.equal(vega.hip, 91262);
});

test('distances are in light-years', () => {
  near(named('Sirius').distLy, 8.6, 0.1);
  near(named('Vega').distLy, 25.04, 0.1);
  near(named('Polaris').distLy, 432.6, 0.1);
  near(named('Betelgeuse').distLy, 498, 1);
});

test('unknown distance leaves every derived value null', () => {
  let unknown = null;
  for (let i = 0; !unknown && i < catalog.total; i++) {
    const star = catalog.getStar(i);
    if (star.distPc === null) unknown = star;
  }
  assert.ok(unknown);
  assert.deepEqual([unknown.distLy, unknown.absMag, unknown.lum], [null, null, null]);
});

test('Betelgeuse is orange and Rigel blue-white', () => {
  const betelgeuse = named('Betelgeuse'), rigel = named('Rigel');
  near(betelgeuse.ci, 1.5, 0.001);
  near(rigel.ci, -0.03, 0.001);
  const rgb = (s) => catalog.tiers[0].rgb.subarray(s.index * 3, s.index * 3 + 3);
  const [br, bg, bb] = rgb(betelgeuse), [rr, , rb] = rgb(rigel);
  assert.ok(br === 1 && bg < br && bb < bg);
  assert.ok(rb === 1 && rr < rb && rr > 0.5);
  assert.ok(betelgeuse.variable.bright < betelgeuse.variable.faint);
});

test('a deep star matches its CSV row', async () => {
  const index = 9026;
  const star = full.getStar(index);
  const csv = await readFile(new URL('../../data/hyg_v42.csv', import.meta.url), 'utf8');
  const header = csv.slice(0, csv.indexOf('\n')).trim().split(',').map((s) => s.replaceAll('"', ''));
  const tier = full.tiers[1];
  const id = new Uint32Array(
    new Uint8Array(await readFile(new URL('../../public/data/stars/deep.bin', import.meta.url))).buffer,
    20 * tier.count, 1,
  )[0];
  const start = csv.indexOf(`\n${id},`) + 1;
  // A plain split is safe here: no field up to mag can hold a comma in this row's columns.
  const cells = csv.slice(start, csv.indexOf('\n', start)).split(',');
  const cell = (name) => Number(cells[header.indexOf(name)].replaceAll('"', ''));
  near(star.raHours, cell('ra'), 1e-6);
  near(star.decDeg, cell('dec'), 1e-6);
  near(star.mag, cell('mag'), 0.001);
  assert.equal(star.hip ?? 0, cell('hip'));
  assert.ok(star.mag > 6.5 && star.mag <= 8.5);
  assert.equal(star.name, null);
});

test('records have all documented fields and bad indices give null', () => {
  const keys = ['index', 'id', 'name', 'designation', 'con', 'hip', 'hd', 'hr', 'gl', 'bayer', 'flam', 'raHours',
    'decDeg', 'mag', 'ci', 'spect', 'tempK', 'distPc', 'distLy', 'absMag', 'lum', 'pmRa', 'pmDec',
    'pmCapped', 'rv', 'variable'];
  assert.deepEqual(Object.keys(named('Sirius')).sort(), keys.sort());
  for (const bad of [-1, 9026, 1.5, null]) assert.equal(catalog.getStar(bad), null);
});

test('every constellation line endpoint is in the core segment', () => {
  for (const { name, lines } of CONSTELLATION_LINES) {
    for (const hip of lines.flat()) {
      const index = catalog.indexOfHip(hip);
      assert.ok(index >= 0 && index < 8920, `${name}: HIP ${hip}`);
    }
  }
});

test('search returns the expected first hit', () => {
  const cases = {
    sirius: 'Sirius', betelgeuse: 'Betelgeuse', 'alpha ori': 'Betelgeuse', 'α ori': 'Betelgeuse',
    '58 ori': 'Betelgeuse', 'hip 32349': 'Sirius', 'HD48915': 'Sirius', monch: 'Mönch',
    proxima: 'Proxima Centauri', 'bet sco': 'Acrab',
  };
  for (const [query, label] of Object.entries(cases)) {
    assert.equal(first(query)?.label, label, query);
    assert.equal(catalog.getStar(first(query).index).name, label, query);
  }
  assert.equal(catalog.getStar(first('graffias').index).designation, 'ξ Sco');
  assert.equal(catalog.search('a').length, 8);
  assert.deepEqual(catalog.search('hip 0'), []);
  assert.deepEqual(catalog.search(''), []);
});

test('a deep HIP number is found only after the deep tier loads', () => {
  let star = null;
  for (let i = 9026; !star?.hip; i++) star = full.getStar(i);
  assert.deepEqual(catalog.search(`hip ${star.hip}`), []);
  assert.ok(full.search(`hip ${star.hip}`).some((h) => h.index === star.index));
});

test('searching takes under 50 ms', () => {
  for (const query of ['a', 'or', 'alpha', 'hip 32349', 'hd 999999999', 'zzzz']) {
    const start = performance.now();
    full.search(query);
    const ms = performance.now() - start;
    assert.ok(ms < 50, `${query}: ${ms} ms`);
  }
});

test('the deep tier loads once, with global indices', async () => {
  const s = server();
  const c = await load(s);
  s.requested.length = 0;
  const a = c.loadDeep(), b = c.loadDeep();
  assert.equal(a, b);
  assert.equal(c.deepState, 'loading');
  const tier = await a;
  assert.equal(c.loadDeep(), a);
  assert.equal(c.deepState, 'ready');
  assert.deepEqual(s.requested, ['./data/stars/deep.bin', './data/stars/deep-meta.json']);
  assert.deepEqual([tier.offset, tier.count, c.total, c.tiers.length], [9026, 52837, 61863, 2]);
});

test('a failed deep load can be retried', async () => {
  let broken = true;
  const c = await load(server((url) => broken && url.endsWith('deep.bin')));
  await assert.rejects(c.loadDeep(), /404/);
  assert.equal(c.deepState, 'failed');
  assert.equal(c.total, 9026);
  broken = false;
  await c.loadDeep();
  assert.equal(c.deepState, 'ready');
});

test('epoch changes under a year are ignored; all positions stay finite', async () => {
  const c = await load();
  const arcturus = c.indexOfName('Arcturus');
  const at = () => c.positionOf(arcturus, [0, 0, 0]);
  const j2000 = at();
  assert.equal(c.setEpoch(0.9), false);
  assert.deepEqual(at(), j2000);
  assert.equal(c.setEpoch(-2000), true);
  assert.notDeepEqual(at(), j2000);
  // A tier loaded afterwards must already be at the current epoch.
  await c.loadDeep();
  const reference = await load();
  await reference.loadDeep();
  reference.setEpoch(-2000);
  assert.deepEqual(c.tiers[1].pos, reference.tiers[1].pos);
  for (const years of [-2000, 1000]) {
    c.setEpoch(years);
    for (const tier of c.tiers) assert.ok(tier.pos.every(Number.isFinite), `${years}`);
  }
});

test('a failed or mismatched startup rejects', async () => {
  await assert.rejects(load(server((url) => url.endsWith('manifest.json'))), /404/);
  const wrong = async () => ({ ok: true, json: async () => ({ format: 2 }) });
  await assert.rejects(loadStarCatalog({ baseUrl: './', fetchFn: wrong }), /Unsupported/);
});

test('proper names are listed once built, with folded search keys', () => {
  const names = catalog.properNames();
  assert.equal(names.length, 498);
  assert.equal(catalog.properNames(), names);
  assert.equal(names.find((n) => n.name === 'Mönch').key, 'monch');
  for (const { index, name, mag } of names) {
    const star = catalog.getStar(index);
    assert.equal(star.name, name);
    assert.ok(Math.abs(star.mag - mag) < 1e-5);
  }
});

test('constellation centres are unit vectors inside their figures', () => {
  const centre = (abbr) => catalog.constellationCentre(abbr, [0, 0, 0]);
  const apart = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180 / Math.PI;
  const position = (name) => catalog.positionOf(catalog.indexOfName(name), [0, 0, 0]);
  for (const { abbr } of CONSTELLATIONS) {
    const v = centre(abbr);
    assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-9, abbr);
  }
  assert.ok(apart(centre('Ori'), position('Alnilam')) < 8);
  assert.ok(apart(centre('UMa'), position('Alioth')) < 20);
  // positionOf is Float32, so compare loosely enough for its rounding.
  assert.ok(apart(centre('Ser'), position('Unukalhai')) < 0.1);
  assert.equal(centre('Xyz'), null);
});
