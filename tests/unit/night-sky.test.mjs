import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BORTLE,
  nakedEyeLimit,
  nightLuminance,
  nightColor,
  milkyWayGain,
  twilightLimitOffset,
  drawnMagLimit,
} from '../../src/js/astro/night-sky.js';

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected}, got ${actual}`);

test('Bortle table has 9 classes and is monotonic', () => {
  assert.equal(BORTLE.length, 9);
  for (let b = 1; b < 9; b++) {
    assert.ok(nakedEyeLimit(b) > nakedEyeLimit(b + 1), `nelm ${b} > ${b + 1}`);
    assert.ok(nightLuminance(90, b) < nightLuminance(90, b + 1), `zenith ${b} < ${b + 1}`);
    assert.ok(nightLuminance(0, b) < nightLuminance(0, b + 1), `horizon ${b} < ${b + 1}`);
    assert.ok(milkyWayGain(b) >= milkyWayGain(b + 1), `mw ${b} >= ${b + 1}`);
  }
  assert.equal(nakedEyeLimit(9), 4.0);
  assert.equal(milkyWayGain(7), 0);
  assert.equal(milkyWayGain(8), 0);
  assert.equal(milkyWayGain(9), 0);
});

test('nightLuminance decreases monotonically from horizon to zenith', () => {
  for (let b = 1; b <= 9; b++) {
    assert.ok(nightLuminance(0, b) > nightLuminance(15, b));
    assert.ok(nightLuminance(15, b) > nightLuminance(90, b));
    near(nightLuminance(0, b), BORTLE[b - 1].horizon, 1e-12);
    near(nightLuminance(90, b), BORTLE[b - 1].zenith, 1e-3);
  }
  assert.equal(nightLuminance(-5, 3), nightLuminance(0, 3));
});

test('nightColor interpolates linearly from class 1 to class 9', () => {
  const c = [0, 0, 0];
  nightColor(1, c);
  assert.deepEqual(c, [0.90, 1.00, 1.22]);
  nightColor(9, c);
  assert.deepEqual(c, [1.25, 0.96, 0.66]);
  nightColor(5, c);
  near(c[0], 1.075, 1e-12);
  near(c[1], 0.98, 1e-12);
  near(c[2], 0.94, 1e-12);
});

test('twilightLimitOffset matches knots and interpolates monotonically', () => {
  assert.equal(twilightLimitOffset(-25), 0);
  assert.equal(twilightLimitOffset(-18), 0);
  near(twilightLimitOffset(-15), -0.3, 1e-12);
  near(twilightLimitOffset(-12), -1.5, 1e-12);
  near(twilightLimitOffset(-9), -3, 1e-12);
  near(twilightLimitOffset(-6), -5, 1e-12);
  near(twilightLimitOffset(-3), -7.5, 1e-12);
  near(twilightLimitOffset(0), -10, 1e-12);
  near(twilightLimitOffset(5), -14, 1e-12);
  assert.equal(twilightLimitOffset(20), -14);
  near(twilightLimitOffset(-4.5), -6.25, 1e-12);
});

test('drawnMagLimit at night, wide fov, twilight, cap, and atmosphere off', () => {
  for (const b of [1, 2, 3]) {
    near(drawnMagLimit({ fovLimit: 6.5, bortle: b, sunAltDeg: -25, cap: null, atmosphere: true }), 6.5, 1e-12);
  }
  near(drawnMagLimit({ fovLimit: 6.5, bortle: 9, sunAltDeg: -25, cap: null, atmosphere: true }), 4.0, 1e-12);
  near(drawnMagLimit({ fovLimit: 8.5, bortle: 3, sunAltDeg: -25, cap: null, atmosphere: true }), 8.5, 1e-12);
  near(drawnMagLimit({ fovLimit: 6.5, bortle: 3, sunAltDeg: -6, cap: null, atmosphere: true }), 1.5, 1e-12);
  near(drawnMagLimit({ fovLimit: 6.5, bortle: 3, sunAltDeg: -25, cap: 5.0, atmosphere: true }), 5.0, 1e-12);
  near(drawnMagLimit({ fovLimit: 6.5, bortle: 9, sunAltDeg: 20, cap: null, atmosphere: false }), 6.5, 1e-12);
  near(drawnMagLimit({ fovLimit: 6.5, bortle: 9, sunAltDeg: 20, cap: 4.5, atmosphere: false }), 4.5, 1e-12);
});
