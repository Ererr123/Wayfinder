import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTimeModes, validateFields, formatOffset } from '../../src/js/astro/time-modes.js';

const LON = -122.4194;

// Synthetic America/New_York-like zone: EST (-300 min) / EDT (-240 min).
// Spring forward: 2026-03-08T07:00:00Z (02:00 EST -> 03:00 EDT).
// Fall back:      2026-11-01T06:00:00Z (02:00 EDT -> 01:00 EST).
const NY_SPRING = Date.UTC(2026, 2, 8, 7, 0, 0);
const NY_FALL = Date.UTC(2026, 10, 1, 6, 0, 0);
const nyOffset = (ms) => (ms >= NY_SPRING && ms < NY_FALL ? -240 : -300);

// Synthetic Europe/Madrid-like zone: CET (+60 min) / CEST (+120 min).
// Spring forward: 2026-03-29T01:00:00Z (02:00 CET -> 03:00 CEST).
// Fall back:      2026-10-25T01:00:00Z (03:00 CEST -> 02:00 CET).
const ES_SPRING = Date.UTC(2026, 2, 29, 1, 0, 0);
const ES_FALL = Date.UTC(2026, 9, 25, 1, 0, 0);
const esOffset = (ms) => (ms >= ES_SPRING && ms < ES_FALL ? 120 : 60);

const nyModes = createTimeModes({ civilOffsetMin: nyOffset, zoneName: 'America/New_York' });
const esModes = createTimeModes({ civilOffsetMin: esOffset, zoneName: 'Europe/Madrid' });

test('LMT offset at -122.4194 is -490 min and formats as UTC-8:10', () => {
  const utc = Date.UTC(2026, 5, 15, 12, 0, 0);
  const off = nyModes.offsetMinutes('lmt', utc, LON);
  assert.equal(off, -490);
  assert.equal(formatOffset(off), 'UTC-8:10');
  assert.equal(formatOffset(0), 'UTC+0:00');
  assert.equal(formatOffset(330), 'UTC+5:30');
});

test('round trip in all three modes for years 1, 44, 1899, 1900, 2026, 3000', () => {
  const years = [1, 44, 1899, 1900, 2026, 3000];
  for (const year of years) {
    const d = new Date(0);
    d.setUTCFullYear(year, 5, 15);
    d.setUTCHours(14, 30, 12, 0);
    const utc = d.getTime();
    for (const mode of ['lmt', 'utc', 'civil']) {
      const f = nyModes.fields(mode, utc, LON);
      assert.equal(nyModes.toUtcMs(mode, f, LON), utc, `year ${year} mode ${mode}`);
    }
  }
});

test('civil falls back to LMT before 1900-01-01 UTC', () => {
  const before = Date.UTC(1899, 11, 31, 23, 59, 59);
  const at = Date.UTC(1900, 0, 1, 0, 0, 0);
  assert.equal(nyModes.offsetMinutes('civil', before, LON), -490);
  assert.equal(nyModes.label('civil', before), 'LMT (no civil time before 1900)');
  assert.deepEqual(nyModes.fields('civil', before, LON), nyModes.fields('lmt', before, LON));
  assert.equal(nyModes.offsetMinutes('civil', at, LON), -300);
  assert.equal(nyModes.label('civil', at), 'America/New_York');
  assert.equal(nyModes.label('lmt', at), 'LMT');
  assert.equal(nyModes.label('utc', at), 'UTC');
});

test('DST gap moves forward and DST overlap takes the first occurrence', () => {
  // America/New_York (negative offset)
  const nyGapMs = nyModes.toUtcMs('civil', { year: 2026, month: 3, day: 8, hour: 2, min: 30 }, -74);
  assert.equal(nyGapMs, Date.UTC(2026, 2, 8, 7, 30, 0));
  assert.deepEqual(nyModes.fields('civil', nyGapMs, -74), { year: 2026, month: 3, day: 8, hour: 3, min: 30, sec: 0 });

  const nyOverlapMs = nyModes.toUtcMs('civil', { year: 2026, month: 11, day: 1, hour: 1, min: 30 }, -74);
  assert.equal(nyOverlapMs, Date.UTC(2026, 10, 1, 5, 30, 0));
  assert.equal(nyModes.offsetMinutes('civil', nyOverlapMs, -74), -240);

  // Europe/Madrid (positive offset)
  const esGapMs = esModes.toUtcMs('civil', { year: 2026, month: 3, day: 29, hour: 2, min: 30 }, -3.7);
  assert.equal(esGapMs, Date.UTC(2026, 2, 29, 1, 30, 0));
  assert.deepEqual(esModes.fields('civil', esGapMs, -3.7), { year: 2026, month: 3, day: 29, hour: 3, min: 30, sec: 0 });

  const esOverlapMs = esModes.toUtcMs('civil', { year: 2026, month: 10, day: 25, hour: 2, min: 30 }, -3.7);
  assert.equal(esOverlapMs, Date.UTC(2026, 9, 25, 0, 30, 0));
  assert.equal(esModes.offsetMinutes('civil', esOverlapMs, -3.7), 120);
});

