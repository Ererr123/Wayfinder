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

const base = {
  eqjToClip: clip, up: [0, 1, 0], width: 200, height: 200,
  x: 100, y: 100, radiusPx: 14, magLimit: Infinity,
};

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
  assert.equal(pickStar({ ...base, tiers, magLimit: 6 }), -1);
});

test('skips stars hidden behind the horizon silhouette, by azimuth', () => {
  // World is East-Up-South with an identity rotation; the camera looks north (-Z).
  const rows = { east: [1, 0, 0], up: [0, 1, 0], south: [0, 0, 1] };
  const tiers = [tier([{ pos: [0, Math.sin(Math.PI / 90), -Math.cos(Math.PI / 90)], mag: 1 }])]; // alt 2
  const y = 100 - Math.tan(Math.PI / 90) * 100;
  const profile = (north) => Float32Array.from([north, 0.2, 0.2, 0.2]); // samples at N, E, S, W
  assert.equal(pickStar({ ...base, ...rows, tiers, y, horizon: profile(1) }), 0);
  assert.equal(pickStar({ ...base, ...rows, tiers, y, horizon: profile(3) }), -1);
});
