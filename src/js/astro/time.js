// Instants are epoch milliseconds (treated as UT1); user-visible time is Local Mean Time.
// Every constructed date goes through setUTCFullYear: Date(y, ...) and Date.UTC remap years 0-99.

const DAY_MS = 86400000;
const MIN_YEAR = 1;
const MAX_YEAR = 3000;

// Whole minutes, so the displayed seconds match UTC seconds.
function lmtOffsetMs(lonDeg) {
  return Math.round(lonDeg * 4) * 60000;
}

export function lmtFields(utcMs, lonDeg) {
  const d = new Date(utcMs + lmtOffsetMs(lonDeg));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    min: d.getUTCMinutes(),
    sec: d.getUTCSeconds(),
  };
}

export function lmtToUtcMs(year, month, day, hour, min, lonDeg) {
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, min, 0, 0);
  return d.getTime() - lmtOffsetMs(lonDeg);
}

export function daysInMonth(year, month) {
  const d = new Date(0);
  d.setUTCFullYear(year, month, 0); // day 0 of the next month
  return d.getUTCDate();
}

export function stepLmtField(utcMs, lonDeg, field, dir) {
  if (field === 'day') return clampUtcMs(utcMs + dir * DAY_MS, lonDeg);

  let { year, month, day, hour, min } = lmtFields(utcMs, lonDeg);
  const subMinute = utcMs - lmtToUtcMs(year, month, day, hour, min, lonDeg);
  if (field === 'year') {
    year += dir;
  } else if (field === 'month') {
    const index = year * 12 + (month - 1) + dir;
    year = Math.floor(index / 12);
    month = index - year * 12 + 1;
  } else {
    throw new RangeError(`Unknown field: ${field}`);
  }
  day = Math.min(day, daysInMonth(year, month));
  return clampUtcMs(lmtToUtcMs(year, month, day, hour, min, lonDeg) + subMinute, lonDeg);
}

// A time input wraps minutes and hours on its own; recover the step the user meant.
export function minuteCarryDelta(prevHHMM, nextHHMM) {
  const [pH, pM] = String(prevHHMM).split(':').map(Number);
  const [nH, nM] = String(nextHHMM).split(':').map(Number);
  let delta = nH * 60 + nM - (pH * 60 + pM);
  if (!Number.isFinite(delta)) return 0;
  if (delta > 720) delta -= 1440;
  if (delta < -720) delta += 1440;
  if (delta === -59) delta = 1;
  if (delta === 59) delta = -1;
  return delta;
}

// Precomputed because the clock clamps on every frame.
const RANGE_START = lmtToUtcMs(MIN_YEAR, 1, 1, 0, 0, 0);
const RANGE_END = lmtToUtcMs(MAX_YEAR, 12, 31, 23, 59, 0) + 59999;

export function clampUtcMs(utcMs, lonDeg = 0) {
  const offset = lmtOffsetMs(lonDeg);
  return Math.max(RANGE_START - offset, Math.min(RANGE_END - offset, utcMs));
}

export function formatLmtTime({ hour, min, sec }) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${hour % 12 || 12}:${pad(min)}:${pad(sec)} ${hour >= 12 ? 'PM' : 'AM'}`;
}

export function julianDate(utcMs) {
  return utcMs / DAY_MS + 2440587.5;
}

export function yearsSinceJ2000(utcMs) {
  return (julianDate(utcMs) - 2451545.0) / 365.25;
}
