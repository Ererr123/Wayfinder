import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bvToKelvin,
  kelvinToLinearRgb,
  spectralToBv,
  starRgb,
} from '../../src/js/astro/star-color.js';

describe('bvToKelvin', () => {
  it('matches reference solar, cool and hot temperatures', () => {
    const sun = bvToKelvin(0.656);
    assert.ok(Math.abs(sun - 5750) <= 100, `expected 5750 +/- 100 K, got ${sun}`);

    const betelgeuse = bvToKelvin(1.50);
    assert.ok(betelgeuse < 4000, `expected < 4000 K, got ${betelgeuse}`);

    const vega = bvToKelvin(-0.001);
    assert.ok(
      vega >= 9500 && vega <= 10500,
      `expected 9500..10500 K, got ${vega}`,
    );
  });

  it('clamps B-V at [-0.4, 2.0]', () => {
    assert.equal(bvToKelvin(-10), bvToKelvin(-0.4));
    assert.equal(bvToKelvin(10), bvToKelvin(2.0));
  });
});

describe('kelvinToLinearRgb', () => {
  it('keeps channels in [0, 1] and peaks at 1 across the valid range', () => {
    const out = [0, 0, 0];
    for (let k = 1667; k <= 25000; k += 250) {
      const rgb = kelvinToLinearRgb(k, out);
      assert.equal(rgb, out);
      for (const c of rgb) {
        assert.ok(Number.isFinite(c) && c >= 0 && c <= 1, `bad channel ${c} at ${k} K`);
      }
      assert.ok(Math.abs(Math.max(...rgb) - 1) < 1e-12, `peak not 1 at ${k} K`);
    }
  });

  it('red/blue ratio never increases as temperature rises', () => {
    let prevRatio = Infinity;
    for (let k = 2000; k <= 25000; k += 250) {
      const [r, , b] = kelvinToLinearRgb(k);
      const ratio = b === 0 ? Infinity : r / b;
      assert.ok(
        ratio <= prevRatio + 1e-12,
        `ratio increased at ${k} K: ${ratio} > ${prevRatio}`,
      );
      prevRatio = ratio;
    }
  });

  it('clamps temperatures outside [1667, 25000]', () => {
    assert.deepEqual(kelvinToLinearRgb(500), kelvinToLinearRgb(1667));
    assert.deepEqual(kelvinToLinearRgb(50000), kelvinToLinearRgb(25000));
  });
});

describe('spectralToBv', () => {
  it('returns anchor values, interpolates subtypes and defaults digit to 5', () => {
    assert.equal(spectralToBv('O5V'), -0.33);
    assert.equal(spectralToBv('A0'), -0.02);
    assert.equal(spectralToBv('G'), 0.68);
    assert.equal(spectralToBv('M5III'), 1.64);
    assert.ok(Math.abs(spectralToBv('G2V') - 0.62) < 1e-12);
    assert.equal(spectralToBv('sdB'), -0.17);
  });

  it('returns null for unrecognised spectral types', () => {
    assert.equal(spectralToBv(null), null);
    assert.equal(spectralToBv(undefined), null);
    assert.equal(spectralToBv(''), null);
    assert.equal(spectralToBv('DA'), null);
    assert.equal(spectralToBv('C5'), null);
  });
});

describe('starRgb', () => {
  it('falls back from B-V to spectral type to neutral white', () => {
    const m2 = starRgb(null, 'M2Ib');
    const b8 = starRgb(null, 'B8Ia');
    assert.ok(m2[0] / m2[2] > b8[0] / b8[2], 'expected M2Ib redder than B8Ia');

    assert.deepEqual(starRgb(null, null), [1, 1, 1]);
  });

  it('prefers B-V over spectral type, including B-V of 0', () => {
    const out = [0, 0, 0];
    assert.deepEqual(starRgb(0, 'M5', out), kelvinToLinearRgb(bvToKelvin(0)));
  });
});
