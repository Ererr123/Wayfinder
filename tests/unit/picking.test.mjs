import test from 'node:test';
import assert from 'node:assert/strict';
import { pickStar } from '../../src/js/render/picking.js';

// Column-major perspective looking down -Z with a 90 deg square field: ndc = (x, y) / -z.
const clip = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, 0, 0];

function tier(stars, offset = 0) {
  return {
    offset,
    count: stars.length,
    pos: Float32Array.from(stars.flatMap((s) => s.pos)),
    mag: Float32Array.from(stars, (s) => s.mag),
  };
}

// Identity rotation: world is East-Up-South, so the camera looks north (-Z).
const base = {
  eqjToClip: clip, eqjToWorld: [1, 0, 0, 0, 1, 0, 0, 0, 1], limit: Infinity, extinction: false,
  profile: null, width: 200, height: 200, x: 100, y: 100, radiusPx: 14,
};
// A star due north at the given altitude, and where it falls on screen.
const north = (altDeg) => [0, Math.sin((altDeg * Math.PI) / 180), -Math.cos((altDeg * Math.PI) / 180)];
const screenY = (altDeg) => 100 - Math.tan((altDeg * Math.PI) / 180) * 100;

test('returns the global index of the star under the pointer', () => {
  const tiers = [tier([{ pos: [0.5, 0, -1], mag: 1 }]), tier([{ pos: [0, 0, -1], mag: 3 }], 1)];
  assert.equal(pickStar({ ...base, tiers }), 1);
});

test('a bright star wins over a slightly closer faint one', () => {
  const tiers = [tier([{ pos: [0, 0, -1], mag: 6 }, { pos: [0.03, 0, -1], mag: 0 }])];
  assert.equal(pickStar({ ...base, tiers }), 1);
});

test('ignores stars below the horizon, behind the camera, too far or too faint', () => {
  const tiers = [tier([
    { pos: [0, -0.01, -1], mag: 0 },
    { pos: [0, 0, 1], mag: 0 },
    { pos: [0.5, 0, -1], mag: 0 },
    { pos: [0, 0, -1], mag: 7 },
  ])];
  assert.equal(pickStar({ ...base, tiers, limit: 6 }), -1);
});

test('skips stars hidden behind the horizon silhouette, by azimuth', () => {
  const tiers = [tier([{ pos: north(2), mag: 1 }])];
  const profile = (n) => Float32Array.from([n, 0.2, 0.2, 0.2]); // samples at N, E, S, W
  const at = { ...base, tiers, y: screenY(2) };
  assert.equal(pickStar({ ...at, profile: profile(1) }), 0);
  assert.equal(pickStar({ ...at, profile: profile(3) }), -1);
  assert.equal(pickStar(at), 0); // landscape off
});

test('extinction near the horizon takes a faint star out of reach', () => {
  // At alt 5 extinction is about 1.8 mag.
  const at = { ...base, tiers: [tier([{ pos: north(5), mag: 5.5 }])], limit: 6.5, y: screenY(5) };
  assert.equal(pickStar(at), 0);
  assert.equal(pickStar({ ...at, extinction: true }), -1);
});
