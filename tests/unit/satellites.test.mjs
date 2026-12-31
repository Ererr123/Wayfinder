import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  approximateSatelliteMag,
  earthShadowFraction,
  findUpcomingPasses,
  isSunlit,
  parseTleText,
  propagateSatellite,
  tleEpochMs,
  validateTlePair,
} from '../../src/js/astro/satellites.js';
import { applyMat3, azAltToWorld, worldToAzAlt } from '../../src/js/astro/frames.js';
import { createSkyModel } from '../../src/js/astro/sky-model.js';
import { createSatelliteSource } from '../../src/js/objects/satellite-source.js';
import { createObjectRegistry } from '../../src/js/objects/registry.js';
import { sunPos, jday } from 'satellite.js';

const snapshotText = readFileSync(
  new URL('../../public/data/satellites/tle-snapshot.json', import.meta.url),
  'utf8',
);
const snapshot = JSON.parse(snapshotText);
const SNAPSHOT_EPOCH_MS = Date.parse('2026-12-30T14:00:00Z');
const LAT = 40.015;
const LON = -105.27;

test('tle-snapshot.json has valid schema and checksummed TLEs for all 6 satellites', () => {
  assert.equal(snapshot.format, 1);
  assert.equal(typeof snapshot.source, 'string');
  assert.equal(typeof snapshot.retrievedAt, 'string');
  assert.ok(Array.isArray(snapshot.satellites));
  assert.equal(snapshot.satellites.length, 6);

  const ids = new Set(snapshot.satellites.map((s) => s.id));
  for (const required of ['iss', 'css', 'hst', 'noaa19', 'terra', 'aqua']) {
    assert.ok(ids.has(required), `missing satellite id: ${required}`);
  }

  for (const sat of snapshot.satellites) {
    assert.equal(typeof sat.noradId, 'number');
    assert.equal(typeof sat.name, 'string');
    assert.equal(typeof sat.category, 'string');
    assert.ok(validateTlePair(sat.line1, sat.line2), `invalid TLE checksum for ${sat.name}`);
    const epochMs = tleEpochMs(sat.line1);
    assert.ok(Number.isFinite(epochMs), `bad epoch for ${sat.name}`);
  }
});

test('validateTlePair rejects corrupted lines and parseTleText reads 3-line CelesTrak text', () => {
  const iss = snapshot.satellites.find((s) => s.id === 'iss');
  const bad = iss.line1.slice(0, 68) + ((Number(iss.line1[68]) + 1) % 10);
  assert.equal(validateTlePair(bad, iss.line2), false);

  const text = `${iss.name}\n${iss.line1}\n${iss.line2}\n`;
  const parsed = parseTleText(text, { existingByNorad: new Map([[iss.noradId, iss]]) });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, 'iss');
  assert.equal(parsed[0].noradId, 25544);
  assert.equal(parsed[0].magRef, iss.magRef);
});

test('propagateSatellite yields physical LEO parameters and frame-consistent EQJ/World vectors', () => {
  const sky = createSkyModel();
  sky.update(SNAPSHOT_EPOCH_MS, LAT, LON);

  for (const sat of snapshot.satellites) {
    const st = propagateSatellite(sat, SNAPSHOT_EPOCH_MS, LAT, LON, {
      eqjToWorld: sky.state.eqjToWorld,
    });
    assert.ok(st, `propagation returned null for ${sat.name}`);
    assert.ok(st.altitudeKm > 300 && st.altitudeKm < 1000, `${sat.name} alt=${st.altitudeKm}`);
    assert.ok(st.speedKmS > 7.2 && st.speedKmS < 8.0, `${sat.name} speed=${st.speedKmS}`);
    assert.ok(st.periodMin > 88 && st.periodMin < 105, `${sat.name} period=${st.periodMin}`);
    assert.ok(st.azDeg >= 0 && st.azDeg < 360);
    assert.ok(st.altDeg >= -90 && st.altDeg <= 90);
    assert.ok(st.rangeKm >= st.altitudeKm - 20);
    assert.ok(st.shadowFraction >= 0 && st.shadowFraction <= 1);
    assert.equal(st.sunlit, st.shadowFraction < 1);

    const eqjLen = Math.hypot(...st.posEqj);
    const worldLen = Math.hypot(...st.posWorld);
    assert.ok(Math.abs(eqjLen - 1) < 1e-9);
    assert.ok(Math.abs(worldLen - 1) < 1e-9);

    const roundtripWorld = applyMat3(sky.state.eqjToWorld, st.posEqj, [0, 0, 0]);
    const [rtAz, rtAlt] = worldToAzAlt(roundtripWorld, [0, 0]);
    const dAlt = Math.abs(rtAlt - st.altDeg);
    assert.ok(dAlt < 1e-6, `${sat.name} alt roundtrip diff=${dAlt}`);
    if (Math.abs(st.altDeg) < 89) {
      let dAz = Math.abs(rtAz - st.azDeg);
      if (dAz > 180) dAz = 360 - dAz;
      assert.ok(dAz < 1e-5, `${sat.name} az roundtrip diff=${dAz}`);
    }

    const expectedWorld = azAltToWorld(st.azDeg, st.altDeg, [0, 0, 0]);
    assert.ok(Math.abs(expectedWorld[0] - st.posWorld[0]) < 1e-12);
  }
});

