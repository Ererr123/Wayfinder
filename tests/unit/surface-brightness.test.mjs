import test from 'node:test';
import assert from 'node:assert/strict';
import {
  meanBrightnessNl, glowLuminance, skyNanolamberts, profileScale, profileShape, visibility, PROFILES,
} from '../../src/js/astro/surface-brightness.js';
import { nightLuminance, nakedEyeLimit } from '../../src/js/astro/night-sky.js';

const close = (got, want, rel = 0.1) =>
  assert.ok(Math.abs(got - want) <= Math.abs(want) * rel, `${got} is not within ${rel} of ${want}`);

const M31 = { vEst: 3.44, maj: 178, min: 70 };
const M33 = { vEst: 5.79, maj: 62.09, min: 36.73 };
const M101 = { vEst: 7.90, maj: 23.99, min: 23.07 };
const sky = (bortle) => skyNanolamberts(nightLuminance(90, bortle));
const env = (bortle, extra = {}) => ({
  altDeg: 90, extinction: 0, skyNl: sky(bortle), nelm: nakedEyeLimit(bortle), moonDrop: 0, sunAltDeg: -40, ...extra,
});

test('mean surface brightness', () => {
  close(meanBrightnessNl(3.44, 178, 70), 41);
  close(meanBrightnessNl(5.79, M33.maj, M33.min), 26);
  close(meanBrightnessNl(7.90, M101.maj, M101.min), 15);
  close(sky(3), 102);
  close(sky(7), 977);
});

test('the glow of M31 under two skies', () => {
  const b = meanBrightnessNl(3.44, 178, 70);
  const centre = profileScale('spiral') * profileShape('spiral', 0);
  close(glowLuminance(b, sky(3), 6.5), 0.008);
  close(glowLuminance(b * centre, sky(3), 6.5), 0.040);
  close(glowLuminance(b * centre, sky(7), 6.5), 0.018);
  assert.equal(glowLuminance(0, sky(3), 6.5), 0);
});

test('every profile has a mean of 1 over its ellipse', () => {
  // Midpoint rule in area rather than in radius.
  const n = 200000;
  for (const type of Object.keys(PROFILES)) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += profileShape(type, Math.sqrt((i + 0.5) / n));
    close((sum / n) * profileScale(type), 1, 0.01);
  }
  for (const [type, centre] of Object.entries({ spiral: 6.5, elliptical: 17, globular: 16, open: 2.5, planetary: 1.2 })) {
    close(profileScale(type), centre, 0.15);
  }
  assert.equal(profileScale('dark'), 0);
});

test('the visibility estimate', () => {
  const expected = [
    [M31, 3, 3.4, 'Naked eye'], [M31, 7, 5.3, 'Binoculars'],
    [M33, 7, 8.7, 'Small telescope'],
    [M101, 3, 7.9, 'Binoculars'], [M101, 7, 11.9, 'Not visible now'],
  ];
  for (const [obj, bortle, effMag, verdict] of expected) {
    const seen = visibility(obj, env(bortle));
    close(seen.effMag, effMag, 0.02);
    assert.equal(seen.verdict, verdict, `V ${obj.vEst} at Bortle ${bortle}`);
  }
  // M33 at Bortle 3 sits on the naked-eye line, so only its magnitude is checked.
  close(visibility(M33, env(3)).effMag, 5.8, 0.02);
  assert.equal(visibility(M31, env(3, { altDeg: -1 })).verdict, 'Below the horizon');
  assert.equal(visibility({ vEst: null }, env(3)), null);
});
