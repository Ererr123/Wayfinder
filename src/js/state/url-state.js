import { daysInMonth, lmtToUtcMs } from '../astro/time.js';
import { DEFAULT_SETTINGS, sanitizeSettings } from './settings.js';

const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d)(\.\d+)?)?)?(Z|[+-]\d\d:?\d\d)?$/i;
const SELECT = /^([a-z][a-z0-9_-]{0,31}):([^\s:]{1,128})$/i;

function parseSelect(raw) {
  if (typeof raw !== 'string') return undefined;
  const m = SELECT.exec(raw);
  return m ? `${m[1]}:${m[2]}` : undefined;
}

function num(params, key, min = -Infinity, max = Infinity) {
  const raw = params.get(key);
  if (raw === null || raw.trim() === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

// Not Date.parse: it reads zone-less strings as browser-local time and accepts non-ISO text.
function parseInstant(raw) {
  // URLSearchParams turns a literal '+' offset sign into a space.
  const m = raw && ISO.exec(raw.replace(' ', '+'));
  if (!m) return undefined;
  const [year, month, day, hour, min, sec] = m.slice(1, 7).map((s) => Number(s ?? 0));
  if (year < 1 || year > 3000 || month < 1 || month > 12) return undefined;
  if (day < 1 || day > daysInMonth(year, month) || hour > 23 || min > 59 || sec > 59) return undefined;

  let offsetMin = 0;
  const zone = m[8];
  if (zone && zone.toUpperCase() !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1;
    offsetMin = sign * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
  }
  const fraction = Math.round(Number(m[7] ?? 0) * 1000);
  return lmtToUtcMs(year, month, day, hour, min, 0) + sec * 1000 + fraction - offsetMin * 60000;
}

// Only keys present and valid, so saved preferences can rank below the URL but above defaults.
function parseSettings(params) {
  const raw = {};
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (typeof fallback === 'boolean') {
      const flag = params.get(key);
      if (flag === '0' || flag === '1') raw[key] = flag === '1';
    } else {
      raw[key] = num(params, key);
    }
  }
  return sanitizeSettings(raw);
}

export function parseUrlState(searchString) {
  const p = new URLSearchParams(searchString);
  const az = num(p, 'az');
  return {
    lat: num(p, 'lat', -90, 90),
    lon: num(p, 'lon', -180, 180),
    utcMs: parseInstant(p.get('t')),
    rate: num(p, 'rate'),
    az: az === undefined ? undefined : ((az % 360) + 360) % 360,
    alt: num(p, 'alt', -90, 90),
    fov: num(p, 'fov', 0.002, 179),
    select: parseSelect(p.get('select')),
    test: p.get('test') === '1' ? true : undefined,
    settings: parseSettings(p),
  };
}
