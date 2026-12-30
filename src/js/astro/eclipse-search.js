// The next lunar eclipse, and the next solar eclipse seen from a site, in small steps. Pure.
// The library's searches loop until they find an eclipse, which can take over 50 ms. So the new and
// full moons are walked here, one per step, and the library is called only for one that will do.
import * as Astronomy from 'astronomy-engine';
import { earthShadow, obscuration } from './eclipse.js';

const J2000_MS = 946728000000;
const DAY_MS = 86400000;
const LAST_MS = Date.UTC(3001, 0, 1);
const DEG = Math.PI / 180;
// The radii and limits astronomy-engine uses, so that both accept the same eclipses.
const SUN_RADIUS_KM = 695700;
const MOON_RADIUS_KM = 1737.4;
const SHADOW_EARTH_KM = 6459;
const PRUNE_LAT_DEG = 1.8;
const PEAK_WINDOW_DAYS = 0.2;
const HORIZON_DEG = -34 / 60;
// Less than this is not worth calling visible.
const LEAST_SEEN = 0.01;

const makeTime = (utcMs) => Astronomy.MakeTime((utcMs - J2000_MS) / DAY_MS);
const toMs = (time) => Math.round(J2000_MS + time.ut * DAY_MS);

// How far inside the penumbra the target is, in km: positive means an eclipse. `axis` runs from
// the casting body away from the Sun, `target` from the casting body, both in AU.
function depthKm(target, axis, bodyRadiusKm, targetRadiusKm) {
  const u = (axis.x * target.x + axis.y * target.y + axis.z * target.z) / (axis.x ** 2 + axis.y ** 2 + axis.z ** 2);
  const r = Astronomy.KM_PER_AU * Math.hypot(u * axis.x - target.x, u * axis.y - target.y, u * axis.z - target.z);
  return -SUN_RADIUS_KM + (1 + u) * (SUN_RADIUS_KM + bodyRadiusKm) + targetRadiusKm - r;
}

// The Moon's shadow at the observer.
const solarDepth = (observer) => (time) => {
  const sun = Astronomy.GeoVector('Sun', time, true);
  const moon = Astronomy.GeoMoon(time);
  const at = Astronomy.ObserverVector(time, observer, false);
  return depthKm(
    { x: at.x - moon.x, y: at.y - moon.y, z: at.z - moon.z },
    { x: moon.x - sun.x, y: moon.y - sun.y, z: moon.z - sun.z },
    MOON_RADIUS_KM, 0,
  );
};

// The Earth's shadow at the Moon.
function lunarDepth(time) {
  const sun = Astronomy.GeoVector('Sun', time, true);
  return depthKm(Astronomy.GeoMoon(time), { x: -sun.x, y: -sun.y, z: -sun.z }, SHADOW_EARTH_KM, MOON_RADIUS_KM);
}

// Golden-section search for the deepest moment near a new or full moon.
function deepest(depth, time) {
  const g = (Math.sqrt(5) - 1) / 2;
  let a = time.ut - PEAK_WINDOW_DAYS;
  let b = time.ut + PEAK_WINDOW_DAYS;
  let c = b - g * (b - a);
  let d = a + g * (b - a);
  let fc = depth(Astronomy.MakeTime(c));
  let fd = depth(Astronomy.MakeTime(d));
  for (let i = 0; i < 24; i++) {
    if (fc > fd) {
      b = d; d = c; fd = fc; c = b - g * (b - a); fc = depth(Astronomy.MakeTime(c));
    } else {
      a = c; c = d; fc = fd; d = a + g * (b - a); fd = depth(Astronomy.MakeTime(d));
    }
  }
  return fc > fd ? { ut: c, depth: fc } : { ut: d, depth: fd };
}

function altitude(body, time, observer, refraction) {
  const eq = Astronomy.Equator(body, time, observer, true, true);
  return { altDeg: Astronomy.Horizon(time, observer, eq.ra, eq.dec, refraction).altitude, distAu: eq.dist };
}

