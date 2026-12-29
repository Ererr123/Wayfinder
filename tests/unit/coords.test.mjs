import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCoordinates,
  formatRaHms,
  formatDecDms,
  formatCoordLabel,
} from '../../src/js/astro/coords.js';
import { raDecToVec } from '../../src/js/astro/frames.js';

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected}, got ${actual}`);

const assertCoord = (actual, expectedRa, expectedDec, tol = 1e-6, label = '') => {
  assert.ok(actual !== null, `${label}: expected valid coordinate, got null`);
  near(actual.raHours, expectedRa, tol, `${label} raHours:`);
  near(actual.decDeg, expectedDec, tol, `${label} decDeg:`);
  const expectedVec = raDecToVec(actual.raHours, actual.decDeg, [0, 0, 0]);
  actual.vec.forEach((c, i) => near(c, expectedVec[i], 1e-12, `${label} vec[${i}]:`));
  near(Math.hypot(...actual.vec), 1, 1e-12, `${label} |vec|:`);
};

test('parses HMS + DMS variants including unicode symbols', () => {
  const orionRa = 5 + 35 / 60 + 17.3 / 3600;
  const orionDec = -(5 + 23 / 60 + 28 / 3600);
  assertCoord(parseCoordinates('05h 35m 17.3s -05° 23\' 28"'), orionRa, orionDec, 1e-9, 'Orion ASCII');
  assertCoord(parseCoordinates('05h 35m 17.3s \u221205° 23\u2032 28\u2033'), orionRa, orionDec, 1e-9, 'Orion unicode');
  assertCoord(parseCoordinates('05h 35m 17.3s, -05° 23\' 28"'), orionRa, orionDec, 1e-9, 'Orion comma');
  assertCoord(parseCoordinates('5H35M17S +5D23M28S'), 5 + 35 / 60 + 17 / 3600, 5 + 23 / 60 + 28 / 3600, 1e-9, 'compact uppercase');
  assertCoord(parseCoordinates('5h35m17s+5d23m28s'), 5 + 35 / 60 + 17 / 3600, 5 + 23 / 60 + 28 / 3600, 1e-9, 'no separator');
  assertCoord(parseCoordinates('00h 42m 44s +41° 16\' 09"'), 42 / 60 + 44 / 3600, 41 + 16 / 60 + 9 / 3600, 1e-9, 'M31');
  assertCoord(parseCoordinates('05h 35m -05° 23\''), 5 + 35 / 60, -(5 + 23 / 60), 1e-9, 'HM + DM');
  assertCoord(parseCoordinates('05h 35.5m -05° 23.5\''), 5 + 35.5 / 60, -(5 + 23.5 / 60), 1e-9, 'fractional min');
  assertCoord(parseCoordinates('RA: 05h 35m 17.3s, Dec: -05° 23\' 28"'), orionRa, orionDec, 1e-9, 'labeled HMS/DMS');
});

test('parses colon-separated sexagesimal formats', () => {
  const orionRa = 5 + 35 / 60 + 17.3 / 3600;
  const orionDec = -(5 + 23 / 60 + 28 / 3600);
  assertCoord(parseCoordinates('05:35:17.3 -05:23:28'), orionRa, orionDec, 1e-9, 'colon full');
  assertCoord(parseCoordinates('00:42:44, +41:16:09'), 42 / 60 + 44 / 3600, 41 + 16 / 60 + 9 / 3600, 1e-9, 'colon comma');
  assertCoord(parseCoordinates('05:35 -05:23'), 5 + 35 / 60, -(5 + 23 / 60), 1e-9, 'colon short');
  assertCoord(parseCoordinates('05:35:17.3 41:16:09'), orionRa, 41 + 16 / 60 + 9 / 3600, 1e-9, 'colon unsigned dec');
  assertCoord(parseCoordinates('05:35.5 -05:23.5'), 5 + 35.5 / 60, -(5 + 23.5 / 60), 1e-9, 'colon fractional min');
  assertCoord(parseCoordinates('RA 05:35:17.3 Dec -05:23:28'), orionRa, orionDec, 1e-9, 'colon labeled');
});

test('parses decimal degrees pairs', () => {
  assertCoord(parseCoordinates('83.822 -5.391'), 83.822 / 15, -5.391, 1e-9, 'plain space');
  assertCoord(parseCoordinates('83.822, -5.391'), 83.822 / 15, -5.391, 1e-9, 'plain comma');
  assertCoord(parseCoordinates('10.6847 deg +41.2687 deg'), 10.6847 / 15, 41.2687, 1e-9, 'explicit deg');
  assertCoord(parseCoordinates('10.6847° +41.2687°'), 10.6847 / 15, 41.2687, 1e-9, 'degree symbol');
  assertCoord(parseCoordinates('10.6847d, +41.2687d'), 10.6847 / 15, 41.2687, 1e-9, 'd suffix');
  assertCoord(parseCoordinates('RA 83.822 Dec -5.391'), 83.822 / 15, -5.391, 1e-9, 'RA/Dec labeled');
  assertCoord(parseCoordinates('RA=83.822, Dec=-5.391'), 83.822 / 15, -5.391, 1e-9, 'RA=/Dec= labeled');
  assertCoord(parseCoordinates('  0, 0  '), 0, 0, 1e-12, 'origin');
});

test('parses explicit decimal hours', () => {
  assertCoord(parseCoordinates('5.588h -5.391d'), 5.588, -5.391, 1e-9, 'h and d');
  assertCoord(parseCoordinates('5.588h, +41.2687°'), 5.588, 41.2687, 1e-9, 'h and °');
  assertCoord(parseCoordinates('5.588 h -5.391 deg'), 5.588, -5.391, 1e-9, 'h and deg spaced');
});

test('handles negative zero degrees and celestial poles', () => {
  const negZeroDms = parseCoordinates('00h 00m 00s -00° 30\' 00"');
  assertCoord(negZeroDms, 0, -0.5, 1e-9, 'negative zero DMS');
  const negZeroColon = parseCoordinates('00:00:00 -00:30:00');
  assertCoord(negZeroColon, 0, -0.5, 1e-9, 'negative zero colon');
  const negZeroSec = parseCoordinates('00h 00m 00s -00° 00\' 30"');
  assertCoord(negZeroSec, 0, -30 / 3600, 1e-9, 'negative zero arcsec');
  const exactZero = parseCoordinates('00h 00m 00s -00° 00\' 00"');
  assert.ok(Object.is(exactZero.decDeg, 0));

  const northPole = parseCoordinates('00h 00m 00s +90° 00\' 00"');
  assertCoord(northPole, 0, 90, 1e-12, 'north pole');
  near(northPole.vec[2], 1, 1e-12);
  const southPole = parseCoordinates('180 -90');
  assertCoord(southPole, 12, -90, 1e-12, 'south pole');
  near(southPole.vec[2], -1, 1e-12);
});

test('rejects out-of-range values and invalid sexagesimal parts', () => {
  const invalid = [
    '24h 00m 00s +10° 00\' 00"',
    '25h 00m 00s +10° 00\' 00"',
    '24:00:00 +10:00:00',
    '360 0',
    '361.5 -10',
    '-1 0',
    '-05h 00m 00s +10° 00\' 00"',
    '-05:00:00 +10:00:00',
    '05h 35m 17s +95° 00\' 00"',
    '05h 35m 17s -95° 00\' 00"',
    '05h 35m 17s +90° 00\' 01"',
    '05h 35m 17s -90° 00\' 01"',
    '83.822 91',
    '83.822 -90.1',
    '05h 61m 00s +10° 00\' 00"',
    '05h 35m 60s +10° 00\' 00"',
    '05h 35m 17s +10° 61\' 00"',
    '05h 35m 17s +10° 20\' 60"',
    '05:60 -05:23',
    '05:35:60 -05:23:28',
    '05:35 -05:60',
    '05:35:17 -05:23:60',
    '05:35.5:10 -05:23:28',
    '05:35:10 -05:23.5:10',
  ];
  for (const s of invalid) {
    assert.equal(parseCoordinates(s), null, `expected null for "${s}"`);
  }
});

test('rejects non-coordinate inputs', () => {
  const nonCoords = [
    null,
    undefined,
    '',
    '   ',
    42,
    'Orion',
    'Sirius',
    'M31',
    'M 31',
    'HIP 123',
    'HIP 32349',
    'NGC 224',
    '12345',
    '42',
    '3.14159',
    '12:30',
    '12:30:45',
    '2026-12-29',
    '10 20 30',
    '10-20',
    '12 Dec 25',
    'Dec 25 2026',
    '5h 35',
    '5h 35m 17',
    '10.5 deg -5.2',
  ];
  for (const s of nonCoords) {
    assert.equal(parseCoordinates(s), null, `expected null for ${JSON.stringify(s)}`);
  }
});

test('formats RA, Dec, and compact coordinate labels with proper rounding and signs', () => {
  const orionRa = 5 + 35 / 60 + 17.3 / 3600;
  const orionDec = -(5 + 23 / 60 + 28 / 3600);
  assert.equal(formatRaHms(orionRa), '05h 35m 17.3s');
  assert.equal(formatRaHms(6 + 44 / 60 + 59.96 / 3600), '06h 45m 00.0s');
  assert.equal(formatRaHms(23.9999999), '00h 00m 00.0s');

  assert.equal(formatDecDms(orionDec), '-05° 23\' 28"');
  assert.equal(formatDecDms(-0.5), '-00° 30\' 00"');
  assert.equal(formatDecDms(0.5), '+00° 30\' 00"');
  assert.equal(formatDecDms(-0.00001), '+00° 00\' 00"');
  assert.equal(formatDecDms(90), '+90° 00\' 00"');
  assert.equal(formatDecDms(-90), '-90° 00\' 00"');

  assert.equal(formatCoordLabel(orionRa, orionDec), '05h 35m -05° 23\'');
  assert.equal(formatCoordLabel(0, -0.5), '00h 00m -00° 30\'');
  assert.equal(formatCoordLabel(23.9999, 0), '00h 00m +00° 00\'');
  assert.equal(formatCoordLabel(5 + 35 / 60 + 40 / 3600, -(5 + 23 / 60 + 40 / 3600)), '05h 36m -05° 24\'');
  assert.equal(formatCoordLabel(0, -0.001), '00h 00m +00° 00\'');
});
