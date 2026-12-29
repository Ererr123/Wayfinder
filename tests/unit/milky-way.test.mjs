import test from 'node:test';
import assert from 'node:assert/strict';
import { milkyWayStrength } from '../../src/js/render/milky-way.js';

test('the Milky Way follows light pollution, twilight and moonlight', () => {
  assert.equal(milkyWayStrength(0.72, -40, true), 0.72);
  assert.equal(milkyWayStrength(0.72, -18, true), 0.72);
  assert.ok(milkyWayStrength(0.72, -14, true) > 0 && milkyWayStrength(0.72, -14, true) < 0.72);
  assert.equal(milkyWayStrength(0.72, -10, true), 0);
  assert.equal(milkyWayStrength(1, -40, true, 0.25), 0.25);
  assert.equal(milkyWayStrength(0, -40, true), 0);
});

test('without air nothing hides it', () => {
  assert.equal(milkyWayStrength(0, 30, false), 1);
});
