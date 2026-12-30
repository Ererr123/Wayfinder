import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/js/state/store.js';
import { createClock } from '../../src/js/state/clock.js';
import { parseUrlState } from '../../src/js/state/url-state.js';
import { DEFAULT_SETTINGS, sanitizeSettings, updateSettings } from '../../src/js/state/settings.js';

test('store notifies only for listed keys that changed', () => {
  const store = createStore({ lat: 40, lon: -105, selection: null });
  const seen = [];
  const off = store.subscribe(['lat'], (s, changed) => seen.push([s.lat, changed]));
  store.set({ lon: 0 });
  store.set({ lat: 40 });
  assert.equal(seen.length, 0);
  store.set({ lat: 10, lon: 20 });
  assert.deepEqual(seen, [[10, ['lat', 'lon']]]);
  off();
  store.set({ lat: 11 });
  assert.equal(seen.length, 1);
});

test('clock goes live, freezes and changes rate without jumping', () => {
  let now = 1_000_000;
  const store = createStore({ lon: 0, time: { anchorUtcMs: now, anchorRealMs: now, rate: 1 } });
  const clock = createClock(store, () => now);
  assert.equal(clock.isLive(), true);
  now += 5000;
  assert.equal(clock.utcMs(), 1_005_000);

  clock.setUtc(2_000_000);
  now += 5000;
  assert.equal(clock.utcMs(), 2_000_000);
  assert.equal(clock.isLive(), false);

  clock.setRate(60);
  assert.equal(clock.utcMs(), 2_000_000);
  now += 1000;
  assert.equal(clock.utcMs(), 2_060_000);

  clock.goLive();
  assert.equal(clock.utcMs(), now);
  assert.equal(clock.isLive(), true);
});

test('URL state parses the documented parameters', () => {
  const s = parseUrlState('?lat=40&lon=-105&t=2026-12-16T07:00:00Z&rate=0&az=-90&alt=25&fov=70&select=body:saturn&test=1');
  assert.deepEqual(s, {
    lat: 40, lon: -105, utcMs: Date.UTC(2026, 11, 16, 7), rate: 0, az: 270, alt: 25, fov: 70,
    select: 'body:saturn', test: true, settings: {},
  });
});

test('URL state allows fov down to 0.002 and rejects invalid select tokens', () => {
  assert.equal(parseUrlState('?fov=0.002').fov, 0.002);
  assert.equal(parseUrlState('?fov=0.001').fov, undefined);
  assert.equal(parseUrlState('?select=body:jupiter').select, 'body:jupiter');
  assert.equal(parseUrlState('?select=star:hip32349').select, 'star:hip32349');
  assert.equal(parseUrlState('?select=badtoken').select, undefined);
  assert.equal(parseUrlState('?select=body:a:b').select, undefined);
});

test('URL instants are UTC unless an offset is given', () => {
  const utc = Date.UTC(2026, 11, 16, 7);
  assert.equal(parseUrlState('?t=2026-12-16T07:00').utcMs, utc);
  assert.equal(parseUrlState('?t=2026-12-16T09:00:00+02:00').utcMs, utc);
  assert.equal(parseUrlState('?t=2026-12-16T02:00:00-05:00').utcMs, utc);
  assert.equal(new Date(parseUrlState('?t=0044-03-15T00:00:00Z').utcMs).getUTCFullYear(), 44);
});

test('absent or invalid URL values are undefined', () => {
  const bad = parseUrlState('?lat=91&lon=&t=yesterday&rate=abc&alt=200&test=0');
  const { settings, ...rest } = bad;
  assert.deepEqual(settings, {});
  assert.ok(Object.values(rest).every((v) => v === undefined), JSON.stringify(bad));
  assert.equal(parseUrlState('?t=2026-02-30T00:00:00Z').utcMs, undefined);
  assert.equal(parseUrlState('').az, undefined);
});

test('sanitizeSettings drops unknown keys and invalid values', () => {
  assert.deepEqual(
    sanitizeSettings({ bortle: 9, stars: false, magnitudeLimit: null, lines: 1, nope: true }),
    { bortle: 9, stars: false, magnitudeLimit: null },
  );
  assert.deepEqual(sanitizeSettings({ bortle: 2.5, magnitudeLimit: 9 }), {});
  assert.deepEqual(sanitizeSettings(null), {});
});

test('updateSettings replaces the object and stays quiet on a no-op', () => {
  const store = createStore({ settings: DEFAULT_SETTINGS });
  let calls = 0;
  store.subscribe(['settings'], () => calls++);
  updateSettings(store, { bortle: 3, junk: 1 });
  assert.equal(calls, 0);
  updateSettings(store, { nightVision: true });
  assert.equal(calls, 1);
  assert.equal(store.get().settings.nightVision, true);
  assert.equal(DEFAULT_SETTINGS.nightVision, false);
});

test('URL settings hold only present, valid keys', () => {
  assert.equal(DEFAULT_SETTINGS.enlargeBodies, false);
  assert.deepEqual(
    parseUrlState('?bortle=7&atmosphere=0&bloom=1&magnitudeLimit=4.5&nightVision=1&enlargeBodies=1').settings,
    { bortle: 7, atmosphere: false, bloom: true, magnitudeLimit: 4.5, nightVision: true, enlargeBodies: true },
  );
  assert.deepEqual(parseUrlState('?bortle=10&stars=yes&magnitudeLimit=').settings, {});
});
