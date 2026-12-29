import { test } from 'node:test';
import assert from 'node:assert/strict';
import { propagate, propagateTier } from '../../src/js/astro/proper-motion.js';
import { raDecToVec, DEG } from '../../src/js/astro/frames.js';

const vec = ({ raHours, decDeg }) => raDecToVec(raHours, decDeg, [0, 0, 0]);
function separationDeg(a, b) {
  const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
  return Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / DEG;
}

// Hipparcos values for Arcturus, mas/yr.
const arcturus = { raHours: 14.261027, decDeg: 19.18241, pmRa: -1093.45, pmDec: -1999.4 };

test('Arcturus moves 0.633 deg in 1000 years toward smaller RA and Dec', () => {
  const later = propagate(arcturus, 1000);
  assert.ok(Math.abs(separationDeg(vec(arcturus), vec(later)) - 0.633) <= 0.005);
  assert.ok(later.raHours < arcturus.raHours);
  assert.ok(later.decDeg < arcturus.decDeg);
});

test('zero years returns the input exactly', () => {
  assert.deepEqual(propagate(arcturus, 0), { raHours: arcturus.raHours, decDeg: arcturus.decDeg });
});

test('pmRa is not divided by cos(Dec) again near the pole', () => {
  const polaris = { raHours: 2.52975, decDeg: 89.264109, pmRa: 44.22, pmDec: -11.74 };
  const moved = separationDeg(vec(polaris), vec(propagate(polaris, 1000)));
  assert.ok(Math.abs(moved - Math.hypot(44.22, 11.74) / 3600) < 1e-4, `${moved}`);
  for (const years of [-3000, 3000]) {
    const p = propagate(polaris, years);
    assert.ok(Number.isFinite(p.raHours) && Math.abs(p.decDeg) <= 90);
  }
});

test('propagateTier agrees with propagate', () => {
  const stars = [arcturus, { raHours: 0, decDeg: -89.5, pmRa: 500, pmDec: -700 }];
  const cols = {
    ra: Uint32Array.from(stars, (s) => Math.round(s.raHours * 1e6)),
    dec: Int32Array.from(stars, (s) => Math.round(s.decDeg * 1e6)),
    pmra: Int32Array.from(stars, (s) => Math.round(s.pmRa * 100)),
    pmdec: Int32Array.from(stars, (s) => Math.round(s.pmDec * 100)),
  };
  for (const years of [0, -2000, 26.5]) {
    const pos = propagateTier(cols, 2, years, new Float64Array(6));
    stars.forEach((s, i) => {
      assert.ok(separationDeg(pos.subarray(i * 3, i * 3 + 3), vec(propagate(s, years))) < 1e-5);
    });
  }
});
