import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clearSbdbCache,
  loadSbdbCache,
  saveSbdbCache,
  SBDB_CACHE_FORMAT,
  SBDB_CACHE_KEY,
  validateSbdbElements,
} from '../../src/js/data/sbdb-cache.js';

const bundledElements = JSON.parse(
  readFileSync(new URL('../../public/data/small-bodies/elements.json', import.meta.url), 'utf8'),
);

function memoryStorage(initial = null) {
  const map = new Map(initial ? [[SBDB_CACHE_KEY, initial]] : []);
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

const samplePayload = {
  format: SBDB_CACHE_FORMAT,
  source: {
    source: 'NASA/JPL Solar System Dynamics: SBDB and Horizons APIs',
    terms: 'Public domain',
    retrieved: '2026-12-31',
  },
  bodies: [
    {
      id: 'c2023a3',
      name: 'C/2023 A3 (Tsuchinshan-ATLAS)',
      type: 'comet',
      source: 'JPL SBDB (live osculating)',
      retrieved: '2026-12-31',
      H: null,
      G: null,
      M1: 8.9,
      K1: 5.5,
      fit: null,
      sets: [
        {
          epochJd: 2460581.5,
          e: 1.0000209,
          q: 0.3914229,
          i: 139.1105,
          node: 21.5594,
          peri: 308.491,
          tpJd: 2460581.242,
          validDays: 180,
          shownDays: 540,
        },
      ],
    },
  ],
};

test('SBDB cache key matches specification', () => {
  assert.equal(SBDB_CACHE_KEY, 'wayfinder:sbdb-elements:v1');
});

test('validateSbdbElements accepts the bundled elements.json payload', () => {
  const valid = validateSbdbElements(bundledElements);
  assert.ok(valid);
  assert.equal(valid.format, 1);
  assert.equal(valid.bodies.length, bundledElements.bodies.length);
  assert.ok(valid.bodies.some((b) => b.id === 'c2023a3' && b.fit && b.fit.segments.length > 0));
});

test('saveSbdbCache, loadSbdbCache, and clearSbdbCache round-trip cleanly', () => {
  const storage = memoryStorage();
  const getStorage = () => storage;

  assert.equal(loadSbdbCache({ getStorage }), null);
  assert.equal(saveSbdbCache(samplePayload, { getStorage }), true);
  assert.ok(storage.map.has(SBDB_CACHE_KEY));

  const loaded = loadSbdbCache({ getStorage });
  assert.deepEqual(loaded, samplePayload);

  assert.equal(clearSbdbCache({ getStorage }), true);
  assert.equal(storage.map.has(SBDB_CACHE_KEY), false);
  assert.equal(loadSbdbCache({ getStorage }), null);
});

test('invalid JSON, wrong format, and malformed bodies are rejected safely', () => {
  const badTexts = [
    '',
    'not-json',
    'null',
    '42',
    '[]',
    JSON.stringify({ format: 2, bodies: samplePayload.bodies }),
    JSON.stringify({ format: 1, bodies: [] }),
    JSON.stringify({ format: 1, bodies: 'nope' }),
    JSON.stringify({
      format: 1,
      bodies: [{ ...samplePayload.bodies[0], type: 'planet' }],
    }),
    JSON.stringify({
      format: 1,
      bodies: [{ ...samplePayload.bodies[0], sets: [{ epochJd: 1, e: -0.1, q: 1, i: 10, node: 0, peri: 0, tpJd: 1 }] }],
    }),
    JSON.stringify({
      format: 1,
      bodies: [{ ...samplePayload.bodies[0], sets: [{ epochJd: 1, e: 0.1, q: 0, i: 10, node: 0, peri: 0, tpJd: 1 }] }],
    }),
    JSON.stringify({
      format: 1,
      bodies: [{ ...samplePayload.bodies[0], sets: [{ epochJd: 1, e: 0.1, q: 1, i: 185, node: 0, peri: 0, tpJd: 1 }] }],
    }),
  ];

  for (const text of badTexts) {
    const storage = memoryStorage(text);
    assert.equal(loadSbdbCache({ getStorage: () => storage }), null, text);
  }

  const storage = memoryStorage();
  assert.equal(saveSbdbCache({ format: 2, bodies: [] }, { getStorage: () => storage }), false);
  assert.equal(storage.map.size, 0);
});

test('validateSbdbElements drops individual invalid or duplicate bodies while keeping valid ones', () => {
  const mixed = {
    format: 1,
    bodies: [
      { id: 'bad', name: 'Bad', type: 'asteroid', sets: [] },
      samplePayload.bodies[0],
      { ...samplePayload.bodies[0], name: 'Duplicate C/2023 A3' },
    ],
  };
  const valid = validateSbdbElements(mixed);
  assert.ok(valid);
  assert.equal(valid.bodies.length, 1);
  assert.equal(valid.bodies[0].id, 'c2023a3');
  assert.equal(valid.bodies[0].name, 'C/2023 A3 (Tsuchinshan-ATLAS)');
});

test('storage errors and missing localStorage are handled without throwing', () => {
  const throwing = () => { throw new Error('SecurityError'); };
  assert.equal(loadSbdbCache({ getStorage: throwing }), null);
  assert.equal(saveSbdbCache(samplePayload, { getStorage: throwing }), false);
  assert.equal(clearSbdbCache({ getStorage: throwing }), false);

  const missing = () => undefined;
  assert.equal(loadSbdbCache({ getStorage: missing }), null);
  assert.equal(saveSbdbCache(samplePayload, { getStorage: missing }), false);
  assert.equal(clearSbdbCache({ getStorage: missing }), false);

  const quota = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => { throw new Error('denied'); },
  };
  assert.equal(loadSbdbCache({ getStorage: () => quota }), null);
  assert.equal(saveSbdbCache(samplePayload, { getStorage: () => quota }), false);
  assert.equal(clearSbdbCache({ getStorage: () => quota }), false);
});
