import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Astronomy from 'astronomy-engine';
import { createEphemeris } from '../../src/js/astro/ephemeris.js';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/horizons.json', import.meta.url)));
const DEG = 180 / Math.PI;
const makeTime = (ms) => Astronomy.MakeTime((ms - 946728000000) / 86400000);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
const separation = (a, b) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) * DEG;
const fromRaDec = (ra, dec) => {
  const a = ra / DEG, d = dec / DEG;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
};
const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

function toOfDate(v, ms) {
  const time = makeTime(ms);
  const r = Astronomy.RotateVector(Astronomy.Rotation_EQJ_EQD(time), new Astronomy.Vector(v[0], v[1], v[2], time));
  return [r.x, r.y, r.z];
}

// Position angle of direction d about the line of sight p, north through east.
function positionAngle(p, d) {
  const east = unit(cross([0, 0, 1], p));
  const north = cross(p, east);
  return Math.atan2(dot(d, east), dot(d, north)) * DEG;
}

// Every fixture row with the ephemeris at its instant.
function* cases(group = 'dates') {
  const eph = createEphemeris();
  for (const record of fixture.records.filter((r) => r.group === group)) {
    for (let i = 0; i < record.rows.length; i++) {
      const ms = Date.parse(record.utc[i]);
      eph.update(ms, record.site.latDeg, record.site.lonDeg);
      yield { eph, body: eph.byId(record.body), row: record.rows[i], ms, label: `${record.body} ${record.utc[i]}` };
    }
  }
}

const apparent = (row) => fromRaDec(Number(row['R.A.__(a-app)']), Number(row['DEC___(a-app)']));

test('records keep the documented order', () => {
  const ids = createEphemeris().bodies.map((b) => b.id);
  assert.deepEqual(ids, ['sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus',
    'neptune', 'pluto', 'io', 'europa', 'ganymede', 'callisto']);
});

test('Horizons: apparent position within 1 arcmin, distance within 0.1 percent', () => {
  for (const { body, row, ms, label } of cases()) {
    const off = separation(toOfDate(body.pos, ms), apparent(row)) * 60;
    assert.ok(off < 1, `${label}: ${off.toFixed(3)} arcmin`);
    const dist = Math.abs(body.distAu / Number(row.delta) - 1);
    assert.ok(dist < 1e-3, `${label}: distance off by ${(dist * 100).toFixed(3)} percent`);
  }
});

test('Horizons: diameter, lit fraction and elongation', () => {
  for (const { body, row, label } of cases()) {
    const diameter = 2 * body.angRadius * DEG * 3600;
    assert.ok(Math.abs(diameter / Number(row['Ang-diam']) - 1) < 0.01, `${label}: diameter ${diameter}`);
    if (body.id === 'sun') continue;
    assert.ok(Math.abs(100 * body.litFraction - Number(row['Illu%'])) < 0.5, `${label}: lit ${body.litFraction}`);
    assert.ok(Math.abs(body.elongationDeg - Number(row['S-O-T'])) < 0.1, `${label}: elongation ${body.elongationDeg}`);
  }
});

// Sub-observer point from the body frame: east longitude and planetodetic latitude.
function subObserver(body) {
  const m = body.bodyToEqj;
  const v = [0, 1, 2].map((i) => -(m[i] * body.pos[0] + m[3 + i] * body.pos[1] + m[6 + i] * body.pos[2]));
  const centric = Math.asin(v[2]);
  return {
    lon: Math.atan2(v[1], v[0]) * DEG,
    lat: Math.atan(Math.tan(centric) / body.polarRatio ** 2) * DEG,
  };
}

test('Horizons: the Moon shows the same face', () => {
  for (const { body, row, label } of cases()) {
    if (body.id !== 'moon') continue;
    const sub = subObserver(body);
    assert.ok(Math.abs(wrap180(sub.lon - Number(row['ObsSub-LON']))) < 0.3, `${label}: lon ${sub.lon}`);
    assert.ok(Math.abs(sub.lat - Number(row['ObsSub-LAT'])) < 0.3, `${label}: lat ${sub.lat}`);
  }
});

test('Horizons: north pole position angle of Moon, Mars, Jupiter and Saturn within 0.5 deg', () => {
  for (const { body, row, ms, label } of cases()) {
    if (!['moon', 'mars', 'jupiter', 'saturn'].includes(body.id)) continue;
    const m = body.bodyToEqj;
    const pa = positionAngle(toOfDate(body.pos, ms), toOfDate([m[2], m[5], m[8]], ms));
    const off = wrap180(pa - Number(row['NP.ang']));
    assert.ok(Math.abs(off) < 0.5, `${label}: ${off.toFixed(3)} deg`);
  }
});

