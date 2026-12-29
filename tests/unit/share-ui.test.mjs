import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMat3, azAltToWorld } from '../../src/js/astro/frames.js';
import { createSkyModel } from '../../src/js/astro/sky-model.js';
import { DEFAULT_SETTINGS } from '../../src/js/state/settings.js';
import { buildLink, parseLink } from '../../src/js/state/share-link.js';
import { contentRows, copyText, isAddress, layersText, linkState } from '../../src/js/ui/share.js';

const snapshot = {
  utcMs: Date.UTC(2026, 11, 16, 1, 0, 5), rate: 0, lat: 40.123456, lon: -105.987654,
  az: 135, alt: 42, fov: 8, select: 'body:saturn', settings: DEFAULT_SETTINGS,
};
const BASE = 'https://example.test/sky/?test=1';

const eqjOf = (az, alt, lat, lon) => {
  const model = createSkyModel();
  model.update(snapshot.utcMs, lat, lon);
  const m = model.state.eqjToWorld;
  const transposed = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
  return applyMat3(transposed, azAltToWorld(az, alt, [0, 0, 0]), [0, 0, 0]);
};

test('the rounded site frames the same stars', () => {
  const state = linkState(snapshot);
  const meant = eqjOf(snapshot.az, snapshot.alt, snapshot.lat, snapshot.lon);
  const got = eqjOf(state.az, state.alt, 40.12, -105.99);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(meant[i] - got[i]) < 1e-9);
  assert.notEqual(state.az, snapshot.az);
});

test('leaving the location out drops the site and the az and alt', () => {
  const { url, contents } = buildLink(BASE, linkState(snapshot), { location: 'none' });
  const query = new URL(url).searchParams;
  for (const key of ['lat', 'lon', 'az', 'alt', 'test']) assert.equal(query.has(key), false, key);
  const link = parseLink(url);
  assert.ok(link.raHours >= 0 && link.decDeg !== undefined);
  const rows = contentRows(contents, snapshot, { selectionName: 'Saturn' });
  assert.deepEqual(rows.map((r) => r.label), ['Time', 'Location', 'View', 'Selected object', 'Layers']);
  assert.equal(rows[0].value, '16 December 2026, 01:00:05 UTC');
  assert.equal(rows[1].value, 'Not included');
  assert.equal(rows[3].value, 'Saturn');
});

test('with the location, the list shows it rounded', () => {
  const { contents } = buildLink(BASE, linkState(snapshot));
  const rows = contentRows(contents, snapshot);
  assert.equal(rows[1].value, '40.12° N, 105.99° W');
  assert.equal(rows[3].value, 'body:saturn');
});

test('layers read as names, not keys', () => {
  const text = layersText({ ...DEFAULT_SETTINGS, equator: false, bortle: 5, magnitudeLimit: 6 });
  assert.match(text, /^Atmosphere, Stars, Milky Way, Bloom, Landscape, Constellation lines, /);
  assert.match(text, /Light pollution class 5, faintest magnitude 6\.0\.$/);
  assert.equal(layersText({ gridGalactic: true, bortle: 3, magnitudeLimit: null }),
    'Galactic grid. Light pollution class 3, faintest magnitude automatic.');
});

test('a page opened from disk has no address', () => {
  const { url } = buildLink('file:///C:/somewhere/index.html', linkState(snapshot));
  assert.equal(isAddress(url), false);
  assert.equal(isAddress(buildLink(BASE, linkState(snapshot)).url), true);
});

test('copying reports a missing or refusing clipboard', async () => {
  const taken = [];
  assert.equal(await copyText('a', { writeText: async (t) => taken.push(t) }), true);
  assert.deepEqual(taken, ['a']);
  assert.equal(await copyText('a', undefined), false);
  assert.equal(await copyText('a', { writeText: () => Promise.reject(new Error('denied')) }), false);
});
