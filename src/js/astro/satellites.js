// SGP4 satellite propagation, Earth-shadow sunlit check, topocentric look angles,
// and pass prediction built on satellite.js (v7) and Wayfinder's frame helpers.
import {
  degreesLat,
  degreesLong,
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  eciToGeodetic,
  gstime,
  jday,
  propagate,
  radiansToDegrees,
  shadowFraction,
  sunPos,
  twoline2satrec,
} from 'satellite.js';
import { azAltToWorld, eqdToWorld, mulMat3 } from './frames.js';
import { eqjToEqd, lstHours } from './sky-model.js';

export const CELESTRAK_GP_URL = 'https://celestrak.org/NORAD/elements/gp.php';
const DAY_MS = 86400000;
const HOUR_MS = 3600000;
const DEFAULT_TIMEOUT_MS = 10000;
const J2000_MS = 946728000000; // 2000-01-01T12:00:00Z

const satrecCache = new WeakMap();
const tmpWorld = new Float64Array(3);
const tmpEqdToWorld = new Float64Array(9);
const tmpEqjToEqd = new Float64Array(9);
const tmpEqjToWorld = new Float64Array(9);

// Apply the transpose (inverse) of an orthonormal row-major 3x3 matrix.
function applyTransposeMat3(m, v, out) {
  const x = v[0], y = v[1], z = v[2];
  out[0] = m[0] * x + m[3] * y + m[6] * z;
  out[1] = m[1] * x + m[4] * y + m[7] * z;
  out[2] = m[2] * x + m[5] * y + m[8] * z;
  return out;
}

// Compute the epoch UTC timestamp (ms) encoded in TLE line 1 columns 19-32 (YYDDD.DDDDDDDD).
export function tleEpochMs(line1) {
  if (typeof line1 !== 'string' || line1.length < 32) return NaN;
  const yy = Number.parseInt(line1.slice(18, 20), 10);
  const dayOfYear = Number.parseFloat(line1.slice(20, 32));
  if (!Number.isFinite(yy) || !Number.isFinite(dayOfYear)) return NaN;
  // NORAD 2-digit year pivot: 57-99 -> 1957-1999, 00-56 -> 2000-2056.
  const year = yy >= 57 ? 1900 + yy : 2000 + yy;
  const jan1 = new Date(0);
  jan1.setUTCFullYear(year, 0, 1);
  jan1.setUTCHours(0, 0, 0, 0);
  return jan1.getTime() + (dayOfYear - 1) * DAY_MS;
}

// Standard NORAD TLE modulo-10 checksum (lines 1 and 2, first 68 chars).
export function tleChecksum(line) {
  let sum = 0;
  for (let i = 0; i < 68; i++) {
    const ch = line.charCodeAt(i);
    if (ch >= 48 && ch <= 57) sum += ch - 48;
    else if (ch === 45) sum += 1; // '-'
  }
  return sum % 10;
}

export function validateTlePair(line1, line2) {
  if (typeof line1 !== 'string' || typeof line2 !== 'string') return false;
  if (line1.length < 69 || line2.length < 69) return false;
  if (line1[0] !== '1' || line2[0] !== '2') return false;
  const c1 = Number.parseInt(line1[68], 10);
  const c2 = Number.parseInt(line2[68], 10);
  return c1 === tleChecksum(line1) && c2 === tleChecksum(line2);
}

// Compile (and cache on the sat object) a satellite.js SatRec.
export function getSatRec(sat) {
  if (sat?.satrec) return sat.satrec;
  if (sat && typeof sat === 'object' && satrecCache.has(sat)) return satrecCache.get(sat);
  if (!sat || typeof sat.line1 !== 'string' || typeof sat.line2 !== 'string') {
    throw new TypeError('Satellite record requires line1 and line2 TLE strings.');
  }
  const satrec = twoline2satrec(sat.line1, sat.line2);
  if (typeof sat === 'object') satrecCache.set(sat, satrec);
  return satrec;
}

// Fraction of the Sun's disc obscured by Earth (0 = fully lit, 1 = umbra).
export function earthShadowFraction(satEciKm, utcMs) {
  const jd = jday(new Date(utcMs));
  const { rsun } = sunPos(jd);
  return shadowFraction(rsun, satEciKm);
}

// True when the satellite is outside Earth's full umbral shadow (includes penumbra).
export function isSunlit(satEciKm, utcMs) {
  return earthShadowFraction(satEciKm, utcMs) < 1;
}

