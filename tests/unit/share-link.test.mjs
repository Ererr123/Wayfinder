import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLink, parseLink, recentre } from '../../src/js/state/share-link.js';
import { DEFAULT_SETTINGS } from '../../src/js/state/settings.js';
import { applyMat3, azAltToWorld, eqdToWorld, worldToAzAlt } from '../../src/js/astro/frames.js';

const BASE = 'https://example.com/wayfinder/';
const BOOL_KEYS = Object.keys(DEFAULT_SETTINGS).filter((k) => typeof DEFAULT_SETTINGS[k] === 'boolean');

// Simple deterministic LCG so test runs are reproducible.
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function approxEqual(actual, expected, tol = 1e-6, label = '') {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${actual} to be within ${tol} of ${expected}`,
  );
}

function angleDiffDeg(a, b) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

function round2(n) {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}

const SELECT_SAMPLES = [null, 'body:saturn', 'body:moon', 'dso:M31', 'star:hip27989', 'star:hyg12345'];

test('200 seeded states survive buildLink and parseLink round-trip', () => {
  const rng = makeRng(20261229);
  const startUtc = Date.UTC(1900, 0, 1);
  const spanUtc = Date.UTC(2200, 0, 1) - startUtc;

  for (let i = 0; i < 200; i++) {
    const withLocation = rng() > 0.25;
    const settings = {
      bortle: 1 + Math.floor(rng() * 9),
      magnitudeLimit: rng() < 0.35 ? null : Math.round((1 + rng() * 7.5) * 100) / 100,
    };
    for (const key of BOOL_KEYS) {
      settings[key] = rng() < 0.5;
    }

    const state = {
      utcMs: Math.floor(startUtc + rng() * spanUtc),
      rate: Math.round((rng() * 20000 - 10000) * 100) / 100,
      lat: round2(rng() * 180 - 90),
      lon: round2(rng() * 360 - 180),
      az: rng() * 360,
      alt: rng() * 180 - 90,
      fov: 0.1 + rng() * 99.8,
      raHours: rng() * 24,
      decDeg: rng() * 180 - 90,
      select: SELECT_SAMPLES[Math.floor(rng() * SELECT_SAMPLES.length)],
      settings,
    };

    const { url } = buildLink(BASE, state, { location: withLocation ? 'rounded' : 'none' });
    const parsed = parseLink(url);

    approxEqual(parsed.utcMs, state.utcMs, 1e-6, `case ${i} utcMs`);
    approxEqual(parsed.rate, state.rate, 1e-6, `case ${i} rate`);
    approxEqual(parsed.fov, state.fov, 1e-6, `case ${i} fov`);
    assert.equal(parsed.select, state.select ?? undefined, `case ${i} select`);

    if (withLocation) {
      approxEqual(parsed.lat, state.lat, 1e-6, `case ${i} lat`);
      approxEqual(parsed.lon, state.lon, 1e-6, `case ${i} lon`);
      assert.ok(angleDiffDeg(parsed.az, state.az) <= 1e-6, `case ${i} az`);
      approxEqual(parsed.alt, state.alt, 1e-6, `case ${i} alt`);
      assert.equal(parsed.raHours, undefined, `case ${i} ra omitted with site`);
      assert.equal(parsed.decDeg, undefined, `case ${i} dec omitted with site`);
    } else {
      assert.equal(parsed.lat, undefined, `case ${i} lat omitted`);
      assert.equal(parsed.lon, undefined, `case ${i} lon omitted`);
      assert.equal(parsed.az, undefined, `case ${i} az omitted`);
      assert.equal(parsed.alt, undefined, `case ${i} alt omitted`);
      const raDiff = Math.abs(parsed.raHours - state.raHours) % 24;
      assert.ok(Math.min(raDiff, 24 - raDiff) <= 1e-6, `case ${i} ra`);
      approxEqual(parsed.decDeg, state.decDeg, 1e-6, `case ${i} dec`);
    }

    assert.equal(parsed.settings.bortle, settings.bortle, `case ${i} bortle`);
    assert.equal(parsed.settings.magnitudeLimit, settings.magnitudeLimit, `case ${i} magnitudeLimit`);
    for (const key of BOOL_KEYS) {
      if (key === 'nightVision' && !settings.nightVision) {
        assert.equal(Object.hasOwn(parsed.settings, 'nightVision'), false, `case ${i} nightVision absent when off`);
      } else {
        assert.equal(parsed.settings[key], settings[key], `case ${i} ${key}`);
      }
    }
  }
});

test('malformed links never throw and drop invalid values', () => {
  const longVal = 'a'.repeat(10_000);
  const cases = [
    null,
    undefined,
    123,
    '',
    '?',
    'https://example.com/?%E0%A4%A&lat=%zz&lon=%',
    `?t=${longVal}&lat=${longVal}&lon=${longVal}&rate=${longVal}&select=${longVal}&on=${longVal}&unknown=${longVal}`,
    '?select=star:&lat=999&lon=-181&alt=91&fov=180&ra=25&dec=-95&rate=10001&bortle=10&magnitudeLimit=9',
    '?select=:M31&t=2026-02-30T00:00:00Z&bortle=2.5&rate=-10001',
    '?select=no-colon&t=yesterday&fov=0&alt=-91&ra=-1&dec=91',
    '?select=star:bad%20token&t=2026-01-01T00:00:00+25:00',
    '?on=zzz',
    '?v=99&unknownKey=123',
  ];

  for (const input of cases) {
    const parsed = parseLink(input);
    assert.equal(parsed.lat, undefined, `lat for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.lon, undefined, `lon for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.utcMs, undefined, `utcMs for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.rate, undefined, `rate for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.alt, undefined, `alt for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.fov, undefined, `fov for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.raHours, undefined, `raHours for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.decDeg, undefined, `decDeg for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.select, undefined, `select for ${String(input).slice(0, 40)}`);
    assert.equal(parsed.settings.bortle, undefined);
    assert.equal(parsed.settings.magnitudeLimit, undefined);
  }
});

test('on lists active boolean layers, unknown names are ignored, and single flags beat on', () => {
  const unknown = parseLink('?on=zzz.stars.nope');
  assert.equal(unknown.settings.stars, true);
  assert.equal(unknown.settings.atmosphere, false);
  assert.equal(unknown.settings.bloom, false);
  assert.equal(Object.hasOwn(unknown.settings, 'nightVision'), false);
  assert.equal(Object.hasOwn(unknown.settings, 'zzz'), false);

  const override = parseLink('?on=atmosphere.stars&atmosphere=0&milkyWay=1');
  assert.equal(override.settings.atmosphere, false);
  assert.equal(override.settings.stars, true);
  assert.equal(override.settings.milkyWay, true);
});

test('nightVision off is never sent so a link cannot disable a reader red screen', () => {
  const off = buildLink(BASE, { settings: { ...DEFAULT_SETTINGS, nightVision: false } });
  assert.equal(off.url.includes('nightVision'), false);
  assert.equal(Object.hasOwn(parseLink(off.url).settings, 'nightVision'), false);

  const on = buildLink(BASE, { settings: { ...DEFAULT_SETTINGS, nightVision: true } });
  assert.equal(on.url.includes('nightVision'), true);
  assert.equal(parseLink(on.url).settings.nightVision, true);
});

test('version is always written, never required, and magnitudeLimit=auto parses to null', () => {
  const { url } = buildLink(BASE, { settings: { ...DEFAULT_SETTINGS, magnitudeLimit: null } });
  assert.ok(url.includes('v=1'));
  assert.ok(url.includes('magnitudeLimit=auto'));

  const withoutVersion = parseLink('?lat=40&lon=-74&magnitudeLimit=auto&rate=10000');
  assert.equal(withoutVersion.lat, 40);
  assert.equal(withoutVersion.lon, -74);
  assert.equal(withoutVersion.settings.magnitudeLimit, null);
  assert.equal(withoutVersion.rate, 10000);
  assert.equal(parseLink('?rate=-10000').rate, -10000);
  assert.equal(parseLink('?rate=10000.01').rate, undefined);
});

test('leaving out location omits lat, lon, az and alt from the link text', () => {
  const { url, contents } = buildLink(
    BASE,
    {
      utcMs: Date.UTC(2026, 11, 29, 14, 28, 30),
      rate: 0,
      lat: 40.7128,
      lon: -74.006,
      az: 187.31,
      alt: 45.92,
      fov: 60,
      raHours: 5.588,
      decDeg: 7.407,
      select: 'star:hip27989',
      settings: { ...DEFAULT_SETTINGS },
    },
    { location: 'none' },
  );

  const params = new URL(url).searchParams;
  for (const key of ['lat', 'lon', 'az', 'alt']) assert.equal(params.has(key), false, `${key} in ${url}`);
  // The numbers must not get out under another name either, nor in what the user is shown.
  const shown = decodeURIComponent(url) + JSON.stringify(contents);
  for (const secret of ['40.7', '74.0', '187.3', '45.9']) assert.equal(shown.includes(secret), false, secret);
  assert.ok(url.includes('ra='));
  assert.ok(url.includes('dec='));
  assert.equal(contents.some((c) => c.label === 'Location'), false);
  const text = JSON.stringify(contents);
  assert.equal(text.includes('LMT'), false);
});

test('missing lat or lon also drops az and alt when location is rounded', () => {
  const { url } = buildLink(BASE, { lat: undefined, lon: -74, az: 120, alt: 30 });
  assert.equal(url.includes('lat='), false);
  assert.equal(url.includes('az='), false);
  assert.equal(url.includes('alt='), false);
});

test('recentre keeps the same star field when the site is rounded', () => {
  const exact = eqdToWorld(40.7149, 10.5, new Float64Array(9));
  const rounded = eqdToWorld(40.71, 10.5, new Float64Array(9));

  // Identity leaves coordinates unchanged.
  const same = recentre({ az: 123.456, alt: 32.1 }, exact, exact);
  approxEqual(same.az, 123.456, 1e-9, 'identity az');
  approxEqual(same.alt, 32.1, 1e-9, 'identity alt');

  // Star direction in EQD.
  const starEqd = new Float64Array([0.4, 0.3, Math.sqrt(1 - 0.16 - 0.09)]);
  const wExact = applyMat3(exact, starEqd, new Float64Array(3));
  const wRounded = applyMat3(rounded, starEqd, new Float64Array(3));
  const from = worldToAzAlt(wExact, new Float64Array(2));
  const expected = worldToAzAlt(wRounded, new Float64Array(2));

  const moved = recentre({ az: from[0], alt: from[1] }, exact, rounded);
  assert.ok(angleDiffDeg(moved.az, expected[0]) < 1e-9, 'recentre az');
  approxEqual(moved.alt, expected[1], 1e-9, 'recentre alt');

  // Confirm the vector moved by less than 0.01 deg for a 0.0049 deg site shift.
  const before = azAltToWorld(from[0], from[1], new Float64Array(3));
  const after = azAltToWorld(moved.az, moved.alt, new Float64Array(3));
  const dot = Math.max(-1, Math.min(1, before[0] * after[0] + before[1] * after[1] + before[2] * after[2]));
  const shiftDeg = Math.acos(dot) * (180 / Math.PI);
  assert.ok(shiftDeg > 0 && shiftDeg < 0.01, `unexpected shift ${shiftDeg}`);
});

test('ancient year, contents labels, and base query stripping work cleanly', () => {
  const ancient = new Date(0);
  ancient.setUTCFullYear(44, 2, 15);
  ancient.setUTCHours(12, 0, 0, 0);

  const { url, contents } = buildLink(
    'https://example.com/app?old=1#section',
    {
      utcMs: ancient.getTime(),
      lat: 40.714,
      lon: -74.006,
      az: 359.9999999,
      alt: 20,
      fov: 70,
      select: 'body:saturn',
      settings: { ...DEFAULT_SETTINGS },
    },
    { location: 'rounded' },
  );

  assert.ok(url.startsWith('https://example.com/app?'));
  assert.equal(url.includes('old='), false);
  assert.equal(url.includes('#section'), false);

  const parsed = parseLink(url);
  assert.equal(parsed.utcMs, ancient.getTime());
  assert.equal(parsed.az, 0);
  assert.deepEqual(
    contents.map((c) => c.label),
    ['Time', 'Location', 'View', 'Selected object', 'Layers'],
  );
  assert.equal(contents[0].value, '0044-03-15T12:00:00.000Z');
  assert.equal(contents[1].value, '40.71° N, 74.01° W');
});

test('a page opened from disk never puts its path in the link', () => {
  const { url } = buildLink('file:///C:/Users/Alice/app/index.html', { utcMs: 0 });
  assert.ok(url.startsWith('?v=1&'), url);
  assert.equal(url.includes('Alice'), false);
});

test('only decimal numbers count, and a missing state gives a bare link', () => {
  const parsed = parseLink('?lat=0x10&lon=0b10&alt=1e1&fov=.5');
  assert.deepEqual([parsed.lat, parsed.lon, parsed.alt, parsed.fov], [undefined, undefined, 10, 0.5]);
  assert.equal(buildLink('https://example.com/', null).url, 'https://example.com/?v=1');
});

test('no link can switch off night vision', () => {
  for (const q of ['?nightVision=0', '?on=stars&nightVision=0', '?on=']) {
    assert.equal(Object.hasOwn(parseLink(q).settings, 'nightVision'), false, q);
  }
  assert.equal(parseLink('?nightVision=1').settings.nightVision, true);
});
