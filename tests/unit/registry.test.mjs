import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';
import { createSkyModel } from '../../src/js/astro/sky-model.js';
import { raDecToVec } from '../../src/js/astro/frames.js';
import { createObjectRegistry } from '../../src/js/objects/registry.js';
import { createStarSource } from '../../src/js/objects/star-source.js';

const fetchFn = async (url) => {
  const file = await readFile(new URL(`../../public/${url.slice(2)}`, import.meta.url));
  return {
    ok: true,
    json: async () => JSON.parse(file.toString('utf8')),
    arrayBuffer: async () => new Uint8Array(file).buffer,
  };
};
const catalog = await loadStarCatalog({ baseUrl: './', fetchFn });
const stars = createStarSource(catalog);
const registry = createObjectRegistry([stars]);
const sirius = { kind: 'star', id: catalog.indexOfName('Sirius') };

const utcMs = Date.parse('2026-12-16T07:00:00Z');
const sky = createSkyModel();
sky.update(utcMs, 40, -105);
const env = { utcMs, latDeg: 40, lonDeg: -105, sky: sky.state };

const hit = (kind, id, score) => ({ kind, id, label: `${kind} ${id}`, detail: '', score });
const stub = (kind, search, extra = {}) => ({
  kind,
  search,
  has: () => true,
  title: () => ({ name: kind, also: [] }),
  position: (id, out) => raDecToVec(6.75248, -16.716, out),
  rows: () => [],
  ...extra,
});

test('describe gives title, rows, notice and rise-set events', () => {
  const d = registry.describe(sirius, env);
  assert.equal(d.title.name, 'Sirius');
  assert.equal(d.notice, null);
  assert.equal(d.rows.length, 5);
  assert.equal(d.events.kind, 'rises');
  assert.ok(d.events.transitMs > utcMs && d.events.transitMs < utcMs + 86400000);
  assert.ok(Math.abs(d.events.transitAltDeg - (90 - 40 - 16.75)) < 0.2);
});

test('unknown kinds and ids are harmless', () => {
  const out = [0, 0, 0];
  for (const selection of [{ kind: 'comet', id: 1 }, { kind: 'star', id: 99999999 }, null]) {
    assert.equal(registry.describe(selection, env), null);
    assert.equal(registry.position(selection, out), null);
  }
  assert.equal(registry.get('comet'), null);
});

test('position writes into the caller\'s vector', () => {
  const out = [0, 0, 0];
  assert.equal(registry.position(sirius, out), out);
  assert.deepEqual(out, catalog.positionOf(sirius.id, [0, 0, 0]));
});

test('selections compare by kind and id', () => {
  assert.ok(registry.same({ kind: 'star', id: 1 }, { kind: 'star', id: 1 }));
  assert.ok(!registry.same({ kind: 'star', id: 1 }, { kind: 'body', id: 1 }));
  assert.ok(!registry.same({ kind: 'star', id: 1 }, null));
  assert.ok(registry.same(null, null));
});

test('search merges by score with a stable order, including async sources', async () => {
  const r = createObjectRegistry([
    stub('a', async () => [hit('a', 1, 0.5), hit('a', 2, 0.5), hit('a', 1, 0.5)]),
    stub('b', () => [hit('b', 1, 0.9), hit('b', 2, 0.5)]),
  ]);
  const got = (await r.search('x')).map((h) => `${h.kind}${h.id}`);
  assert.deepEqual(got, ['b1', 'a1', 'a2', 'b2']);
  assert.equal((await r.search('x', 2)).length, 2);
});

test('a source that throws or rejects does not lose the others', async () => {
  const r = createObjectRegistry([
    stub('throws', () => { throw new Error('boom'); }),
    stub('rejects', () => Promise.reject(new Error('boom'))),
  ]);
  r.add(stars);
  assert.equal((await r.search('sirius'))[0].label, 'Sirius');
  assert.throws(() => r.add(stars), /already registered/);
});

test('sources get default constellation and events, and may override them', () => {
  const r = createObjectRegistry([
    stub('plain', () => []),
    stub('own', () => [], { constellation: () => 'Own', notice: () => 'Stale elements.' }),
    stub('gone', () => [], { position: () => null, notice: () => 'Not visible now.' }),
  ]);
  assert.equal(r.get('plain').constellation(1), 'CMa');
  assert.equal(r.get('own').constellation(1), 'Own');
  assert.equal(r.describe({ kind: 'own', id: 1 }, env).notice, 'Stale elements.');
  const gone = r.describe({ kind: 'gone', id: 1 }, env);
  assert.equal(gone.events, null);
  assert.equal(gone.notice, 'Not visible now.');
});
