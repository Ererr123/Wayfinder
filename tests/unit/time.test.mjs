import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lmtFields, lmtToUtcMs, daysInMonth, stepLmtField, minuteCarryDelta, clampUtcMs,
  formatLmtTime, julianDate, yearsSinceJ2000,
} from '../../src/js/astro/time.js';
import { pcToLy } from '../../src/js/astro/units.js';

const LON = -122.4194;
const at = (y, mo, d, h = 12, mi = 0) => lmtToUtcMs(y, mo, d, h, mi, LON);
const date = (ms) => {
  const f = lmtFields(ms, LON);
  return [f.year, f.month, f.day];
};

test('LMT offset at -122.4194 is -490 minutes', () => {
  const utc = Date.parse('2026-12-16T07:00:00Z');
  assert.deepEqual(lmtFields(utc, LON), { year: 2026, month: 12, day: 15, hour: 22, min: 50, sec: 0 });
  assert.equal(lmtToUtcMs(2026, 12, 15, 22, 50, LON), utc);
});

test('years below 100 are not remapped to the 1900s', () => {
  assert.deepEqual(date(at(44, 3, 15)), [44, 3, 15]);
  const lengths = Array.from({ length: 12 }, (_, i) => daysInMonth(44, i + 1));
  assert.deepEqual(lengths, [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
  assert.equal(daysInMonth(100, 2), 28);
});

test('month and year steps clamp the day', () => {
  assert.deepEqual(date(stepLmtField(at(2026, 5, 31), LON, 'month', 1)), [2026, 6, 30]);
  assert.deepEqual(date(stepLmtField(at(2028, 2, 29), LON, 'year', 1)), [2029, 2, 28]);
  assert.deepEqual(date(stepLmtField(at(2026, 1, 31), LON, 'month', -1)), [2025, 12, 31]);
  assert.deepEqual(date(stepLmtField(at(2026, 12, 31), LON, 'day', 1)), [2027, 1, 1]);
});

test('steps keep the time of day including seconds', () => {
  const start = at(2026, 5, 10, 23, 41) + 17000;
  const f = lmtFields(stepLmtField(start, LON, 'month', 1), LON);
  assert.deepEqual([f.hour, f.min, f.sec], [23, 41, 17]);
});

test('minute carry rolls the date over midnight', () => {
  assert.equal(minuteCarryDelta('23:59', '00:00'), 1);
  assert.equal(minuteCarryDelta('00:00', '23:59'), -1);
  assert.equal(minuteCarryDelta('10:00', '10:59'), -1);
  assert.equal(minuteCarryDelta('10:59', '10:00'), 1);
  assert.equal(minuteCarryDelta('10:00', '14:30'), 270);
  assert.equal(minuteCarryDelta('10:00', ''), 0);
  const next = at(2026, 12, 31, 23, 59) + minuteCarryDelta('23:59', '00:00') * 60000;
  assert.deepEqual(date(next), [2027, 1, 1]);
});

test('clampUtcMs keeps the LMT year within 1..3000', () => {
  for (const lon of [LON, 0, 180]) {
    assert.equal(lmtFields(clampUtcMs(-1e15, lon), lon).year, 1);
    assert.equal(lmtFields(clampUtcMs(1e15, lon), lon).year, 3000);
  }
  assert.equal(clampUtcMs(1234), 1234);
  assert.equal(lmtFields(stepLmtField(at(3000, 6, 1), LON, 'year', 1), LON).year, 3000);
});

test('longitude 180 and -180 differ by one calendar day', () => {
  const utc = Date.parse('2026-06-10T06:00:00Z');
  assert.equal(lmtFields(utc, 180).day - lmtFields(utc, -180).day, 1);
});

test('formatting, Julian date and units', () => {
  assert.equal(formatLmtTime({ hour: 0, min: 5, sec: 9 }), '12:05:09 AM');
  assert.equal(formatLmtTime({ hour: 13, min: 0, sec: 0 }), '1:00:00 PM');
  assert.equal(julianDate(Date.parse('2000-01-01T12:00:00Z')), 2451545);
  assert.equal(yearsSinceJ2000(Date.parse('2000-01-01T12:00:00Z')), 0);
  assert.equal(pcToLy(null), null);
  assert.equal(pcToLy(2.6371).toFixed(1), '8.6');
});