test('Horizons: sub-observer latitude, and the sign of the ring opening', () => {
  for (const { body, row, label } of cases()) {
    if (!['mars', 'jupiter', 'saturn'].includes(body.id)) continue;
    const lat = Number(row['ObsSub-LAT']);
    assert.ok(Math.abs(subObserver(body).lat - lat) < 0.1, `${label}: lat ${subObserver(body).lat} vs ${lat}`);
    if (body.id === 'saturn') {
      assert.equal(Math.sign(body.ringTiltDeg), Math.sign(lat), label);
      const centric = Math.atan(Math.tan(lat / DEG) * body.polarRatio ** 2) * DEG;
      assert.ok(Math.abs(body.ringTiltDeg - centric) < 0.1, `${label}: ${body.ringTiltDeg}`);
    }
  }
});

test('Horizons: bright limb within 1 deg of the sub-solar position angle', () => {
  let checked = 0;
  for (const { body, row, ms, label } of cases()) {
    // The angle means nothing on a fully lit disc.
    if (body.id === 'sun' || body.phaseAngleDeg < 5) continue;
    const off = wrap180(positionAngle(toOfDate(body.pos, ms), toOfDate(body.toSun, ms)) - Number(row['SN.ang']));
    assert.ok(Math.abs(off) < 1, `${label}: ${off.toFixed(3)} deg`);
    checked++;
  }
  assert.ok(checked > 10);
});

// Offset of one direction from another on the tangent plane, arcsec.
function offsetArcsec(p, q) {
  const east = unit(cross([0, 0, 1], q));
  const north = cross(q, east);
  return [dot(p, east) * DEG * 3600, dot(p, north) * DEG * 3600];
}

test('Horizons: Galilean offsets from Jupiter within 2 arcsec', () => {
  const eph = createEphemeris();
  const dates = fixture.records.filter((r) => r.group === 'dates');
  const jupiter = dates.find((r) => r.body === 'jupiter');
  for (const moon of dates.filter((r) => ['io', 'europa', 'ganymede', 'callisto'].includes(r.body))) {
    moon.rows.forEach((row, i) => {
      const ms = Date.parse(moon.utc[i]);
      eph.update(ms, moon.site.latDeg, moon.site.lonDeg);
      const ours = offsetArcsec(toOfDate(eph.byId(moon.body).pos, ms), toOfDate(eph.byId('jupiter').pos, ms));
      const theirs = offsetArcsec(apparent(row), apparent(jupiter.rows[i]));
      const off = Math.hypot(ours[0] - theirs[0], ours[1] - theirs[1]);
      assert.ok(off < 2, `${moon.body} ${moon.utc[i]}: ${off.toFixed(2)} arcsec`);
    });
  }
});

test('interpolation stays within 3 arcsec of a direct call', () => {
  const eph = createEphemeris();
  const observer = new Astronomy.Observer(40, -105, 0);
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const from = Date.UTC(1950, 0, 1), span = Date.UTC(2050, 0, 1) - from;
  const worst = {};
  for (let i = 0; i < 500; i++) {
    const ms = from + Math.floor(random() * span);
    eph.update(ms, 40, -105);
    const time = makeTime(ms);
    let jupiter;
    for (const b of eph.bodies) {
      let v;
      if (b.parent) {
        const m = Astronomy.JupiterMoons(time.AddDays(-jupiter.Length() / 173.1446326846693))[b.id];
        v = [jupiter.x + m.x, jupiter.y + m.y, jupiter.z + m.z];
      } else {
        const { vec } = Astronomy.Equator(b.name, time, observer, false, true);
        if (b.id === 'jupiter') jupiter = vec;
        v = [vec.x, vec.y, vec.z];
      }
      worst[b.id] = Math.max(worst[b.id] ?? 0, separation(b.pos, v) * 3600);
    }
  }
  for (const [id, arcsec] of Object.entries(worst)) assert.ok(arcsec < 3, `${id}: ${arcsec.toFixed(2)} arcsec`);
});

test('stepping through cells gives the same result as a jump', () => {
  const walked = createEphemeris(), jumped = createEphemeris();
  const start = Date.UTC(2025, 2, 14);
  for (let i = 0; i < 40; i++) walked.update(start + i * 250000, 40, -105);
  for (let i = 40; i >= 0; i--) walked.update(start + i * 250000, 40, -105);
  walked.update(start + 250000, 40, -105);
  jumped.update(start + 250000, 40, -105);
  for (const b of jumped.bodies) assert.deepEqual([...walked.byId(b.id).pos], [...b.pos], b.id);
});