// The library skips an eclipse with the Sun down at both the first and the last contact.
function sunUpAtContact(depth, peakUt, observer) {
  return [-PEAK_WINDOW_DAYS, PEAK_WINDOW_DAYS].some((side) => {
    let out = peakUt + side;
    let inside = peakUt;
    for (let i = 0; i < 14; i++) {
      const mid = (out + inside) / 2;
      if (depth(Astronomy.MakeTime(mid)) > 0) inside = mid;
      else out = mid;
    }
    return altitude('Sun', Astronomy.MakeTime(inside), observer, 'normal').altDeg > 0;
  });
}

// phase: 0 for new moons, 180 for full. take(time) returns a result, or null to go on.
function* walkMoons(phase, utcMs, take) {
  // A day early, so that an eclipse in progress is found.
  let time = makeTime(utcMs - DAY_MS);
  for (;;) {
    const moon = Astronomy.SearchMoonPhase(phase, time, 40);
    if (toMs(moon) > LAST_MS) return null;
    time = moon.AddDays(10);
    yield;
    if (Math.abs(Astronomy.EclipticGeoMoon(moon).lat) >= PRUNE_LAT_DEG) continue;
    const result = yield* take(moon);
    if (result) return result.peakMs < LAST_MS ? result : null;
    yield;
  }
}

// Rise and set as the Moon rows have them: the upper limb, with refraction.
function upAt(body, radiusKm, utcMs, observer) {
  const { altDeg, distAu } = altitude(body, makeTime(utcMs), observer);
  return altDeg + Math.asin(radiusKm / (distAu * Astronomy.KM_PER_AU)) / DEG > HORIZON_DEG;
}

// Magnitude of a lunar eclipse at an instant: how far the Moon's diameter is inside the shadow.
function lunarMagnitude(utcMs, kind) {
  const time = makeTime(utcMs);
  const km = ({ x, y, z }) => [x, y, z].map((c) => c * Astronomy.KM_PER_AU);
  const shadow = earthShadow(km(Astronomy.GeoVector('Sun', time, true)), km(Astronomy.GeoMoon(time)));
  const radiusKm = kind === 'penumbral' ? shadow.penumbraKm : shadow.umbraKm;
  return Math.max(0, (radiusKm + MOON_RADIUS_KM - shadow.axisDistKm) / (2 * MOON_RADIUS_KM));
}

// Share of the Sun's disc covered, as the observer sees it.
function solarShare(utcMs, observer) {
  const time = makeTime(utcMs);
  const sun = Astronomy.Equator('Sun', time, observer, true, true).vec;
  const moon = Astronomy.Equator('Moon', time, observer, true, true).vec;
  const far = (v) => Math.hypot(v.x, v.y, v.z);
  const cos = (sun.x * moon.x + sun.y * moon.y + sun.z * moon.z) / (far(sun) * far(moon));
  const radius = (km, v) => Math.asin(km / (far(v) * Astronomy.KM_PER_AU));
  return obscuration(Math.acos(Math.min(1, cos)), radius(SUN_RADIUS_KM, sun), radius(MOON_RADIUS_KM, moon));
}

// The moment with the most to see while the body is up: the peak, or else a rising, a setting or an
// end of the eclipse, whichever shows most. Null if it is never up. The share falls away from the
// peak on both sides, so no other moment can show more.
function* bestSeen(body, radiusKm, observer, beginMs, peakMs, endMs, share) {
  if (upAt(body, radiusKm, peakMs, observer)) return { ms: peakMs, at: 'peak', share: null };
  const seen = [];
  for (const [at, ms] of [['begin', beginMs], ['end', endMs]]) {
    if (upAt(body, radiusKm, ms, observer)) seen.push({ ms, at });
  }
  for (const [at, direction] of [['rise', +1], ['set', -1]]) {
    // From both halves: near the poles one side of the peak may have its own rising or setting.
    for (const [from, to] of [[beginMs, peakMs], [peakMs, endMs]]) {
      yield;
      const found = Astronomy.SearchRiseSet(body, observer, direction, makeTime(from), (to - from) / DAY_MS);
      if (found) seen.push({ ms: toMs(found), at });
    }
  }
  let best = null;
  for (const moment of seen) {
    moment.share = share(moment.ms);
    if (!best || moment.share > best.share) best = moment;
  }
  return best;
}

