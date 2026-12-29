import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrefs, parsePrefs, PREFS_KEY } from '../../src/js/ui/prefs.js';

const EMPTY = { timeMode: null, settings: {}, location: null };

function memory(initial) {
  const map = new Map(initial ? [[PREFS_KEY, initial]] : []);
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
}

test('corrupt, foreign and old data read as nothing saved', () => {
  for (const text of [null, '', 'not json', '42', 'null', '{"v":2,"timeMode":"utc"}']) {
    assert.deepEqual(parsePrefs(text), EMPTY);
  }
});

test('bad values are dropped one by one', () => {
  const saved = parsePrefs(JSON.stringify({
    v: 1,
    timeMode: 'mars',
    settings: { bortle: 40, lines: false, extra: true },
    location: { lat: 91, lon: 0, source: 'manual' },
  }));
  assert.deepEqual(saved, { timeMode: null, settings: { lines: false }, location: null });
  assert.equal(parsePrefs('{"v":1,"location":{"lat":1,"lon":2,"source":"default"}}').location, null);
});

test('updates are merged and written once, after the delay', () => {
  const storage = memory();
  let pending = null;
  const prefs = createPrefs({
    getStorage: () => storage,
    setTimer: (fn) => { pending = fn; return 1; },
    clearTimer: () => { pending = null; },
  });
  prefs.update({ settings: { lines: false } });
  prefs.update({ settings: { bortle: 7 } });
  prefs.update({ timeMode: 'utc' });
  assert.equal(storage.map.size, 0);
  pending();
  assert.deepEqual(JSON.parse(storage.map.get(PREFS_KEY)), {
    v: 1, timeMode: 'utc', settings: { lines: false, bortle: 7 }, location: null,
  });
});

test('storage that throws is survived', () => {
  let pending = null;
  const prefs = createPrefs({
    getStorage: () => { throw new Error('blocked'); },
    setTimer: (fn) => { pending = fn; return 1; },
    clearTimer: () => {},
  });
  assert.deepEqual(prefs.load(), EMPTY);
  prefs.update({ timeMode: 'civil' });
  assert.doesNotThrow(() => pending());
});
