import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  fetchSbdbBrightObjects,
  fetchSbdbObject,
  mergeSmallBodies,
  refreshSmallBodies,
  sbdbQueryRowToWayfinderBody,
  sbdbRecordToWayfinderBody,
  slugifySbdbId,
} from '../../src/js/astro/sbdb-refresh.js';
import { createSmallBodies } from '../../src/js/astro/small-bodies.js';

const elementsData = JSON.parse(
  readFileSync(new URL('../../public/data/small-bodies/elements.json', import.meta.url), 'utf8'),
);

const SAMPLE_COMET_PAYLOAD = {
  object: { fullname: 'C/2023 A3 (Tsuchinshan-ATLAS)', des: '2023 A3', kind: 'cu' },
  orbit: {
    epoch: '2460581.5',
    elements: [
      { name: 'e', value: '1.000020905949605' },
      { name: 'q', value: '0.3914229274543723' },
      { name: 'i', value: '139.1105452352405' },
      { name: 'om', value: '21.559459019498' },
      { name: 'w', value: '308.4910676808218' },
      { name: 'tp', value: '2460581.242044461' },
    ],
  },
  phys_par: [
    { name: 'M1', value: '8.9' },
    { name: 'K1', value: '5.5' },
  ],
};

const SAMPLE_ASTEROID_PAYLOAD = {
  object: { fullname: '4 Vesta (A807 FA)', des: '4', kind: 'an' },
  orbit: {
    epoch: '2461000.5',
    elements: [
      { name: 'e', value: '0.0901' },
      { name: 'a', value: '2.3613' },
      { name: 'i', value: '7.144' },
      { name: 'om', value: '103.702' },
      { name: 'w', value: '151.529' },
      { name: 'ma', value: '28.5' },
      { name: 'n', value: '0.2715' },
    ],
  },
  phys_par: [
    { name: 'H', value: '3.25' },
    { name: 'G', value: '0.32' },
  ],
};

test('slugifySbdbId matches Wayfinder elements.json ids', () => {
  assert.equal(slugifySbdbId('1P/Halley'), '1p');
  assert.equal(slugifySbdbId('67P/Churyumov-Gerasimenko'), '67p');
  assert.equal(slugifySbdbId('C/2023 A3 (Tsuchinshan-ATLAS)'), 'c2023a3');
  assert.equal(slugifySbdbId('1 Ceres (A801 AA)'), 'ceres');
  assert.equal(slugifySbdbId('4 Vesta (A807 FA)'), 'vesta');
});

test('sbdbRecordToWayfinderBody matches elements.json schema and runs in createSmallBodies', () => {
  const comet = sbdbRecordToWayfinderBody(SAMPLE_COMET_PAYLOAD, { retrieved: '2026-12-30' });
  assert.equal(comet.id, 'c2023a3');
  assert.equal(comet.type, 'comet');
  assert.equal(comet.H, null);
  assert.equal(comet.G, null);
  assert.equal(comet.M1, 8.9);
  assert.equal(comet.K1, 5.5);
  assert.equal(comet.fit, null);
  assert.equal(comet.sets.length, 1);
  assert.equal(comet.sets[0].node, 21.559459019498);
  assert.equal(comet.sets[0].peri, 308.4910676808218);

  const asteroid = sbdbRecordToWayfinderBody(SAMPLE_ASTEROID_PAYLOAD, { retrieved: '2026-12-30' });
  assert.equal(asteroid.id, 'vesta');
  assert.equal(asteroid.type, 'asteroid');
  assert.equal(asteroid.H, 3.25);
  assert.equal(asteroid.G, 0.32);
  assert.ok(Math.abs(asteroid.sets[0].q - 2.3613 * (1 - 0.0901)) < 1e-9);
  assert.ok(Math.abs(asteroid.sets[0].tpJd - (2461000.5 - 28.5 / 0.2715)) < 1e-9);

  // Verify compatibility with Wayfinder's small-bodies propagator.
  const sim = createSmallBodies({ format: 1, bodies: [comet, asteroid] });
  sim.update(Date.UTC(2024, 9, 10), 40, -105);
  const cState = sim.byId('c2023a3');
  assert.ok(cState.distAu > 0);
  assert.ok(Number.isFinite(cState.mag));
});

