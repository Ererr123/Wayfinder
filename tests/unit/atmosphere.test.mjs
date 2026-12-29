import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ATMOSPHERE, singleScatter, skyRadiance, sunTransmittance, buildTwilightCurve,
} from '../../src/js/astro/atmosphere.js';
import { BORTLE, nightColor, nightLuminance } from '../../src/js/astro/night-sky.js';

const curve = buildTwilightCurve();
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const sky = (alt, az, h) => skyRadiance(alt, az, h, curve, [0, 0, 0]);
const STATES = [26, 5, 0, -4, -9, -15];

// S(h) from the design table, written out independently of TWILIGHT_KNOTS.
const S_TABLE = [[-20, 0], [-18, 0.0005], [-15, 0.0025], [-12, 0.007], [-9, 0.0155], [-6, 0.03],
  [-3, 0.055], [0, 0.09], [10, 0.175], [26, 0.245], [60, 0.325]];
function S(h) {
  if (h >= 60) return 0.325;
  if (h <= -20) return 0;
  const i = S_TABLE.findIndex(([x]) => x >= h);
  const [x0, y0] = S_TABLE[i - 1], [x1, y1] = S_TABLE[i];
  return y0 + ((h - x0) / (x1 - x0)) * (y1 - y0);
}

// The final pass of design section 3 (Stephen Hill's ACES fit, then sRGB).
function toDisplay(c) {
  const mul = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  const inMat = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
  const outMat = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
  const fit = mul(inMat, c).map((v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081));
  return mul(outMat, fit).map((v) => {
    const x = Math.max(0, Math.min(1, v));
    return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
  });
}

// Sky as the dome composes it under a class 3 night.
function composed(alt, az, h) {
  const night = nightColor(3, [0, 0, 0]);
  return sky(alt, az, h).map((v, i) => v + nightLuminance(alt, 3) * night[i]);
}

test('the display transform matches the design check values', () => {
  for (const [linear, shown] of [[0.0145, 0.025], [0.03, 0.07], [0.1, 0.23], [1, 0.81]]) {
    assert.ok(Math.abs(toDisplay([linear, linear, linear])[1] - shown) < 0.006, `${linear}`);
  }
});

test('zenith luminance equals S(h) within 1 percent at every whole degree', () => {
  let previous = -1;
  for (let h = -90; h <= 90; h++) {
    const z = lum(sky(90, 0, h));
    assert.ok(Math.abs(z - S(h)) <= 0.01 * S(h) + 1e-12, `h ${h}: ${z} vs ${S(h)}`);
    if (h > -20 && h <= 60) assert.ok(z > previous, `not rising at ${h}`);
    previous = z;
  }
});

test('zenith never darkens as the Sun climbs, including between table steps', () => {
  let previous = 0;
  for (let h = -20; h <= 60; h += 0.1) {
    const z = lum(sky(90, 0, h));
    assert.ok(z >= previous * 0.999, `drop at ${h}: ${previous} to ${z}`);
    previous = z;
  }
});

test('the sunward glow fades steadily at dusk, without stalling or collapsing', () => {
  for (const alt of [1, 2, 5, 10, 20]) {
    let previous = 255 * lum(toDisplay(composed(alt, 0, -6)));
    for (let h = -6.25; h >= -18; h -= 0.25) {
      const level = 255 * lum(toDisplay(composed(alt, 0, h)));
      assert.ok(level <= previous + 0.5, `alt ${alt}, Sun ${h}: brightens ${previous} to ${level}`);
      assert.ok(level >= previous - 9, `alt ${alt}, Sun ${h}: drops ${previous} to ${level}`);
      previous = level;
    }
  }
  // Still fading, not parked, between nautical and astronomical twilight.
  const at = (h) => 255 * lum(toDisplay(composed(2, 0, h)));
  assert.ok(at(-9) - at(-12) > 20 && at(-12) - at(-15) > 20);
});

test('the horizon glow grows steadily through astronomical twilight', () => {
  for (const alt of [0, 1, 5]) {
    let previous = 0;
    for (let h = -20; h <= -12; h += 0.02) {
      const v = lum(sky(alt, 0, h));
      // 1 percent: the glow at alt 0 is nearly flat around -12 and dips by 0.1 percent there.
      assert.ok(v >= previous * 0.99, `alt ${alt}, h ${h}: ${previous} to ${v}`);
      previous = v;
    }
  }
});

// One 8-bit display level: 1/255 divided by the steepest slope of the display transform on grey
// (3.25), so a smaller change can never move a pixel by more than one level.
const ONE_LEVEL = 1 / 255 / 3.25;

test('the zenith changes by at most 3 percent per 0.1 deg of Sun altitude', () => {
  let previous = lum(sky(90, 0, -20));
  for (let i = 1; i <= 400; i++) {
    const h = -20 + i / 10;
    const v = lum(sky(90, 0, h));
    assert.ok(Math.abs(v - previous) <= 0.03 * Math.max(v, previous) + ONE_LEVEL, `h ${h}: ${previous} to ${v}`);
    previous = v;
  }
});

