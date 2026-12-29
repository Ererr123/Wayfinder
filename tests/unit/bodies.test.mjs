import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MARIA, SMALL_FEATURES } from '../../src/js/data/moon-features.js';

const gazetteer = JSON.parse(readFileSync(new URL('../fixtures/moon-features.json', import.meta.url))).features;
const find = (name) => gazetteer.find((f) => f.name === name);
const halfBox = (f) => [f.box.lonWidth / 2 * Math.cos(f.lat * Math.PI / 180), f.box.latHeight / 2];

test('Moon features sit where the Gazetteer puts them', () => {
  const features = [
    ...MARIA.filter((m) => m.name !== 'Oceanus Procellarum').map((m) => [m, [m.a, m.b]]),
    ...SMALL_FEATURES.map((s) => [s, [s.radius]]),
  ];
  assert.equal(features.length, 29);
  for (const [feature, size] of features) {
    const ref = find(feature.name);
    assert.ok(ref, feature.name);
    const dLon = (feature.lon - ref.lon) * Math.cos(ref.lat * Math.PI / 180);
    assert.ok(Math.hypot(dLon, feature.lat - ref.lat) < 2, `${feature.name} position`);
    // a runs east to west and b north to south; a crater has one radius, checked against the mean.
    const [a, b] = halfBox(ref);
    const want = size.length === 2 ? [a, b] : [(a + b) / 2];
    size.forEach((got, i) => assert.ok(Math.abs(got / want[i] - 1) < 0.25, `${feature.name} size ${i}: ${got} ${want[i]}`));
  }
});
