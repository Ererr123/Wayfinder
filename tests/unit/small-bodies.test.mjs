import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSmallBodies, magnitudeOf, nearestSet, validity } from '../../src/js/astro/small-bodies.js';
import { createSmallBodySource, splitName } from '../../src/js/objects/small-body-source.js';
import { buildSmallBodies, errorArcmin, readSource } from '../../scripts/data/build_small_bodies.mjs';

const text = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const data = JSON.parse(text('../../public/data/small-bodies/elements.json'));
const fixture = JSON.parse(text('../fixtures/small-bodies.json'));
const RAD = Math.PI / 180;
const msOfJd = (jd) => (jd - 2440587.5) * 86400000;

function separationArcmin(pos, raDeg, decDeg) {
  const a = raDeg * RAD, d = decDeg * RAD;
  const cos = pos[0] * Math.cos(d) * Math.cos(a) + pos[1] * Math.cos(d) * Math.sin(a) + pos[2] * Math.sin(d);
  return Math.acos(Math.min(1, cos)) / RAD * 60;
}

test('the committed file is what the builder makes', () => {
  assert.equal(text('../../public/data/small-bodies/elements.json').replace(/\r\n/g, '\n'), buildSmallBodies());
});

test('positions at the element epoch and within validDays agree with Horizons', () => {
  const sky = createSmallBodies(data);
  const { lonDeg, latDeg } = fixture.site;
  let checked = 0;
  for (const { id, rows } of fixture.records) {
    for (const row of rows) {
      sky.update(msOfJd(row.jdUt), latDeg, lonDeg);
      const b = sky.byId(id);
      if (b.validity !== 'ok') continue;
      const atEpoch = row === rows[0];
      const limit = atEpoch ? 2 : 10;
      const off = separationArcmin(b.pos, row.raDeg, row.decDeg);
      assert.ok(off <= limit, `${id} at ${row.jdUt}: ${off.toFixed(2)} arcmin`);
      assert.ok(Math.abs(b.distAu - row.distAu) <= 0.005 * row.distAu, `${id} distance`);
      // Horizons applies its own law to some comets, so only asteroids are compared closely.
      if (b.type === 'asteroid') assert.ok(Math.abs(b.mag - row.mag) < 0.05, `${id} mag ${b.mag} ${row.mag}`);
      else if (row.mag !== null) {
        // Horizons knows only JPL's parameters, so the fitted laws are left out here.
        const jpl = magnitudeOf({ ...data.bodies.find((x) => x.id === id), fit: null }, b.sunDistAu, b.distAu, 0);
        assert.ok(Math.abs(jpl - row.mag) < 0.1, `${id} mag ${jpl} ${row.mag}`);
      }
      checked++;
    }
  }
  assert.ok(checked >= 12, `${checked} rows`);
});

test('the edge of validDays is under 10 arcmin, of shownDays under 1 degree', () => {
  const reference = readSource('reference.json');
  for (const body of data.bodies) {
    for (const set of body.sets) {
      assert.ok(set.validDays > 0, `${body.id} ${set.epochJd}`);
      for (const row of reference.vectors[body.id]) {
        if (Math.floor(Math.abs(row[0] - set.epochJd)) <= set.validDays) {
          assert.ok(errorArcmin(set, row) < 10, `${body.id} ${set.epochJd} at ${row[0]}`);
        }
        if (Math.floor(Math.abs(row[0] - set.epochJd)) <= set.shownDays) {
          assert.ok(errorArcmin(set, row) < 60, `${body.id} ${set.epochJd} at ${row[0]}`);
        }
      }
    }
  }
});

test('validity and missing parameters', () => {
  const set = { epochJd: 1000, validDays: 100, shownDays: 400 };
  assert.equal(validity(set, 1100), 'ok');
  assert.equal(validity(set, 1400), 'approximate');
  assert.equal(validity(set, 1401), 'none');
  assert.equal(magnitudeOf({ type: 'comet', M1: null, K1: null }, 1, 1, 0), null);
  assert.equal(magnitudeOf({ type: 'asteroid', H: 3, G: null }, 1, 1, 0), null);
  assert.equal(magnitudeOf({ type: 'asteroid', H: 3, G: 0.1 }, 1, 1, 0), 3);
});

test('the source: search, rows, notices and dates without an orbit', () => {
  const sky = createSmallBodies(data);
  const source = createSmallBodySource(sky, data);
  assert.equal(source.search('halley')[0].id, '1p');
  assert.equal(source.search('67p')[0].id, '67p');
  assert.equal(source.search('Ceres')[0].id, 'ceres');
  assert.equal(source.search('c/2020 f3')[0].id, 'c2020f3');
  assert.equal(source.position('ceres', [0, 0, 0]), null);

  sky.update(Date.UTC(2020, 6, 15), 40, -105);
  assert.equal(source.notice('c2020f3'), 'Tail length is illustrative.');
  assert.ok(source.position('c2020f3', [0, 0, 0]));
  assert.ok(source.rows('c2020f3').some((r) => r.label === 'Magnitude' && r.note === 'fit to observations'));
  // Halley between apparitions has no usable set.
  sky.update(Date.UTC(2030, 0, 1), 40, -105);
  assert.equal(source.notice('1p'), 'No reliable orbit for this date.');
  assert.equal(source.position('1p', [0, 0, 0]), null);
  assert.equal(source.pickables()[0].mag[sky.bodies.findIndex((b) => b.id === '1p')], 99);
  assert.ok(source.rows('1p').some((r) => r.label === 'Perihelion'));
});

