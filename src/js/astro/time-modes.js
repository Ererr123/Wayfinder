// Time display modes (LMT, UTC, civil) layered on time.js.
// A whole-minute offset behaves identically to a longitude of offset / 4 degrees.
import { lmtFields, lmtToUtcMs, daysInMonth, stepLmtField, clampUtcMs } from './time.js';

const MIN_YEAR = 1;
const MAX_YEAR = 3000;
const MINUTE_MS = 60000;
// Wall time read as UTC is up to 14 h off, so a shorter probe can miss the transition.
const PROBE_MS = 24 * 3600000;
const CIVIL_START_MS = Date.UTC(1900, 0, 1, 0, 0, 0, 0);

function isIntInRange(value, lo, hi) {
  return Number.isInteger(value) && value >= lo && value <= hi;
}

function lmtOffsetMin(lonDeg) {
  return Math.round(lonDeg * 4) || 0;
}

export function formatOffset(minutes) {
  const rounded = Math.round(minutes) || 0;
  const sign = rounded < 0 ? '-' : '+';
  const abs = Math.abs(rounded);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  return `UTC${sign}${hours}:${String(mins).padStart(2, '0')}`;
}

export function validateFields(fields) {
  const invalid = [];
  const yearOk = isIntInRange(fields.year, MIN_YEAR, MAX_YEAR);
  const monthOk = isIntInRange(fields.month, 1, 12);
  if (!yearOk) invalid.push('year');
  if (!monthOk) invalid.push('month');
  const maxDay = yearOk && monthOk ? daysInMonth(fields.year, fields.month) : 31;
  if (!isIntInRange(fields.day, 1, maxDay)) invalid.push('day');
  if (!isIntInRange(fields.hour, 0, 23)) invalid.push('hour');
  if (!isIntInRange(fields.min, 0, 59)) invalid.push('min');
  if (fields.sec !== undefined && !isIntInRange(fields.sec, 0, 59)) invalid.push('sec');
  return invalid;
}

export function createTimeModes({ civilOffsetMin, zoneName }) {
  function offsetMinutes(mode, utcMs, lonDeg) {
    if (mode === 'utc') return 0;
    if (mode === 'civil' && utcMs >= CIVIL_START_MS) {
      return Math.round(civilOffsetMin(utcMs)) || 0;
    }
    return lmtOffsetMin(lonDeg);
  }

  function fields(mode, utcMs, lonDeg) {
    return lmtFields(utcMs, offsetMinutes(mode, utcMs, lonDeg) / 4);
  }

  function civilToUtcMs(f, lonDeg) {
    const { year, month, day, hour, min, sec = 0 } = f;
    const wallMs = lmtToUtcMs(year, month, day, hour, min, 0) + sec * 1000;
    const offGuess = Math.round(civilOffsetMin(wallMs));
    const ms1 = wallMs - offGuess * MINUTE_MS;
    const offRecomp = Math.round(civilOffsetMin(ms1));
    const ms2 = wallMs - offRecomp * MINUTE_MS;

    // Resolve DST transitions consistently regardless of UTC offset sign:
    // overlaps pick the earliest matching instant; gaps move forward by the gap.
    const offBefore = Math.round(civilOffsetMin(wallMs - PROBE_MS));
    const offAfter = Math.round(civilOffsetMin(wallMs + PROBE_MS));
    const offsets = new Set([offBefore, offGuess, offRecomp, offAfter]);
    const exact = [];
    for (const off of offsets) {
      const candidate = wallMs - off * MINUTE_MS;
      if (Math.round(civilOffsetMin(candidate)) === off) exact.push(candidate);
    }

    let resolved;
    if (exact.length > 0) {
      resolved = Math.min(...exact);
    } else if (offBefore !== offAfter) {
      resolved = wallMs - offBefore * MINUTE_MS;
    } else {
      resolved = ms2;
    }

    if (resolved < CIVIL_START_MS) {
      return lmtToUtcMs(year, month, day, hour, min, lonDeg) + sec * 1000;
    }
    return resolved;
  }

  function toUtcMs(mode, f, lonDeg) {
    const { year, month, day, hour, min, sec = 0 } = f;
    if (mode === 'utc') return lmtToUtcMs(year, month, day, hour, min, 0) + sec * 1000;
    if (mode === 'civil') return civilToUtcMs(f, lonDeg);
    return lmtToUtcMs(year, month, day, hour, min, lonDeg) + sec * 1000;
  }

  function step(mode, utcMs, lonDeg, field, dir) {
    if (mode === 'utc') return stepLmtField(utcMs, 0, field, dir);
    if (mode === 'civil' && utcMs >= CIVIL_START_MS) {
      const f = fields('civil', utcMs, lonDeg);
      // Not a round trip through toUtcMs: in the repeated hour that is off by an hour.
      const subSecond = ((utcMs % 1000) + 1000) % 1000;
      let { year, month, day, hour, min, sec } = f;
      if (field === 'year') {
        year += dir;
        day = Math.min(day, daysInMonth(year, month));
      } else if (field === 'month') {
        const index = year * 12 + (month - 1) + dir;
        year = Math.floor(index / 12);
        month = index - year * 12 + 1;
        day = Math.min(day, daysInMonth(year, month));
      } else if (field === 'day') {
        const d = new Date(0);
        d.setUTCFullYear(year, month - 1, day + dir);
        year = d.getUTCFullYear();
        month = d.getUTCMonth() + 1;
        day = d.getUTCDate();
      } else {
        throw new RangeError(`Unknown field: ${field}`);
      }
      const next = toUtcMs('civil', { year, month, day, hour, min, sec }, lonDeg) + subSecond;
      // The year limits are those of the displayed calendar, not of LMT.
      return clampUtcMs(next, offsetMinutes('civil', next, lonDeg) / 4);
    }
    return stepLmtField(utcMs, lonDeg, field, dir);
  }

  function label(mode, utcMs) {
    if (mode === 'utc') return 'UTC';
    if (mode === 'civil') {
      return utcMs < CIVIL_START_MS ? 'LMT (no civil time before 1900)' : zoneName;
    }
    return 'LMT';
  }

  return { offsetMinutes, fields, toUtcMs, step, label };
}
