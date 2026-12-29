import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/js/state/store.js';
import { createLocator } from '../../src/js/ui/locate.js';

const settle = () => new Promise((resolve) => { setImmediate(resolve); });

function setup(errorCode) {
  const store = createStore({ lat: 40, lon: -105, locationSource: 'default', placeLabel: null });
  const requests = [];
  const messages = [];
  const locator = createLocator({
    store,
    fetchFn: async (url) => {
      requests.push(url);
      return { ok: true, json: async () => ({ latitude: 10, longitude: 20 }) };
    },
    geolocation: { getCurrentPosition: (ok, fail) => fail({ code: errorCode }) },
    isTyping: () => false,
    save: () => {},
    onStatus: (text) => messages.push(text),
  });
  return { store, requests, messages, locator };
}

test('a refused permission makes no network request', async () => {
  const { store, requests, locator } = setup(1);
  locator.detect();
  await settle();
  assert.equal(requests.length, 0);
  assert.equal(store.get().locationSource, 'default');
});

test('an unavailable position or a timeout falls back to the IP lookup', async () => {
  for (const code of [2, 3]) {
    const { store, requests, locator } = setup(code);
    locator.detect();
    await settle();
    assert.equal(requests.length, 1);
    assert.equal(store.get().locationSource, 'ip');
  }
});

test('reset goes to the default and asks nothing', async () => {
  const { store, requests, locator } = setup(2);
  store.set({ lat: 1, lon: 2, locationSource: 'manual' });
  locator.reset();
  await settle();
  assert.equal(store.get().locationSource, 'default');
  assert.equal(requests.length, 0);
});

test('the button reports a refusal', () => {
  const { messages, locator } = setup(1);
  locator.useDevice();
  assert.equal(messages.at(-1), 'Location permission was refused.');
});
