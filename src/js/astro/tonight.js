// What is worth looking at in one night: a generator of small steps, so that the caller can run it
// between frames. It returns facts and codes; the interface writes the words. Pure.
// yield undefined: may pause here. yield { section, value }: a finished section.
import * as Astronomy from 'astronomy-engine';
import { SHOWERS } from '../data/showers.js';
import { eclipseSteps } from './eclipse-search.js';
import { eclipseFactorAt } from './eclipse.js';
import { extinctionMag } from './extinction.js';
import { worldToAzAlt } from './frames.js';
import { hourlyRate, isActive, nextLongitude, radiantAt, shownZhr, sunLongitudeAt } from './meteors.js';
import { moonPhase } from './moon-phase.js';
import { moonDrop, moonLoss, moonSkyBrightness } from './moonlight.js';
import { findNightSteps } from './night.js';
import { drawnMagLimit, nakedEyeLimit, nightLuminance, twilightLimitOffset } from './night-sky.js';
import { createSkyModel } from './sky-model.js';
import { BINOCULARS, glowMagnitude, skyNanolamberts, visibility } from './surface-brightness.js';

const J2000_MS = 946728000000;
const DAY_MS = 86400000;
const DEG = Math.PI / 180;
const SAMPLE_MS = 600000;
const MAX_SAMPLES = 145;
const SAMPLES_PER_STEP = 8;
const OBJECTS_PER_STEP = 10;
const PLANET_MIN_ALT_DEG = 10;
// Interpolated planet altitudes are good to a few hundredths of a degree. This near the threshold
// the position is worked out exactly, so that none gets in that peaks below it.
const PLANET_CHECK_DEG = 0.1;
const DSO_MIN_ALT_DEG = 20;
const DSO_ROWS = 8;
// No deep-sky object is offered in a sky brighter than nautical dusk.
const DSO_MAX_SUN_DEG = -12;
// A planet this many magnitudes above the limit is found at a glance.
const COMFORT_MAG = 2;
// And it is looked for once civil twilight is over, if it is ever comfortable then.
const PLANET_DUSK_DEG = -6;
const PEAK_LOOKBACK_MS = 60 * DAY_MS;
const PLANETS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];

const makeTime = (utcMs) => Astronomy.MakeTime((utcMs - J2000_MS) / DAY_MS);
const toMs = (time) => (time ? Math.round(J2000_MS + time.ut * DAY_MS) : null);

// World direction of an EQJ unit vector at one sample.
function toWorld(m, v, out) {
  for (let r = 0; r < 3; r++) out[r] = m[3 * r] * v[0] + m[3 * r + 1] * v[1] + m[3 * r + 2] * v[2];
  return out;
}

const altitudeOf = (m, v) => Math.asin(Math.max(-1, Math.min(1, m[3] * v[0] + m[4] * v[1] + m[5] * v[2]))) / DEG;

const azimuthOf = (m, v) => worldToAzAlt(toWorld(m, v, [0, 0, 0]), [0, 0])[0];

function moonSeen(time, observer) {
  const eq = Astronomy.Equator(Astronomy.Body.Moon, time, observer, true, true);
  const { altitude } = Astronomy.Horizon(time, observer, eq.ra, eq.dec);
  const { phase_angle: phaseAngleDeg, phase_fraction: lit } = Astronomy.Illumination(Astronomy.Body.Moon, time);
  return { altDeg: altitude, phaseAngleDeg, lit, distAu: eq.dist };
}