test('civil step keeps clock time across DST and clamps Feb 29 by year', () => {
  const beforeSpring = nyModes.toUtcMs('civil', { year: 2026, month: 3, day: 7, hour: 9, min: 15, sec: 20 }, -74);
  const afterSpring = nyModes.step('civil', beforeSpring, -74, 'day', 1);
  assert.deepEqual(nyModes.fields('civil', afterSpring, -74), { year: 2026, month: 3, day: 8, hour: 9, min: 15, sec: 20 });
  assert.equal((afterSpring - beforeSpring) / 3600000, 23);

  const leap = nyModes.toUtcMs('civil', { year: 2028, month: 2, day: 29, hour: 12, min: 0 }, -74);
  const nextYear = nyModes.step('civil', leap, -74, 'year', 1);
  assert.deepEqual(nyModes.fields('civil', nextYear, -74), { year: 2029, month: 2, day: 28, hour: 12, min: 0, sec: 0 });
  const prevYear = nyModes.step('civil', leap, -74, 'year', -1);
  assert.deepEqual(nyModes.fields('civil', prevYear, -74), { year: 2027, month: 2, day: 28, hour: 12, min: 0, sec: 0 });
});

test('validateFields flags out-of-range fields without clamping', () => {
  assert.deepEqual(validateFields({ year: 2026, month: 2, day: 28, hour: 23, min: 59 }), []);
  assert.deepEqual(validateFields({ year: 0, month: 13, day: 32, hour: 24, min: -1, sec: 60 }), ['year', 'month', 'day', 'hour', 'min', 'sec']);
  assert.deepEqual(validateFields({ year: 3001, month: 1, day: 1, hour: 0, min: 0 }), ['year']);
  assert.deepEqual(validateFields({ year: 2026, month: 2, day: 29, hour: 12, min: 0 }), ['day']);
  assert.deepEqual(validateFields({ year: 2028, month: 2, day: 29, hour: 12, min: 0 }), []);
});

test('stepping from the repeated hour does not gain an hour', () => {
  const second = Date.UTC(2026, 10, 1, 6, 30, 0, 250); // 01:30 EST, second pass
  for (const field of ['day', 'month', 'year']) {
    const f = nyModes.fields('civil', nyModes.step('civil', second, LON, field, 1), LON);
    assert.deepEqual([f.hour, f.min], [1, 30], field);
  }
});

test('the repeated hour takes the first occurrence at UTC+12 and beyond', () => {
  const end = Date.UTC(2024, 3, 6, 14); // both zones change at this instant
  for (const [dst, std, hour, min, want] of [
    [780, 720, 2, 30, Date.UTC(2024, 3, 6, 13, 30)], // Auckland
    [825, 765, 3, 0, Date.UTC(2024, 3, 6, 13, 15)], // Chatham
  ]) {
    const modes = createTimeModes({ civilOffsetMin: (ms) => (ms < end ? dst : std), zoneName: 'x' });
    assert.equal(modes.toUtcMs('civil', { year: 2024, month: 4, day: 7, hour, min, sec: 0 }, 175), want);
  }
});

test('civil steps stop at the end of the displayed year 3000', () => {
  const fixed = (offset) => createTimeModes({ civilOffsetMin: () => offset, zoneName: 'x' });
  const show = (modes, ms, lon) => {
    const f = modes.fields('civil', ms, lon);
    return [f.year, f.month, f.day, f.hour, f.min, f.sec];
  };
  const cet = fixed(60);
  const stepped = cet.step('civil', Date.UTC(3000, 11, 31, 22, 30), -3.7, 'day', 1);
  assert.deepEqual(show(cet, stepped, -3.7), [3000, 12, 31, 23, 59, 59]);
  const ist = fixed(330);
  const kept = ist.step('civil', Date.UTC(2999, 11, 31, 18, 15), 91.74, 'year', 1);
  assert.deepEqual(show(ist, kept, 91.74), [3000, 12, 31, 23, 45, 0]);
});
