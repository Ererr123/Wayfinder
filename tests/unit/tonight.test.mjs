import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Astronomy from 'astronomy-engine';
import { nightOf } from '../../src/js/astro/night.js';
import { createSkyModel } from '../../src/js/astro/sky-model.js';
import { BINOCULARS } from '../../src/js/astro/surface-brightness.js';
import { deepSkySteps, tonightSteps } from '../../src/js/astro/tonight.js';
import { lmtToUtcMs } from '../../src/js/astro/time.js';
import { createDeepSkySource } from '../../src/js/objects/deep-sky-source.js';

const file = JSON.parse(readFileSync(new URL('../../public/data/deep-sky/objects.json', import.meta.url), 'utf8'));
const usno = JSON.parse(readFileSync(new URL('../fixtures/usno-twilight.json', import.meta.url), 'utf8'));
const source = createDeepSkySource(() => file);
await source.ready();
const entries = source.all();
const ALL = { bodies: true, deepSky: true, showers: true };

function drain(steps) {
  const sections = {};
  const order = [];
  let step = steps.next();
  while (!step.done) {
    if (step.value) {
      sections[step.value.section] = step.value.value;
      order.push(step.value.section);
    }
    step = steps.next();
  }
  return { sections, order, result: step.value };
}

function tonight(date, latDeg, { lonDeg = 0, bortle = 3, include = ALL } = {}) {
  const [y, m, d] = date.split('-').map(Number);
  const window = nightOf(lmtToUtcMs(y, m, d, 18, 0, lonDeg), latDeg, lonDeg);
  return drain(tonightSteps({ window, latDeg, lonDeg, bortle, include, deepSky: entries }));
}

const makeTime = (ms) => Astronomy.MakeTime(new Date(ms));
function libraryAltitude(name, utcMs, latDeg, lonDeg) {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
  const eq = Astronomy.Equator(name, makeTime(utcMs), observer, true, true);
  return Astronomy.Horizon(makeTime(utcMs), observer, eq.ra, eq.dec).altitude;
}

test('sections come in order, and an excluded one is never yielded', () => {
  assert.deepEqual(tonight('2027-08-12', 40).order, ['night', 'moon', 'planets', 'deepSky', 'showers']);
  const only = { bodies: false, deepSky: true, showers: false };
  assert.deepEqual(tonight('2027-08-12', 40, { include: only }).order, ['night', 'deepSky']);
  assert.deepEqual(tonight('2027-06-21', 70).order, ['night']);
});

test('moonrise and moonset agree with the USNO tables to a minute', () => {
  for (const { latDeg, evening, events } of usno.nights) {
    const { night, moon } = tonight(evening, latDeg, { include: { bodies: true } }).sections;
    if (night.sun === 'up') continue;
    for (const [got, name] of [[moon.riseMs, 'moonrise'], [moon.setMs, 'moonset']]) {
      const want = events[name] === null ? null : Date.parse(events[name]);
      // Only events while the Sun is down are listed.
      const listed = want !== null && want >= night.fromMs && want <= night.toMs;
      if (!listed) assert.equal(got, null, `${latDeg} ${evening} ${name}`);
      else assert.ok(Math.abs(got - want) <= 60000, `${latDeg} ${evening} ${name}`);
    }
  }
});

test('every listed planet is 10 degrees up at its best time, on a round LMT time', () => {
  let count = 0;
  for (const [date, latDeg] of [['2027-02-10', 40], ['2027-08-12', -35], ['2027-12-21', 70]]) {
    const { night, planets } = tonight(date, latDeg).sections;
    let previous = 0;
    for (const row of planets.rows) {
      assert.ok(libraryAltitude(row.name, row.bestMs, latDeg, 0) >= 10, `${date} ${row.name}`);
      assert.ok(row.bestMs >= night.fromMs && row.bestMs <= night.toMs);
      assert.equal((row.bestMs - night.startMs) % 600000, 0);
      assert.ok(row.bestMs >= previous);
      assert.ok(['eye', 'binoculars'].includes(row.aid));
      previous = row.bestMs;
      count++;
    }
  }
  assert.ok(count > 5);
});