// Low in the sky twilight is legitimately steep, so test for jumps: sampling ten times finer
// must shrink each step roughly in proportion. A discontinuity keeps its full size.
test('the low sky has no jumps as the Sun altitude changes', () => {
  const bad = [];
  for (const alt of [0, 2, 5]) {
    for (const az of [0, 90, 180]) {
      let previous = lum(sky(alt, az, -20));
      for (let i = 0; i < 400; i++) {
        const start = previous;
        let largest = 0;
        for (let j = 1; j <= 10; j++) {
          const v = lum(sky(alt, az, -20 + (i * 10 + j) / 100));
          largest = Math.max(largest, Math.abs(v - previous));
          previous = v;
        }
        const coarse = Math.abs(previous - start);
        if (largest > 0.2 * coarse + ONE_LEVEL) {
          bad.push(`alt ${alt} az ${az} h ${(-20 + i / 10).toFixed(1)}: ${largest.toPrecision(3)} of ${coarse.toPrecision(3)}`);
        }
      }
    }
  }
  assert.equal(bad.length, 0, `${bad.length} jumps, first: ${bad.slice(0, 3).join('; ')}`);
});

test('the Earth shadow opposite a set Sun is never near black', () => {
  for (let h = 0; h >= -8; h -= 0.25) {
    const ratio = lum(sky(2, 180, h)) / lum(sky(90, 0, h));
    assert.ok(ratio >= 0.4, `h ${h}: ${ratio}`);
  }
});

test('gain and fill are finite and never negative', () => {
  for (let h = -90; h <= 90; h += 0.5) {
    for (const v of [curve.gain(h), curve.fill(h)]) assert.ok(Number.isFinite(v) && v >= 0, `${h}: ${v}`);
  }
});

test('radiance is finite, non-negative and symmetric about the Sun', () => {
  for (const h of [90, ...STATES, -40]) {
    for (const alt of [-30, 0, 2, 30, 90]) {
      for (const az of [0, 45, 180]) {
        const c = sky(alt, az, h);
        assert.ok(c.every((v) => Number.isFinite(v) && v >= 0), `${h} ${alt} ${az}: ${c}`);
        sky(alt, -az, h).forEach((v, i) => assert.ok(Math.abs(v - c[i]) <= 1e-9));
      }
    }
  }
  assert.deepEqual(sky(-10, 20, 5), sky(0, 20, 5));
});

test('class 3 night zenith stays dark but not black', () => {
  const shown = lum(toDisplay(composed(90, 0, -30)));
  assert.ok(shown >= 0.005 && shown <= 0.04, `${shown}`);
});

test('the day zenith is blue', () => {
  const [r, g, b] = toDisplay(composed(90, 0, 26));
  assert.ok(b > g && g > r, `${[r, g, b]}`);
});

test('the ground is darker than the low sky towards and away from the Sun', () => {
  const Z = BORTLE[2].zenith;
  for (const h of STATES) {
    const g = Math.max(0.006, 0.25 * Z + 0.12 * S(h));
    const ground = lum(toDisplay([g, g, g]));
    for (const alt of [1, 2, 3, 4, 5, 6]) {
      for (const az of [0, 180]) {
        assert.ok(ground < lum(toDisplay(composed(alt, az, h))), `h ${h}, alt ${alt}, az ${az}`);
      }
    }
  }
});

test('sunsets redden and the low sky is brightest towards the Sun', () => {
  const [r, , b] = sky(2, 0, 0);
  assert.ok(r > b);
  for (const h of STATES) assert.ok(lum(sky(5, 0, h)) >= lum(sky(5, 180, h)), `h ${h}`);
});

test('sunlight reddens and fades as the Sun sets', () => {
  let previous = [1, 1, 1];
  for (const h of [90, 30, 5, 1, 0, -0.5]) {
    const t = sunTransmittance(h, [0, 0, 0]);
    assert.ok(t[0] > t[1] && t[1] > t[2], `order at ${h}: ${t}`);
    t.forEach((v, i) => assert.ok(v >= 0 && v < previous[i]));
    previous = t;
  }
  assert.deepEqual(sunTransmittance(-10, [1, 1, 1]), [0, 0, 0]);
});

test('lookup texels go dark once the Earth shadows the whole ray', () => {
  assert.deepEqual([...singleScatter(90, 0, -20, new Float64Array(4))], [0, 0, 0, 0]);
  const day = singleScatter(90, 0, 26, new Float64Array(4));
  assert.ok(day[2] > day[1] && day[1] > day[0] && day[3] > 0);
  assert.equal(ATMOSPHERE.viewSteps, 32);
});
