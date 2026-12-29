import test from 'node:test';
import assert from 'node:assert/strict';
import { starAppearance, starProfile } from '../../src/js/render/star-appearance.js';

function flux(mag, fovLimit = 6.5) {
  const { peak, radiusPx } = starAppearance(mag, fovLimit, 1);
  const n = 4000;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const r = ((i + 0.5) / n) * radiusPx;
    sum += starProfile(r, peak, radiusPx) * 2 * Math.PI * r * (radiusPx / n);
  }
  return sum;
}

test('total flux falls with magnitude', () => {
  for (let m = -1.5; m < 8.5; m += 0.1) assert.ok(flux(m + 0.1) < flux(m), `at mag ${m}`);
  for (let m = -1.5; m <= 7.5; m++) assert.ok(flux(m + 1) < flux(m) / 1.5, `whole step at ${m}`);
});

test('peaks follow true flux and zoom gain', () => {
  const lift = (m) => 1 + Math.exp(-(((m - 3) / 1.8) ** 2));
  for (const m of [-1, 1, 3, 6]) {
    const want = 0.048 * 10 ** (-0.4 * (m - 6)) * lift(m);
    assert.ok(Math.abs(starAppearance(m, 6.5, 1).peak / want - 1) < 1e-12);
  }
  assert.ok(Math.abs(starAppearance(6, 9, 1).peak / starAppearance(6, 6.5, 1).peak - 10) < 1e-9);
});

test('CSS radius ignores pixel ratio; point size does not', () => {
  const a = starAppearance(0, 6.5, 1);
  const b = starAppearance(0, 6.5, 2);
  assert.equal(a.radiusPx, b.radiusPx);
  assert.equal(b.pointSize, 2 * a.pointSize);
  assert.ok(starAppearance(6, 6.5, 1).radiusPx === 2.5);
  assert.ok(starAppearance(-1.44, 8.5, 1).radiusPx <= 24);
});

test('only stars brighter than mag 1 get spikes', () => {
  assert.equal(starAppearance(1, 6.5, 1).spike, 0);
  assert.equal(starAppearance(3, 6.5, 1).spike, 0);
  assert.ok(starAppearance(0, 6.5, 1).spike > 0);
});
