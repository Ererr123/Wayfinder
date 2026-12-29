// Which night an instant belongs to, and the Sun's events in it. Pure.
import * as Astronomy from 'astronomy-engine';

const J2000_MS = 946728000000;
const DAY_MS = 86400000;
const HALF_DAY_MS = DAY_MS / 2;
const SUNSET_ALT_DEG = -0.833; // upper limb with standard refraction
// A little over half a day, so that a search from the Sun's lowest point cannot reach the next one.
const SEARCH_DAYS = 0.55;
const SOLAR_OFFSET_MS = 20 * 60000;
const TWILIGHTS = [['civil', -6], ['nautical', -12], ['astronomical', -18]];

const makeTime = (utcMs) => Astronomy.MakeTime((utcMs - J2000_MS) / DAY_MS);
const toMs = (time) => (time ? Math.round(J2000_MS + time.ut * DAY_MS) : null);

function sunAltDeg(time, observer) {
  const eq = Astronomy.Equator(Astronomy.Body.Sun, time, observer, true, true);
  return Astronomy.Horizon(time, observer, eq.ra, eq.dec).altitude;
}

const lowestPoint = (observer, startMs) =>
  Astronomy.SearchHourAngle(Astronomy.Body.Sun, observer, 12, makeTime(startMs)).time;

// The night is LMT noon to LMT noon, except that after sunrise it is the coming one.
export function nightOf(utcMs, latDeg, lonDeg) {
  const offsetMs = Math.round(lonDeg * 4) * 60000;
  let key = Math.floor((utcMs + offsetMs - HALF_DAY_MS) / DAY_MS);
  let startMs = key * DAY_MS + HALF_DAY_MS - offsetMs;
  // Solar midnight is within 17 minutes of LMT midnight, so earlier instants need no search.
  if (utcMs > startMs + HALF_DAY_MS - SOLAR_OFFSET_MS) {
    const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
    // The true lowest point, not 00:00: near polar day the Sun may be below the horizon only then.
    const lowest = lowestPoint(observer, startMs);
    // The last test keeps the midnight sun from skipping a day.
    if (utcMs > toMs(lowest) && sunAltDeg(makeTime(utcMs), observer) > SUNSET_ALT_DEG
        && sunAltDeg(lowest, observer) < SUNSET_ALT_DEG) {
      key += 1;
      startMs += DAY_MS;
    }
  }
  return { key, startMs, endMs: startMs + DAY_MS };
}

// findNight in pieces: each yield is a place to pause, the return value is the Night.
export function* findNightSteps({ key, startMs, endMs }, latDeg, lonDeg) {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
  // Searched outwards from the lowest point: near polar night the Sun can set before LMT noon.
  const mid = lowestPoint(observer, startMs);
  const midAltDeg = sunAltDeg(mid, observer);
  const night = {
    key, startMs, endMs, midMs: toMs(mid), midAltDeg,
    sunsetMs: null, civilDuskMs: null, nauticalDuskMs: null, astronomicalDuskMs: null,
    astronomicalDawnMs: null, nauticalDawnMs: null, civilDawnMs: null, sunriseMs: null,
    sun: 'normal', darkest: 'dark', fromMs: null, toMs: null,
  };
  yield;

  if (midAltDeg < SUNSET_ALT_DEG) {
    night.sunsetMs = toMs(Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, -1, mid, -SEARCH_DAYS));
    yield;
    night.sunriseMs = toMs(Astronomy.SearchRiseSet(Astronomy.Body.Sun, observer, +1, mid, SEARCH_DAYS));
    yield;
  }
  for (const [name, altDeg] of TWILIGHTS) {
    if (!(midAltDeg < altDeg)) continue; // never gets that low
    night[`${name}DuskMs`] = toMs(Astronomy.SearchAltitude(Astronomy.Body.Sun, observer, -1, mid, -SEARCH_DAYS, altDeg));
    yield;
    night[`${name}DawnMs`] = toMs(Astronomy.SearchAltitude(Astronomy.Body.Sun, observer, +1, mid, SEARCH_DAYS, altDeg));
    yield;
  }

  if (night.sunsetMs === null && night.sunriseMs === null) {
    night.sun = midAltDeg > SUNSET_ALT_DEG ? 'up' : 'down';
  }
  if (midAltDeg > SUNSET_ALT_DEG) night.darkest = 'day';
  else night.darkest = TWILIGHTS.find(([, altDeg]) => midAltDeg >= altDeg)?.[0] ?? 'dark';
  if (night.sun !== 'up') {
    night.fromMs = night.sunsetMs ?? startMs;
    night.toMs = night.sunriseMs ?? endMs;
  }
  return night;
}

export function findNight(window, latDeg, lonDeg) {
  const steps = findNightSteps(window, latDeg, lonDeg);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
