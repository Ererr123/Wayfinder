import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeocoder, parseLatLon } from '../../src/js/ui/geocoder.js';

function createFakeClock() {
  let time = 0;
  const timers = [];

  function now() {
    return time;
  }

  function delay(ms) {
    return new Promise((resolve) => {
      timers.push({ at: time + ms, resolve });
      timers.sort((a, b) => a.at - b.at);
    });
  }

  async function advance(ms) {
    const target = time + ms;
    while (timers.length && timers[0].at <= target) {
      const next = timers.shift();
      time = next.at;
      next.resolve();
      await Promise.resolve();
      await Promise.resolve();
    }
    time = target;
    await Promise.resolve();
  }

  return { now, delay, advance };
}

function makeResponse({ ok = true, status = 200, json = [] }) {
  return {
    ok,
    status,
    json: async () => json,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setImmediate(r));

test('parseLatLon parses supported formats and rejects invalid input', () => {
  assert.deepEqual(parseLatLon('40.0, -105.3'), { lat: 40, lon: -105.3 });
  assert.deepEqual(parseLatLon('40N 105.3W'), { lat: 40, lon: -105.3 });
  assert.deepEqual(parseLatLon('40 -105.3'), { lat: 40, lon: -105.3 });
  assert.deepEqual(parseLatLon('24.6272°S, 70.4042°W'), { lat: -24.6272, lon: -70.4042 });
  assert.deepEqual(parseLatLon('0, 0'), { lat: 0, lon: 0 });
  assert.deepEqual(parseLatLon('105.3W 40N'), { lat: 40, lon: -105.3 });

  assert.equal(parseLatLon('Boulder, CO'), null);
  assert.equal(parseLatLon('91, 0'), null);
  assert.equal(parseLatLon('40, 181'), null);
  assert.equal(parseLatLon('40N 50S'), null);
  assert.equal(parseLatLon('-40N 105W'), null);
  assert.equal(parseLatLon('40N 105'), null);
  assert.equal(parseLatLon(''), null);
});

test('two quick searches start only one request in the first second', async () => {
  const clock = createFakeClock();
  const calls = [];
  const geocoder = createGeocoder({
    now: clock.now,
    delay: clock.delay,
    fetchFn: async (url, options) => {
      calls.push({ url, options, at: clock.now() });
      return makeResponse({
        json: [{ lat: '40.015', lon: '-105.27', display_name: 'Boulder, CO' }],
      });
    },
  });

  const p1 = geocoder.search('Boulder');
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    'https://nominatim.openstreetmap.org/search?format=json&limit=5&q=Boulder'
  );
  assert.equal(calls[0].options.headers['Accept-Language'], 'en');

  const r1 = await p1;
  assert.equal(r1.status, 'ok');
  assert.deepEqual(r1.results, [{ lat: 40.015, lon: -105.27, label: 'Boulder, CO' }]);

  const p2 = geocoder.search('Denver');
  await clock.advance(999);
  assert.equal(calls.length, 1);

  await clock.advance(1);
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].at, 1000);
  const r2 = await p2;
  assert.equal(r2.status, 'ok');
});

test('older search resolves superseded even when its response arrives last', async () => {
  const clock = createFakeClock();
  const first = deferred();
  const second = deferred();
  const signals = [];

  const geocoder = createGeocoder({
    now: clock.now,
    delay: clock.delay,
    fetchFn: (url, options) => {
      signals.push(options.signal);
      return url.includes('Alpha') ? first.promise : second.promise;
    },
  });

  const p1 = geocoder.search('Alpha');
  await flush();
  const p2 = geocoder.search('Beta');
  assert.equal(signals[0].aborted, true);

  await clock.advance(1000);
  await flush();
  second.resolve(makeResponse({
    json: [{ lat: '10', lon: '20', display_name: 'Beta Place' }],
  }));
  const r2 = await p2;
  assert.equal(r2.status, 'ok');
  assert.equal(r2.results[0].label, 'Beta Place');

  // Resolve the older request after the newer one has already completed.
  first.resolve(makeResponse({
    json: [{ lat: '1', lon: '2', display_name: 'Alpha Place' }],
  }));
  const r1 = await p1;
  assert.equal(r1.status, 'superseded');
  assert.deepEqual(r1.results, []);
});

