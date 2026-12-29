// Pure parser and formatter for J2000 equatorial RA/Dec coordinates.
import { raDecToVec } from './frames.js';

const pad = (n) => String(n).padStart(2, '0');

const HMS_FULL_RE = /^(\d+)\s*h\s*(\d+)\s*m\s*(\d+(?:\.\d+)?)\s*s?$/i;
const HMS_HM_RE = /^(\d+)\s*h\s*(\d+(?:\.\d+)?)\s*m$/i;
const HMS_H_RE = /^(\d+(?:\.\d+)?)\s*h$/i;

const DMS_FULL_RE = /^([+-]?)(\d+)\s*(?:deg|°|d)\s*(\d+)\s*(?:m|')\s*(\d+(?:\.\d+)?)\s*(?:s|")?$/i;
const DMS_DM_RE = /^([+-]?)(\d+)\s*(?:deg|°|d)\s*(\d+(?:\.\d+)?)\s*(?:m|')$/i;
const DMS_D_RE = /^([+-]?)(\d+(?:\.\d+)?)\s*(?:deg|°|d)$/i;

const HMS_PART = '\\d+(?:\\.\\d+)?\\s*h(?:\\s*\\d+(?:\\.\\d+)?\\s*m(?:\\s*\\d+(?:\\.\\d+)?\\s*s?)?)?';
const DMS_PART = '[+-]?\\d+(?:\\.\\d+)?\\s*(?:deg|°|d)(?:\\s*\\d+(?:\\.\\d+)?\\s*(?:m|\')(?:\\s*\\d+(?:\\.\\d+)?\\s*(?:s|")?)?)?';
const HMS_DMS_PAIR_RE = new RegExp(`^(${HMS_PART})(?:\\s*,\\s*|\\s+|(?=[+-]))(${DMS_PART})$`, 'i');

const COLON_RA_RE = /^(\d+):(\d+(?:\.\d+)?)(?::(\d+(?:\.\d+)?))?$/;
const COLON_DEC_RE = /^([+-]?)(\d+):(\d+(?:\.\d+)?)(?::(\d+(?:\.\d+)?))?$/;
const COLON_PART_RA = '\\d+:\\d+(?:\\.\\d+)?(?::\\d+(?:\\.\\d+)?)?';
const COLON_PART_DEC = '[+-]?\\d+:\\d+(?:\\.\\d+)?(?::\\d+(?:\\.\\d+)?)?';
const COLON_PAIR_RE = new RegExp(`^(${COLON_PART_RA})(?:\\s*,\\s*|\\s+)(${COLON_PART_DEC})$`);

const DEG_RA_RE = /^(\d+(?:\.\d+)?)(?:\s*(deg|°|d))?$/i;
const DEG_DEC_RE = /^([+-]?\d+(?:\.\d+)?)(?:\s*(deg|°|d))?$/i;
const DEG_PAIR_RE = /^(\d+(?:\.\d+)?(?:\s*(?:deg|°|d))?)(?:\s*,\s*|\s+)([+-]?\d+(?:\.\d+)?(?:\s*(?:deg|°|d))?)$/i;

function normalizeInput(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s) return null;
  s = s
    .replace(/[\u2212\u2013]/g, '-')
    .replace(/\u00ba/g, '°')
    .replace(/[\u2019\u2032]/g, "'")
    .replace(/[\u201d\u2033]/g, '"')
    .replace(/''/g, '"');
  // Allow optional Dec label only when paired with an explicit RA label so dates
  // like "12 Dec 25" cannot be mistaken for coordinates.
  const labeled = s.match(/^ra\s*[:=]?\s*(.+?)(?:\s*,\s*|\s+)dec\s*[:=]?\s*(.+)$/i);
  if (labeled) return { raText: labeled[1].trim(), decText: labeled[2].trim() };
  return { raw: s };
}

function parseHms(text) {
  let m = text.match(HMS_FULL_RE);
  if (m) {
    const h = Number(m[1]), min = Number(m[2]), sec = Number(m[3]);
    if (min >= 60 || sec >= 60) return null;
    return h + min / 60 + sec / 3600;
  }
  m = text.match(HMS_HM_RE);
  if (m) {
    const h = Number(m[1]), min = Number(m[2]);
    if (min >= 60) return null;
    return h + min / 60;
  }
  m = text.match(HMS_H_RE);
  if (m) return Number(m[1]);
  return null;
}

function parseDms(text) {
  let m = text.match(DMS_FULL_RE);
  if (m) {
    const sign = m[1] === '-' ? -1 : 1;
    const d = Number(m[2]), min = Number(m[3]), sec = Number(m[4]);
    if (min >= 60 || sec >= 60) return null;
    return sign * (d + min / 60 + sec / 3600);
  }
  m = text.match(DMS_DM_RE);
  if (m) {
    const sign = m[1] === '-' ? -1 : 1;
    const d = Number(m[2]), min = Number(m[3]);
    if (min >= 60) return null;
    return sign * (d + min / 60);
  }
  m = text.match(DMS_D_RE);
  if (m) {
    const sign = m[1] === '-' ? -1 : 1;
    return sign * Number(m[2]);
  }
  return null;
}

function parseColonRa(text) {
  const m = text.match(COLON_RA_RE);
  if (!m) return null;
  if (m[3] !== undefined && m[2].includes('.')) return null;
  const h = Number(m[1]), min = Number(m[2]), sec = m[3] !== undefined ? Number(m[3]) : 0;
  if (min >= 60 || sec >= 60) return null;
  return h + min / 60 + sec / 3600;
}

function parseColonDec(text) {
  const m = text.match(COLON_DEC_RE);
  if (!m) return null;
  if (m[4] !== undefined && m[3].includes('.')) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const d = Number(m[2]), min = Number(m[3]), sec = m[4] !== undefined ? Number(m[4]) : 0;
  if (min >= 60 || sec >= 60) return null;
  return sign * (d + min / 60 + sec / 3600);
}

function parsePair(raText, decText) {
  // Formats 1 & 4: explicit HMS/DMS or decimal hours + decimal degrees.
  const hmsRa = parseHms(raText);
  if (hmsRa !== null) {
    const dmsDec = parseDms(decText);
    if (dmsDec !== null) return { raHours: hmsRa, decDeg: dmsDec };
    return null;
  }

  // Format 2: colon-separated sexagesimal.
  const colonRa = parseColonRa(raText);
  if (colonRa !== null) {
    const colonDec = parseColonDec(decText);
    if (colonDec !== null) return { raHours: colonRa, decDeg: colonDec };
    return null;
  }

  // Format 3: decimal degrees pair (units on both or neither).
  const degRaMatch = raText.match(DEG_RA_RE);
  const degDecMatch = decText.match(DEG_DEC_RE);
  if (degRaMatch && degDecMatch && Boolean(degRaMatch[2]) === Boolean(degDecMatch[2])) {
    const raDeg = Number(degRaMatch[1]);
    const decDeg = Number(degDecMatch[1]);
    if (raDeg < 0 || raDeg >= 360) return null;
    return { raHours: raDeg / 15, decDeg };
  }

  return null;
}

function buildResult(parsed) {
  if (!parsed) return null;
  const { raHours, decDeg } = parsed;
  if (!Number.isFinite(raHours) || !Number.isFinite(decDeg)) return null;
  if (raHours < 0 || raHours >= 24) return null;
  if (decDeg < -90 || decDeg > 90) return null;
  const cleanRa = raHours === 0 ? 0 : raHours;
  const cleanDec = decDeg === 0 ? 0 : decDeg;
  return {
    raHours: cleanRa,
    decDeg: cleanDec,
    vec: raDecToVec(cleanRa, cleanDec, [0, 0, 0]),
  };
}

// Parses a pasted/typed J2000 RA/Dec coordinate string into { raHours, decDeg, vec }, or null.
export function parseCoordinates(input) {
  const norm = normalizeInput(input);
  if (!norm) return null;

  if ('raText' in norm) {
    return buildResult(parsePair(norm.raText, norm.decText));
  }

  const { raw } = norm;
  let m = raw.match(HMS_DMS_PAIR_RE);
  if (m) return buildResult(parsePair(m[1], m[2]));

  m = raw.match(COLON_PAIR_RE);
  if (m) return buildResult(parsePair(m[1], m[2]));

  m = raw.match(DEG_PAIR_RE);
  if (m) return buildResult(parsePair(m[1], m[2]));

  return null;
}

// Rounds to the last printed unit before splitting, so 59.96 s never prints as 60.
export function formatRaHms(raHours) {
  const day = 24 * 36000;
  const t = ((Math.round(raHours * 36000) % day) + day) % day;
  const seconds = ((t % 600) / 10).toFixed(1).padStart(4, '0');
  return `${pad(Math.floor(t / 36000))}h ${pad(Math.floor(t / 600) % 60)}m ${seconds}s`;
}

export function formatDecDms(decDeg) {
  const t = Math.round(Math.abs(decDeg) * 3600);
  const sign = decDeg < 0 && t > 0 ? '-' : '+';
  return `${sign}${pad(Math.floor(t / 3600))}° ${pad(Math.floor(t / 60) % 60)}' ${pad(t % 60)}"`;
}

export function formatCoordLabel(raHours, decDeg) {
  const raDay = 24 * 60;
  const raMin = ((Math.round(raHours * 60) % raDay) + raDay) % raDay;
  const decMin = Math.round(Math.abs(decDeg) * 60);
  const sign = decDeg < 0 && decMin > 0 ? '-' : '+';
  return `${pad(Math.floor(raMin / 60))}h ${pad(raMin % 60)}m ${sign}${pad(Math.floor(decMin / 60))}° ${pad(decMin % 60)}'`;
}
