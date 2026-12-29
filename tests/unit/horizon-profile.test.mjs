import assert from 'node:assert/strict';
import test from 'node:test';
import { horizonProfile, sampleHorizon } from '../../src/js/render/horizon-profile.js';

test('deterministic for identical seeds and distinct for different seeds', () => {
  const a = horizonProfile(8192, 1);
  const b = horizonProfile(8192, 1);
  const c = horizonProfile(8192, 2);

  assert.ok(a instanceof Float32Array);
  assert.equal(a.length, 8192);
  assert.deepEqual(a, b);

  let diffCount = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== c[i]) diffCount++;
  }
  assert.ok(diffCount > 100, `expected different seeds to diverge, got ${diffCount} diffs`);
});

test('all heights stay within [0.2, 6.0] deg and mean stays within [1.0, 2.5] deg', () => {
  for (const seed of [1, 2, 7, 42, 999]) {
    const profile = horizonProfile(8192, seed);
    let sum = 0;
    for (let i = 0; i < profile.length; i++) {
      const v = profile[i];
      assert.ok(Number.isFinite(v), `seed ${seed} sample ${i} not finite`);
      assert.ok(v >= 0.2 && v <= 6.0, `seed ${seed} sample ${i} out of bounds: ${v}`);
      sum += v;
    }
    const mean = sum / profile.length;
    assert.ok(mean >= 1.0 && mean <= 2.5, `seed ${seed} mean out of range: ${mean}`);
  }
});

test('adjacent sample steps including wrap stay at or below 1.0 deg', () => {
  for (const seed of [1, 2, 7, 42, 999]) {
    const profile = horizonProfile(8192, seed);
    const n = profile.length;
    let maxStep = 0;
    for (let i = 0; i < n; i++) {
      const step = Math.abs(profile[(i + 1) % n] - profile[i]);
      if (step > maxStep) maxStep = step;
    }
    assert.ok(maxStep <= 1.0, `seed ${seed} max step ${maxStep} exceeds 1.0 deg`);
  }
});

test('sampleHorizon wraps cleanly across negative and multi-turn azimuths', () => {
  const profile = horizonProfile(8192, 1);
  const a = sampleHorizon(profile, -1);
  const b = sampleHorizon(profile, 359);
  const c = sampleHorizon(profile, 719);

  assert.equal(a, b);
  assert.equal(b, c);
  assert.equal(sampleHorizon(profile, 0), profile[0]);
  assert.equal(sampleHorizon(profile, 360), profile[0]);
  assert.equal(sampleHorizon(profile, -360), profile[0]);
});
