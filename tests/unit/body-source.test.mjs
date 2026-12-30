import test from 'node:test';
import assert from 'node:assert/strict';
import { createEphemeris } from '../../src/js/astro/ephemeris.js';
import { createBodySource } from '../../src/js/objects/body-source.js';
import { createObjectRegistry } from '../../src/js/objects/registry.js';

const env = { utcMs: Date.parse('2025-03-14T06:00:00Z'), latDeg: 40, lonDeg: -105 };

function setup() {
  const ephemeris = createEphemeris();
  const source = createBodySource(ephemeris);
  return { ephemeris, source, registry: createObjectRegistry([source]) };
}

test('search by name, exact first, typos tolerated', async () => {
  const { registry } = setup();
  assert.equal((await registry.search('Mars'))[0].id, 'mars');
  assert.equal((await registry.search('jupter'))[0].id, 'jupiter');
  assert.deepEqual((await registry.search('gan')).map((h) => h.id), ['ganymede']);
  assert.deepEqual(await registry.search(''), []);
});

test('nothing has a position before the first update', () => {
  const { registry } = setup();
  assert.equal(registry.position({ kind: 'body', id: 'moon' }, [0, 0, 0]), null);
});

test('describe gives rows, constellation and events', () => {
  const { ephemeris, registry } = setup();
  ephemeris.update(env.utcMs, env.latDeg, env.lonDeg);
  const moon = registry.describe({ kind: 'body', id: 'moon' }, env);
  assert.deepEqual(moon.rows.map((r) => r.label),
    ['Magnitude', 'Distance', 'Apparent size', 'Illuminated', 'Phase', 'Age', 'Elongation']);
  assert.equal(moon.rows[0].note, 'in eclipse, approximate');
  assert.equal(moon.rows[1].type, 'km');
  assert.equal(moon.rows[4].value, 'Full Moon');
  assert.ok(moon.events.transitAltDeg > 0);
  const saturn = registry.describe({ kind: 'body', id: 'saturn' }, env);
  assert.equal(saturn.rows.at(-1).label, 'Ring opening');
  assert.ok(registry.get('body').constellation('moon'));
});

test('pickables are refilled in place and skip hidden moons', () => {
  const { ephemeris, source } = setup();
  ephemeris.update(env.utcMs, env.latDeg, env.lonDeg);
  const [set] = source.pickables();
  assert.equal(source.pickables()[0], set);
  assert.equal(set.count, 14);
  ephemeris.byId('io').hidden = true;
  assert.equal(source.pickables()[0].mag[set.ids.indexOf('io')], 99);
  assert.equal(source.notice('io', env), 'Hidden behind Jupiter.');
  ephemeris.byId('europa').eclipsed = true;
  assert.equal(source.pickables()[0].mag[set.ids.indexOf('europa')], 99);
  assert.equal(source.notice('europa', env), "In Jupiter's shadow.");
  const labels = source.rows('europa', env).map((r) => r.label);
  assert.ok(!labels.includes('Magnitude') && !labels.includes('Illuminated'), 'unlit: no brightness, no phase');
  assert.ok(labels.includes('Distance'));
});
