// Numbers from the object sources become text here. The interface branches on the row
// type, never on the kind of object.
import { pcToLy } from '../astro/units.js';

const pad = (n) => String(n).padStart(2, '0');
const group = (value, digits = 0) => value.toLocaleString('en-US', {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
});

// Rounds to the last printed unit before splitting, so 59.96 s never prints as 60.
export function formatRa(hours) {
  const day = 24 * 36000;
  const t = ((Math.round(hours * 36000) % day) + day) % day;
  const seconds = ((t % 600) / 10).toFixed(1).padStart(4, '0');
  return `${pad(Math.floor(t / 36000))}h ${pad(Math.floor(t / 600) % 60)}m ${seconds}s`;
}

export function formatDec(degrees) {
  const t = Math.round(Math.abs(degrees) * 3600);
  const sign = degrees < 0 && t > 0 ? '-' : '+';
  return `${sign}${pad(Math.floor(t / 3600))}° ${pad(Math.floor(t / 60) % 60)}' ${pad(t % 60)}"`;
}

export function formatAngle(degrees) {
  return `${(Math.round(degrees * 10) / 10 || 0).toFixed(1)}°`;
}

function formatArcmin(arcmin) {
  if (arcmin >= 60) return `${(arcmin / 60).toFixed(1)}°`;
  if (arcmin >= 1) return `${arcmin.toFixed(1)}'`;
  return `${Math.round(arcmin * 60)}"`;
}

// Angular size from [major, minor] in arcminutes; single value when circular or minor is absent.
export function formatSize(value) {
  if (!Array.isArray(value)) return null;
  const [maj, min] = value;
  if (maj === null || maj === undefined || !Number.isFinite(maj)) return null;
  if (min === null || min === undefined || !Number.isFinite(min) || maj === min) {
    return formatArcmin(maj);
  }
  return `${formatArcmin(maj)} × ${formatArcmin(min)}`;
}

// Parallax rarely supports more than three figures from 100 ly up.
export function formatDistance(parsecs) {
  const ly = pcToLy(parsecs);
  const round = ly < 100 ? (v) => v.toFixed(2) : (v) => String(Number(v.toPrecision(3)));
  return `${round(ly)} ly (${round(parsecs)} pc)`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const shortDate = (f) => `${f.day} ${MONTHS[f.month - 1]} ${f.year}`;

// f and today are calendar fields in the same time mode. The date appears only when the
// instant is not on the clock's day, and the year only when it is not in the clock's year.
export function formatInstant(f, today) {
  const time = `${pad(f.hour)}:${pad(f.min)}`;
  if (f.year !== today.year) return `${time}, ${shortDate(f)}`;
  if (f.month !== today.month || f.day !== today.day) return `${time}, ${f.day} ${MONTHS[f.month - 1]}`;
  return time;
}

const FORMATS = {
  text: (v) => String(v),
  magnitude: (v) => v.toFixed(2),
  number: (v) => v.toFixed(2),
  angle: formatAngle,
  size: formatSize,
  ra: formatRa,
  dec: formatDec,
  percent: (v) => `${Math.round(v)}%`,
  kelvin: (v) => `${group(Math.round(v / 10) * 10)} K`,
  parsecs: formatDistance,
  au: (v) => `${group(v, 3)} au`,
  km: (v) => `${group(v)} km`,
  days: (v) => `${group(v, 1)} days`,
};

// null hides the row. instant is supplied by the caller, who knows the time mode.
export function formatRow({ type, value, note }, instant, warn = console.warn) {
  const format = type === 'instant' ? instant : FORMATS[type];
  if (!format) {
    warn(`Unknown row type: ${type}`);
    return null;
  }
  if (value === null || value === undefined) return note ?? null;
  const text = format(value);
  if (text === null || text === undefined) return note ?? null;
  return note ? `${text}, ${note}` : text;
}