test('sbdbQueryRowToWayfinderBody converts sbdb_query.api rows cleanly', () => {
  const fields = ['full_name', 'spkid', 'pdes', 'kind', 'epoch', 'e', 'q', 'i', 'om', 'w', 'tp', 'ma', 'n', 'H', 'G', 'M1', 'K1'];
  const row = ['12P/Pons-Brooks', '1000063', '12P', 'cn', '2460410.5', '0.9546', '0.7808', '74.19', '255.86', '198.99', '2460421.62', null, null, null, null, '5.0', '15.0'];
  const body = sbdbQueryRowToWayfinderBody(fields, row, { retrieved: '2026-12-30' });
  assert.equal(body.id, '12p');
  assert.equal(body.type, 'comet');
  assert.equal(body.M1, 5);
  assert.equal(body.K1, 15);
  assert.equal(body.sets[0].q, 0.7808);
});

test('mergeSmallBodies preserves existing multi-epoch sets and fitted comet laws', () => {
  const existing = elementsData.bodies.find((b) => b.id === 'c2023a3');
  const origSetCount = existing.sets.length;
  const liveBody = {
    ...sbdbRecordToWayfinderBody(SAMPLE_COMET_PAYLOAD, { retrieved: '2026-12-30' }),
    sets: [{ ...sbdbRecordToWayfinderBody(SAMPLE_COMET_PAYLOAD).sets[0], epochJd: existing.sets[0].epochJd + 30 }],
  };
  const { data, added, updated } = mergeSmallBodies(elementsData, [liveBody, sbdbRecordToWayfinderBody({
    object: { fullname: 'C/2026 Z9 (Test)', des: '2026 Z9', kind: 'cu' },
    orbit: SAMPLE_COMET_PAYLOAD.orbit,
    phys_par: SAMPLE_COMET_PAYLOAD.phys_par,
  })]);
  assert.deepEqual(updated, ['c2023a3']);
  assert.deepEqual(added, ['c2026z9']);
  const merged = data.bodies.find((b) => b.id === 'c2023a3');
  assert.equal(merged.sets.length, origSetCount + 1);
  assert.ok(merged.fit && merged.fit.segments.length > 0);
});

test('fetchSbdbObject, fetchSbdbBrightObjects, and refreshSmallBodies handle errors and timeouts', async () => {
  const ok = await fetchSbdbObject('C/2023 A3', {
    fetchFn: async (url) => {
      assert.match(url, /ssd-api\.jpl\.nasa\.gov\/sbdb\.api/);
      return { ok: true, status: 200, json: async () => SAMPLE_COMET_PAYLOAD };
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.body.id, 'c2023a3');

  const queryOk = await fetchSbdbBrightObjects({
    kind: 'comet',
    limit: 5,
    fetchFn: async (url) => {
      assert.match(url, /sbdb_query\.api/);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          fields: ['full_name', 'pdes', 'kind', 'epoch', 'e', 'q', 'i', 'om', 'w', 'tp', 'M1', 'K1'],
          data: [['1P/Halley', '1P', 'cn', '2446470.9', '0.967', '0.587', '162.2', '58.86', '111.87', '2446470.96', '5.5', '8.0']],
        }),
      };
    },
  });
  assert.equal(queryOk.ok, true);
  assert.equal(queryOk.bodies[0].id, '1p');

  const httpErr = await fetchSbdbObject('bad', {
    fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }),
  });
  assert.equal(httpErr.ok, false);
  assert.match(httpErr.error, /503/);

  const offline = await fetchSbdbObject('ceres', {
    fetchFn: async () => {
      throw new TypeError('fetch failed');
    },
  });
  assert.equal(offline.ok, false);
  assert.match(offline.error, /offline|unreachable/i);

  const timedOut = await fetchSbdbObject('ceres', {
    timeoutMs: 15,
    fetchFn: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    }),
  });
  assert.equal(timedOut.ok, false);
  assert.match(timedOut.error, /timed out/i);

  const failedRefresh = await refreshSmallBodies({
    sstrs: ['ceres'],
    existingData: elementsData,
    fetchFn: async () => {
      throw new TypeError('offline');
    },
  });
  assert.equal(failedRefresh.ok, false);
  assert.equal(failedRefresh.data, elementsData);
  assert.equal(failedRefresh.errors.length, 1);
});
