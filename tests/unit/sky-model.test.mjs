import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Astronomy from 'astronomy-engine';
import { createSkyModel, eqjToEqd, lstHours } from '../../src/js/astro/sky-model.js';
import { applyMat3, raDecToVec, vecToRaDec, worldToAzAlt, DEG } from '../../src/js/astro/frames.js';
import { julianDate, lmtToUtcMs } from '../../src/js/astro/time.js';

const msOfJd = (jd) => (jd - 2440587.5) * 86400000;
const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected}, got ${actual}`);
const hoursDiffSec = (a, b) => (((a - b + 36) % 24) - 12) * 3600;

function separationDeg(a, b) {
  const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
  return Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / DEG;
}

const precess = (utcMs, v) => applyMat3(eqjToEqd(utcMs, new Float64Array(9)), v, [0, 0, 0]);

// Independent oracle: IAU 1976 angles (Meeus 21.2-21.4), J2000 to date, as Rz(z) Ry(-theta) Rz(zeta).
function iau1976(jd, v) {
  const T = (jd - 2451545.0) / 36525;
  const AS = DEG / 3600;
  const zeta = (2306.2181 * T + 0.30188 * T ** 2 + 0.017998 * T ** 3) * AS;
  const z = (2306.2181 * T + 1.09468 * T ** 2 + 0.018203 * T ** 3) * AS;
  const theta = (2004.3109 * T - 0.42665 * T ** 2 - 0.041833 * T ** 3) * AS;
  const rz = (a, [x, y, w]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), w];
  const ry = (a, [x, y, w]) => [x * Math.cos(a) - w * Math.sin(a), y, x * Math.sin(a) + w * Math.cos(a)];
  return rz(z, ry(theta, rz(zeta, v)));
}

test('precession matches Meeus example 21.b', () => {
  const v = precess(msOfJd(2462088.69), raDecToVec(41.054063 / 15, 49.22775, [0, 0, 0]));
  const sep = separationDeg(v, raDecToVec(41.547214 / 15, 49.348483, [0, 0, 0]));
  assert.ok(sep < 0.01, `separation ${sep} deg`);
});

test('precession matches an IAU 1976 matrix across the supported years', () => {
  const instants = [msOfJd(2461041.5), lmtToUtcMs(1, 1, 1, 0, 0, 0), lmtToUtcMs(3000, 1, 1, 0, 0, 0)];
  const stars = { Sirius: [6.752481, -16.716116], Vega: [18.61564, 38.78369], Polaris: [2.52975, 89.264], origin: [0, 0] };
  for (const utc of instants) {
    for (const [name, [ra, dec]] of Object.entries(stars)) {
      const v = raDecToVec(ra, dec, [0, 0, 0]);
      const sep = separationDeg(precess(utc, v), iau1976(julianDate(utc), v));
      assert.ok(sep < 0.02, `${name} at JD ${julianDate(utc)}: ${sep} deg`);
    }
  }
});

test('the J2000 equinox gains right ascension after J2000', () => {
  const [ra] = vecToRaDec(precess(Date.UTC(2026, 0, 1), [1, 0, 0]), [0, 0]);
  assert.ok(ra > 0 && ra < 1, `RA ${ra} h`);
});

test('sidereal time matches Meeus example 12.b', () => {
  const lst = lstHours(Date.parse('1987-04-10T19:21:00Z'), 0);
  near(hoursDiffSec(lst, 8 + 34 / 60 + 57.09 / 3600), 0, 1.5, 'seconds');
});

test('LST is astronomy-engine SiderealTime plus longitude', () => {
  const cases = [['1999-03-04T05:06:07Z', -122.4194], ['2026-12-16T07:00:00Z', -105], ['2041-08-30T22:15:00Z', 151.2]];
  for (const [iso, lon] of cases) {
    const expected = (((Astronomy.SiderealTime(new Date(iso)) + lon / 15) % 24) + 24) % 24;
    near(hoursDiffSec(lstHours(Date.parse(iso), lon), expected), 0, 1, iso);
  }
});

test('LST advanced linearly between ticks matches a full tick', () => {
  const t0 = Date.parse('2026-12-16T07:00:00Z');
  for (const dt of [119000, -119000]) {
    const sky = createSkyModel();
    sky.update(t0, 40, -105);
    sky.update(t0 + dt, 40, -105);
    near(hoursDiffSec(sky.state.lstHours, lstHours(t0 + dt, -105)), 0, 0.01, 'seconds');
  }
});

test('update reports whether anything changed and keeps one state object', () => {
  const sky = createSkyModel();
  const { state } = sky;
  const t0 = Date.parse('2026-12-16T07:00:00Z');
  assert.equal(sky.update(t0, 40, -105), true);
  assert.equal(sky.update(t0, 40, -105), false);
  assert.equal(sky.update(t0, 41, -105), true);
  assert.equal(sky.state, state);
});

test('Orion is south with Betelgeuse upper left of Rigel', () => {
  const sky = createSkyModel();
  sky.update(Date.parse('2026-12-16T07:00:00Z'), 40, -105);
  const look = (ra, dec) =>
    worldToAzAlt(applyMat3(sky.state.eqjToWorld, raDecToVec(ra, dec, [0, 0, 0]), [0, 0, 0]), [0, 0]);
  const betelgeuse = look(5.919529, 7.407063);
  const rigel = look(5.242298, -8.201640);
  near(betelgeuse[0], 180, 20, 'Betelgeuse az');
  assert.ok(betelgeuse[0] < rigel[0], 'facing south, smaller azimuth is to the left');
  assert.ok(betelgeuse[1] > rigel[1]);
});

test('Sun altitude at the fixed day and twilight states', () => {
  const sky = createSkyModel();
  sky.update(Date.parse('2026-12-15T19:00:00Z'), 40, -105);
  near(sky.state.sunAltDeg, 26.7, 0.5, 'day');
  sky.update(Date.parse('2026-12-15T23:55:00Z'), 40, -105);
  assert.ok(sky.state.sunAltDeg > -6 && sky.state.sunAltDeg < 0, `twilight ${sky.state.sunAltDeg}`);
});

test('longitude 180 and -180 give the same sky', () => {
  const a = createSkyModel(), b = createSkyModel();
  const t0 = Date.parse('2026-12-16T07:00:00Z');
  a.update(t0, 40, 180);
  b.update(t0, 40, -180);
  a.state.eqjToWorld.forEach((v, i) => near(v, b.state.eqjToWorld[i], 1e-9));
});

test('matrices stay finite at the year limits and poles', () => {
  const sky = createSkyModel();
  for (const utc of [lmtToUtcMs(1, 1, 1, 0, 0, 0), lmtToUtcMs(3000, 12, 31, 23, 59, 0)]) {
    for (const lat of [-90, 90]) {
      sky.update(utc, lat, 0);
      assert.ok(sky.state.eqjToWorld.every(Number.isFinite));
      assert.ok(Number.isFinite(sky.state.sunAltDeg));
    }
  }
});