// The sky every 10 minutes while the Sun is down, aligned on LMT so that best times are round.
export function* sampleSteps(night, latDeg, lonDeg, bortle) {
  const samples = [];
  if (night.fromMs === null) return samples;
  const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
  const model = createSkyModel();
  const dark = nightLuminance(90, bortle);
  let utcMs = night.startMs + Math.ceil((night.fromMs - night.startMs) / SAMPLE_MS) * SAMPLE_MS;
  for (; utcMs <= night.toMs && samples.length < MAX_SAMPLES; utcMs += SAMPLE_MS) {
    model.update(utcMs, latDeg, lonDeg);
    const time = makeTime(utcMs);
    const moon = moonSeen(time, observer);
    const moonNl = moonSkyBrightness(moon.altDeg, moon.phaseAngleDeg, eclipseFactorAt(time));
    samples.push({
      utcMs,
      sunAltDeg: model.state.sunAltDeg,
      eqjToWorld: Float64Array.from(model.state.eqjToWorld),
      moonAltDeg: moon.altDeg,
      moonLit: moon.lit,
      moonDrop: moonDrop(dark, moonNl),
      moonLoss: moonLoss(nakedEyeLimit(bortle), dark, moonNl),
      skyNl: skyNanolamberts(dark, moonNl),
      twilight: twilightLimitOffset(model.state.sunAltDeg),
      sunLon: sunLongitudeAt(utcMs),
    });
    if (samples.length % SAMPLES_PER_STEP === 0) yield;
  }
  return samples;
}

function* moonSteps(night, latDeg, lonDeg) {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
  const mid = makeTime(night.midMs);
  const phase = moonPhase(night.midMs).name;
  const litFraction = Astronomy.Illumination(Astronomy.Body.Moon, mid).phase_fraction;
  yield;
  // Searched from sunset, which near polar night can come before the night's nominal start.
  const inNight = (direction) => toMs(Astronomy.SearchRiseSet(
    Astronomy.Body.Moon, observer, direction, makeTime(night.fromMs), (night.toMs - night.fromMs) / DAY_MS,
  ));
  const riseMs = inNight(+1);
  yield;
  const setMs = inNight(-1);
  yield;
  // Up by the same rule as rise and set: the upper limb, with refraction.
  const upAt = (utcMs) => {
    const moon = moonSeen(makeTime(utcMs), observer);
    const radiusDeg = Math.asin(1737.4 / (moon.distAu * Astronomy.KM_PER_AU)) / DEG;
    return moon.altDeg + radiusDeg > -34 / 60;
  };
  return { phase, litFraction, riseMs, setMs, upAtFrom: upAt(night.fromMs), upAtTo: upAt(night.toMs) };
}

function* planetSteps(night, samples, latDeg, lonDeg, bortle) {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
  const knots = [night.fromMs, night.midMs, night.toMs];
  const rows = [];
  const v = [0, 0, 0];
  for (const name of PLANETS) {
    const at = knots.map((utcMs) => {
      const { x, y, z } = Astronomy.Equator(name, makeTime(utcMs), observer, false, true).vec;
      const r = Math.hypot(x, y, z);
      return [x / r, y / r, z / r];
    });
    const mag = Astronomy.Illumination(name, makeTime(night.midMs)).mag;
    // Highest while comfortably visible after civil twilight, or else in brighter sky; failing
    // that, furthest above the limit.
    let comfortable = null;
    let bright = null;
    let eye = null;
    let aided = null;
    for (const s of samples) {
      const i = s.utcMs < night.midMs ? 0 : 1;
      const f = (s.utcMs - knots[i]) / (knots[i + 1] - knots[i] || 1);
      for (let k = 0; k < 3; k++) v[k] = at[i][k] + (at[i + 1][k] - at[i][k]) * f;
      const length = Math.hypot(v[0], v[1], v[2]);
      for (let k = 0; k < 3; k++) v[k] /= length;
      let altDeg = altitudeOf(s.eqjToWorld, v);
      if (Math.abs(altDeg - PLANET_MIN_ALT_DEG) < PLANET_CHECK_DEG) {
        const time = makeTime(s.utcMs);
        const eq = Astronomy.Equator(name, time, observer, true, true);
        altDeg = Astronomy.Horizon(time, observer, eq.ra, eq.dec).altitude;
      }
      if (altDeg < PLANET_MIN_ALT_DEG) continue;
      const limit = drawnMagLimit({ fovLimit: 6.5, bortle, sunAltDeg: s.sunAltDeg, moonDrop: s.moonDrop });
      const margin = limit - mag - extinctionMag(altDeg);
      if (margin < -BINOCULARS) continue;
      const found = { bestMs: s.utcMs, altDeg, azDeg: azimuthOf(s.eqjToWorld, v), margin };
      if (margin >= COMFORT_MAG) {
        if (s.sunAltDeg <= PLANET_DUSK_DEG) {
          if (!(comfortable?.altDeg >= altDeg)) comfortable = found;
        } else if (!(bright?.altDeg >= altDeg)) bright = found;
      }
      if (margin >= 0 && !(eye?.margin >= margin)) eye = found;
      if (!(aided?.margin >= margin)) aided = found;
    }
    const best = comfortable ?? bright ?? eye ?? aided;
    if (best) {
      const { bestMs, altDeg, azDeg, margin } = best;
      rows.push({ id: name.toLowerCase(), name, bestMs, altDeg, azDeg, mag, aid: margin >= 0 ? 'eye' : 'binoculars' });
    }
    yield;
  }
  return { rows: rows.sort((a, b) => a.bestMs - b.bestMs) };
}

