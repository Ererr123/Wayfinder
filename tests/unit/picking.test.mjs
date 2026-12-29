import test from 'node:test';
import assert from 'node:assert/strict';
import { pick, pickStar } from '../../src/js/render/picking.js';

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

test('pick returns { kind, id } and applies priority and angular radius', () => {
  const stars = { kind: 'star', ...tier([{ pos: [0, 0, -1], mag: 1 }]), radius: null, priority: 0, extinction: true };
  // Body sits 20 px right of centre with a 15 px angular radius, so edge distance is 5 px.
  const body = {
    kind: 'body',
    ids: ['saturn'],
    offset: 0,
    count: 1,
    pos: Float32Array.from([0.2, 0, -1]),
    mag: Float32Array.from([0.5]),
    radius: Float32Array.from([Math.atan(0.15)]),
    priority: -6,
    extinction: true,
  };
  assert.deepEqual(pick({ ...base, sets: [stars, body] }), { kind: 'body', id: 'saturn' });
  // Out of reach of both disc edge and pointer radius.
  assert.deepEqual(pick({ ...base, sets: [stars, body], x: 60 }), null);
  // Star wins when body priority is positive.
  assert.deepEqual(pick({ ...base, sets: [stars, { ...body, priority: 10 }] }), { kind: 'star', id: 0 });
});

test('pick uses mag 6 when omitted and respects per-set extinction false', () => {
  const sets = [{
    kind: 'marker',
    ids: ['m1'],
    offset: 0,
    count: 1,
    pos: Float32Array.from(north(5)),
    mag: Float32Array.from([NaN]),
    radius: null,
    priority: 0,
    extinction: false,
  }];
  assert.deepEqual(pick({ ...base, sets, limit: 6.5, extinction: true, y: screenY(5) }), { kind: 'marker', id: 'm1' });
  assert.equal(pick({ ...base, sets, limit: 5.0, extinction: false, y: screenY(5) }), null);
});

test('pick caps per-object hit radius at 24 px so M31 does not steal taps on M32', () => {
  // At 100 px per unit (height=200, fy=1), M31 sits at centre with a 42 px angular radius (capped to 24 px).
  // M32 sits 29 px east (inside M31's drawn ellipse, outside the 24 px cap).
  const dso = {
    kind: 'dso',
    ids: ['M31', 'M32'],
    offset: 0,
    count: 2,
    pos: Float32Array.from([0, 0, -1, 0.29, 0, -1]),
    mag: Float32Array.from([4, 8.1]),
    radius: Float32Array.from([Math.atan(0.42), Math.atan(0.04)]),
    priority: 6,
    extinction: false,
  };
  // Tap squarely on M32 (x = 129, y = 100): M31's edge is 29 - 24 = 5 px, so M32 wins.
  assert.deepEqual(pick({ ...base, fovLimit: 8.5, sets: [dso], x: 129, y: 100 }), { kind: 'dso', id: 'M32' });
  // Tap squarely on M31's core (x = 100, y = 100): M31 wins.
  assert.deepEqual(pick({ ...base, fovLimit: 8.5, sets: [dso], x: 100, y: 100 }), { kind: 'dso', id: 'M31' });
  // Beyond M31's 24 px capped radius + 14 px pointer radius (38 px west), M31 is no longer picked.
  assert.equal(pick({ ...base, fovLimit: 8.5, sets: [dso], x: 60, y: 100 }), null);
});
