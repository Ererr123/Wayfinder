const GEOCODER_URL = 'https://nominatim.openstreetmap.org/search?format=json&limit=5&q=';
const MAX_CACHE = 50;
const MAX_LABEL_LEN = 200;

const COORD_RE = /^\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*([NSEW])?(?:\s*,\s*|\s+)([+-]?\d+(?:\.\d+)?)\s*°?\s*([NSEW])?\s*$/i;

function normalizeQuery(text) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function parseFinite(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function toZeroPositive(n) {
  return n === 0 ? 0 : n;
}

// Accepts '40.0, -105.3', '40N 105.3W', '40 -105.3' (and optional degree signs).
export function parseLatLon(text) {
  if (typeof text !== 'string') return null;
  const match = COORD_RE.exec(text);
  if (!match) return null;

  const rawA = match[1];
  const dirA = match[2] ? match[2].toUpperCase() : null;
  const rawB = match[3];
  const dirB = match[4] ? match[4].toUpperCase() : null;

  let a = Number(rawA);
  let b = Number(rawB);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;

  let lat;
  let lon;
  if (!dirA && !dirB) {
    lat = a;
    lon = b;
  } else if (dirA && dirB) {
    // Reject explicit signs paired with a hemisphere letter to avoid ambiguity.
    if (rawA[0] === '+' || rawA[0] === '-' || rawB[0] === '+' || rawB[0] === '-') return null;
    const isLatA = dirA === 'N' || dirA === 'S';
    const isLatB = dirB === 'N' || dirB === 'S';
    if (isLatA === isLatB) return null;
    if (dirA === 'S' || dirA === 'W') a = -a;
    if (dirB === 'S' || dirB === 'W') b = -b;
    lat = isLatA ? a : b;
    lon = isLatA ? b : a;
  } else {
    return null;
  }

  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: toZeroPositive(lat), lon: toZeroPositive(lon) };
}

function validateResults(data) {
  if (!Array.isArray(data)) return null;
  const results = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const lat = parseFinite(item.lat);
    const lon = parseFinite(item.lon);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90) continue;
    if (!Number.isFinite(lon) || Math.abs(lon) > 180) continue;
    if (typeof item.display_name !== 'string') continue;
    const label = item.display_name.slice(0, MAX_LABEL_LEN);
    if (!label) continue;
    results.push({ lat, lon, label });
  }
  return results;
}

const SUPERSEDED = { status: 'superseded', results: [] };
const EMPTY = { status: 'empty', results: [] };

export function createGeocoder({
  fetchFn,
  now,
  delay,
  minIntervalMs = 1000,
  timeoutMs = 8000,
}) {
  const cache = new Map();
  let lastStart = null;
  let active = null;

  function cacheGet(key) {
    if (!cache.has(key)) return undefined;
    const value = cache.get(key);
    cache.delete(key);
    cache.set(key, value);
    return value;
  }

  function cacheSet(key, value) {
    if (cache.has(key)) cache.delete(key);
    else if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
    cache.set(key, value);
  }

  function supersedeActive() {
    if (!active) return;
    const prev = active;
    active = null;
    prev.supersede();
  }

  function search(query) {
    const text = typeof query === 'string' ? query.trim() : '';
    if (!text) return Promise.resolve(EMPTY);

    const key = normalizeQuery(text);
    const cached = cacheGet(key);
    if (cached) {
      supersedeActive();
      return Promise.resolve({ status: cached.status, results: cached.results.slice() });
    }

    supersedeActive();

    return new Promise((resolve) => {
      let done = false;
      let controller = null;

      const finish = (outcome) => {
        if (done) return;
        done = true;
        if (active === entry) active = null;
        if (outcome.status === 'ok' || outcome.status === 'empty') {
          cacheSet(key, { status: outcome.status, results: outcome.results.slice() });
        }
        resolve(outcome);
      };

      const entry = {
        supersede() {
          if (done) return;
          done = true;
          if (controller) controller.abort();
          resolve(SUPERSEDED);
        },
      };
      active = entry;

      const startRequest = () => {
        if (done) return;
        lastStart = now();
        controller = new AbortController();

        const url = GEOCODER_URL + encodeURIComponent(text);
        const options = {
          headers: { 'Accept-Language': 'en' },
          signal: controller.signal,
        };

        // Timeout uses the injected delay so fake-clock tests never wait on real timers.
        Promise.resolve(delay(timeoutMs)).then(() => {
          if (done) return;
          controller.abort();
          finish({ status: 'timeout', results: [] });
        });

        let fetchPromise;
        try {
          fetchPromise = Promise.resolve(fetchFn(url, options));
        } catch {
          finish({ status: 'offline', results: [] });
          return;
        }

        fetchPromise.then(
          async (response) => {
            if (done) return;
            if (!response || typeof response.status !== 'number') {
              finish({ status: 'error', results: [] });
              return;
            }
            if (response.status === 429) {
              finish({ status: 'rate-limited', results: [] });
              return;
            }
            if (!response.ok) {
              finish({ status: 'error', results: [] });
              return;
            }
            let data;
            try {
              data = await response.json();
            } catch {
              finish({ status: 'error', results: [] });
              return;
            }
            if (done) return;
            const results = validateResults(data);
            if (!results) {
              finish({ status: 'error', results: [] });
              return;
            }
            finish(results.length === 0 ? EMPTY : { status: 'ok', results });
          },
          () => {
            finish({ status: 'offline', results: [] });
          }
        );
      };

      const elapsed = lastStart === null ? minIntervalMs : now() - lastStart;
      const waitMs = Math.max(0, minIntervalMs - elapsed);
      if (waitMs > 0) {
        Promise.resolve(delay(waitMs)).then(startRequest);
      } else {
        startRequest();
      }
    });
  }

  return { search };
}
