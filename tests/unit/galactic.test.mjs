import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Astronomy from 'astronomy-engine';
import { DEG, mulMat3, raDecToVec } from '../../src/js/astro/frames.js';
import { EQJ_TO_GAL, galToRaDec, raDecToGal } from '../../src/js/astro/galactic.js';

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected}, got ${actual}`);

function angularSepDeg(ra1, dec1, ra2, dec2) {
  const a = raDecToVec(ra1, dec1, [0, 0, 0]);
  const b = raDecToVec(ra2, dec2, [0, 0, 0]);
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  return Math.acos(dot) / DEG;
}

test('EQJ_TO_GAL is orthonormal with determinant +1', () => {
  const m = EQJ_TO_GAL;
  const t = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
  const p = mulMat3(m, t, new Float64Array(9));
  p.forEach((v, i) => near(v, i % 4 === 0 ? 1 : 0, 1e-8, `M M^T [${i}]`));
  const det = m[0] * (m[4] * m[8] - m[5] * m[7])
    - m[1] * (m[3] * m[8] - m[5] * m[6])
    + m[2] * (m[3] * m[7] - m[4] * m[6]);
  near(det, 1, 1e-8, 'det');
});

test('AC 13: galactic centre and north galactic pole positions', () => {
  const gc = galToRaDec(0, 0, [0, 0]);
  near(angularSepDeg(gc[0], gc[1], 17.761, -28.94), 0, 0.05, 'galactic centre');

  const ngp = galToRaDec(0, 90, [0, 0]);
  near(angularSepDeg(ngp[0], ngp[1], 12.857, 27.13), 0, 0.05, 'north galactic pole');
});

test('galToRaDec and raDecToGal round-trip', () => {
  const cases = [
    [0, 0],
    [71, 3],
    [180, -15],
    [280.5, -32.9],
    [353.2, 16.8],
  ];
  for (const [l, b] of cases) {
    const eq = galToRaDec(l, b, [0, 0]);
    const gal = raDecToGal(eq[0], eq[1], [0, 0]);
    near(((gal[0] - l + 540) % 360) - 180, 0, 1e-7, `l round-trip ${l}`);
    near(gal[1], b, 1e-7, `b round-trip ${b}`);
  }
});

// The library's matrix differs from the Hipparcos one by a few arcseconds, so this compares
// directions, to 0.01 deg (measured gap 0.0024; AC 13 allows 0.05).
test('EQJ_TO_GAL agrees with astronomy-engine Rotation_EQJ_GAL', () => {
  const rot = Astronomy.Rotation_EQJ_GAL();
  const time = Astronomy.MakeTime(0);
  // Rotated basis vectors are the matrix columns, whatever the library's index order.
  for (let col = 0; col < 3; col++) {
    const basis = new Astronomy.Vector(+(col === 0), +(col === 1), +(col === 2), time);
    const image = Astronomy.RotateVector(rot, basis);
    const ours = [EQJ_TO_GAL[col], EQJ_TO_GAL[3 + col], EQJ_TO_GAL[6 + col]];
    const chord = Math.hypot(ours[0] - image.x, ours[1] - image.y, ours[2] - image.z);
    assert.ok(chord / DEG < 0.01, `column ${col}: ${chord / DEG} deg`);
  }
});
