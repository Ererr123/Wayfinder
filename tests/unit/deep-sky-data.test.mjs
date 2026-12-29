import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Astronomy from 'astronomy-engine';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { objects, source } = read('../../public/data/deep-sky/objects.json');
const fixture = read('../fixtures/dso-positions.json');
const byId = new Map(objects.map((o) => [o.id, o]));

test('the list is complete', () => {
  assert.equal(objects.length, 151);
  assert.equal(byId.size, 151);
  for (let n = 1; n <= 110; n++) {
    if (n !== 102) assert.ok(byId.has(`M${n}`), `M${n}`);
  }
  assert.ok(!byId.has('M102'));
  assert.ok(byId.get('M101').aliases.includes('M102'));
  assert.ok(byId.get('NGC2237').aliases.includes('NGC 2244'));
  for (const id of ['C14', 'NGC869', 'NGC884']) assert.ok(byId.get(id).aliases.includes('C 14'), id);
  assert.equal(source.license, 'CC BY-SA 4.0');
});

test('every value is in range', () => {
  for (const o of objects) {
    assert.ok(o.ra >= 0 && o.ra < 24 && Math.abs(o.dec) <= 90, o.id);
    assert.ok(o.maj === null ? o.min === null : o.min > 0 && o.min <= o.maj, o.id);
    assert.ok(o.pa === null || (o.pa >= 0 && o.pa < 180), o.id);
    assert.equal(o.mag === null, o.band === null, o.id);
    assert.equal(o.mag === null, o.vEst === null, o.id);
    assert.ok(o.glow === 'disc' || o.glow === 'none', o.id);
  }
});

test('positions agree with an independent table within 1 arcmin', () => {
  const rad = Math.PI / 180;
  for (const { id, raDeg, decDeg } of fixture.objects) {
    const o = byId.get(id);
    const dRa = (o.ra * 15 - raDeg) * Math.cos(decDeg * rad);
    const sep = Math.hypot(dRa, o.dec - decDeg) * 60;
    assert.ok(sep <= 1, `${id}: ${sep.toFixed(2)} arcmin`);
  }
});

test('corrected values stay corrected', () => {
  assert.equal(byId.get('NGC253').mag, 7.19);
  assert.equal(byId.get('M14').mag, 7.59);
  assert.equal(byId.get('NGC5139').mag, 3.68);
  assert.equal(byId.get('NGC2070').mag, null);
  // OpenNGC gives the radius of this cluster, 16.2 arcmin short of its size.
  assert.equal(byId.get('NGC104').maj, 63.6);
});

// Objects whose catalog constellation differs from astronomy-engine's, each looked at.
const BORDER = {};

test('constellations agree with the IAU boundaries', () => {
  const differing = {};
  for (const o of objects) {
    const symbol = Astronomy.Constellation(o.ra, o.dec).symbol;
    if (symbol !== o.con) differing[o.id] = [o.con, symbol];
  }
  assert.deepEqual(differing, BORDER);
});
