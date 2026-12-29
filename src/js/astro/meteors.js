// Meteor shower maths. Solar longitude is J2000, as in the IMO calendar (the library's
// SearchSunLongitude is of date). World vectors are +X East, +Y Up, +Z South.
import * as Astronomy from 'astronomy-engine';
import { CALENDAR_YEAR } from '../data/showers.js';

const DEG = Math.PI / 180;
const DAY_MS = 86400000;
const HOUR_MS = 3600000;
const J2000_MS = 946728000000;
const MEAN_DEG_PER_DAY = 360 / 365.2422;
const EMISSION_KM = 100;
const BRIGHTEST = -4;
const TRAIL_S = 0.25;
export const STREAK_STRIDE = 8;

const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

export function solarLongitude(sunEqj) {
  const [x, y, z] = sunEqj;
  const { rot } = Astronomy.Rotation_EQJ_ECL();
  // The library's matrices are indexed [column][row].
  const ex = rot[0][0] * x + rot[1][0] * y + rot[2][0] * z;
  const ey = rot[0][1] * x + rot[1][1] * y + rot[2][1] * z;
  return ((Math.atan2(ey, ex) / DEG) + 360) % 360;
}

export function sunLongitudeAt(utcMs) {
  const time = Astronomy.MakeTime((utcMs - J2000_MS) / DAY_MS);
  const v = Astronomy.GeoVector(Astronomy.Body.Sun, time, true);
  return solarLongitude([v.x, v.y, v.z]);
}

// The first instant from utcMs on at which the Sun reaches targetDeg.
export function nextLongitude(targetDeg, utcMs, sunAt = sunLongitudeAt) {
  const ahead = (((targetDeg - sunAt(utcMs)) % 360) + 360) % 360;
  let t = utcMs + (ahead / MEAN_DEG_PER_DAY) * DAY_MS;
  for (let i = 0; i < 6; i++) t += (wrap180(targetDeg - sunAt(t)) / MEAN_DEG_PER_DAY) * DAY_MS;
  return t;
}

// Solar longitude at 0h UT of a 'month-day' of the calendar's year; day 00 is the day before 01.
function calendarLongitude(monthDay, addDays = 0) {
  const [month, day] = monthDay.split('-').map(Number);
  return sunLongitudeAt(Date.UTC(CALENDAR_YEAR, month - 1, day + addDays));
}

const cache = new Map();

// The activity window as degrees before and after the maximum, and the drift per degree.
export function profileOf(shower) {
  let p = cache.get(shower);
  if (p) return p;
  const before = -wrap180(calendarLongitude(shower.start) - shower.peakLon);
  const after = wrap180(calendarLongitude(shower.end, 1) - shower.peakLon);
  let dRa = 0, dDec = 0;
  if (shower.drift) {
    const [[d0, ra0, dec0], [d1, ra1, dec1]] = shower.drift;
    const span = wrap180(calendarLongitude(d1) - calendarLongitude(d0));
    dRa = wrap180(ra1 - ra0) / span;
    dDec = (dec1 - dec0) / span;
  }
  p = { before, after, dRa, dDec };
  cache.set(shower, p);
  return p;
}

export function isActive(shower, lonDeg) {
  const { before, after } = profileOf(shower);
  const d = wrap180(lonDeg - shower.peakLon);
  return d >= -before && d <= after;
}

// [ra, dec] in degrees, J2000.
export function radiantAt(shower, lonDeg) {
  const { dRa, dDec } = profileOf(shower);
  const d = wrap180(lonDeg - shower.peakLon);
  return [(((shower.ra + dRa * d) % 360) + 360) % 360, shower.dec + dDec * d];
}

// A model, not a prediction: exponential from the catalogued rate at the maximum down to 1 at
// each end of the activity period, 0 outside it.
export function shownZhr(shower, lonDeg) {
  if (!isActive(shower, lonDeg)) return 0;
  const { before, after } = profileOf(shower);
  const d = wrap180(lonDeg - shower.peakLon);
  return shower.zhr ** Math.max(0, 1 - Math.abs(d) / (d < 0 ? before : after));
}

// Meteors per hour seen by one observer whose faintest star is `limit`.
export function hourlyRate(zhr, r, radiantAltDeg, limit) {
  if (!(radiantAltDeg > 0)) return 0;
  return zhr * Math.sin(radiantAltDeg * DEG) * r ** (limit - 6.5);
}

// mulberry32
function generator(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Simulated meteors. step(dtMs, rates, out) takes rates = [{ radiant: [x, y, z] (world, unit),
// perHour, speedKmS, r, limit }] and fills `out` with STREAK_STRIDE floats per live meteor:
// head xyz, tail xyz, magnitude, fraction of its life gone. Returns how many there are; `out`
// must hold capacity * STREAK_STRIDE.
export function createMeteorField({ seed = 1, capacity = 12 } = {}) {
  const random = generator(seed);
  const live = [];
  let spawned = 0;

  function spawn({ radiant, speedKmS, r, limit }) {
    // Uniform over the upper hemisphere: height and azimuth are both uniform.
    const y = random();
    const az = 2 * Math.PI * random();
    const h = Math.sqrt(1 - y * y);
    const start = [h * Math.sin(az), y, -h * Math.cos(az)];
    const cosD = start[0] * radiant[0] + start[1] * radiant[1] + start[2] * radiant[2];
    const sinD = Math.sqrt(Math.max(0, 1 - cosD * cosD));
    const life = 0.3 + 0.6 * random();
    // Magnitudes up to the limit, their number growing by r per magnitude.
    const mag = Math.max(BRIGHTEST, limit + Math.log(1 - random()) / Math.log(r));
    spawned++;
    if (sinD < 1e-6) return;
    // Along the great circle, directly away from the radiant.
    const away = start.map((v, k) => (v * cosD - radiant[k]) / sinD);
    live.push({ start, away, speed: (speedKmS * sinD * y) / EMISSION_KM, life, age: 0, mag });
    if (live.length > capacity) live.shift();
  }

  const along = (m, seconds, out, at) => {
    const angle = m.speed * seconds;
    const c = Math.cos(angle), s = Math.sin(angle);
    for (let k = 0; k < 3; k++) out[at + k] = m.start[k] * c + m.away[k] * s;
  };

  return {
    get count() { return live.length; },
    get spawned() { return spawned; },
    step(dtMs, rates, out) {
      const dt = dtMs / 1000;
      for (let i = live.length - 1; i >= 0; i--) {
        live[i].age += dt;
        if (live[i].age >= live[i].life) live.splice(i, 1);
      }
      for (const rate of rates) {
        if (!(rate.perHour > 0)) continue;
        // Poisson arrivals: exponential gaps within the step.
        const mean = HOUR_MS / 1000 / rate.perHour;
        for (let t = -mean * Math.log(1 - random()); t < dt; t -= mean * Math.log(1 - random())) spawn(rate);
      }
      live.forEach((m, i) => {
        const at = i * STREAK_STRIDE;
        along(m, m.age, out, at);
        along(m, Math.max(0, m.age - TRAIL_S), out, at + 3);
        out[at + 6] = m.mag;
        out[at + 7] = m.age / m.life;
      });
      return live.length;
    },
  };
}
