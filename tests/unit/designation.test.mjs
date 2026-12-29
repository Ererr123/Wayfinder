import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designation, bayerFlamsteed, searchKeys, normalize } from '../../src/js/data/designation.js';

test('Bayer and Flamsteed labels', () => {
  assert.equal(bayerFlamsteed({ bayer: 'Alp', flam: 58, con: 'Ori' }), 'α Ori');
  assert.equal(bayerFlamsteed({ bayer: 'Bet-1', con: 'Sco' }), 'β¹ Sco');
  assert.equal(bayerFlamsteed({ flam: 58, con: 'Ori' }), '58 Ori');
  assert.equal(bayerFlamsteed({ bayer: 'Q', con: 'Car' }), 'Q Car');
  assert.equal(bayerFlamsteed({ con: 'Ori' }), null);
});

test('label preference order', () => {
  const star = { proper: 'Rigel', bayer: 'Bet', con: 'Ori', hip: 1, hd: 2, gl: 'Gl 3', id: 4 };
  const steps = [['proper', 'Rigel'], ['bayer', 'β Ori'], ['hip', 'HIP 1'], ['hd', 'HD 2'], ['gl', 'Gl 3']];
  for (const [key, expected] of steps) {
    assert.equal(designation(star), expected);
    star[key] = null;
  }
  assert.equal(designation(star), 'HYG 4');
});

test('normalising folds case, accents and spaces', () => {
  assert.equal(normalize('  Mönch '), 'monch');
  assert.equal(normalize('Alpha   ORI'), 'alpha ori');
});

test('search keys cover the spellings', () => {
  const keys = searchKeys({ bayer: 'Bet-1', flam: 8, con: 'Sco' });
  for (const k of ['bet1 sco', 'bet sco', 'beta sco', 'β sco', 'β¹ sco', '8 sco']) assert.ok(keys.includes(normalize(k)), k);
  assert.deepEqual(searchKeys({}), []);
});

test('normalize folds the micro sign and superscripts', () => {
  assert.equal(normalize('\u00b5 Cep'), normalize('\u03bc Cep'));
  assert.equal(normalize('\u03b2\u00b9 Sco'), '\u03b21 sco');
});
