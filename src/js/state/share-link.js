// Build and parse shareable URLs. Pure; never touches location, DOM, or network.
import { clampUtcMs, daysInMonth, lmtToUtcMs } from '../astro/time.js';
import { applyMat3, azAltToWorld, worldToAzAlt } from '../astro/frames.js';
import { DEFAULT_SETTINGS, sanitizeSettings } from './settings.js';

const LINK_VERSION = '1';
const MAX_RATE = 10000;
const MAX_VALUE_LEN = 256;
const FOV_LIMITS = [0.002, 100]; // the camera clamps further to what this version supports
const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?)?(Z|[+-]\d\d:?\d\d)?$/i;
const DECIMAL = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*$/i; // Number() alone also takes 0x10
const SELECT = /^([a-z][a-z0-9_-]{0,31}):([^\s:]{1,128})$/i;

const BOOL_KEYS = Object.freeze(
  Object.keys(DEFAULT_SETTINGS).filter((key) => typeof DEFAULT_SETTINGS[key] === 'boolean'),
);

const worldVec = new Float64Array(3);
const eqjVec = new Float64Array(3);
const movedVec = new Float64Array(3);
const azAltOut = new Float64Array(2);

function round(value, decimals) {
  const factor = 10 ** decimals;
  const r = Math.round(value * factor) / factor;
  return r === 0 ? 0 : r;
}

function wrap(value, period) {
  const r = ((value % period) + period) % period;
  return r === 0 ? 0 : r;
}

function num(params, key, min = -Infinity, max = Infinity) {
  const raw = params.get(key);
  if (raw === null || raw.length > MAX_VALUE_LEN || !DECIMAL.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

// Not Date.parse: it reads zone-less strings as browser-local time and accepts non-ISO text.
function parseInstant(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_VALUE_LEN) return undefined;
  // URLSearchParams turns a literal '+' offset sign into a space.
  const m = ISO.exec(raw.replace(' ', '+'));
  if (!m) return undefined;
  const [year, month, day, hour, min, sec] = m.slice(1, 7).map((s) => Number(s ?? 0));
  if (year < 1 || year > 3000 || month < 1 || month > 12) return undefined;
  if (day < 1 || day > daysInMonth(year, month) || hour > 23 || min > 59 || sec > 59) return undefined;

  let offsetMin = 0;
  const zone = m[8];
  if (zone && zone.toUpperCase() !== 'Z') {
    const offH = Number(zone.slice(1, 3));
    const offM = Number(zone.slice(-2));
    if (offH > 23 || offM > 59) return undefined;
    offsetMin = (zone[0] === '-' ? -1 : 1) * (offH * 60 + offM);
  }
  const fraction = Math.round(Number(m[7] ?? 0) * 1000);
  return lmtToUtcMs(year, month, day, hour, min, 0) + sec * 1000 + fraction - offsetMin * 60000;
}

function parseSelect(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_VALUE_LEN) return undefined;
  const m = SELECT.exec(raw);
  return m ? `${m[1]}:${m[2]}` : undefined;
}

function extractQuery(input) {
  if (typeof input !== 'string') return '';
  const noHash = input.split('#')[0];
  const qIndex = noHash.indexOf('?');
  if (qIndex !== -1) return noHash.slice(qIndex + 1);
  if (noHash.includes('://')) return '';
  return noHash;
}

function parseSettings(params) {
  const raw = {};
  if (params.has('on')) {
    const onRaw = params.get('on');
    if (onRaw.length <= MAX_VALUE_LEN * 4) {
      const onSet = new Set(onRaw ? onRaw.split('.') : []);
      for (const key of BOOL_KEYS) {
        // Absent nightVision leaves the reader's own setting untouched.
        if (key === 'nightVision') {
          if (onSet.has(key)) raw.nightVision = true;
        } else {
          raw[key] = onSet.has(key);
        }
      }
    }
  }
  // Single flags beat `on` for compatibility with older URLs.
  for (const key of BOOL_KEYS) {
    const flag = params.get(key);
    // No link may switch off a reader's red screen in the dark.
    if (flag === '1' || (flag === '0' && key !== 'nightVision')) raw[key] = flag === '1';
  }
  const bortle = num(params, 'bortle', 1, 9);
  if (bortle !== undefined) raw.bortle = bortle;
  const magRaw = params.get('magnitudeLimit');
  if (magRaw === 'auto') {
    raw.magnitudeLimit = null;
  } else {
    const mag = num(params, 'magnitudeLimit', 1, 8.5);
    if (mag !== undefined) raw.magnitudeLimit = mag;
  }
  return sanitizeSettings(raw);
}

function formatCoord(value, posLabel, negLabel) {
  const rounded = round(value, 2);
  const label = rounded < 0 ? negLabel : posLabel;
  return `${Math.abs(rounded).toFixed(2)}° ${label}`;
}

function formatLayers(clean) {
  const parts = BOOL_KEYS.filter((key) => clean[key] === true);
  if (clean.bortle !== undefined) parts.push(`bortle ${clean.bortle}`);
  if (clean.magnitudeLimit === null) {
    parts.push('magnitudeLimit auto');
  } else if (clean.magnitudeLimit !== undefined) {
    parts.push(`magnitudeLimit ${clean.magnitudeLimit}`);
  }
  return parts.length ? parts.join(', ') : 'None';
}

