import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEphemeris } from '../../src/js/astro/ephemeris.js';
import { createPlanets } from '../../src/js/render/planets.js';

const angle = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));

// The ring around a chosen moon follows drawnPosition, also while the moon itself cannot be seen.
test('an eclipsed or hidden moon keeps its place, enlarged with Jupiter', () => {
  const ephemeris = createEphemeris();
  const planets = createPlanets(64);
  const out = [0, 0, 0];
  assert.equal(planets.drawnPosition('io', out), false, 'nothing is placed before the first update');

  ephemeris.update(Date.parse('2027-05-14T00:45:00Z'), 40, -105);
  const io = ephemeris.byId('io'), jupiter = ephemeris.byId('jupiter');
  assert.equal(io.eclipsed, true);
  const update = (enlarge) => planets.update(ephemeris, ephemeris.byId('moon'), 0.0045, enlarge, 1, 800, 6.5, 6.5, true);

  update(true);
  assert.equal(planets.drawnPosition('io', out), true);
  const ratio = angle(out, jupiter.pos) / angle(io.pos, jupiter.pos);
  assert.ok(Math.abs(ratio - 4) < 0.01, `offset enlarged ${ratio} times`);
  assert.equal(planets.drawnAngR[planets.indexById.get('io')], 0, 'still not drawn');

  update(false);
  planets.drawnPosition('io', out);
  assert.ok(angle(out, io.pos) < 1e-7);
});
