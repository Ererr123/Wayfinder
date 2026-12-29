import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDec, formatDistance, formatInstant, formatRa, formatRow } from '../../src/js/ui/format.js';

test('sexagesimal values round before splitting', () => {
  assert.equal(formatRa(6 + 44 / 60 + 59.96 / 3600), '06h 45m 00.0s');
  assert.equal(formatRa(23.9999999), '00h 00m 00.0s');
  assert.equal(formatDec(-(16 + 42 / 60 + 58 / 3600)), '-16° 42\' 58"');
  assert.equal(formatDec(10 - 0.2 / 3600), '+10° 00\' 00"');
  assert.equal(formatDec(-0.00001), '+00° 00\' 00"');
});

test('distance keeps three figures from 100 ly up', () => {
  assert.equal(formatDistance(2.6371), '8.60 ly (2.64 pc)');
  assert.equal(formatDistance(152.6718), '498 ly (153 pc)');
});

test('rows: missing values, notes and unknown types', () => {
  const none = () => null;
  assert.equal(formatRow({ type: 'kelvin', value: 5761, note: 'derived from B-V' }, none), '5,760 K, derived from B-V');
  assert.equal(formatRow({ type: 'parsecs', value: null, note: 'unknown' }, none), 'unknown');
  assert.equal(formatRow({ type: 'number', value: null, note: null }, none), null);
  assert.equal(formatRow({ type: 'instant', value: 5 }, (ms) => `t${ms}`), 't5');
  const warned = [];
  assert.equal(formatRow({ type: 'furlongs', value: 1 }, none, (m) => warned.push(m)), null);
  assert.equal(warned.length, 1);
});

test('an instant shows the date, then the year, only when they differ from the clock', () => {
  const today = { year: 2026, month: 12, day: 31, hour: 23, min: 0 };
  const at = (year, month, day) => formatInstant({ year, month, day, hour: 6, min: 5 }, today);
  assert.equal(at(2026, 12, 31), '06:05');
  assert.equal(at(2026, 12, 30), '06:05, 30 Dec');
  assert.equal(at(2027, 1, 1), '06:05, 1 Jan 2027');
  assert.equal(at(2027, 12, 31), '06:05, 31 Dec 2027');
});
