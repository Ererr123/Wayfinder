import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTwilightCurve, skyRadiance } from '../../src/js/astro/atmosphere.js';
import {
  BORTLE,
  nakedEyeLimit,
  nightLuminance,
  nightColor,
  nightLift,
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

test('nightColor is cool up to class 4, then warms linearly to class 9', () => {
  const c = [0, 0, 0];
  for (const cls of [1, 4]) assert.deepEqual(nightColor(cls, c), [0.93, 1.00, 1.22]);
  [1.25, 0.96, 0.66].forEach((v, i) => near(nightColor(9, c)[i], v, 1e-12));
  [1.09, 0.98, 0.94].forEach((v, i) => near(nightColor(6.5, c)[i], v, 1e-12));
});

test('nightLift applies only to dark sites after civil twilight', () => {
  assert.equal(nightLift(-9, 3), 1);
  near(nightLift(-18, 3), 1.16, 1e-12);
  near(nightLift(-30, 5), 1.08, 1e-12);
  assert.equal(nightLift(-30, 8), 1);
});

test('no Bortle class brightens as the Sun sinks, at the zenith or the horizon', () => {
  const curve = buildTwilightCurve();
  const colour = [0, 0, 0];
  const sky = [0, 0, 0];
  for (let bortle = 1; bortle <= 9; bortle++) {
    nightColor(bortle, colour);
    for (const [alt, az] of [[90, 0], [0, 180]]) {
      let previous = Infinity;
      for (let i = 0; i <= 240; i++) {
        const sun = -6 - i / 10;
        skyRadiance(alt, az, sun, curve, sky);
        const night = nightLuminance(alt, bortle) * nightLift(sun, bortle);
        const total = 0.2126 * (sky[0] + night * colour[0]) + 0.7152 * (sky[1] + night * colour[1])
          + 0.0722 * (sky[2] + night * colour[2]);
        assert.ok(total <= previous + 1e-9, `class ${bortle} alt ${alt} rises at Sun ${sun}`);
        previous = total;
      }
    }
  }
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

test('drawnMagLimit with moonlight', () => {
  const at = (bortle, moonDrop, extra = {}) =>
    drawnMagLimit({ fovLimit: 6.5, bortle, sunAltDeg: -25, moonDrop, ...extra });
  // Without a Moon the numbers are exactly those of before.
  for (let b = 1; b <= 9; b++) {
    for (const sunAltDeg of [-25, -10, -3, 10]) {
      const input = { fovLimit: 7.25, bortle: b, sunAltDeg };
      assert.equal(drawnMagLimit({ ...input, moonDrop: 0 }), drawnMagLimit(input));
    }
  }
  near(at(3, 2.2), 4.6, 1e-12);
  // Bortle 1 reaches 7.8, so the first 1.3 mag of moonlight are above the cap.
  near(at(1, 1.0), 6.5, 1e-12);
  near(at(1, 2.2), 5.6, 1e-12);
  // Without an atmosphere there is no scattered light.
  near(at(3, 2.2, { atmosphere: false }), 6.5, 1e-12);
});