// The sample at which the object stands furthest above the limit of visibility.
function bestView(entry, samples, nelm) {
  const env = { altDeg: 0, extinction: 0, skyNl: 0, nelm, moonDrop: 0, sunAltDeg: 0 };
  let best = null;
  for (const s of samples) {
    const altDeg = altitudeOf(s.eqjToWorld, entry.pos);
    if (altDeg < DSO_MIN_ALT_DEG || s.sunAltDeg > DSO_MAX_SUN_DEG) continue;
    env.altDeg = altDeg;
    env.extinction = extinctionMag(altDeg);
    env.skyNl = s.skyNl;
    env.moonDrop = s.moonLoss;
    env.sunAltDeg = s.sunAltDeg;
    const seen = visibility(entry.obj, env);
    const margin = seen.limit - seen.effMag;
    if (!best || margin > best.margin) best = { sample: s, altDeg, margin };
  }
  return best;
}

// An object listed without a magnitude whose parts share its catalog number, each with one, is
// one row with their summed light: the Double Cluster. The parts are then left out.
function grouped(entries) {
  const sum = (values) => -2.5 * Math.log10(values.reduce((total, m) => total + 10 ** (-0.4 * m), 0));
  const parts = new Set();
  const groups = new Map();
  for (const entry of entries) {
    if (entry.obj.vEst !== null || !entry.obj.aliases?.length) continue;
    const members = entries.filter((e) => e.obj.vEst !== null && e.obj.aliases?.some((a) => /^C \d+$/.test(a) && entry.obj.aliases.includes(a)));
    if (members.length < 2) continue;
    for (const member of members) parts.add(member);
    const vEst = sum(members.map((m) => m.obj.vEst));
    groups.set(entry, { ...entry, obj: { ...entry.obj, vEst, rest: [sum(members.map((m) => glowMagnitude(m.obj))), null] } });
  }
  return entries.filter((e) => !parts.has(e)).map((e) => groups.get(e) ?? e);
}

// A cluster whose whole light is in stars seen singly has no glow to look for.
const onlyStars = (obj) => obj.maj !== null && obj.rest?.[0] === null;

// entries: [{ id, name, type, pos, obj }] from the deep-sky source.
function* deepSkyRows(samples, entries, bortle) {
  const nelm = nakedEyeLimit(bortle);
  const rows = [];
  let done = 0;
  for (const entry of grouped(entries)) {
    if (++done % OBJECTS_PER_STEP === 0) yield;
    if (entry.type === 'stars' || entry.obj.vEst === null || onlyStars(entry.obj)) continue;
    const best = bestView(entry, samples, nelm);
    if (!best || best.margin < -BINOCULARS) continue;
    rows.push({
      id: entry.id,
      name: entry.name,
      type: entry.type,
      bestMs: best.sample.utcMs,
      altDeg: best.altDeg,
      azDeg: azimuthOf(best.sample.eqjToWorld, entry.pos),
      margin: best.margin,
      aid: best.margin >= 0 ? 'eye' : 'binoculars',
    });
  }
  return rows.sort((a, b) => b.margin - a.margin || (a.id < b.id ? -1 : 1)).slice(0, DSO_ROWS);
}

