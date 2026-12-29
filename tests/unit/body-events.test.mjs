import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyEvents } from '../../src/js/astro/body-events.js';

const env = (utc, latDeg, lonDeg = 0) => ({ utcMs: Date.parse(utc), latDeg, lonDeg });
const DAY = 86400000;

test('an ordinary day has rise, transit and set ahead', () => {
  const e = env('2025-03-20T00:00:00Z', 40);
  const sun = bodyEvents('Sun', e);
  assert.equal(sun.kind, 'rises');
  for (const t of [sun.riseMs, sun.transitMs, sun.setMs]) assert.ok(t > e.utcMs && t < e.utcMs + 1.1 * DAY);
  // Near the equinox on the Greenwich meridian the Sun rises around 06 h, sets around 18 h.
  assert.equal(new Date(sun.riseMs).getUTCHours(), 6);
  assert.equal(new Date(sun.setMs).getUTCHours(), 18);
  assert.ok(Math.abs(sun.transitAltDeg - 50) < 1);
});

test('polar day and night', () => {
  const day = bodyEvents('Sun', env('2025-06-21T00:00:00Z', 90));
  assert.equal(day.kind, 'circumpolar');
  assert.equal(day.riseMs, null);
  const night = bodyEvents('Sun', env('2025-12-21T00:00:00Z', 90));
  assert.equal(night.kind, 'never');
  assert.equal(night.transitMs, null);
});