export function recentre({ az, alt }, fromMatrix, toMatrix) {
  azAltToWorld(az, alt, worldVec);
  // Orthonormal rotation: inverse of fromMatrix is its transpose.
  const x = worldVec[0], y = worldVec[1], z = worldVec[2];
  eqjVec[0] = fromMatrix[0] * x + fromMatrix[3] * y + fromMatrix[6] * z;
  eqjVec[1] = fromMatrix[1] * x + fromMatrix[4] * y + fromMatrix[7] * z;
  eqjVec[2] = fromMatrix[2] * x + fromMatrix[5] * y + fromMatrix[8] * z;
  applyMat3(toMatrix, eqjVec, movedVec);
  worldToAzAlt(movedVec, azAltOut);
  return { az: azAltOut[0], alt: azAltOut[1] };
}

export function buildLink(base, stateOrNull, { location = 'rounded' } = {}) {
  const state = stateOrNull ?? {};
  const params = new URLSearchParams();
  const contents = [];
  params.set('v', LINK_VERSION);

  if (Number.isFinite(state.utcMs)) {
    const iso = new Date(clampUtcMs(state.utcMs)).toISOString();
    params.set('t', iso);
    contents.push({ label: 'Time', value: iso });
  }

  if (Number.isFinite(state.rate) && Math.abs(state.rate) <= MAX_RATE) {
    params.set('rate', String(state.rate === 0 ? 0 : state.rate));
  }

  const hasValidSite = location === 'rounded'
    && Number.isFinite(state.lat) && state.lat >= -90 && state.lat <= 90
    && Number.isFinite(state.lon) && state.lon >= -180 && state.lon <= 180;

  const viewParts = [];
  if (hasValidSite) {
    const lat = round(state.lat, 2);
    const lon = round(state.lon, 2);
    params.set('lat', String(lat));
    params.set('lon', String(lon));
    contents.push({ label: 'Location', value: `${formatCoord(lat, 'N', 'S')}, ${formatCoord(lon, 'E', 'W')}` });

    if (Number.isFinite(state.az)) {
      const az = wrap(round(state.az, 6), 360);
      params.set('az', String(az));
      viewParts.push(`Az ${az.toFixed(2)}°`);
    }
    if (Number.isFinite(state.alt) && state.alt >= -90 && state.alt <= 90) {
      const alt = round(state.alt, 6);
      params.set('alt', String(alt));
      viewParts.push(`Alt ${alt.toFixed(2)}°`);
    }
  } else if (location === 'none') {
    // Never emit lat, lon, az, or alt together: time plus az/alt reveals the site.
    if (Number.isFinite(state.raHours)) {
      const ra = wrap(round(state.raHours, 6), 24);
      params.set('ra', String(ra));
      viewParts.push(`RA ${ra.toFixed(2)}h`);
    }
    if (Number.isFinite(state.decDeg) && state.decDeg >= -90 && state.decDeg <= 90) {
      const dec = round(state.decDeg, 6);
      params.set('dec', String(dec));
      viewParts.push(`Dec ${dec >= 0 ? '+' : ''}${dec.toFixed(2)}°`);
    }
  }

  if (Number.isFinite(state.fov) && state.fov >= FOV_LIMITS[0] && state.fov <= FOV_LIMITS[1]) {
    const fov = round(state.fov, 6);
    params.set('fov', String(fov));
    viewParts.push(`FOV ${fov < 1 ? fov.toFixed(2) : fov.toFixed(1)}°`);
  }
  if (viewParts.length) contents.push({ label: 'View', value: viewParts.join(', ') });

  const select = parseSelect(state.select);
  if (select) {
    params.set('select', select);
    contents.push({ label: 'Selected object', value: select });
  }

  if (state.settings && typeof state.settings === 'object') {
    const clean = sanitizeSettings(state.settings);
    if (clean.bortle !== undefined) params.set('bortle', String(clean.bortle));
    if (clean.magnitudeLimit === null) {
      params.set('magnitudeLimit', 'auto');
    } else if (clean.magnitudeLimit !== undefined) {
      params.set('magnitudeLimit', String(round(clean.magnitudeLimit, 6)));
    }
    // Always list every active boolean layer so saved defaults cannot leak in.
    // Night vision off is never sent: links must not disable a reader's red screen.
    const on = BOOL_KEYS.filter((key) => clean[key] === true);
    params.set('on', on.join('.'));
    contents.push({ label: 'Layers', value: formatLayers(clean) });
  }

  const page = (typeof base === 'string' ? base : '').split('#')[0].split('?')[0];
  // A page opened from disk has a path that names the user, and is of no use to anyone else.
  const origin = /^https?:/i.test(page) ? page : '';
  return { url: `${origin}?${params.toString()}`, contents };
}

export function parseLink(input) {
  let params;
  try {
    params = new URLSearchParams(extractQuery(input));
  } catch {
    params = new URLSearchParams();
  }
  const az = num(params, 'az');
  const ra = num(params, 'ra', 0, 24);
  return {
    lat: num(params, 'lat', -90, 90),
    lon: num(params, 'lon', -180, 180),
    utcMs: parseInstant(params.get('t')),
    rate: num(params, 'rate', -MAX_RATE, MAX_RATE),
    az: az === undefined ? undefined : wrap(az, 360),
    alt: num(params, 'alt', -90, 90),
    fov: num(params, 'fov', ...FOV_LIMITS),
    raHours: ra === undefined ? undefined : wrap(ra, 24),
    decDeg: num(params, 'dec', -90, 90),
    select: parseSelect(params.get('select')),
    test: params.get('test') === '1' ? true : undefined,
    settings: parseSettings(params),
  };
}
