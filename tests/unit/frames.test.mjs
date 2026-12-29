import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  raDecToVec, vecToRaDec, azAltToWorld, worldToAzAlt, eqdToWorld, mulMat3, applyMat3,
} from '../../src/js/astro/frames.js';

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected}, got ${actual}`);
const nearAz = (actual, expected, tol, msg) =>
  near(((actual - expected + 540) % 360) - 180, 0, tol, `${msg ?? ''} az ${expected} vs ${actual}:`);

function azAlt(lat, lst, ra, dec) {
  const m = eqdToWorld(lat, lst, new Float64Array(9));
  return worldToAzAlt(applyMat3(m, raDecToVec(ra, dec, [0, 0, 0]), [0, 0, 0]), [0, 0]);
}

test('eqdToWorld is a proper rotation', () => {
  for (const lat of [-90, -35, 0, 40, 90]) {
    for (const lst of [0, 3.3, 11, 19.7]) {
      const m = eqdToWorld(lat, lst, new Float64Array(9));
      const t = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
      const p = mulMat3(m, t, new Float64Array(9));
      p.forEach((v, i) => near(v, i % 4 === 0 ? 1 : 0, 1e-12, `S S^T [${i}]`));
      const det = m[0] * (m[4] * m[8] - m[5] * m[7])
        - m[1] * (m[3] * m[8] - m[5] * m[6])
        + m[2] * (m[3] * m[7] - m[4] * m[6]);
      near(det, 1, 1e-12, 'det');
    }
  }
});

test('equator object rises east, culminates south, sets west at +40', () => {
  const lst = 7;
  const at = (hourAngle) => azAlt(40, lst, lst - hourAngle, 0);
  nearAz(at(-6)[0], 90, 0.1);
  nearAz(at(0)[0], 180, 0.1);
  near(at(0)[1], 50, 1e-9);
  nearAz(at(6)[0], 270, 0.1);
});

test('equator object culminates due north at -35', () => {
  nearAz(azAlt(-35, 7, 7, 0)[0], 0, 0.1);
});

test('Polaris stays within 1 deg of the latitude', () => {
  for (const lst of [0, 6, 12, 18]) near(azAlt(40, lst, 2.52975, 89.264)[1], 40, 1, `LST ${lst}`);
});

test('world directions follow East, Up, South axes', () => {
  const expect = [[0, 0, [0, 0, -1]], [90, 0, [1, 0, 0]], [180, 0, [0, 0, 1]], [270, 0, [-1, 0, 0]], [0, 90, [0, 1, 0]]];
  for (const [az, alt, v] of expect) {
    azAltToWorld(az, alt, [0, 0, 0]).forEach((c, i) => near(c, v[i], 1e-12, `az ${az} alt ${alt}`));
  }
});

test('conversions round-trip', () => {
  const radec = vecToRaDec(raDecToVec(21.5, -47, [0, 0, 0]), [0, 0]);
  near(radec[0], 21.5, 1e-9);
  near(radec[1], -47, 1e-9);
  const h = worldToAzAlt(azAltToWorld(301, -12, [0, 0, 0]), [0, 0]);
  near(h[0], 301, 1e-9);
  near(h[1], -12, 1e-9);
});

test('mulMat3 composes right to left and applyMat3 may alias', () => {
  const a = eqdToWorld(40, 5, new Float64Array(9));
  const b = eqdToWorld(-20, 13, new Float64Array(9));
  const v = [0.48, -0.6, 0.64];
  const expected = applyMat3(a, applyMat3(b, v, [0, 0, 0]), [0, 0, 0]);
  const actual = [...v];
  applyMat3(mulMat3(a, b, new Float64Array(9)), actual, actual);
  actual.forEach((c, i) => near(c, expected[i], 1e-12));
});