// Approximate visual magnitude scaled by slant range from 1000 km standard magnitude.
// Ignores phase angle, spacecraft attitude, and specular glints.
export function approximateSatelliteMag(magRef, rangeKm) {
  if (typeof magRef !== 'number' || !Number.isFinite(magRef)) return null;
  if (!(rangeKm > 0)) return null;
  return magRef + 5 * Math.log10(rangeKm / 1000);
}

// Compute Wayfinder's orthonormal EQJ -> World matrix when caller does not supply one.
// Caches EQJ->EQD matrix for 2 minutes of sky time since precession moves slowly.
let cachedEqdMs = NaN;
function eqjToWorldAt(utcMs, latDeg, lonDeg, out9) {
  if (!(Math.abs(utcMs - cachedEqdMs) < 120000)) {
    eqjToEqd(utcMs, tmpEqjToEqd);
    cachedEqdMs = utcMs;
  }
  eqdToWorld(latDeg, lstHours(utcMs, lonDeg), tmpEqdToWorld);
  return mulMat3(tmpEqdToWorld, tmpEqjToEqd, out9);
}

// Fast topocentric altitude check used during pass search (avoids EQJ matrix work).
function sampleTopocentric(satrec, utcMs, obsGeo) {
  const date = new Date(utcMs);
  const pv = propagate(satrec, date, { communityDecayCheckEnabled: true });
  if (!pv || !pv.position) return null;
  const jd = jday(date);
  const gmst = gstime(jd);
  const ecf = eciToEcf(pv.position, gmst);
  const look = ecfToLookAngles(obsGeo, ecf);
  return {
    utcMs,
    jd,
    position: pv.position,
    velocity: pv.velocity,
    gmst,
    ecf,
    azDeg: ((radiansToDegrees(look.azimuth) % 360) + 360) % 360,
    altDeg: radiansToDegrees(look.elevation),
    rangeKm: look.rangeSat,
  };
}

/**
 * Propagate a satellite TLE at `utcMs` for an observer at (`latDeg`, `lonDeg`).
 * Optionally pass `options.eqjToWorld` (9-element row-major matrix from SkyModel)
 * to avoid recomputing precession/sidereal time on every frame.
 *
 * Returns null if SGP4 fails or the satellite has decayed.
 */
export function propagateSatellite(sat, utcMs, latDeg, lonDeg, options = {}) {
  const { obsHeightKm = 0, eqjToWorld = null } = options;
  const satrec = getSatRec(sat);
  const obsGeo = {
    longitude: degreesToRadians(lonDeg),
    latitude: degreesToRadians(latDeg),
    height: obsHeightKm,
  };
  const sample = sampleTopocentric(satrec, utcMs, obsGeo);
  if (!sample) return null;

  const { jd, position, velocity, gmst, ecf, azDeg, altDeg, rangeKm } = sample;
  const geo = eciToGeodetic(position, gmst);
  const { rsun } = sunPos(jd);
  const shadow = shadowFraction(rsun, position);
  const sunlit = shadow < 1;

  const posWorld = azAltToWorld(azDeg, altDeg, new Float64Array(3));
  const mat = eqjToWorld ?? eqjToWorldAt(utcMs, latDeg, lonDeg, tmpEqjToWorld);
  const posEqj = applyTransposeMat3(mat, posWorld, new Float64Array(3));

  const speedKmS = Math.hypot(velocity.x, velocity.y, velocity.z);
  const epochMs = sat.epochMs ?? tleEpochMs(sat.line1);
  const periodMin = satrec.no > 0 ? (2 * Math.PI) / satrec.no : null;
  const mag = sunlit ? approximateSatelliteMag(sat.magRef, rangeKm) : null;

  return {
    id: sat.id ?? String(sat.noradId ?? ''),
    noradId: sat.noradId ?? Number.parseInt(sat.line1.slice(2, 7), 10),
    name: sat.name ?? `SAT ${sat.noradId ?? ''}`.trim(),
    category: sat.category ?? 'other',
    utcMs,
    eciKm: position,
    ecfKm: ecf,
    velocityKmS: velocity,
    speedKmS,
    subLatDeg: degreesLat(geo.latitude),
    subLonDeg: degreesLong(geo.longitude),
    altitudeKm: geo.height,
    azDeg,
    altDeg,
    rangeKm,
    shadowFraction: shadow,
    sunlit,
    mag,
    magRef: sat.magRef ?? null,
    posWorld,
    posEqj,
    epochMs,
    periodMin,
  };
}

