import { test } from 'node:test';
import assert from 'node:assert/strict';
import { K_RGB, airmass, extinctionMag } from '../../src/js/astro/extinction.js';

const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected}, got ${actual}`);

test('K_RGB matches V = 0.20 mag per airmass', () => {
  assert.deepEqual(K_RGB, [0.13, 0.20, 0.30]);
});

test('Kasten-Young airmass at 90, 30, and 0 degrees', () => {
  near(airmass(90), 1.000, 0.002, 'alt 90');
  near(airmass(30), 1.994, 0.01, 'alt 30');
  near(airmass(0), 37.9, 1, 'alt 0');
});

test('airmass clamps negative altitude to the horizon', () => {
  assert.equal(airmass(-10), airmass(0));
});

test('extinctionMag is relative to the zenith and increases toward the horizon', () => {
  near(extinctionMag(90), 0, 0.001, 'zenith');
  near(extinctionMag(30), 0.20 * (airmass(30) - 1), 1e-12, 'alt 30');
  assert.ok(extinctionMag(0) > extinctionMag(10));
  assert.ok(extinctionMag(10) > extinctionMag(30));
  assert.ok(extinctionMag(30) > extinctionMag(90));
});