test('each deep-sky row has the verdict of the deep-sky source at its best time', () => {
  const sky = createSkyModel();
  for (const [date, latDeg, bortle] of [['2027-02-03', 40, 2], ['2027-08-20', -35, 4], ['2027-10-08', 40, 7]]) {
    const { rows, reason } = tonight(date, latDeg, { bortle }).sections.deepSky;
    assert.equal(reason, null);
    assert.ok(rows.length > 0 && rows.length <= 8);
    let previous = Infinity;
    for (const row of rows) {
      const time = makeTime(row.bestMs);
      sky.update(row.bestMs, latDeg, 0);
      const moon = {
        altDeg: libraryAltitude('Moon', row.bestMs, latDeg, 0),
        phaseAngleDeg: Astronomy.Illumination('Moon', time).phase_angle,
      };
      const env = { utcMs: row.bestMs, latDeg, lonDeg: 0, sky: sky.state, bortle, moon };
      // The Double Cluster's own entry has no magnitude; its row is judged by its two parts.
      const verdict = source.rows(row.id === 'C14' ? 'NGC869' : row.id, env).find((r) => r.label === 'Visibility').value;
      assert.equal(verdict, row.aid === 'eye' ? 'Naked eye' : 'Binoculars', row.id);
      assert.ok(row.altDeg >= 20);
      assert.ok(row.margin <= previous && row.margin >= -BINOCULARS);
      previous = row.margin;
    }
  }
});

// A constructed sky with the object at the zenith of every sample.
const sample = ({ skyNl = 200, moonLoss = 0, sunAltDeg = -30 } = {}) => ({
  utcMs: 0, sunAltDeg, eqjToWorld: [0, 0, 0, 0, 0, 1, 0, 0, 0], skyNl, moonLoss,
});
const fake = (vEst) => ({ id: 'X', name: 'X', type: 'open', pos: [0, 0, 1], obj: { vEst, maj: null, min: null } });
const sky = (bortle, moonLoss, vEst) => drain(deepSkySteps([sample({ moonLoss })], [fake(vEst)], bortle)).result;

test('margins fall with light pollution and with moonlight', () => {
  let previous = Infinity;
  for (let bortle = 1; bortle <= 9; bortle++) {
    const { margin } = sky(bortle, 0, 2).rows[0];
    assert.ok(margin < previous);
    previous = margin;
  }
  assert.ok(sky(3, 2, 2).rows[0].margin < sky(3, 0, 2).rows[0].margin);
});

test('an empty list says whether the Moon is the reason', () => {
  assert.deepEqual(sky(3, 8, 5), { rows: [], reason: 'moon' });
  assert.deepEqual(sky(3, 8, 30), { rows: [], reason: 'nothing' });
  assert.deepEqual(sky(3, 0, 30), { rows: [], reason: 'nothing' });
});

test('showers: active ones only, with this year\'s peak also just after it', () => {
  for (const date of ['2027-08-12', '2027-08-16']) {
    const { rows } = tonight(date, 40).sections.showers;
    const perseids = rows.find((r) => r.code === 'PER');
    assert.ok(perseids, date);
    assert.equal(new Date(perseids.peakMs).toISOString().slice(0, 9), '2027-08-1');
    assert.ok(perseids.altDeg > 30 && perseids.perHour > 0);
    assert.ok(perseids.moonLit >= 0 && perseids.moonLit <= 1);
  }
  assert.deepEqual(tonight('2027-03-05', 40).sections.showers.rows, []);
});

test('eclipses come last, also when the Sun stays up', () => {
  const include = { ...ALL, eclipses: true };
  assert.equal(tonight('2027-08-12', 40, { include }).order.at(-1), 'eclipses');
  assert.deepEqual(tonight('2027-06-21', 70, { include }).order, ['night', 'eclipses']);
});

