import test from 'node:test';
import assert from 'node:assert/strict';
import { toDisplay } from '../../src/js/render/tone-map.js';

const grey = (l) => toDisplay([l, l, l], [0, 0, 0]);

test('faint and bright values land where the design says', () => {
  for (const [linear, shown] of [[0.0145, 0.025], [0.03, 0.07], [0.1, 0.23], [1, 0.81]]) {
    assert.ok(Math.abs(grey(linear)[1] - shown) < 0.02, `${linear} -> ${grey(linear)[1]}`);
  }
});

test('black stays black, output stays in range and rises with input', () => {
  assert.equal(grey(0)[0], 0);
  let previous = -1;
  for (let l = 0.001; l < 100; l *= 1.3) {
    const [r, g, b] = grey(l);
    assert.ok(g >= previous && r <= 1.0001 && g <= 1.0001 && b <= 1.0001);
    previous = g;
  }
});

test('night vision leaves only red', () => {
  const out = toDisplay([0.2, 0.5, 0.9], [0, 0, 0], true);
  assert.ok(out[0] > 0);
  assert.deepEqual(out.slice(1), [0, 0]);
});
