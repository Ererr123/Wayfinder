import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HORIZON_STORAGE_KEY,
  clearCustomHorizon,
  loadCustomHorizon,
  parseHorizonCsv,
  parseHorizonInput,
  parseHorizonJson,
  sampleCustomHorizon,
  saveCustomHorizon,
} from '../../src/js/ui/horizon-import.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('parseHorizonJson validates, wraps azimuths, deduplicates keeping higher alt, and sorts', () => {
  const raw = JSON.stringify({
    name: 'My Backyard',
    points: [[270, 8], [0, 5], [360, 7], [90, 12], [180, 3]],
  });
  const res = parseHorizonJson(raw);
  assert.equal(res.ok, true);
  assert.equal(res.profile.name, 'My Backyard');
  assert.deepEqual(res.profile.points, [
    [0, 7],
    [90, 12],
    [180, 3],
    [270, 8],
  ]);

  assert.equal(parseHorizonJson('{bad').ok, false);
  assert.equal(parseHorizonJson('{"points":[[0,5]]}').ok, false);
  assert.equal(parseHorizonJson('{"points":[[0,95],[90,10]]}').ok, false);
  assert.equal(parseHorizonJson('{"points":[[0,-15],[90,10]]}').ok, false);
  assert.equal(parseHorizonJson('[]').ok, false);
});

test('parseHorizonCsv handles comments, name metadata, headers, and validation errors', () => {
  const csv = [
    '# name: Rooftop West',
    'azimuth,altitude',
    '0, 4.5',
    '90, 14',
    '180, 2',
    '270, 10',
  ].join('\n');
  const res = parseHorizonCsv(csv);
  assert.equal(res.ok, true);
  assert.equal(res.profile.name, 'Rooftop West');
  assert.equal(res.profile.points.length, 4);

  assert.equal(parseHorizonCsv('0,4\nbad,line').ok, false);
  assert.equal(parseHorizonCsv('0').ok, false);
  assert.equal(parseHorizonInput('   ').ok, false);
  assert.equal(parseHorizonInput('{"name":"JSON","points":[[0,1],[180,5]]}').profile.name, 'JSON');
  assert.equal(parseHorizonInput('0,1\n180,5', { name: 'CSV' }).profile.name, 'CSV');
});

test('sampleCustomHorizon interpolates smoothly and wraps across 360° -> 0°', () => {
  const profile = {
    name: 'Test',
    points: [[10, 2], [190, 10]],
  };
  assert.equal(sampleCustomHorizon(profile, 10), 2);
  assert.equal(sampleCustomHorizon(profile, 100), 6);
  assert.equal(sampleCustomHorizon(profile, 190), 10);
  // Halfway around the wrap from 190° through 360°/0° to 10° is az = 280°.
  assert.equal(sampleCustomHorizon(profile, 280), 6);
  assert.equal(sampleCustomHorizon(profile, -80), 6);
});

test('save/load/clear custom horizon round-trips cleanly through storage', () => {
  const storage = createMemoryStorage();
  assert.equal(loadCustomHorizon(storage), null);

  const saved = saveCustomHorizon({ name: 'Yard', points: [[0, 4], [180, 9]] }, storage);
  assert.equal(saved.ok, true);
  assert.ok(storage.getItem(HORIZON_STORAGE_KEY));

  const loaded = loadCustomHorizon(storage);
  assert.equal(loaded.name, 'Yard');
  assert.deepEqual(loaded.points, [[0, 4], [180, 9]]);

  clearCustomHorizon(storage);
  assert.equal(loadCustomHorizon(storage), null);
});