test('a shower is judged active at each time, not only at midnight', () => {
  const showers = (date, latDeg, bortle) => tonight(date, latDeg, { bortle, include: { showers: true } })
    .sections.showers.rows;
  // The Eta Aquariids end at 0h UT on 29 May, before their radiant rises.
  assert.equal(showers('2027-05-28', 50, 3).find((r) => r.code === 'ETA'), undefined);
  // The Orionids start at 0h UT on 2 October, just after solar midnight at longitude 0. The model
  // gives one an hour at the zenith then, so it takes a dark sky.
  const orionids = showers('2027-10-01', 20, 1).find((r) => r.code === 'ORI');
  assert.ok(orionids?.perHour >= 0.5);
  assert.ok(orionids.bestMs >= Date.UTC(2027, 9, 2));
});

test('a moonset between an early sunset and LMT noon is listed', () => {
  const { night, moon } = tonight('2046-11-25', 70.01, { include: { bodies: true } }).sections;
  // Sunset 11:48:51, moonset 11:49:29: both before the night's nominal start.
  assert.ok(night.sunsetMs < night.startMs);
  const set = Astronomy.SearchRiseSet('Moon', new Astronomy.Observer(70.01, 0, 0), -1, new Date(night.sunsetMs), 0.01);
  assert.ok(Math.abs(moon.setMs - set.date.getTime()) < 2000);
});

// The Astronomical League's Binocular Messier Program, Appendix A, Easy and Tougher objects for
// 7x35 to 10x50: https://www.astroleague.org/binocular-messier-program-appendix-a/
const LEAGUE = new Set([2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 15, 16, 17, 18, 22, 23, 24, 25, 27, 29, 31,
  34, 35, 36, 37, 38, 39, 41, 42, 44, 45, 46, 47, 48, 50, 52, 55, 67, 92, 93, 103, 14, 19, 28, 30, 33, 40,
  49, 53, 62, 63, 64, 78, 79, 80, 81, 82, 83, 94].map((n) => `M${n}`));
const deep = (date, latDeg, bortle = 2) => tonight(date, latDeg, { bortle, include: { deepSky: true } })
  .sections.deepSky;

test('at a dark site most of the eight are on the League list, the showpiece of the season among them', () => {
  for (const [date, showpiece] of [['2027-01-07', 'M42'], ['2027-04-06', 'M42'], ['2027-07-04', 'M31'], ['2027-10-29', 'M31']]) {
    const ids = deep(date, 40).rows.map((r) => r.id);
    assert.ok(ids.filter((id) => LEAGUE.has(id)).length >= 5, `${date}: ${ids}`);
    assert.ok(ids.includes(showpiece), `${date}: ${ids}`);
  }
});

test('the Double Cluster is one row, and a single bright star does not make a cluster', () => {
  const ids = deep('2026-12-15', 40).rows.map((r) => r.id);
  assert.ok(ids.includes('C14') && !ids.includes('NGC869') && !ids.includes('NGC884'), `${ids}`);
  assert.ok(ids.indexOf('M42') >= 0 && !(ids.indexOf('NGC2264') >= 0 && ids.indexOf('NGC2264') < ids.indexOf('M42')), `${ids}`);
});

test('no deep-sky object is offered in a sky brighter than nautical dusk', () => {
  assert.deepEqual(deep('2027-06-21', 60), { rows: [], reason: 'twilight' });
});

test('under a full Moon no nebula is offered to the naked eye', () => {
  const nebula = deep('2027-10-15', 40).rows.find((r) => r.id === 'NGC7000');
  assert.notEqual(nebula?.aid, 'eye');
});

test('a bright Moon leaves a dark site no deeper than a fair one', () => {
  const lyrids = (bortle) => tonight('2027-04-22', 40, { bortle, include: { showers: true } })
    .sections.showers.rows.find((r) => r.code === 'LYR').perHour;
  assert.ok(Math.abs(lyrids(1) / lyrids(3) - 1) < 0.1, `${lyrids(1)} and ${lyrids(3)}`);
});

test('a planet is timed for a darkened sky where it can be', () => {
  const { planets } = tonight('2027-01-07', 40, { include: { bodies: true } }).sections;
  const venus = planets.rows.find((r) => r.name === 'Venus');
  const sun = libraryAltitude('Sun', venus.bestMs, 40, 0);
  assert.ok(sun <= -6 && sun > -10, `${sun}`);
});
