import test from 'node:test';
import assert from 'node:assert/strict';
import { EXOTIC_OBJECTS, EXOTIC_TYPE_LABELS } from '../../src/js/data/exotics.js';
import { createExoticSource } from '../../src/js/objects/exotic-source.js';

test('every exotic object has valid J2000 coordinates, unit vec, type, and source', () => {
  const ids = new Set();
  for (const o of EXOTIC_OBJECTS) {
    assert.ok(!ids.has(o.id), `duplicate id ${o.id}`);
    ids.add(o.id);
    assert.ok(o.type in EXOTIC_TYPE_LABELS, `unknown type ${o.type}`);
    assert.ok(o.raHours >= 0 && o.raHours < 24, `ra ${o.raHours}`);
    assert.ok(o.decDeg >= -90 && o.decDeg <= 90, `dec ${o.decDeg}`);
    const len = Math.hypot(o.vec[0], o.vec[1], o.vec[2]);
    assert.ok(Math.abs(len - 1) < 1e-9, `unit vec ${o.id}`);
    assert.ok(o.source && o.source.length > 3);
    assert.ok(o.summary && o.summary.length > 5);
  }
  assert.ok(EXOTIC_OBJECTS.length >= 16);
});

test('exotic source searches by name, alias, and type keywords', () => {
  const src = createExoticSource();
  assert.equal(src.search('Sgr A*')[0].id, 'sgra');
  assert.equal(src.search('3C 273')[0].id, '3c273');
  assert.equal(src.search('Crab Pulsar')[0].id, 'crab');
  assert.equal(src.search('Sirius B')[0].id, 'siriusb');
  assert.ok(src.search('black hole').every((h) => src.entry(h.id).type === 'blackhole'));
  assert.ok(src.search('quasar').every((h) => src.entry(h.id).type === 'quasar'));
  assert.ok(src.search('pulsar').some((h) => h.id === 'crab'));
  assert.match(src.notice('sgra'), /real \(J2000\)/i);
  assert.ok(src.rows('m87bh').some((r) => r.label === 'Mass'));
  assert.ok(src.rows('3c273').some((r) => r.label === 'Redshift'));
  assert.ok(src.rows('crab').some((r) => r.label === 'Spin period'));
});
