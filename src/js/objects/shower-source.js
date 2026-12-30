// Meteor showers as an object source. Ids are the IMO three-letter codes. The radiant moves with
// the date, so update(utcMs) must be called before position().
import * as Astronomy from 'astronomy-engine';
import { eclipseFactorAt } from '../astro/eclipse.js';
import { hourlyRate, isActive, nextLongitude, radiantAt, shownZhr, sunLongitudeAt } from '../astro/meteors.js';
import { moonDrop, moonLoss, moonSkyBrightness } from '../astro/moonlight.js';
import { nakedEyeLimit, nightLuminance, twilightLimitOffset } from '../astro/night-sky.js';
import { normalize } from '../data/designation.js';
import { fuzzyScore } from '../data/fuzzy.js';
import { SHOWERS } from '../data/showers.js';

const DEG = Math.PI / 180;
const J2000_MS = 946728000000;

const unit = ([ra, dec], out) => {
  out[0] = Math.cos(dec * DEG) * Math.cos(ra * DEG);
  out[1] = Math.cos(dec * DEG) * Math.sin(ra * DEG);
  out[2] = Math.sin(dec * DEG);
  return out;
};

function moonAt(env) {
  const time = Astronomy.MakeTime((env.utcMs - J2000_MS) / 86400000);
  const observer = new Astronomy.Observer(env.latDeg, env.lonDeg, 0);
  const eq = Astronomy.Equator(Astronomy.Body.Moon, time, observer, true, true);
  const { altitude } = Astronomy.Horizon(time, observer, eq.ra, eq.dec);
  const { phase_angle: phaseAngleDeg, phase_fraction: lit } = Astronomy.Illumination(Astronomy.Body.Moon, time);
  return { altDeg: altitude, phaseAngleDeg, lit, eclipseFactor: eclipseFactorAt(time) };
}

export function createShowerSource(showers = SHOWERS) {
  const byId = new Map(showers.map((s) => [s.code, s]));
  let lon = null;

  // Radiant altitude and the rate one observer would see. env = { utcMs, latDeg, lonDeg, sky, bortle }.
  function conditions(shower, env) {
    const now = sunLongitudeAt(env.utcMs);
    const m = env.sky.eqjToWorld;
    const v = unit(radiantAt(shower, now), [0, 0, 0]);
    const altDeg = Math.asin(Math.max(-1, Math.min(1, m[3] * v[0] + m[4] * v[1] + m[5] * v[2]))) / DEG;
    const bortle = env.bortle ?? 4;
    const moon = moonAt(env);
    const night = nightLuminance(90, bortle);
    const moonNl = moonSkyBrightness(moon.altDeg, moon.phaseAngleDeg, moon.eclipseFactor);
    const limitWith = (drop) => Math.min(6.5, nakedEyeLimit(bortle) - drop) + twilightLimitOffset(env.sky.sunAltDeg);
    // The drawn meteors follow the drawn stars; the rate given in words is the observer's.
    const limit = limitWith(moonDrop(night, moonNl));
    const seenLimit = limitWith(moonLoss(nakedEyeLimit(bortle), night, moonNl));
    const world = [0, 1, 2].map((r) => m[3 * r] * v[0] + m[3 * r + 1] * v[1] + m[3 * r + 2] * v[2]);
    return {
      lon: now, moon, limit, altDeg, radiant: world,
      perHour: hourlyRate(shownZhr(shower, now), shower.r, altDeg, seenLimit),
    };
  }

  function scoreOf(query, shower) {
    const name = normalize(shower.name);
    if (name === query || normalize(shower.code) === query) return 1;
    if (name.startsWith(query)) return 0.95;
    const close = fuzzyScore(query, name);
    return close === null ? null : 0.7 * close;
  }

  return {
    kind: 'shower',

    has: (id) => byId.has(id),

    update(utcMs) {
      lon = sunLongitudeAt(utcMs);
    },

    search(query, limit = 8) {
      const q = normalize(query);
      if (!q) return [];
      const hits = [];
      for (const s of showers) {
        const score = scoreOf(q, s);
        if (score !== null) {
          hits.push({ kind: 'shower', id: s.code, label: s.name, detail: 'Meteor shower', score });
        }
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, limit);
    },

    title(id) {
      const s = byId.get(id);
      return s ? { name: s.name, also: [s.code] } : null;
    },

    position(id, out) {
      const s = byId.get(id);
      if (!s || lon === null || !isActive(s, lon)) return null;
      return unit(radiantAt(s, lon), out);
    },

    magnitude: () => null,

    rows(id, env) {
      const s = byId.get(id);
      if (!s) return [];
      const row = (label, type, value, note = null) => ({ label, type, value, note });
      const now = conditions(s, env);
      const active = isActive(s, now.lon);
      const up = now.moon.altDeg > 0 ? 'above' : 'below';
      return [
        row('Activity', 'text', active ? 'Active' : 'Not active'),
        row('Next maximum', 'instant', nextLongitude(s.peakLon, env.utcMs)),
        row('Rate at best', 'text', `${s.atLeast ? 'at least ' : ''}${s.zhr} per hour`, s.variable ? 'ideal sky; varies' : 'ideal sky'),
        row('Expected now', 'text', `${Math.round(now.perHour)} per hour`, 'estimate'),
        row('Speed', 'text', `${s.speedKmS} km/s`),
        row('Moon', 'text', `${Math.round(100 * now.moon.lit)}% lit, ${up} the horizon`),
        row('Source', 'text', 'International Meteor Organization (IMO), www.imo.net'),
      ];
    },

    notice(id, env) {
      const s = byId.get(id);
      return s && isActive(s, sunLongitudeAt(env.utcMs)) ? 'Meteors shown are simulated.' : null;
    },

    // What createMeteorField.step takes: one entry per shower active now.
    rates(env) {
      const now = sunLongitudeAt(env.utcMs);
      return showers.filter((s) => isActive(s, now)).map((s) => {
        const c = conditions(s, env);
        return { radiant: c.radiant, perHour: c.perHour, speedKmS: s.speedKmS, r: s.r, limit: c.limit };
      });
    },
  };
}
