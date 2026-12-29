import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOOM, bloomSizes } from '../../src/js/render/bloom.js';
import { starPeak } from '../../src/js/render/star-appearance.js';

test('five levels from half size, from a quarter on dense screens', () => {
  assert.deepEqual(bloomSizes(1440, 900, 1)[0], [720, 450]);
  assert.deepEqual(bloomSizes(2880, 1800, 2)[0], [720, 450]);
  assert.deepEqual(bloomSizes(1440, 900, 1)[4], [45, 28]);
  assert.deepEqual(bloomSizes(1, 1, 2)[4], [1, 1]);
});

test('only the brightest stars reach the threshold at a wide view', () => {
  assert.ok(starPeak(1, 6.5) > BLOOM.threshold);
  assert.ok(starPeak(2.5, 6.5) < BLOOM.threshold - BLOOM.knee);
});

test('the level weights sum to one', () => {
  assert.ok(Math.abs(BLOOM.weights.reduce((a, b) => a + b) - 1) < 1e-12);
});
