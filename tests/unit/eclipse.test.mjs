import test from 'node:test';
import assert from 'node:assert/strict';
import { createEphemeris } from '../../src/js/astro/ephemeris.js';
import {
  earthShadow, eclipseFactor, equivalentSunAlt, obscuration, shadowLight,
} from '../../src/js/astro/eclipse.js';

test('obscuration at no contact, half cover, totality and annularity', () => {
  assert.equal(obscuration(0.01, 0.0046, 0.0046), 0);
  assert.equal(obscuration(0, 0.0046, 0.0048), 1);
  assert.ok(Math.abs(obscuration(0, 0.0048, 0.0044) - (44 / 48) ** 2) < 1e-12);
  // Equal discs one radius apart overlap by 2/3 - sqrt(3)/(2 pi).
  assert.ok(Math.abs(obscuration(1, 1, 1) - (2 / 3 - Math.sqrt(3) / (2 * Math.PI))) < 1e-12);
});

test('equivalent Sun altitude', () => {
  assert.equal(equivalentSunAlt(33.3, 0), 33.3);
  const total = equivalentSunAlt(60, 1);
  assert.ok(total > -6 && total < -3, `${total}`);
  assert.ok(equivalentSunAlt(60, 0.9) > 4);
  assert.ok(equivalentSunAlt(-10, 0.5) < -10);
});

test('shadow light runs from umbra to penumbra', () => {
  assert.equal(shadowLight(0, 100, 200), 0);
  assert.equal(shadowLight(150, 100, 200), 0.5);
  assert.equal(shadowLight(250, 100, 200), 1);
});

// Contacts and radii: https://eclipse.gsfc.nasa.gov/LEplot/LEplot2001/LE2025Mar14T.pdf
test('total lunar eclipse of 2025-03-14 at the NASA contact times', () => {
  const eph = createEphemeris();
  const MOON_KM = 1737.4;
  const at = (hms) => {
    eph.update(Date.parse(`2025-03-14T${hms}Z`), 40, -105);
    return earthShadow(eph.sunGeoKm, eph.moonGeoKm);
  };
  // Positive once the Moon is wholly inside the umbra, and once it touches it.
  const inside = (s) => s.umbraKm - MOON_KM - s.axisDistKm;
  const touching = (s) => s.umbraKm + MOON_KM - s.axisDistKm;
  const around = (hms, measure, rising) => {
    const t = Date.parse(`2025-03-14T${hms}Z`);
    const clock = (ms) => new Date(ms).toISOString().slice(11, 19);
    const before = measure(at(clock(t - 180000))), after = measure(at(clock(t + 180000)));
    assert.ok(rising ? before < 0 && after > 0 : before > 0 && after < 0, `${hms}: ${before} ${after}`);
  };
  around('05:09:33', touching, true); // U1
  around('06:25:59', inside, true); // U2
  around('07:31:23', inside, false); // U3
  around('08:47:48', touching, false); // U4

  const greatest = at('06:58:42');
  assert.ok(eclipseFactor(greatest) < 2e-4);
  assert.equal(eclipseFactor(at('03:00:00')), 1);
});

test('no shadow when the Moon is on the day side', () => {
  const s = earthShadow([1.5e8, 0, 0], [3.8e5, 1000, 0]);
  assert.equal(eclipseFactor(s), 1);
});
