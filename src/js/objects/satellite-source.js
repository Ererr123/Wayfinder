// Artificial satellites (ISS, CSS, HST, weather/Earth-observation) as a Wayfinder ObjectSource.
// Row units: 'km', 'angle' in degrees, 'magnitude', 'instant' in ms since 1970, 'text'.
import {
  fetchCelestrakTles,
  findUpcomingPasses,
  propagateSatellite,
  tleEpochMs,
} from '../astro/satellites.js';
import { normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';

const PICK_PRIORITY = -4;
const UNSEEN = 99;
const FALLBACK_PICK_MAG = 4.5; // Used only for picking sunlit satellites with unlisted magRef.
const STALE_EPOCH_DAYS = 14;
const DAY_MS = 86400000;
const PASS_CACHE_STEP_MS = 60000; // Re-use pass prediction within 1 minute & 0.1 deg.

const CATEGORY_LABELS = {
  station: 'Space station',
  telescope: 'Space telescope',
  weather: 'Weather satellite',
  'earth-obs': 'Earth observation',
  comms: 'Communications',
  gnss: 'Navigation',
  other: 'Satellite',
};

function formatLatLon(latDeg, lonDeg) {
  const ns = latDeg >= 0 ? 'N' : 'S';
  const ew = lonDeg >= 0 ? 'E' : 'W';
  return `${Math.abs(latDeg).toFixed(1)}° ${ns}, ${Math.abs(lonDeg).toFixed(1)}° ${ew}`;
}

function scoreOf(query, sat) {
  const candidates = [
    sat.name,
    sat.id,
    String(sat.noradId),
    `norad ${sat.noradId}`,
    CATEGORY_LABELS[sat.category] ?? sat.category,
  ].filter(Boolean).map(normalize);
  let best = null;
  for (const c of candidates) {
    let score = null;
    if (c === query) score = 1;
    else if (c.startsWith(query)) score = 0.95;
    else if (c.includes(query) && query.length >= 3) score = 0.8;
    else {
      const close = fuzzyScore(query, c);
      if (close !== null) score = 0.7 * close;
    }
    if (score !== null && (best === null || score > best)) best = score;
  }
  return best;
}

function prepareCatalog(data) {
  const raw = Array.isArray(data?.satellites) ? data.satellites : [];
  return raw.map((sat) => ({
    ...sat,
    id: String(sat.id ?? sat.noradId),
    noradId: Number(sat.noradId ?? Number.parseInt(sat.line1.slice(2, 7), 10)),
    category: sat.category ?? 'other',
    magRef: typeof sat.magRef === 'number' && Number.isFinite(sat.magRef) ? sat.magRef : null,
    epochMs: tleEpochMs(sat.line1),
  }));
}

export function createSatelliteSource(initialData = { source: 'CelesTrak GP/TLE', satellites: [] }) {
  let sourceLabel = initialData?.source ?? 'CelesTrak GP/TLE';
  let retrievedAt = initialData?.retrievedAt ?? null;
  let catalog = prepareCatalog(initialData);
  let byId = new Map(catalog.map((s) => [s.id, s]));
  let states = new Map();
  let passCache = new Map();
  let lastUtcMs = NaN;
  let lastLatDeg = NaN;
  let lastLonDeg = NaN;
  let lastOptions = {};

  let pickSet = null;
  let pickSets = [];

  function rebuildPickSet() {
    const n = catalog.length;
    pickSet = {
      ids: catalog.map((s) => s.id),
      offset: 0,
      count: n,
      pos: new Float32Array(3 * n),
      mag: new Float32Array(n),
      radius: new Float32Array(n),
      priority: PICK_PRIORITY,
      extinction: true,
    };
    pickSets = [pickSet];
  }
  rebuildPickSet();

  function update(utcMs, latDeg, lonDeg, options = {}) {
    lastUtcMs = utcMs;
    lastLatDeg = latDeg;
    lastLonDeg = lonDeg;
    lastOptions = options;
    for (let i = 0; i < catalog.length; i++) {
      const sat = catalog[i];
      let st = null;
      try {
        st = propagateSatellite(sat, utcMs, latDeg, lonDeg, options);
      } catch {
        st = null;
      }
      states.set(sat.id, st);
      if (st) {
        pickSet.pos[3 * i] = st.posEqj[0];
        pickSet.pos[3 * i + 1] = st.posEqj[1];
        pickSet.pos[3 * i + 2] = st.posEqj[2];
        pickSet.mag[i] = st.sunlit && st.altDeg > 0 ? (st.mag ?? FALLBACK_PICK_MAG) : UNSEEN;
      } else {
        pickSet.mag[i] = UNSEEN;
      }
    }
    return states;
  }

  function passes(id, utcMs = lastUtcMs, latDeg = lastLatDeg, lonDeg = lastLonDeg, opts = {}) {
    const sat = byId.get(id);
    if (!sat || !Number.isFinite(utcMs) || !Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) {
      return [];
    }
    const { hours = 24, minAltDeg = 15, stepSec = 20 } = opts;
    const key = `${id}:${hours}:${minAltDeg}:${stepSec}`;
    const cached = passCache.get(key);
    if (
      cached &&
      Math.abs(cached.utcMs - utcMs) < PASS_CACHE_STEP_MS &&
      Math.abs(cached.latDeg - latDeg) < 0.1 &&
      Math.abs(cached.lonDeg - lonDeg) < 0.1
    ) {
      return cached.list;
    }
    const list = findUpcomingPasses(sat, utcMs, latDeg, lonDeg, opts);
    passCache.set(key, { utcMs, latDeg, lonDeg, list });
    return list;
  }

  return {
    kind: 'satellite',

    get satellites() { return catalog; },
    get sourceLabel() { return sourceLabel; },
    get retrievedAt() { return retrievedAt; },

    has: (id) => byId.has(id),
    stateOf: (id) => states.get(id) ?? null,

    update,
    passes,

    search(query, limit = 8) {
      const q = normalize(query);
      if (!q) return [];
      const hits = [];
      for (const sat of catalog) {
        const score = scoreOf(q, sat);
        if (score !== null) {
          const cat = CATEGORY_LABELS[sat.category] ?? 'Satellite';
          hits.push({
            kind: 'satellite',
            id: sat.id,
            label: sat.name,
            detail: `${cat} · NORAD ${sat.noradId}`,
            score,
          });
        }
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, limit);
    },

    title(id) {
      const sat = byId.get(id);
      return sat ? { name: sat.name, also: [`NORAD ${sat.noradId}`] } : null;
    },

    position(id, out) {
      const st = states.get(id);
      if (!st) return null;
      out[0] = st.posEqj[0];
      out[1] = st.posEqj[1];
      out[2] = st.posEqj[2];
      return out;
    },

    magnitude(id) {
      const st = states.get(id);
      return st ? st.mag : null;
    },

    framingFov: () => 2,

    rows(id) {
      const st = states.get(id);
      const sat = byId.get(id);
      if (!sat || !st) return [];
      const row = (label, type, value, note = null) => ({ label, type, value, note });
      const illum = st.shadowFraction >= 1
        ? 'In Earth shadow'
        : st.shadowFraction > 0
          ? 'Penumbra'
          : 'Sunlit';
      const rows = [
        row('Magnitude', 'magnitude', st.mag, st.mag !== null ? 'approx. (1000 km ref)' : (st.sunlit ? 'not listed' : 'in shadow')),
        row('Altitude', 'km', st.altitudeKm),
        row('Range', 'km', st.rangeKm),
        row('Elevation', 'angle', st.altDeg),
        row('Azimuth', 'angle', st.azDeg),
        row('Speed', 'text', `${st.speedKmS.toFixed(2)} km/s`),
        row('Illumination', 'text', illum),
        row('Sub-satellite', 'text', formatLatLon(st.subLatDeg, st.subLonDeg)),
      ];
      if (st.periodMin !== null) rows.push(row('Orbital period', 'text', `${st.periodMin.toFixed(1)} min`));
      rows.push(
        row('NORAD ID', 'text', String(sat.noradId)),
        row('TLE epoch', 'instant', st.epochMs),
        row('Source', 'text', sourceLabel),
      );
      return rows;
    },

    notice(id, env) {
      const st = states.get(id);
      if (!st) return null;
      const utcMs = env?.utcMs ?? lastUtcMs;
      const ageDays = Number.isFinite(st.epochMs) && Number.isFinite(utcMs)
        ? Math.abs(utcMs - st.epochMs) / DAY_MS
        : 0;
      if (ageDays > STALE_EPOCH_DAYS) {
        return `Approximate: TLE epoch is ${Math.round(ageDays)} days from this date.`;
      }
      if (!st.sunlit) return 'In Earth shadow.';
      return st.mag !== null ? 'Brightness is approximate (range-scaled).' : null;
    },

    events(id, env) {
      const utcMs = env?.utcMs ?? lastUtcMs;
      const latDeg = env?.latDeg ?? lastLatDeg;
      const lonDeg = env?.lonDeg ?? lastLonDeg;
      const list = passes(id, utcMs, latDeg, lonDeg, { hours: 24, minAltDeg: 10, stepSec: 20 });
      const next = list[0];
      if (!next) {
        return { kind: 'never', riseMs: null, transitMs: null, setMs: null, transitAltDeg: null };
      }
      return {
        kind: 'rises',
        riseMs: next.riseMs,
        transitMs: next.maxMs,
        setMs: next.setMs,
        transitAltDeg: next.maxAltDeg,
        sunlit: next.sunlit,
      };
    },

    pickables() {
      return pickSets;
    },

    // Live refresh from CelesTrak GP/TLE. Preserves existing catalog on any failure.
    async refreshFromCelestrak({
      signal,
      fetchFn,
      timeoutMs = 10000,
      noradIds = catalog.map((s) => s.noradId),
      group = 'stations',
    } = {}) {
      const result = await fetchCelestrakTles({
        noradIds,
        group,
        existingSatellites: catalog,
        fetchFn,
        signal,
        timeoutMs,
      });
      if (!result.ok) {
        return {
          ok: false,
          source: sourceLabel,
          count: catalog.length,
          retrievedAt,
          error: result.error,
        };
      }
      // Keep any previously loaded satellites not returned by a partial refresh.
      const updatedByNorad = new Map(result.satellites.map((s) => [Number(s.noradId), s]));
      const merged = catalog.map((s) => updatedByNorad.get(Number(s.noradId)) ?? s);
      const seen = new Set(merged.map((s) => Number(s.noradId)));
      for (const s of result.satellites) {
        if (!seen.has(Number(s.noradId))) merged.push(s);
      }
      sourceLabel = result.source;
      retrievedAt = result.retrievedAt;
      catalog = prepareCatalog({ satellites: merged });
      byId = new Map(catalog.map((s) => [s.id, s]));
      states = new Map();
      passCache = new Map();
      rebuildPickSet();
      if (Number.isFinite(lastUtcMs) && Number.isFinite(lastLatDeg) && Number.isFinite(lastLonDeg)) {
        update(lastUtcMs, lastLatDeg, lastLonDeg, lastOptions);
      }
      return {
        ok: true,
        source: sourceLabel,
        count: catalog.length,
        retrievedAt,
        error: null,
      };
    },
  };
}
