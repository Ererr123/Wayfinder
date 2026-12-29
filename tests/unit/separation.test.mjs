import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSeparation, positionAngleDeg, separationDeg } from '../../src/js/astro/separation.js';

const DEG = Math.PI / 180;
const v = (ra, dec) => [Math.cos(dec * DEG) * Math.cos(ra * DEG), Math.cos(dec * DEG) * Math.sin(ra * DEG), Math.sin(dec * DEG)];
const near = (got, want, tolerance = 1e-9) => assert.ok(Math.abs(got - want) <= tolerance, `${got} != ${want}`);

test('separation is stable for tiny and near-opposite angles', () => {
  for (const d of [1e-9, 1e-6, 1, 90, 179.999999, 180 - 1e-9]) {
    near(separationDeg(v(30, 0), v(30 + d, 0)), d, 1e-12);
    near(separationDeg(v(200, -d / 2), v(200, d / 2)), d, 1e-12);
  }
  near(separationDeg(v(10, 40), v(10, 40)), 0);
  near(separationDeg(v(10, 40), v(190, -40)), 180);
});

test('position angle runs from north through east', () => {
  near(positionAngleDeg(v(50, 0), v(50, 1)), 0);
  near(positionAngleDeg(v(50, 0), v(51, 0)), 90);
  near(positionAngleDeg(v(50, 0), v(50, -1)), 180);
  near(positionAngleDeg(v(50, 0), v(49, 0)), 270);
  assert.ok(positionAngleDeg(v(359.9, 60), v(0.1, 60)) < 90);
  assert.equal(positionAngleDeg(v(0, 90), v(0, 0)), null);
  assert.equal(positionAngleDeg(v(5, 5), v(5, 5)), null);
  assert.equal(positionAngleDeg(v(5, 5), v(185, -5)), null);
});

test('formatting', () => {
  assert.equal(formatSeparation(18.6), "18° 36'");
  assert.equal(formatSeparation(36.2 / 60), "36.2'");
  assert.equal(formatSeparation(1), "1° 00'");
  assert.equal(formatSeparation(59.97 / 60), "1° 00'");
  assert.equal(formatSeparation(0), "0.0'");
  assert.equal(formatSeparation(2.9999), "3° 00'");
});
