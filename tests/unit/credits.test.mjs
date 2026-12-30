import test from 'node:test';
import assert from 'node:assert/strict';
import { CREDITS } from '../../src/js/data/credits.js';

test('every credit has a name, licence, link and use', () => {
  for (const c of CREDITS) {
    for (const key of ['name', 'licence', 'use']) assert.ok(c[key], `${c.name}: ${key}`);
    assert.match(new URL(c.url).protocol, /^https?:$/, c.name);
    if (c.licence === 'CC BY-SA 4.0') assert.ok(c.licenceUrl, c.name);
  }
  assert.ok(CREDITS.some((c) => c.name === 'International Meteor Organization (IMO) – www.imo.net'));
  for (const use of ['Planet surfaces in the 3D view', 'Moons of the planets', 'Exoplanets']) {
    assert.ok(CREDITS.some((c) => c.use === use), use);
  }
});
