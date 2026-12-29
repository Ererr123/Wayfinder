import test from 'node:test';
import assert from 'node:assert/strict';
import { DEEP_TIER_FOV_DEG, magLimit } from '../../src/js/render/mag-limit.js';

test('is flat at the wide and narrow ends', () => {
  for (const fov of [90, 70, 40]) assert.equal(magLimit(fov), 6.5);
  for (const fov of [12, 10]) assert.equal(magLimit(fov), 8.5);
});

test('is linear in ln(fov) and deepens monotonically in between', () => {
  assert.ok(Math.abs(magLimit(Math.sqrt(40 * 12)) - 7.5) < 1e-12);
  for (let fov = 90; fov > 10; fov--) assert.ok(magLimit(fov - 1) >= magLimit(fov));
});

test('the deep tier is requested before the limit needs it', () => {
  assert.ok(magLimit(DEEP_TIER_FOV_DEG) === 6.5);
});
