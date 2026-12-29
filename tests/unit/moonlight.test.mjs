import test from 'node:test';
import assert from 'node:assert/strict';
import { BORTLE, nightLuminance } from '../../src/js/astro/night-sky.js';
import {
  limitFromSky, lunarSkyBrightness, milkyWayFactor, moonDrop, moonSkyBrightness, moonZenithLuminance,
  skyMagnitude,
} from '../../src/js/astro/moonlight.js';

const within = (value, expected, fraction) => assert.ok(
  Math.abs(value / expected - 1) <= fraction, `${value} is not within ${fraction} of ${expected}`,
);

// Krisciunas and Schaefer (1991) Table 2: k = 0.172, Moon at zenith distance 60, sky position at
// the zenith (their column of separation 60).
test('published table of moonlight', () => {
  for (const [phaseAngleDeg, nl] of [[30, 530], [60, 247], [90, 99], [120, 29]]) {
    within(lunarSkyBrightness({ phaseAngleDeg, sepDeg: 60, moonZenithDeg: 60, k: 0.172 }), nl, 0.02);
  }
});

test('hand values at Bortle 3 with the Moon at 45 deg', () => {
  const night = nightLuminance(90, 3);
  const full = moonSkyBrightness(45, 0), quarter = moonSkyBrightness(45, 90);
  within(full, 1750, 0.1);
  within(quarter, 160, 0.1);
  within(moonZenithLuminance(night, full), 0.017, 0.1);
  within(moonZenithLuminance(night, quarter), 0.003, 0.1);
  within(moonDrop(night, full), 2.2, 0.1);
  within(moonDrop(night, quarter), 0.6, 0.1);
  within(milkyWayFactor(night, full), 0.05, 0.1);
});

test('no Moon, no light', () => {
  const night = nightLuminance(90, 3);
  for (const nl of [moonSkyBrightness(-1, 0), moonSkyBrightness(0, 0), moonSkyBrightness(45, 0, 0)]) {
    assert.equal(nl, 0);
    assert.equal(moonZenithLuminance(night, nl), 0);
    assert.equal(moonDrop(night, nl), 0);
    assert.equal(milkyWayFactor(night, nl), 1);
  }
  assert.equal(moonSkyBrightness(45, 180), 0);
});

test('brighter with phase, and always below civil twilight', () => {
  for (let bortle = 1; bortle <= BORTLE.length; bortle++) {
    for (let alt = 0; alt <= 90; alt += 5) {
      let previous = -1;
      for (let phase = 180; phase >= 0; phase -= 10) {
        const added = moonZenithLuminance(nightLuminance(90, bortle), moonSkyBrightness(alt, phase));
        // S(-6), the zenith luminance of the sky at the end of civil twilight.
        assert.ok(added >= previous && added < 0.030, `${bortle} ${alt} ${phase}: ${added}`);
        previous = added;
      }
    }
  }
});

test('sky magnitude and limit formulas', () => {
  within(skyMagnitude(34.08), 20.7233 / 0.92104, 1e-12);
  within(limitFromSky(21.6), 6.4, 0.05);
});