test('waiting search replaced by a newer search resolves superseded without fetching', async () => {
  const clock = createFakeClock();
  const calls = [];
  const geocoder = createGeocoder({
    now: clock.now,
    delay: clock.delay,
    fetchFn: async (url) => {
      calls.push(url);
      return makeResponse({
        json: [{ lat: '40', lon: '-105', display_name: 'Result' }],
      });
    },
  });

  await geocoder.search('First');
  const p2 = geocoder.search('Second');
  await clock.advance(200);
  const p3 = geocoder.search('Third');

  assert.equal((await p2).status, 'superseded');
  await clock.advance(800);
  await flush();
  assert.equal((await p3).status, 'ok');
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes('Third'));
});

test('maps every status and validates JSON items', async () => {
  const scenarios = [
    {
      name: 'empty',
      fetchFn: async () => makeResponse({ json: [] }),
      expected: 'empty',
    },
    {
      name: 'offline',
      fetchFn: async () => { throw new TypeError('network down'); },
      expected: 'offline',
    },
    {
      name: 'rate-limited',
      fetchFn: async () => makeResponse({ ok: false, status: 429 }),
      expected: 'rate-limited',
    },
    {
      name: 'error',
      fetchFn: async () => makeResponse({ ok: false, status: 503 }),
      expected: 'error',
    },
  ];

  for (const s of scenarios) {
    const clock = createFakeClock();
    const geocoder = createGeocoder({ now: clock.now, delay: clock.delay, fetchFn: s.fetchFn });
    const res = await geocoder.search('Test');
    assert.equal(res.status, s.expected, s.name);
    assert.deepEqual(res.results, [], s.name);
  }

  // Timeout via fake clock and injected delay.
  {
    const clock = createFakeClock();
    const never = deferred();
    const geocoder = createGeocoder({
      now: clock.now,
      delay: clock.delay,
      timeoutMs: 8000,
      fetchFn: () => never.promise,
    });
    const p = geocoder.search('Slow');
    await clock.advance(8000);
    const res = await p;
    assert.equal(res.status, 'timeout');
    assert.deepEqual(res.results, []);
  }

  // Validation: filters out bad coordinates and truncates label to 200 chars.
  {
    const clock = createFakeClock();
    const longName = 'A'.repeat(250);
    const geocoder = createGeocoder({
      now: clock.now,
      delay: clock.delay,
      fetchFn: async () => makeResponse({
        json: [
          { lat: '99', lon: '0', display_name: 'Bad Lat' },
          { lat: '0', lon: 'NaN', display_name: 'Bad Lon' },
          { lat: '40.0', lon: '-105.3', display_name: longName },
        ],
      }),
    });
    const res = await geocoder.search('Valid');
    assert.equal(res.status, 'ok');
    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].label.length, 200);
  }
});

test('cached ok and empty results make no request and skip the interval', async () => {
  const clock = createFakeClock();
  let calls = 0;
  const geocoder = createGeocoder({
    now: clock.now,
    delay: clock.delay,
    fetchFn: async (url) => {
      calls++;
      if (url.includes('Nowhere')) return makeResponse({ json: [] });
      return makeResponse({
        json: [{ lat: '48.8566', lon: '2.3522', display_name: 'Paris, France' }],
      });
    },
  });

  const r1 = await geocoder.search('Paris');
  assert.equal(r1.status, 'ok');
  assert.equal(calls, 1);

  // Immediately repeating with different casing/spacing hits the cache.
  const r2 = await geocoder.search('  paris  ');
  assert.equal(r2.status, 'ok');
  assert.equal(calls, 1);

  // Advance to fetch an empty result, then confirm it is cached too.
  await clock.advance(1000);
  const r3 = await geocoder.search('Nowhere');
  assert.equal(r3.status, 'empty');
  assert.equal(calls, 2);

  const r4 = await geocoder.search('nowhere');
  assert.equal(r4.status, 'empty');
  assert.equal(calls, 2);
});
