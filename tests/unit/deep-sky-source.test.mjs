import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDeepSkySource } from '../../src/js/objects/deep-sky-source.js';

const file = JSON.parse(readFileSync(new URL('../../public/data/deep-sky/objects.json', import.meta.url), 'utf8'));
// World equals equatorial here with the pole up, so a declination is an altitude.
const env = { sky: { eqjToWorld: [1, 0, 0, 0, 0, 1, 0, -1, 0], sunAltDeg: -40 }, bortle: 3 };

async function source() {
  const s = createDeepSkySource(async () => file);
  await s.ready();
  return s;
}

test('search by number and by name', async () => {
  const s = createDeepSkySource(async () => file);
  assert.equal(s.has('M31'), false);
  assert.deepEqual(s.pickables(env), []);
  assert.equal((await s.search('messier 31'))[0].id, 'M31');
  assert.equal((await s.search('ngc 0224'))[0].id, 'M31');
  assert.equal((await s.search('m102'))[0].id, 'M101');
  assert.deepEqual((await s.search('c14')).map((h) => h.id), ['C14', 'NGC869', 'NGC884']);
  assert.equal((await s.search('andromeda'))[0].id, 'M31');
  assert.ok((await s.search('andromda')).every((h) => h.score <= 0.7));
});

test('a failed load is tried again', async () => {
  let calls = 0;
  const s = createDeepSkySource(async () => {
    if (++calls === 1) throw new Error('offline');
    return file;
  });
  await assert.rejects(s.search('m31'));
  assert.equal((await s.search('m31'))[0].id, 'M31');
});

test('rows, framing and notices', async () => {
  const s = await source();
  const row = (id, label) => s.rows(id, env).find((r) => r.label === label);
  assert.equal(row('M31', 'Type').value, 'Spiral galaxy');
  assert.deepEqual(row('M31', 'Size').value, [177.83, 69.66]);
  assert.equal(row('M31', 'Magnitude').note, 'V');
  assert.equal(row('M31', 'Visibility').note, 'estimate');
  assert.equal(row('M44', 'Distance').note, 'from parallax');
  // No galaxy has a parallax to measure.
  assert.equal(row('M31', 'Distance').note, 'approximate');
  assert.equal(row('NGC2070', 'Magnitude').note, 'not listed');
  assert.equal(row('NGC2070', 'Visibility'), undefined);
  assert.equal(s.framingFov('M31'), (2.6 * 177.83) / 60);
  assert.ok(s.framingFov('M57') > 0.015 && s.framingFov('M57') < 0.2);
  assert.equal(s.framingFov('M40'), 2);
  assert.equal(s.notice('M101'), 'M102 is taken to be M101.');
  assert.equal(s.constellation('M31'), 'And');
  assert.equal(s.title('M31').name, 'Andromeda Galaxy');
});

test('usual names find their objects', async () => {
  const s = await source();
  const first = async (query) => (await s.search(query))[0];
  for (const [query, id] of Object.entries({
    'sculptor galaxy': 'NGC253', 'rosette nebula': 'NGC2237', 'jewel box': 'NGC4755',
    'swan nebula': 'M17', 'omega nebula': 'M17', 'wild duck': 'M11', coathanger: 'Cl399',
  })) assert.equal((await first(query)).id, id, query);
  assert.equal(s.title('M17').name, 'Omega Nebula');
  assert.equal(s.rows('M85', env)[0].value, 'Lenticular galaxy');
  assert.equal(s.rows('NGC5128', env)[0].value, 'Lenticular galaxy');
  assert.equal(s.rows('M24', env)[0].value, 'Star cloud');
});

test('pickable magnitudes leave the extinction to the picker', async () => {
  const s = await source();
  const faint = (await source()).pickables(env)[0];
  const i = faint.ids.indexOf('M101');
  // The same object low in the sky: the list holds the same magnitude.
  const low = { ...env, sky: { ...env.sky, eqjToWorld: [1, 0, 0, 0, 0, 0.2, 0, -1, 0] } };
  assert.equal(s.pickables(low)[0].mag[i], faint.mag[i]);
});

test('pickables are refilled only when the light changes', async () => {
  const s = await source();
  const [set] = s.pickables(env);
  const i = set.ids.indexOf('M31');
  assert.equal(set.count, 151);
  assert.equal(set.mag[i], 4);
  assert.ok(Math.abs(set.radius[i] - (69.66 / 2 / 60) * (Math.PI / 180)) < 1e-7);
  const faint = set.ids.indexOf('M101');
  const before = set.mag[faint];
  assert.equal(s.pickables(env)[0].mag[faint], before);
  assert.notEqual(s.pickables({ ...env, bortle: 7 })[0].mag[faint], before);
  assert.equal(s.pickables(env, true)[0].mag[faint], 4);
});
