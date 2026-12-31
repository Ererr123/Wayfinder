// localStorage persistence helper for refreshed JPL SBDB small-body elements.json payloads.
// Storage can be missing, full, blocked, or edited by hand: every access is guarded and
// every loaded/saved payload is strictly validated against Wayfinder's format: 1 schema.

export const SBDB_CACHE_KEY = 'wayfinder:sbdb-elements:v1';
export const SBDB_CACHE_FORMAT = 1;

const BODY_TYPES = new Set(['asteroid', 'comet']);
const defaultStorage = () => globalThis.localStorage;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const finiteOrNull = (v) => (v === null || v === undefined ? null : isFiniteNumber(v) ? v : undefined);

function validateElementSet(raw) {
  if (!isPlainObject(raw)) return null;
  const { epochJd, e, q, i, node, peri, tpJd, validDays, shownDays } = raw;
  if (
    !isFiniteNumber(epochJd) ||
    !isFiniteNumber(e) || e < 0 ||
    !isFiniteNumber(q) || q <= 0 ||
    !isFiniteNumber(i) || i < 0 || i > 180 ||
    !isFiniteNumber(node) ||
    !isFiniteNumber(peri) ||
    !isFiniteNumber(tpJd)
  ) {
    return null;
  }
  const set = { epochJd, e, q, i, node, peri, tpJd };
  if (validDays !== undefined) {
    if (!isFiniteNumber(validDays) || validDays <= 0) return null;
    set.validDays = validDays;
  }
  if (shownDays !== undefined) {
    if (!isFiniteNumber(shownDays) || shownDays <= 0) return null;
    set.shownDays = shownDays;
  }
  return set;
}

function validateBody(raw) {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
  if (typeof raw.name !== 'string' || !raw.name.trim()) return null;
  if (!BODY_TYPES.has(raw.type)) return null;
  if (!Array.isArray(raw.sets) || raw.sets.length === 0) return null;

  const H = finiteOrNull(raw.H);
  const G = finiteOrNull(raw.G);
  const M1 = finiteOrNull(raw.M1);
  const K1 = finiteOrNull(raw.K1);
  if (H === undefined || G === undefined || M1 === undefined || K1 === undefined) return null;

  if (raw.fit !== null && raw.fit !== undefined && !isPlainObject(raw.fit)) return null;

  const sets = [];
  for (const s of raw.sets) {
    const valid = validateElementSet(s);
    if (!valid) return null;
    sets.push(valid);
  }

  const body = {
    id: raw.id.trim(),
    name: raw.name.trim(),
    type: raw.type,
    H,
    G,
    M1,
    K1,
    fit: raw.fit ?? null,
    sets,
  };
  if (typeof raw.source === 'string') body.source = raw.source;
  if (typeof raw.retrieved === 'string') body.retrieved = raw.retrieved;
  return body;
}

function validateSource(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};
  if (typeof raw.source === 'string') out.source = raw.source;
  if (typeof raw.terms === 'string') out.terms = raw.terms;
  if (typeof raw.retrieved === 'string') out.retrieved = raw.retrieved;
  return Object.keys(out).length ? out : null;
}

/**
 * Validate and normalize a Wayfinder small-bodies `elements.json` payload (format: 1).
 * Drops invalid body entries; returns null if the envelope is invalid or no valid bodies remain.
 */
export function validateSbdbElements(payload) {
  if (!isPlainObject(payload) || payload.format !== SBDB_CACHE_FORMAT) return null;
  if (!Array.isArray(payload.bodies) || payload.bodies.length === 0) return null;

  const bodies = [];
  const seen = new Set();
  for (const raw of payload.bodies) {
    const body = validateBody(raw);
    if (!body || seen.has(body.id)) continue;
    seen.add(body.id);
    bodies.push(body);
  }
  if (bodies.length === 0) return null;

  const result = { format: SBDB_CACHE_FORMAT, bodies };
  const source = validateSource(payload.source);
  if (source) result.source = source;
  return result;
}

export function saveSbdbCache(payload, { getStorage = defaultStorage } = {}) {
  const valid = validateSbdbElements(payload);
  if (!valid) return false;
  try {
    const storage = getStorage();
    if (!storage || typeof storage.setItem !== 'function') return false;
    storage.setItem(SBDB_CACHE_KEY, JSON.stringify(valid));
    return true;
  } catch {
    return false;
  }
}

export function loadSbdbCache({ getStorage = defaultStorage } = {}) {
  let raw = null;
  try {
    const storage = getStorage();
    if (!storage || typeof storage.getItem !== 'function') return null;
    raw = storage.getItem(SBDB_CACHE_KEY);
  } catch {
    return null;
  }
  if (typeof raw !== 'string' || !raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return validateSbdbElements(parsed);
}

export function clearSbdbCache({ getStorage = defaultStorage } = {}) {
  try {
    const storage = getStorage();
    if (!storage || typeof storage.removeItem !== 'function') return false;
    storage.removeItem(SBDB_CACHE_KEY);
    return true;
  } catch {
    return false;
  }
}
