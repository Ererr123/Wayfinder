// The next lunar eclipse, and the next solar eclipse seen from a site, in small steps. Pure.
// The library's searches loop until they find an eclipse, which can take over 50 ms. So the new and
// full moons are walked here, one per step, and the library is called only for one that will do.
import * as Astronomy from 'astronomy-engine';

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
const MOON_UP_DEG = -34 / 60;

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
    const [begin, peak, end] = [beginMs, peakMs, endMs].map((ms) => {
      const { altDeg, distAu } = altitude('Moon', makeTime(ms), observer);
      // Upper limb and refraction, the rule of moonrise.
      const radiusDeg = Math.asin(MOON_RADIUS_KM / (distAu * Astronomy.KM_PER_AU)) / DEG;
      return { ms, altDeg, up: altDeg + radiusDeg > MOON_UP_DEG };
    });
    const best = peak.up ? peak : [begin, end].filter((e) => e.up).sort((a, b) => b.altDeg - a.altDeg)[0];
    return {
      kind: found.kind, peakMs, beginMs, endMs,
      bestMs: best?.ms ?? null, visible: best !== undefined,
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
    const events = [found.peak, found.partial_begin, found.partial_end]
      .map((e) => ({ ms: toMs(e.time), altDeg: e.altitude }));
    const [peak, begin, end] = events;
    if (end.ms < utcMs) return null;
    const best = peak.altDeg > 0 ? peak : (begin.altDeg > end.altDeg ? begin : end);
    return {
      kind: found.kind, peakMs: peak.ms, beginMs: begin.ms, endMs: end.ms,
      bestMs: best.ms, obscuration: found.obscuration,
    };
  };
}

// lunar = { kind, peakMs, beginMs, endMs, bestMs, visible }, with bestMs null when not visible.
// solar = { kind, peakMs, beginMs, endMs, bestMs, obscuration }, always with the Sun up for part.
// kind is the library's: 'penumbral', 'partial', 'annular' or 'total'. Either is null past 3000.
export function* eclipseSteps(utcMs, latDeg, lonDeg) {
  const lunar = yield* walkMoons(180, utcMs, lunarAt(utcMs, latDeg, lonDeg));
  yield;
  const solar = yield* walkMoons(0, utcMs, solarAt(utcMs, latDeg, lonDeg));
  yield { section: 'eclipses', value: { lunar, solar } };
}
