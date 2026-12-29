import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTier, deriveAbsMag, deriveLum } from '../../src/js/data/star-format.js';

test('columns are laid out contiguously at the documented offsets', () => {
  const n = 2;
  const buffer = new ArrayBuffer(40 * n);
  const view = new DataView(buffer);
  view.setUint32(4, 23999999, true);
  view.setInt32(4 * n, -89000000, true);
  view.setUint32(16 * n, 0xffffffff, true);
  view.setInt16(32 * n + 2, -1440, true);
  view.setInt16(34 * n, -32768, true);
  view.setUint16(36 * n, 0xffff, true);
  view.setUint8(38 * n, 87);
  view.setUint8(39 * n + 1, 1);
  const cols = decodeTier(buffer, n);
  assert.equal(cols.ra[1], 23999999);
  assert.equal(cols.dec[0], -89000000);
  assert.equal(cols.dist[0], 0xffffffff);
  assert.equal(cols.mag[1], -1440);
  assert.equal(cols.ci[0], -32768);
  assert.equal(cols.spect[0], 0xffff);
  assert.equal(cols.con[0], 87);
  assert.equal(cols.flags[1], 1);
});

test('a wrong length throws', () => {
  assert.throws(() => decodeTier(new ArrayBuffer(79), 2), /expected 80/);
  assert.throws(() => decodeTier(new ArrayBuffer(120), 2), /expected 80/);
});

test('absolute magnitude and luminosity stay null without a distance', () => {
  assert.equal(deriveAbsMag(3, 10), 3);
  assert.equal(deriveAbsMag(3, 100), -2);
  assert.equal(deriveAbsMag(3, null), null);
  assert.equal(deriveAbsMag(null, 10), null);
  assert.equal(deriveLum(4.85), 1);
  assert.ok(Math.abs(deriveLum(-0.15) - 100) < 1e-9);
  assert.equal(deriveLum(null), null);
});