function lunarAt(utcMs, latDeg, lonDeg) {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
  return function* take(fullMoon) {
    if (!(deepest(lunarDepth, fullMoon).depth > 0)) return null;
    yield;
    const found = Astronomy.SearchLunarEclipse(fullMoon.AddDays(-1));
    const peakMs = toMs(found.peak);
    const halfMs = Math.round((found.sd_partial > 0 ? found.sd_partial : found.sd_penum) * 60000);
    const beginMs = peakMs - halfMs;
    const endMs = peakMs + halfMs;
    if (endMs < utcMs) return null;
    yield;
    const share = (ms) => lunarMagnitude(ms, found.kind);
    const magnitude = share(peakMs);
    const best = yield* bestSeen('Moon', MOON_RADIUS_KM, observer, beginMs, peakMs, endMs, share);
    const bestMagnitude = best ? best.share ?? magnitude : 0;
    const visible = bestMagnitude >= LEAST_SEEN;
    return {
      kind: found.kind, peakMs, beginMs, endMs, magnitude, visible,
      bestMs: visible ? best.ms : null,
      bestAt: visible ? best.at : null,
      bestMagnitude: visible ? bestMagnitude : null,
    };
  };
}

function solarAt(utcMs, latDeg, lonDeg) {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
  const depth = solarDepth(observer);
  return function* take(newMoon) {
    const near = deepest(depth, newMoon);
    if (!(near.depth > 0)) return null;
    yield;
    if (!sunUpAtContact(depth, near.ut, observer)) return null;
    yield;
    const found = Astronomy.SearchLocalSolarEclipse(newMoon.AddDays(-1), observer);
    const [peakMs, beginMs, endMs] = [found.peak, found.partial_begin, found.partial_end].map((e) => toMs(e.time));
    if (endMs < utcMs) return null;
    yield;
    const share = (ms) => Math.min(found.obscuration, solarShare(ms, observer));
    const best = yield* bestSeen('Sun', SUN_RADIUS_KM, observer, beginMs, peakMs, endMs, share);
    const bestObscuration = best ? best.share ?? found.obscuration : 0;
    const visible = bestObscuration >= LEAST_SEEN;
    return {
      kind: found.kind, peakMs, beginMs, endMs, obscuration: found.obscuration, visible,
      bestMs: visible ? best.ms : null,
      bestAt: visible ? best.at : null,
      bestObscuration: visible ? bestObscuration : null,
    };
  };
}

// lunar = { kind, peakMs, beginMs, endMs, magnitude, bestMs, bestAt, bestMagnitude, visible }
// solar = { kind, peakMs, beginMs, endMs, obscuration, bestMs, bestAt, bestObscuration, visible }
// The best moment is the most of the eclipse to be seen from the site; bestAt is 'peak', 'rise',
// 'set', 'begin' or 'end'. When under 1% is to be seen, visible is false and the three are null.
// kind is the library's: 'penumbral', 'partial', 'annular' or 'total'. Either is null past 3000.
export function* eclipseSteps(utcMs, latDeg, lonDeg) {
  const lunar = yield* walkMoons(180, utcMs, lunarAt(utcMs, latDeg, lonDeg));
  yield;
  const solar = yield* walkMoons(0, utcMs, solarAt(utcMs, latDeg, lonDeg));
  yield { section: 'eclipses', value: { lunar, solar } };
}