test('names are split from designations', () => {
  assert.deepEqual(splitName('C/1995 O1 (Hale-Bopp)'), { name: 'Hale-Bopp', designation: 'C/1995 O1' });
  assert.deepEqual(splitName('1P/Halley'), { name: 'Halley', designation: '1P' });
  assert.deepEqual(splitName('1 Ceres (A801 AA)'), { name: 'Ceres', designation: '1' });
});

test('no position is shown unannounced beyond 10 arcmin, or at all beyond 1 degree', () => {
  const reference = readSource('reference.json');
  for (const body of data.bodies) {
    for (const row of reference.vectors[body.id]) {
      const set = nearestSet(body.sets, row[0]);
      const off = errorArcmin(set, row);
      if (off > 10) assert.notEqual(validity(set, row[0]), 'ok', `${body.id} at ${row[0]}`);
      if (off > 60) assert.equal(validity(set, row[0]), 'none', `${body.id} at ${row[0]}`);
    }
  }
});

test('the inspector states the element epoch', () => {
  const sky = createSmallBodies(data);
  sky.update(Date.UTC(2024, 0, 1), 40, -105);
  const source = createSmallBodySource(sky, data);
  for (const { id } of data.bodies) {
    const row = source.rows(id).find((r) => r.label === 'Element epoch');
    assert.ok(row && Number.isFinite(row.value), id);
  }
});

// Observed total magnitudes, all from the Fachgruppe Kometen (VdS), the source of the fits:
//   C/2020 F3, about 15 July 2020: observer file koj_2020/c2020f3/20f3.obs, 1.7 and 1.8 (CCD),
//     1.2 (binocular) on 14-15 July.
//   C/1995 O1: koj_1997/c1995o1/95o1eaus.htm, "the peak brightness is now very certain, being
//     -0.7 mag +- 0.1". (The -1.8 often quoted is above what that analysis allows.)
//   C/2023 A3, 11 October 2024: koj_2024/c2023a3/23a3.obs, -0.5 (A. Kammerer, 6x30 binocular).
const OBSERVED = [
  { id: 'c2020f3', utc: Date.UTC(2020, 6, 15), mag: 1.6, within: 1.2 },
  { id: 'c1995o1', utc: Date.UTC(1997, 3, 1), mag: -0.7, within: 0.3 },
  { id: 'c2023a3', utc: Date.UTC(2024, 9, 12), mag: -0.3, within: 0.7 },
];

test('great comets are as bright as they were observed', () => {
  const sky = createSmallBodies(data);
  const source = createSmallBodySource(sky, data);
  for (const { id, utc, mag, within } of OBSERVED) {
    sky.update(utc, 40, -105);
    const got = sky.byId(id).mag;
    console.log(id, got.toFixed(2));
    assert.ok(Math.abs(got - mag) <= within, `${id}: ${got.toFixed(2)} against ${mag}`);
    assert.ok(source.rows(id).some((r) => r.note === 'fit to observations'), id);
  }
  sky.update(Date.UTC(2024, 3, 1), 40, -105);
  assert.ok(source.rows('12p').some((r) => r.note === 'brightness uncertain'));
});

// Daily comet magnitudes from 1990 to 2040 while shown, null otherwise and during the observed
// forward-scattering surge of C/2023 A3, which really is about 1 mag a day.
function* dailySteps() {
  const sky = createSmallBodies(data);
  const comets = data.bodies.filter((b) => b.type === 'comet');
  const last = new Map();
  for (let utc = Date.UTC(1990, 0, 1); utc < Date.UTC(2041, 0, 1); utc += 86400000) {
    sky.update(utc, 40, -105);
    const jd = 2440587.5 + utc / 86400000;
    for (const body of comets) {
      const b = sky.byId(body.id);
      const s = body.fit?.scattering;
      const surge = s && jd - b.set.tpJd > s.fromDays && jd - b.set.tpJd < s.toDays + 1;
      const mag = b.validity === 'none' || surge ? null : b.mag;
      const [before = null, beforeThat = null] = last.get(body.id) ?? [];
      last.set(body.id, [mag, before]);
      yield { id: body.id, date: new Date(utc).toISOString().slice(0, 10), mag, before, beforeThat };
    }
  }
}

// A step is a day's change unlike the day before it; a comet near perihelion changes fast but evenly.
// A step, not the daily change: the published law of C/2020 F3 itself reaches 0.31 mag a day.
test('no comet magnitude has a step of more than 0.3', () => {
  for (const { id, date, mag, before, beforeThat } of dailySteps()) {
    if (mag === null || before === null || beforeThat === null) continue;
    const step = mag - before - (before - beforeThat);
    assert.ok(Math.abs(step) <= 0.3, `${id} ${date}: ${step.toFixed(2)}`);
  }
});

test('outside the observed span the fit carries on, marked uncertain', () => {
  const sky = createSmallBodies(data);
  const source = createSmallBodySource(sky, data);
  sky.update(Date.UTC(2021, 0, 15), 40, -105);
  assert.ok(source.rows('c2020f3').some((r) => r.note === 'brightness uncertain'));
});
