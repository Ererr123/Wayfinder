import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMeteorField, hourlyRate, isActive, nextLongitude, profileOf, radiantAt, shownZhr,
  sunLongitudeAt, STREAK_STRIDE,
} from '../../src/js/astro/meteors.js';
import { SHOWERS } from '../../src/js/data/showers.js';
import { createShowerSource } from '../../src/js/objects/shower-source.js';

const by = Object.fromEntries(SHOWERS.map((s) => [s.code, s]));
const HOUR = 3600000;
// Maximum times printed in the shower sections of the 2027 calendar (UT).
const PEAKS = {
  QUA: Date.UTC(2027, 0, 4, 3, 25), LYR: Date.UTC(2027, 3, 23, 1, 40), PER: Date.UTC(2027, 7, 13, 8),
  DRA: Date.UTC(2027, 9, 9, 7), LEO: Date.UTC(2027, 10, 18, 6), URS: Date.UTC(2027, 11, 23, 4),
};

const offBy = (code, want) => (nextLongitude(by[code].peakLon, Date.UTC(2027, 0, 1)) - want) / HOUR;

test('the next maxima are the calendar\'s, within an hour', () => {
  for (const [code, want] of Object.entries(PEAKS)) {
    assert.ok(Math.abs(offBy(code, want)) <= 1, `${code}: ${offBy(code, want).toFixed(2)} h`);
  }
});

// The calendar contradicts itself here: it prints both May 6, 09h UT and solar longitude 45.5,
// which the Sun reaches 6.3 h later. The app follows the solar longitude.
test('Eta Aquariids peak by solar longitude, 6.3 h after the printed time', () => {
  const off = Math.abs(offBy('ETA', Date.UTC(2027, 4, 6, 9)));
  assert.ok(Math.abs(off - 6.3) < 0.2, `${off} h`);
});

test('activity, drift and the rate model', () => {
  for (const s of SHOWERS) {
    const { before, after, dRa, dDec } = profileOf(s);
    assert.ok(before > 0 && after > 0, s.code);
    assert.ok(Math.abs(dRa) < 1.6 && Math.abs(dDec) < 0.6, `${s.code} drift ${dRa} ${dDec}`);
    assert.equal(shownZhr(s, s.peakLon), s.zhr);
    assert.ok(Math.abs(shownZhr(s, s.peakLon + after - 1e-6) - 1) < 1e-4, s.code);
    assert.equal(shownZhr(s, s.peakLon + after + 0.1), 0);
    assert.ok(isActive(s, s.peakLon - before + 0.01), s.code);
  }
  // The Quadrantids run over the new year.
  assert.ok(isActive(by.QUA, sunLongitudeAt(Date.UTC(2026, 11, 30))));
  assert.deepEqual(radiantAt(by.PER, by.PER.peakLon), [48, 58]);
  assert.equal(hourlyRate(100, 2.5, -5, 6.5), 0);
  assert.equal(hourlyRate(100, 2.5, 90, 6.5), 100);
  assert.ok(Math.abs(hourlyRate(100, 2.5, 30, 5.5) - 20) < 1e-9);
});

const rate = { radiant: [0, Math.SQRT1_2, -Math.SQRT1_2], perHour: 120, speedKmS: 59, r: 2.2, limit: 6 };

test('the seeded field keeps its rate and streaks fly away from the radiant', () => {
  const field = createMeteorField({ seed: 5 });
  const out = new Float32Array(12 * STREAK_STRIDE);
  const hours = 200;
  for (let i = 0; i < hours * 3600; i++) field.step(1000, [rate], out);
  assert.ok(Math.abs(field.spawned / hours - 120) < 24, `${field.spawned / hours} per hour`);

  const near = createMeteorField({ seed: 9 });
  let seen = 0;
  for (let i = 0; i < 4000; i++) {
    const n = near.step(50, [{ ...rate, perHour: 20000 }], out);
    for (let k = 0; k < n; k++) {
      const [hx, hy, hz, tx, ty, tz, mag, life] = out.subarray(k * STREAK_STRIDE, (k + 1) * STREAK_STRIDE);
      assert.ok(mag <= rate.limit && life >= 0 && life <= 1);
      if (Math.hypot(hx - tx, hy - ty, hz - tz) < 0.01) continue;
      // Head, tail and radiant lie on one great circle, with the head further from the radiant.
      const R = rate.radiant;
      const normal = [ty * hz - tz * hy, tz * hx - tx * hz, tx * hy - ty * hx];
      const off = Math.asin(Math.abs(normal[0] * R[0] + normal[1] * R[1] + normal[2] * R[2]) / Math.hypot(...normal));
      assert.ok(off < Math.PI / 180, `${(off * 180) / Math.PI} deg`);
      assert.ok(hx * R[0] + hy * R[1] + hz * R[2] < tx * R[0] + ty * R[1] + tz * R[2] + 1e-6);
      seen++;
    }
  }
  assert.ok(seen > 1000, `${seen}`);
  const again = createMeteorField({ seed: 9 }), first = createMeteorField({ seed: 9 });
  const a = new Float32Array(out.length), b = new Float32Array(out.length);
  for (let i = 0; i < 100; i++) {
    again.step(50, [rate], a);
    first.step(50, [rate], b);
  }
  assert.deepEqual(a, b);
});

test('the source: position only while active, rows and rates', () => {
  const source = createShowerSource();
  assert.equal(source.search('perseids')[0].id, 'PER');
  assert.equal(source.search('gem')[0].id, 'GEM');
  const env = {
    utcMs: Date.UTC(2027, 7, 13, 9), latDeg: 40, lonDeg: -105, bortle: 3,
    sky: { eqjToWorld: [1, 0, 0, 0, 0, 1, 0, -1, 0], sunAltDeg: -30 },
  };
  assert.equal(source.position('PER', [0, 0, 0]), null);
  source.update(env.utcMs);
  assert.ok(source.position('PER', [0, 0, 0]));
  assert.equal(source.position('GEM', [0, 0, 0]), null);
  const rows = Object.fromEntries(source.rows('PER', env).map((r) => [r.label, r]));
  assert.equal(rows.Activity.value, 'Active');
  // The calendar prints "110+".
  assert.equal(rows['Rate at best'].value, 'at least 110 per hour');
  assert.ok(parseInt(rows['Expected now'].value, 10) > 20);
  assert.equal(source.notice('PER', env), 'Meteors shown are simulated.');
  assert.equal(source.notice('GEM', env), null);
  assert.equal(source.rates(env).length, 1);
});