test('isSunlit and earthShadowFraction match anti-solar vs sunward LEO geometry', () => {
  const { rsun } = sunPos(jday(new Date(SNAPSHOT_EPOCH_MS)));
  const rMag = Math.hypot(rsun.x, rsun.y, rsun.z);
  const rOrb = 6791; // ~420 km altitude
  const sunward = {
    x: (rsun.x / rMag) * rOrb,
    y: (rsun.y / rMag) * rOrb,
    z: (rsun.z / rMag) * rOrb,
  };
  const shadowSide = {
    x: -sunward.x,
    y: -sunward.y,
    z: -sunward.z,
  };
  assert.equal(earthShadowFraction(sunward, SNAPSHOT_EPOCH_MS), 0);
  assert.equal(isSunlit(sunward, SNAPSHOT_EPOCH_MS), true);
  assert.equal(earthShadowFraction(shadowSide, SNAPSHOT_EPOCH_MS), 1);
  assert.equal(isSunlit(shadowSide, SNAPSHOT_EPOCH_MS), false);
});

test('approximateSatelliteMag scales correctly by range and handles null magRef', () => {
  assert.equal(approximateSatelliteMag(-1.8, 1000), -1.8);
  assert.ok(Math.abs(approximateSatelliteMag(-1.8, 500) - (-1.8 + 5 * Math.log10(0.5))) < 1e-9);
  assert.equal(approximateSatelliteMag(null, 500), null);
});

test('findUpcomingPasses finds valid ISS passes over 24 hours', () => {
  const iss = snapshot.satellites.find((s) => s.id === 'iss');
  const passes = findUpcomingPasses(iss, SNAPSHOT_EPOCH_MS, LAT, LON, {
    hours: 24,
    minAltDeg: 10,
    stepSec: 20,
  });
  assert.ok(passes.length >= 1, 'expected at least one ISS pass >10 deg in 24h');
  for (let i = 0; i < passes.length; i++) {
    const p = passes[i];
    assert.ok(p.riseMs <= p.maxMs && p.maxMs <= p.setMs);
    assert.ok(p.maxAltDeg >= 10 && p.maxAltDeg <= 90);
    assert.ok(p.riseAzDeg >= 0 && p.riseAzDeg < 360);
    assert.ok(p.maxAzDeg >= 0 && p.maxAzDeg < 360);
    assert.ok(p.setAzDeg >= 0 && p.setAzDeg < 360);
    assert.equal(typeof p.sunlit, 'boolean');
    assert.ok(p.durationSec > 30 && p.durationSec < 1500);
    if (i > 0) assert.ok(p.riseMs > passes[i - 1].setMs);

    const atMax = propagateSatellite(iss, p.maxMs, LAT, LON);
    assert.ok(Math.abs(atMax.altDeg - p.maxAltDeg) < 0.01);
  }
});

test('createSatelliteSource integrates with registry, search, rows, events, and pickables', async () => {
  const src = createSatelliteSource(snapshot);
  assert.equal(src.kind, 'satellite');
  assert.equal(src.has('iss'), true);
  assert.equal(src.position('iss', [0, 0, 0]), null);

  assert.equal(src.search('hubble')[0].id, 'hst');
  assert.equal(src.search('25544')[0].id, 'iss');
  assert.equal(src.search('tianhe')[0].id, 'css');
  assert.equal(src.search('weather')[0].id, 'noaa19');

  src.update(SNAPSHOT_EPOCH_MS, LAT, LON);
  const pos = src.position('iss', [0, 0, 0]);
  assert.ok(pos && Math.abs(Math.hypot(...pos) - 1) < 1e-6);

  const registry = createObjectRegistry([src]);
  const hits = await registry.search('ISS');
  assert.equal(hits[0].kind, 'satellite');
  assert.equal(hits[0].id, 'iss');

  const sky = createSkyModel();
  sky.update(SNAPSHOT_EPOCH_MS, LAT, LON);
  const desc = registry.describe({ kind: 'satellite', id: 'iss' }, {
    utcMs: SNAPSHOT_EPOCH_MS,
    latDeg: LAT,
    lonDeg: LON,
    sky: sky.state,
  });
  assert.equal(desc.title.name, 'ISS (ZARYA)');
  assert.ok(desc.rows.some((r) => r.label === 'Altitude' && r.type === 'km'));
  assert.ok(desc.rows.some((r) => r.label === 'TLE epoch' && r.type === 'instant'));
  assert.ok(desc.events && (desc.events.kind === 'rises' || desc.events.kind === 'never'));

  const [pickSet] = src.pickables();
  assert.equal(pickSet.count, 6);
  assert.equal(pickSet.pos.length, 18);
});

test('refreshFromCelestrak handles live success and offline fallback gracefully', async () => {
  const src = createSatelliteSource(snapshot);
  src.update(SNAPSHOT_EPOCH_MS, LAT, LON);

  const iss = snapshot.satellites.find((s) => s.id === 'iss');
  const okRes = await src.refreshFromCelestrak({
    noradIds: [25544],
    fetchFn: async () => ({
      ok: true,
      status: 200,
      text: async () => `${iss.name}\n${iss.line1}\n${iss.line2}\n`,
    }),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.count, 6);
  assert.equal(src.sourceLabel, 'CelesTrak GP/TLE (live)');

  const offRes = await src.refreshFromCelestrak({
    fetchFn: async () => {
      throw new TypeError('network down');
    },
  });
  assert.equal(offRes.ok, false);
  assert.match(offRes.error, /offline|unreachable/i);
  assert.equal(src.satellites.length, 6);
  assert.ok(src.position('iss', [0, 0, 0]));
});