// Bisect a horizon crossing between tLo and tHi where alt(tLo) and alt(tHi) have opposite signs.
function refineHorizonCrossing(satrec, obsGeo, tLo, tHi, rising) {
  let lo = tLo, hi = tHi;
  for (let i = 0; i < 16 && hi - lo > 500; i++) {
    const mid = 0.5 * (lo + hi);
    const s = sampleTopocentric(satrec, mid, obsGeo);
    if (!s) break;
    const above = s.altDeg >= 0;
    if (above === rising) hi = mid;
    else lo = mid;
  }
  const t = Math.round(0.5 * (lo + hi));
  return sampleTopocentric(satrec, t, obsGeo) ?? sampleTopocentric(satrec, lo, obsGeo);
}

// Golden-section search for maximum elevation inside [tLo, tHi].
function refinePeak(satrec, obsGeo, tLo, tHi) {
  const PHI = 0.6180339887498949;
  let a = tLo, b = tHi;
  let c = b - PHI * (b - a);
  let d = a + PHI * (b - a);
  let sc = sampleTopocentric(satrec, c, obsGeo);
  let sd = sampleTopocentric(satrec, d, obsGeo);
  for (let i = 0; i < 20 && b - a > 1000; i++) {
    const altC = sc ? sc.altDeg : -90;
    const altD = sd ? sd.altDeg : -90;
    if (altC < altD) {
      a = c;
      c = d;
      sc = sd;
      d = a + PHI * (b - a);
      sd = sampleTopocentric(satrec, d, obsGeo);
    } else {
      b = d;
      d = c;
      sd = sc;
      c = b - PHI * (b - a);
      sc = sampleTopocentric(satrec, c, obsGeo);
    }
  }
  const t = Math.round(0.5 * (a + b));
  return sampleTopocentric(satrec, t, obsGeo) ?? sc ?? sd;
}

/**
 * Find upcoming passes above `minAltDeg` within `hours` starting at `startUtcMs`.
 * Returns `{ riseMs, maxMs, setMs, maxAltDeg, riseAzDeg, maxAzDeg, setAzDeg, sunlit, durationSec }[]`.
 */
export function findUpcomingPasses(
  sat,
  startUtcMs,
  latDeg,
  lonDeg,
  { hours = 24, minAltDeg = 15, stepSec = 20, obsHeightKm = 0 } = {},
) {
  const satrec = getSatRec(sat);
  const obsGeo = {
    longitude: degreesToRadians(lonDeg),
    latitude: degreesToRadians(latDeg),
    height: obsHeightKm,
  };
  const stepMs = Math.max(1, stepSec) * 1000;
  const endUtcMs = startUtcMs + Math.max(0, hours) * HOUR_MS;
  const passes = [];

  let prev = sampleTopocentric(satrec, startUtcMs, obsGeo);
  let inPass = false;
  let riseSample = null;
  let bestSample = null;

  if (prev && prev.altDeg >= 0) {
    inPass = true;
    riseSample = prev;
    bestSample = prev;
  }

  for (let t = startUtcMs + stepMs; t <= endUtcMs; t += stepMs) {
    const curr = sampleTopocentric(satrec, t, obsGeo);
    if (!curr) {
      prev = curr;
      continue;
    }

    if (!inPass && curr.altDeg >= 0) {
      inPass = true;
      riseSample = prev
        ? refineHorizonCrossing(satrec, obsGeo, prev.utcMs, curr.utcMs, true)
        : curr;
      bestSample = curr;
    } else if (inPass && curr.altDeg >= 0) {
      if (!bestSample || curr.altDeg > bestSample.altDeg) bestSample = curr;
    } else if (inPass && curr.altDeg < 0) {
      const setSample = prev
        ? refineHorizonCrossing(satrec, obsGeo, prev.utcMs, curr.utcMs, false)
        : curr;
      const peakLo = Math.max(riseSample.utcMs, (bestSample?.utcMs ?? riseSample.utcMs) - stepMs);
      const peakHi = Math.min(setSample.utcMs, (bestSample?.utcMs ?? setSample.utcMs) + stepMs);
      const peakSample = peakHi > peakLo
        ? refinePeak(satrec, obsGeo, peakLo, peakHi)
        : (bestSample ?? riseSample);

      if (peakSample && peakSample.altDeg >= minAltDeg) {
        const { rsun } = sunPos(peakSample.jd);
        const shadow = shadowFraction(rsun, peakSample.position);
        passes.push({
          riseMs: Math.round(riseSample.utcMs),
          maxMs: Math.round(peakSample.utcMs),
          setMs: Math.round(setSample.utcMs),
          maxAltDeg: peakSample.altDeg,
          riseAzDeg: riseSample.azDeg,
          maxAzDeg: peakSample.azDeg,
          setAzDeg: setSample.azDeg,
          sunlit: shadow < 1,
          durationSec: Math.round((setSample.utcMs - riseSample.utcMs) / 1000),
        });
      }
      inPass = false;
      riseSample = null;
      bestSample = null;
    }
    prev = curr;
  }

  return passes;
}

