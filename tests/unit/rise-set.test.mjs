import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Astronomy from 'astronomy-engine';
import { lstHours } from '../../src/js/astro/sky-model.js';
import { riseTransitSet, RISE_ALT_DEG } from '../../src/js/astro/rise-set.js';

const SIDEREAL_PER_SOLAR = 1.00273790935;
const HOUR_MS = 3600000;
const MIN_MS = 60000;
const T0 = Date.UTC(2026, 0, 15, 0, 0, 0);

test('Sirius at lat 40 matches hand-derived hour angles', () => {
  // Sirius (J2000 approx): RA 6.75248 h, Dec -16.71612 deg.
  // sin(h0) = sin(-34/60 deg) = -0.0098900378
  // sin(40) = 0.6427876097, cos(40) = 0.7660444431
  // sin(-16.71612) = -0.2876293905, cos(-16.71612) = 0.9577417896
  // cos(H0) = (-0.0098900378 - 0.6427876097 * -0.2876293905) / (0.7660444431 * 0.9577417896)
  //         = 0.174994575 / 0.733672772 = 0.23851856
  // H0 = acos(0.23851856) = 76.2007 deg = 5.08005 sidereal hours
  const raHours = 6.75248;
  const decDeg = -16.71612;
  const latDeg = 40;
  const lstHours = 0; // current HA = -6.75248 h (rising in ~1.67 h)
  const expectedH0 = (Math.acos(0.23851856) * 180) / Math.PI / 15;

  const r = riseTransitSet({ raHours, decDeg, latDeg, lstHours, utcMs: T0 });
  assert.equal(r.kind, 'rises');
  assert.ok(Math.abs(r.transitAltDeg - (90 - (40 - decDeg))) < 1e-6);

  const expectedRise = T0 + ((raHours - expectedH0 - lstHours) / SIDEREAL_PER_SOLAR) * HOUR_MS;
  const expectedTransit = T0 + ((raHours - lstHours) / SIDEREAL_PER_SOLAR) * HOUR_MS;
  const expectedSet = T0 + ((raHours + expectedH0 - lstHours) / SIDEREAL_PER_SOLAR) * HOUR_MS;

  assert.ok(Math.abs(r.riseMs - expectedRise) < 2 * MIN_MS);
  assert.ok(Math.abs(r.transitMs - expectedTransit) < 2 * MIN_MS);
  assert.ok(Math.abs(r.setMs - expectedSet) < 2 * MIN_MS);
  assert.ok(r.riseMs < r.transitMs && r.transitMs < r.setMs);
});

test('Polaris at lat 40 is circumpolar with finite transit', () => {
  const r = riseTransitSet({
    raHours: 2.5303,
    decDeg: 89.2641,
    latDeg: 40,
    lstHours: 10,
    utcMs: T0,
  });
  assert.equal(r.kind, 'circumpolar');
  assert.equal(r.riseMs, null);
  assert.equal(r.setMs, null);
  assert.ok(Number.isFinite(r.transitMs) && r.transitMs >= T0);
  assert.ok(Math.abs(r.transitAltDeg - 40.7359) < 1e-3);
});

test('Canopus at lat 60 never rises', () => {
  const r = riseTransitSet({
    raHours: 6.3992,
    decDeg: -52.6957,
    latDeg: 60,
    lstHours: 0,
    utcMs: T0,
  });
  assert.equal(r.kind, 'never');
  assert.equal(r.riseMs, null);
  assert.equal(r.transitMs, null);
  assert.equal(r.setMs, null);
  assert.ok(r.transitAltDeg < RISE_ALT_DEG);
});

test('poles (+/-90 deg) return finite results without NaN', () => {
  const northUp = riseTransitSet({ raHours: 0, decDeg: 10, latDeg: 90, lstHours: 0, utcMs: T0 });
  assert.equal(northUp.kind, 'circumpolar');
  assert.ok(Number.isFinite(northUp.transitMs) && Number.isFinite(northUp.transitAltDeg));

  const northDown = riseTransitSet({ raHours: 0, decDeg: -10, latDeg: 90, lstHours: 0, utcMs: T0 });
  assert.equal(northDown.kind, 'never');
  assert.ok(Number.isFinite(northDown.transitAltDeg));

  const southUp = riseTransitSet({ raHours: 0, decDeg: -10, latDeg: -90, lstHours: 0, utcMs: T0 });
  assert.equal(southUp.kind, 'circumpolar');
  assert.ok(Number.isFinite(southUp.transitMs) && Number.isFinite(southUp.transitAltDeg));

  const southDown = riseTransitSet({ raHours: 0, decDeg: 10, latDeg: -90, lstHours: 0, utcMs: T0 });
  assert.equal(southDown.kind, 'never');
  assert.ok(Number.isFinite(southDown.transitAltDeg));
});

test('Sirius at lat 40 agrees with astronomy-engine within 2 minutes', () => {
  const observer = new Astronomy.Observer(40, -105, 0);
  Astronomy.DefineStar(Astronomy.Body.Star1, 6.752481, -16.716116, 8.6);
  for (const utcMs of [Date.UTC(2026, 0, 15), Date.UTC(2026, 6, 1, 12), Date.UTC(2026, 11, 16, 7)]) {
    const start = new Date(utcMs);
    const ofDate = Astronomy.Equator(Astronomy.Body.Star1, start, observer, true, true);
    const r = riseTransitSet({
      raHours: ofDate.ra, decDeg: ofDate.dec, latDeg: 40, lstHours: lstHours(utcMs, -105), utcMs,
    });
    const rise = Astronomy.SearchRiseSet(Astronomy.Body.Star1, observer, +1, start, 2);
    const set = Astronomy.SearchRiseSet(Astronomy.Body.Star1, observer, -1, start, 2);
    const transit = Astronomy.SearchHourAngle(Astronomy.Body.Star1, observer, 0, start);
    const pairs = [['rise', r.riseMs, rise], ['set', r.setMs, set], ['transit', r.transitMs, transit.time]];
    for (const [name, ours, theirs] of pairs) {
      const diff = (ours - theirs.date.getTime()) / MIN_MS;
      assert.ok(Math.abs(diff) < 2, `${name} from ${start.toISOString()}: ${diff} min`);
    }
  }
});

test('an object at a celestial pole keeps the altitude of that pole', () => {
  const kind = (latDeg, decDeg, riseAltDeg) =>
    riseTransitSet({ raHours: 0, decDeg, latDeg, lstHours: 0, utcMs: 0, riseAltDeg }).kind;
  assert.equal(kind(0.5, -90), 'circumpolar'); // refraction lifts it above the horizon
  assert.equal(kind(-0.5, 90), 'circumpolar');
  assert.equal(kind(20, 90, 30), 'never');
  assert.equal(kind(40, -90), 'never');
  assert.equal(kind(-90, -30), 'circumpolar');
});
