import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TOURS, TOUR_IDS, getTour, getTourStop } from '../../src/js/data/tours.js';
import { BODIES } from '../../src/js/data/bodies.js';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';

const ALLOWED_MODES = new Set(['body', 'planet-moons', 'star', 'system', 'neighborhood', 'dso', 'exotic', 'cluster']);

test('all 4 required curated tours exist with unique IDs and valid stops', () => {
  assert.deepEqual([...TOUR_IDS], [
    'tonights-highlights',
    'orion-star-factory',
    'nearest-exoplanets',
    'outer-moon-families',
  ]);
  for (const tour of TOURS) {
    assert.equal(getTour(tour.id), tour);
    assert.ok(tour.title.length > 0);
    assert.ok(tour.description.length > 10);
    assert.ok(tour.stops.length >= 4);
    assert.equal(getTourStop(tour.id, 0), tour.stops[0]);
    assert.equal(getTourStop(tour.id, 999), null);
    const seen = new Set();
    for (const stop of tour.stops) {
      assert.ok(!seen.has(stop.id), `duplicate stop id ${stop.id}`);
      seen.add(stop.id);
      assert.ok(stop.token.includes(':'), `invalid token ${stop.token}`);
      assert.ok(ALLOWED_MODES.has(stop.mode3d), `invalid mode3d ${stop.mode3d}`);
      assert.ok(stop.fovDeg > 0 && stop.fovDeg <= 120);
      assert.ok(stop.summary.length > 20);
    }
  }
  assert.equal(getTour('missing'), null);
});

test('every tour stop token resolves against real Wayfinder catalogs', async () => {
  const bodyIds = new Set(BODIES.map((b) => b.id));
  const dsoRaw = JSON.parse(fs.readFileSync(new URL('../../public/data/deep-sky/objects.json', import.meta.url), 'utf8'));
  const dsoIds = new Set((dsoRaw.objects ?? dsoRaw).map((o) => o.id));
  const exoRaw = JSON.parse(fs.readFileSync(new URL('../../public/data/systems/exoplanets.json', import.meta.url), 'utf8'));
  const exoNames = new Set((exoRaw.hosts ?? []).map((h) => h.n));

  const cat = await loadStarCatalog({
    baseUrl: './public/',
    fetchFn: async (url) => {
      const buf = fs.readFileSync(url);
      return {
        ok: true,
        json: async () => JSON.parse(buf.toString('utf8')),
        arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      };
    },
  });

  for (const tour of TOURS) {
    for (const stop of tour.stops) {
      const [kind, id] = stop.token.split(':');
      if (kind === 'body') {
        assert.ok(bodyIds.has(id), `unknown body ${id} in ${tour.id}/${stop.id}`);
      } else if (kind === 'dso') {
        assert.ok(dsoIds.has(id), `unknown DSO ${id} in ${tour.id}/${stop.id}`);
      } else if (kind === 'exosystem') {
        assert.ok(exoNames.has(id), `unknown exoplanet host ${id} in ${tour.id}/${stop.id}`);
      } else if (kind === 'star') {
        const hip = Number(id.replace(/^hip/, ''));
        assert.ok(Number.isInteger(hip) && cat.hipOwner(hip) >= 0, `unknown star ${id} in ${tour.id}/${stop.id}`);
      } else {
        assert.fail(`unexpected kind ${kind} in ${stop.token}`);
      }
    }
  }
});