// Returns { rows, reason }, with reason null, or for an empty list 'twilight', 'moon' or 'nothing'.
export function* deepSkySteps(samples, entries, bortle) {
  const rows = yield* deepSkyRows(samples, entries, bortle);
  if (rows.length) return { rows, reason: null };
  if (!samples.some((s) => s.sunAltDeg <= DSO_MAX_SUN_DEG)) return { rows, reason: 'twilight' };
  const skyNl = skyNanolamberts(nightLuminance(90, bortle), 0);
  const moonless = samples.map((s) => ({ ...s, skyNl, moonLoss: 0 }));
  const without = yield* deepSkyRows(moonless, entries, bortle);
  return { rows, reason: without.length ? 'moon' : 'nothing' };
}

function* showerSteps(night, samples, bortle, showers) {
  const rows = [];
  const v = [0, 0, 0];
  for (const shower of showers) {
    let best = null;
    for (const s of samples) {
      // Activity can start or end during the night.
      if (!isActive(shower, s.sunLon)) continue;
      const [ra, dec] = radiantAt(shower, s.sunLon);
      v[0] = Math.cos(dec * DEG) * Math.cos(ra * DEG);
      v[1] = Math.cos(dec * DEG) * Math.sin(ra * DEG);
      v[2] = Math.sin(dec * DEG);
      const altDeg = altitudeOf(s.eqjToWorld, v);
      if (altDeg <= 0) continue;
      // The observer's limit, as in the shower source's rows.
      const limit = Math.min(6.5, nakedEyeLimit(bortle) - s.moonLoss) + s.twilight;
      const perHour = hourlyRate(shownZhr(shower, s.sunLon), shower.r, altDeg, limit);
      if (!best || perHour > best.perHour) {
        best = {
          bestMs: s.utcMs, altDeg, azDeg: azimuthOf(s.eqjToWorld, v), perHour,
          moonLit: s.moonLit, moonUp: s.moonAltDeg > 0,
        };
      }
    }
    yield;
    // Under one in two hours rounds to none: nothing to see.
    if (!best || best.perHour < 0.5) continue;
    // Looking back 60 days, or a peak just past would give next year's.
    const peakMs = nextLongitude(shower.peakLon, night.midMs - PEAK_LOOKBACK_MS);
    rows.push({ code: shower.code, name: shower.name, ...best, peakMs });
    yield;
  }
  return { rows: rows.sort((a, b) => b.perHour - a.perHour) };
}

// window: from nightOf. include = { bodies, deepSky, showers, eclipses }. deepSky: the source's all().
// Sections, in order: night, moon, planets, deepSky, showers, eclipses. With the Sun up all night,
// only night and eclipses, which do not need darkness. Eclipses are those from noon of the night on.
export function* tonightSteps({
  window, latDeg, lonDeg, bortle, include, deepSky = null, showers = SHOWERS,
}) {
  const night = yield* findNightSteps(window, latDeg, lonDeg);
  yield { section: 'night', value: night };
  if (night.sun !== 'up') {
    if (include.bodies) yield { section: 'moon', value: yield* moonSteps(night, latDeg, lonDeg) };
    const samples = yield* sampleSteps(night, latDeg, lonDeg, bortle);
    if (include.bodies) {
      yield { section: 'planets', value: yield* planetSteps(night, samples, latDeg, lonDeg, bortle) };
    }
    if (include.deepSky && deepSky) {
      yield { section: 'deepSky', value: yield* deepSkySteps(samples, deepSky, bortle) };
    }
    if (include.showers) {
      yield { section: 'showers', value: yield* showerSteps(night, samples, bortle, showers) };
    }
  }
  if (include.eclipses) yield* eclipseSteps(window.startMs, latDeg, lonDeg);
}
