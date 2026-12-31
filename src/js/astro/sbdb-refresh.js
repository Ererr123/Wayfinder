// Optional live NASA/JPL SBDB API client returning orbital elements in Wayfinder's
// public/data/small-bodies/elements.json schema (format: 1).
// Uses AbortController timeouts and returns explicit offline/error messages without throwing.

export const SBDB_API_URL = 'https://ssd-api.jpl.nasa.gov/sbdb.api';
export const SBDB_QUERY_API_URL = 'https://ssd-api.jpl.nasa.gov/sbdb_query.api';
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_VALID_DAYS = 180;
const DEFAULT_SHOWN_DAYS = 540;
const QUERY_FIELDS = 'full_name,spkid,pdes,kind,epoch,e,q,i,om,w,tp,ma,n,H,G,M1,K1';

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Derive a Wayfinder-style body id: '1P/Halley' -> '1p', 'C/2023 A3 (...)' -> 'c2023a3',
// '1 Ceres (A801 AA)' -> 'ceres'.
export function slugifySbdbId(fullname, pdes = '') {
  const full = String(fullname ?? '').trim();
  const cometShort = /^(\d+[PDI])\//.exec(full);
  if (cometShort) return cometShort[1].toLowerCase();
  const cometLong = /^([CPADXI]\/\d{4} [A-Z]+\d*)/.exec(full);
  if (cometLong) return cometLong[1].replace(/[\s/]+/g, '').toLowerCase();
  const numbered = /^\d+ ([A-Za-z][A-Za-z0-9 -]*?)(?: \(.*\))?$/.exec(full);
  if (numbered) return numbered[1].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const fallback = String(pdes || full).trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  return fallback || 'unknown';
}

function classifyKind(kindCode, fullname = '') {
  const code = String(kindCode ?? '').toLowerCase();
  if (code.startsWith('c')) return 'comet';
  if (code.startsWith('a')) return 'asteroid';
  if (/^(\d+[PDI]\/|[CP]\/\d{4})/i.test(String(fullname).trim())) return 'comet';
  return 'asteroid';
}

function elementsMapFromArray(elements = []) {
  const map = {};
  for (const el of elements) {
    if (el && el.name) map[el.name] = finiteOrNull(el.value);
  }
  return map;
}