// Parse standard CelesTrak 3-line (name, line1, line2) or 2-line TLE text.
export function parseTleText(text, { existingByNorad = new Map(), defaultCategory = 'other' } = {}) {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  const sats = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let name = null, line1 = null, line2 = null;
    if (l.startsWith('1 ') && lines[i + 1]?.startsWith('2 ')) {
      line1 = l;
      line2 = lines[i + 1];
      i += 1;
    } else if (lines[i + 1]?.startsWith('1 ') && lines[i + 2]?.startsWith('2 ')) {
      name = l.replace(/^0\s+/, '').trim();
      line1 = lines[i + 1];
      line2 = lines[i + 2];
      i += 2;
    }
    if (!line1 || !line2 || !validateTlePair(line1, line2)) continue;
    const noradId = Number.parseInt(line1.slice(2, 7).trim(), 10);
    if (!Number.isFinite(noradId)) continue;
    const prev = existingByNorad.get(noradId);
    const id = prev?.id ?? (name ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : `sat-${noradId}`);
    sats.push({
      id,
      noradId,
      name: prev?.name ?? name ?? `SAT ${noradId}`,
      category: prev?.category ?? defaultCategory,
      magRef: prev?.magRef ?? null,
      line1: line1.slice(0, 69),
      line2: line2.slice(0, 69),
    });
  }
  return sats;
}

// Fetch live GP/TLE data from CelesTrak with AbortController timeout and clean error reporting.
export async function fetchCelestrakTles({
  noradIds = null,
  group = 'stations',
  existingSatellites = [],
  fetchFn = globalThis.fetch,
  signal = undefined,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (typeof fetchFn !== 'function') {
    return { ok: false, satellites: [], error: 'Fetch API is not available in this environment.' };
  }
  const existingByNorad = new Map(existingSatellites.map((s) => [Number(s.noradId), s]));
  const urls = Array.isArray(noradIds) && noradIds.length > 0
    ? [`${CELESTRAK_GP_URL}?CATNR=${encodeURIComponent(noradIds.join(','))}&FORMAT=TLE`]
    : [`${CELESTRAK_GP_URL}?GROUP=${encodeURIComponent(group)}&FORMAT=TLE`];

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
      return { ok: false, satellites: [], error: 'CelesTrak refresh cancelled.' };
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const res = await fetchFn(urls[0], { signal: controller.signal });
    if (!res.ok) {
      return { ok: false, satellites: [], error: `CelesTrak returned HTTP ${res.status}.` };
    }
    const text = await res.text();
    const satellites = parseTleText(text, { existingByNorad });
    if (satellites.length === 0) {
      return { ok: false, satellites: [], error: 'CelesTrak response contained no valid TLE sets.' };
    }
    return {
      ok: true,
      source: 'CelesTrak GP/TLE (live)',
      retrievedAt: new Date().toISOString(),
      satellites,
      error: null,
    };
  } catch (err) {
    if (timedOut) {
      return { ok: false, satellites: [], error: `CelesTrak request timed out after ${Math.round(timeoutMs / 1000)}s.` };
    }
    if (err?.name === 'AbortError') {
      return { ok: false, satellites: [], error: 'CelesTrak refresh cancelled.' };
    }
    return { ok: false, satellites: [], error: `Offline or unreachable CelesTrak endpoint: ${err?.message ?? err}` };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// Helper exposed for tests that compare Wayfinder's epoch conversion.
export function jdOfUtcMs(utcMs) {
  return (utcMs - J2000_MS) / DAY_MS + 2451545.0;
}
