import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDso } from '../../src/js/data/dso-designation.js';

test('designations in the ways people type them', () => {
  const cases = {
    m31: 'M31', 'M 31': 'M31', 'messier 31': 'M31', ngc224: 'NGC224', 'NGC 0224': 'NGC224',
    'ic 2602': 'IC2602', c14: 'C14', 'Caldwell 14': 'C14', '  m 1 ': 'M1',
  };
  for (const [typed, key] of Object.entries(cases)) assert.equal(parseDso(typed), key, typed);
  for (const other of ['', 'm', 'm0', 'mars', 'ngc', 'vega', 'm31a']) assert.equal(parseDso(other), null, other);
});