function buildElementSet(epochJd, el, { validDays = DEFAULT_VALID_DAYS, shownDays = DEFAULT_SHOWN_DAYS } = {}) {
  const e = finiteOrNull(el.e);
  const a = finiteOrNull(el.a);
  const q = finiteOrNull(el.q) ?? (a !== null && e !== null ? a * (1 - e) : null);
  const i = finiteOrNull(el.i);
  const node = finiteOrNull(el.om);
  const peri = finiteOrNull(el.w);
  let tpJd = finiteOrNull(el.tp);
  if (tpJd === null) {
    const ma = finiteOrNull(el.ma);
    const n = finiteOrNull(el.n);
    if (epochJd !== null && ma !== null && n !== null && n > 0) {
      // Mean anomaly in deg, daily motion n in deg/day -> time of perihelion passage.
      tpJd = epochJd - ma / n;
    }
  }
  if (
    epochJd === null || e === null || q === null || i === null ||
    node === null || peri === null || tpJd === null
  ) {
    return null;
  }
  return { epochJd, e, q, i, node, peri, tpJd, validDays, shownDays };
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Convert a single JPL `sbdb.api?sstr=...&phys-par=1` JSON payload into a Wayfinder
 * `elements.json` body record. Returns null if required orbital elements are missing.
 */
export function sbdbRecordToWayfinderBody(
  payload,
  {
    retrieved = todayIso(),
    validDays = DEFAULT_VALID_DAYS,
    shownDays = DEFAULT_SHOWN_DAYS,
    source = 'JPL SBDB (live osculating)',
  } = {},
) {
  if (!payload || !payload.object || !payload.orbit) return null;
  const { object, orbit } = payload;
  const epochJd = finiteOrNull(orbit.epoch);
  const el = elementsMapFromArray(orbit.elements);
  const set = buildElementSet(epochJd, el, { validDays, shownDays });
  if (!set) return null;

  const phys = elementsMapFromArray(payload.phys_par ?? []);
  const name = String(object.fullname ?? object.des ?? '').trim();
  const type = classifyKind(object.kind, name);

  return {
    id: slugifySbdbId(name, object.des),
    name,
    type,
    source,
    retrieved,
    H: type === 'asteroid' ? phys.H ?? null : null,
    G: type === 'asteroid' ? phys.G ?? null : null,
    M1: type === 'comet' ? phys.M1 ?? null : null,
    K1: type === 'comet' ? phys.K1 ?? null : null,
    fit: null,
    sets: [set],
  };
}

/**
 * Convert a single row from JPL `sbdb_query.api` (`fields`, `data[i]`) into a Wayfinder
 * `elements.json` body record. Returns null if required orbital elements are missing.
 */
export function sbdbQueryRowToWayfinderBody(
  fields,
  row,
  {
    retrieved = todayIso(),
    validDays = DEFAULT_VALID_DAYS,
    shownDays = DEFAULT_SHOWN_DAYS,
    source = 'JPL SBDB (live osculating)',
  } = {},
) {
  if (!Array.isArray(fields) || !Array.isArray(row)) return null;
  const col = {};
  for (let idx = 0; idx < fields.length; idx++) col[fields[idx]] = row[idx];
  const epochJd = finiteOrNull(col.epoch);
  const set = buildElementSet(epochJd, col, { validDays, shownDays });
  if (!set) return null;

  const name = String(col.full_name ?? col.pdes ?? col.spkid ?? '').trim();
  const type = classifyKind(col.kind, name);

  return {
    id: slugifySbdbId(name, col.pdes),
    name,
    type,
    source,
    retrieved,
    H: type === 'asteroid' ? finiteOrNull(col.H) : null,
    G: type === 'asteroid' ? finiteOrNull(col.G) : null,
    M1: type === 'comet' ? finiteOrNull(col.M1) : null,
    K1: type === 'comet' ? finiteOrNull(col.K1) : null,
    fit: null,
    sets: [set],
  };
}

async function fetchJsonWithTimeout(url, { fetchFn = globalThis.fetch, signal, timeoutMs = DEFAULT_TIMEOUT_MS, label = 'JPL SBDB' } = {}) {
  if (typeof fetchFn !== 'function') {
    return { ok: false, json: null, error: 'Fetch API is not available in this environment.' };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      return { ok: false, json: null, error: `${label} request cancelled.` };
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetchFn(url, { signal: controller.signal });
    if (!res.ok) {
      return { ok: false, json: null, error: `${label} returned HTTP ${res.status}.` };
    }
    const json = await res.json();
    return { ok: true, json, error: null };
  } catch (err) {
    if (timedOut) {
      return { ok: false, json: null, error: `${label} request timed out after ${Math.round(timeoutMs / 1000)}s.` };
    }
    if (err?.name === 'AbortError') {
      return { ok: false, json: null, error: `${label} request cancelled.` };
    }
    return { ok: false, json: null, error: `Offline or unreachable ${label} endpoint: ${err?.message ?? err}` };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Fetch a single comet or asteroid from JPL SBDB (`sbdb.api`) and convert it to Wayfinder format.
 */
export async function fetchSbdbObject(
  sstr,
  { fetchFn = globalThis.fetch, signal, timeoutMs = DEFAULT_TIMEOUT_MS, retrieved = todayIso() } = {},
) {
  const query = String(sstr ?? '').trim();
  if (!query) return { ok: false, body: null, error: 'Object designation or name is required.' };
  const params = new URLSearchParams({ sstr: query, 'phys-par': '1' });
  const res = await fetchJsonWithTimeout(`${SBDB_API_URL}?${params.toString()}`, {
    fetchFn,
    signal,
    timeoutMs,
    label: 'JPL SBDB',
  });
  if (!res.ok) return { ok: false, body: null, error: res.error };
  if (res.json?.message && !res.json?.orbit) {
    return { ok: false, body: null, error: `JPL SBDB: ${res.json.message}` };
  }
  const body = sbdbRecordToWayfinderBody(res.json, { retrieved });
  if (!body) return { ok: false, body: null, error: `JPL SBDB response for "${query}" lacked required orbital elements.` };
  return { ok: true, body, error: null };
}

/**
 * Fetch a list of bright comets or asteroids from JPL SBDB Query API (`sbdb_query.api`).
 */
export async function fetchSbdbBrightObjects({
  kind = 'c',
  limit = 20,
  fetchFn = globalThis.fetch,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retrieved = todayIso(),
} = {}) {
  const normalizedKind = kind === 'comet' ? 'c' : kind === 'asteroid' ? 'a' : kind;
  const params = new URLSearchParams({
    fields: QUERY_FIELDS,
    'sb-kind': normalizedKind,
    'sb-sat': '0',
    limit: String(Math.max(1, Math.min(200, limit))),
  });
  if (normalizedKind === 'c') {
    params.set('sb-cdata', JSON.stringify({ AND: ['M1|DF', 'M1|LT|14'] }));
  } else if (normalizedKind === 'a') {
    params.set('sb-cdata', JSON.stringify({ AND: ['H|DF', 'H|LT|7'] }));
  }
  const res = await fetchJsonWithTimeout(`${SBDB_QUERY_API_URL}?${params.toString()}`, {
    fetchFn,
    signal,
    timeoutMs,
    label: 'JPL SBDB Query',
  });
  if (!res.ok) return { ok: false, bodies: [], error: res.error };
  const fields = res.json?.fields;
  const rows = res.json?.data;
  if (!Array.isArray(fields) || !Array.isArray(rows)) {
    return { ok: false, bodies: [], error: 'JPL SBDB Query returned an unexpected response format.' };
  }
  const bodies = [];
  for (const row of rows) {
    const body = sbdbQueryRowToWayfinderBody(fields, row, { retrieved });
    if (body) bodies.push(body);
  }
  return { ok: true, bodies, error: null };
}

// Merge fetched live bodies into an existing elements.json object without discarding
// multi-epoch Horizons sets or fitted comet magnitude laws.
export function mergeSmallBodies(existingData, newBodies, { retrieved = todayIso() } = {}) {
  const baseBodies = Array.isArray(existingData?.bodies)
    ? existingData.bodies.map((b) => ({ ...b, sets: [...b.sets] }))
    : [];
  const index = new Map(baseBodies.map((b) => [b.id, b]));
  const added = [];
  const updated = [];

  for (const body of newBodies) {
    const prev = index.get(body.id);
    if (!prev) {
      baseBodies.push(body);
      index.set(body.id, body);
      added.push(body.id);
    } else {
      // Keep existing sets unless the live epoch is genuinely new (> 1 day away).
      const liveSet = body.sets[0];
      const alreadyHas = prev.sets.some((s) => Math.abs(s.epochJd - liveSet.epochJd) < 1);
      if (!alreadyHas) {
        prev.sets.push(liveSet);
        prev.sets.sort((a, b) => a.epochJd - b.epochJd);
        updated.push(body.id);
      }
      if (prev.H === null && body.H !== null) prev.H = body.H;
      if (prev.G === null && body.G !== null) prev.G = body.G;
      if (prev.M1 === null && body.M1 !== null) prev.M1 = body.M1;
      if (prev.K1 === null && body.K1 !== null) prev.K1 = body.K1;
    }
  }

  return {
    data: {
      format: 1,
      source: {
        source: existingData?.source?.source ?? 'NASA/JPL Solar System Dynamics: SBDB and Horizons APIs',
        terms: existingData?.source?.terms ?? 'Public domain per https://ssd.jpl.nasa.gov/faq.html; no endorsement implied.',
        retrieved,
      },
      bodies: baseBodies,
    },
    added,
    updated,
  };
}

/**
 * Refresh a set of designations from JPL SBDB and merge into `existingData`.
 * Graceful on partial/complete offline failures: preserves `existingData` untouched.
 */
export async function refreshSmallBodies({
  sstrs = [],
  existingData = null,
  fetchFn = globalThis.fetch,
  signal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retrieved = todayIso(),
} = {}) {
  const fetched = [];
  const errors = [];
  for (const sstr of sstrs) {
    const res = await fetchSbdbObject(sstr, { fetchFn, signal, timeoutMs, retrieved });
    if (res.ok && res.body) fetched.push(res.body);
    else errors.push({ sstr, error: res.error });
  }
  if (fetched.length === 0) {
    return {
      ok: false,
      data: existingData,
      added: [],
      updated: [],
      errors,
    };
  }
  const merged = mergeSmallBodies(existingData, fetched, { retrieved });
  return {
    ok: true,
    data: merged.data,
    added: merged.added,
    updated: merged.updated,
    errors,
  };
}
