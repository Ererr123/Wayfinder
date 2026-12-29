import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fuzzyScore } from '../../src/js/data/fuzzy.js';

test('exact match returns 1', () => {
  assert.equal(fuzzyScore('monch', 'monch'), 1);
  assert.equal(fuzzyScore('sirius', 'sirius'), 1);
});

test('matches classic typos from the spec', () => {
  const betel = fuzzyScore('betlgeuse', 'betelgeuse');
  const alde = fuzzyScore('aldebran', 'aldebaran');
  const monch = fuzzyScore('monch', 'monch');
  assert.ok(betel > 0 && betel < 1);
  assert.ok(alde > 0 && alde < 1);
  assert.equal(monch, 1);
});

test('matches prefix with typos', () => {
  const prefix = fuzzyScore('betelg', 'betelgeuse');
  assert.ok(prefix > 0 && prefix <= 1);
  const typoPrefix = fuzzyScore('betlgu', 'betelgeuse');
  assert.ok(typoPrefix > 0 && typoPrefix < 1);
});

test('adjacent transposition counts as one edit', () => {
  const s = fuzzyScore('sirus', 'sirius');
  const t = fuzzyScore('sirusi', 'sirius');
  assert.ok(s > 0 && s < 1);
  assert.ok(t > 0 && t < 1);
});

test('enforces minimum length and edit budget', () => {
  assert.equal(fuzzyScore('abc', 'abc'), null);
  assert.equal(fuzzyScore('abc', 'abce'), null);
  assert.equal(fuzzyScore('', 'sirius'), null);
  assert.equal(fuzzyScore('vega', 'vegz'), 0.75);
  assert.equal(fuzzyScore('vega', 'vgzz'), null); // 2 edits for length 4
  assert.equal(fuzzyScore('rigel', 'rglez'), null); // 2 edits for length 5
  assert.equal(fuzzyScore('sirius', 'syriuz'), 1 - 2 / 6); // 2 edits for length 6
  assert.equal(fuzzyScore('sirius', 'syryuz'), null); // 3 edits for length 6
});

test('closer matches score higher than distant matches', () => {
  const exact = fuzzyScore('betelgeuse', 'betelgeuse');
  const oneEdit = fuzzyScore('betlgeuse', 'betelgeuse');
  const twoEdits = fuzzyScore('betlguse', 'betelgeuse');
  assert.ok(exact > oneEdit);
  assert.ok(oneEdit > twoEdits);
  assert.ok(twoEdits > 0);
});
