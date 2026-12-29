import test from 'node:test';
import assert from 'node:assert/strict';
import { eclipticPole, monthLongitudes } from '../../src/js/astro/ecliptic.js';

const DEG = Math.PI / 180;

test('the pole is tilted from the celestial pole by the obliquity of date', () => {
  // IAU 2006 mean obliquity: 23.439279 deg at J2000, less 46.836" a century. Nutation is under 10".
  for (const [utcMs, centuries] of [[Date.UTC(2000, 0, 1, 12), 0], [Date.UTC(2027, 0, 1), 0.27], [Date.UTC(1000, 0, 1), -10]]) {
    const p = eclipticPole(utcMs, new Float64Array(3));
    assert.ok(Math.abs(Math.hypot(...p) - 1) < 1e-12);
    const obliquity = 23.439279 - (46.836 / 3600) * centuries;
    assert.ok(Math.abs(Math.acos(p[2]) / DEG - obliquity) < 0.005);
    // The pole stands at right ascension 18h.
    assert.ok(Math.abs(p[0]) < 1e-3 && p[1] < 0);
  }
});

test('month longitudes advance through the year from about 280 degrees', () => {
  for (const year of [1, 2027, 3000]) {
    const out = monthLongitudes(year, 0, new Float64Array(12));
    for (let i = 1; i < 12; i++) {
      const step = (out[i] - out[i - 1] + 360) % 360;
      assert.ok(step > 27 && step < 32.5, `${year} month ${i + 1}: ${step}`);
    }
  }
  const out = monthLongitudes(2027, 0, new Float64Array(12));
  assert.ok(Math.abs(out[0] - 280) < 1);
  // The equinox of 2027 is on 20 March, so 1 April is about 11 degrees past it.
  assert.ok(out[3] > 10 && out[3] < 12);
});