test('update reports change, and a change of observer resamples', () => {
  const eph = createEphemeris();
  const ms = Date.UTC(2025, 0, 1);
  assert.equal(eph.update(ms, 60, 0), true);
  assert.equal(eph.update(ms, 60, 0), false);
  const north = [...eph.byId('moon').pos];
  assert.equal(eph.update(ms, -60, 0), true);
  // Lunar parallax (AC 1).
  assert.ok(separation(north, eph.byId('moon').pos) > 0.5);
});

test('records stay finite at the pole', () => {
  const eph = createEphemeris();
  eph.update(Date.UTC(2025, 5, 21), 90, 0);
  for (const b of eph.bodies) {
    for (const x of [...b.pos, ...b.toSun, ...b.bodyToEqj, b.mag, b.angRadius, b.litFraction]) {
      assert.ok(Number.isFinite(x), b.id);
    }
  }
});

test('events of the ticket', () => {
  const eph = createEphemeris();
  // Dallas at maximum totality, 13:42 CDT:
  // https://science.nasa.gov/eclipses/future-eclipses/eclipse-2024/where-when/
  eph.update(Date.UTC(2024, 3, 8, 18, 42), 32.7767, -96.797);
  const sun = eph.byId('sun'), moon = eph.byId('moon');
  assert.ok(separation(sun.pos, moon.pos) * 60 < 3);
  assert.ok(moon.angRadius > sun.angRadius);

  // Greatest transit 15:20 UT: https://eclipse.gsfc.nasa.gov/transit/catalog/MercuryCatalog.html
  eph.update(Date.UTC(2019, 10, 11, 15, 20), 40, -105);
  assert.ok(separation(eph.byId('mercury').pos, sun.pos) < sun.angRadius * DEG);

  eph.update(Date.UTC(2020, 11, 21, 18), 40, -105);
  const gap = separation(eph.byId('jupiter').pos, eph.byId('saturn').pos) * 60;
  assert.ok(Math.abs(gap - 6) < 1, `conjunction ${gap}`);

  eph.update(Date.UTC(2026, 0, 10, 9), 40, -105);
  assert.ok(eph.byId('jupiter').elongationDeg > 177);
});

test('Horizons: the magnitude of every body', () => {
  const worst = {};
  for (const { body, row } of cases()) {
    const off = Math.abs(body.mag - Number(row.APmag));
    worst[body.id] = Math.max(worst[body.id] ?? 0, off);
  }
  for (const [id, off] of Object.entries(worst)) {
    // The moons' law was fitted to Horizons at other dates; the planets are the library's.
    const limit = ['io', 'europa', 'ganymede', 'callisto', 'sun', 'pluto'].includes(id) ? 0.01 : 0.15;
    assert.ok(off <= limit, `${id}: ${off.toFixed(3)} mag`);
  }
});

// JPL Horizons, quantity 12 (visibility code), geocentric, 1-minute steps: ssd.jpl.nasa.gov/api/horizons.api
// /u is eclipsed and clear of the disc, /U also occulted, /p and /P part-way, /O occulted, /* clear.
// Each row is the last minute before and the first after a partial eclipse phase (for Io in 2027,
// which ends behind the disc, the first code without it). The first is well away from opposition
// (elongation 69 to 91 degrees for April and October 2026).
const ECLIPSES = [
  ['io', '2026-01-10T14:22', 'U', '2026-01-10T14:27', '*'],
  ['europa', '2026-04-05T08:58', 'u', '2026-04-05T09:03', '*'],
  ['ganymede', '2026-04-06T15:48', '*', '2026-04-06T15:57', 'u'],
  ['ganymede', '2026-04-06T19:13', 'u', '2026-04-06T19:23', '*'],
  ['io', '2026-10-25T23:48', '*', '2026-10-25T23:53', 'u'],
  ['europa', '2026-10-28T09:41', '*', '2026-10-28T09:46', 'u'],
  ['io', '2027-02-11T01:02', 'U', '2027-02-11T01:07', '*'],
];

test('Horizons: Galilean eclipses start and end within its partial phase', () => {
  const eph = createEphemeris();
  for (const [id, t0, code0, t1, code1] of ECLIPSES) {
    for (const [t, code] of [[t0, code0], [t1, code1]]) {
      eph.update(Date.parse(`${t}Z`), 0, 0);
      const moon = eph.byId(id);
      assert.equal(moon.eclipsed, code.toLowerCase() === 'u', `${id} ${t} eclipsed`);
      assert.equal(moon.hidden, code === 'U', `${id} ${t} hidden`);
    }
  }
});
