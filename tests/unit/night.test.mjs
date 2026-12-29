import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Astronomy from 'astronomy-engine';
import { findNight, nightOf } from '../../src/js/astro/night.js';
import { lmtFields, lmtToUtcMs } from '../../src/js/astro/time.js';

const usno = JSON.parse(readFileSync(new URL('../fixtures/usno-twilight.json', import.meta.url), 'utf8'));
const DAY_MS = 86400000;
const MINUTE_MS = 60000;
const EVENTS = ['sunset', 'civilDusk', 'nauticalDusk', 'astronomicalDusk',
  'astronomicalDawn', 'nauticalDawn', 'civilDawn', 'sunrise'];
const evening = (date, latDeg, lonDeg = 0) => {
  const [y, m, d] = date.split('-').map(Number);
  return findNight(nightOf(lmtToUtcMs(y, m, d, 18, 0, lonDeg), latDeg, lonDeg), latDeg, lonDeg);
};

test('sunset, sunrise and twilight agree with the USNO tables to a minute', () => {
  for (const { latDeg, evening: date, events } of usno.nights) {
    const night = evening(date, latDeg);
    for (const name of EVENTS) {
      const got = night[`${name}Ms`];
      const want = events[name] === null ? null : Date.parse(events[name]);
      const where = `${latDeg} ${date} ${name}`;
      if (want === null) assert.equal(got, null, where);
      else {
        assert.notEqual(got, null, where);
        assert.ok(Math.abs(got - want) <= MINUTE_MS, `${where}: ${(got - want) / 1000} s`);
      }
    }
  }
});

test('which night an instant belongs to', () => {
  const at = (day, hour, min, lon, year = 2027) => lmtToUtcMs(year, 3, day, hour, min, lon);
  for (const lon of [-180, 0, 179.9]) {
    for (const year of [1, 2027, 3000]) {
      const startsOn = (utcMs, day) => {
        const w = nightOf(utcMs, 40, lon);
        const f = lmtFields(w.startMs, lon);
        assert.deepEqual([f.day, f.hour, f.min], [day, 12, 0], `lon ${lon} year ${year}`);
        assert.equal(w.endMs - w.startMs, DAY_MS);
      };
      startsOn(at(10, 12, 1, lon, year), 10);
      startsOn(at(10, 23, 59, lon, year), 10);
      startsOn(at(11, 0, 1, lon, year), 10);
      startsOn(at(11, 3, 0, lon, year), 10);
      // After sunrise it is the coming night, and just before noon too.
      startsOn(at(11, 9, 0, lon, year), 11);
      startsOn(at(11, 11, 59, lon, year), 11);
    }
  }
});

test('midnight sun does not skip a day, polar night keeps the night in progress', () => {
  const june = nightOf(lmtToUtcMs(2027, 6, 21, 9, 0, 0), 70, 0);
  assert.equal(lmtFields(june.startMs, 0).day, 20);
  const december = nightOf(lmtToUtcMs(2027, 12, 21, 9, 0, 0), 70, 0);
  assert.equal(lmtFields(december.startMs, 0).day, 20);
});

test('events match forward library searches', () => {
  for (const latDeg of [0, 40, -33, 60]) {
    for (const date of ['2027-02-05', '2027-05-05', '2027-10-05']) {
      const night = evening(date, latDeg, 30);
      const observer = new Astronomy.Observer(latDeg, 30, 0);
      const start = new Date(night.startMs);
      const near = (got, found) => {
        if (got === null) return;
        assert.ok(Math.abs(got - found.date.getTime()) <= MINUTE_MS, `${latDeg} ${date}`);
      };
      near(night.sunsetMs, Astronomy.SearchRiseSet('Sun', observer, -1, start, 1));
      near(night.sunriseMs, Astronomy.SearchRiseSet('Sun', observer, +1, start, 1));
      near(night.astronomicalDuskMs, Astronomy.SearchAltitude('Sun', observer, -1, start, 1, -18));
      near(night.civilDawnMs, Astronomy.SearchAltitude('Sun', observer, +1, start, 1, -6));
    }
  }
});

test('above the polar circle: Sun up in June, down in December', () => {
  const june = evening('2027-06-21', 70);
  assert.equal(june.sun, 'up');
  assert.equal(june.darkest, 'day');
  assert.equal(june.fromMs, null);
  assert.equal(june.toMs, null);
  const december = evening('2027-12-21', 70);
  assert.equal(december.sun, 'down');
  assert.equal(december.darkest, 'dark');
  assert.equal(december.fromMs, december.startMs);
  assert.equal(december.toMs, december.endMs);
});

test('around the edges of polar night, sunsets precede the low point and sunrises follow it', () => {
  let sunsets = 0;
  for (const [month, day] of [[11, 15], [1, 5]]) {
    for (let i = 0; i < 25; i++) {
      const utcMs = lmtToUtcMs(2027, month, day, 18, 0, 0) + i * DAY_MS;
      const night = findNight(nightOf(utcMs, 70, 0), 70, 0);
      if (night.sunsetMs !== null) { assert.ok(night.sunsetMs < night.midMs); sunsets++; }
      if (night.sunriseMs !== null) assert.ok(night.sunriseMs > night.midMs);
      assert.ok(night.fromMs < night.toMs);
    }
  }
  assert.ok(sunsets > 0);
});

test('the coming night is judged at true solar midnight, not at 00:00 LMT', () => {
  // The Sun is at -0.826 at 00:00 and dips to -0.850 at 00:12.
  const night = nightOf(lmtToUtcMs(2027, 1, 21, 6, 0, 0), -69.15, 0);
  assert.equal(lmtFields(night.startMs, 0).day, 21);
});
