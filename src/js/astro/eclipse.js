// Geometry of solar and lunar eclipses, pure.
import * as Astronomy from 'astronomy-engine';
import { KM_PER_AU } from '../data/bodies.js';

const SUN_RADIUS_KM = 695700;
// astronomy-engine's lunar-eclipse Earth: mean radius 6371 km plus 88 km for the atmosphere.
// https://github.com/cosinekitty/astronomy (EARTH_ECLIPSE_RADIUS_KM)
const SHADOW_EARTH_KM = 6459;

// Fraction of the Sun's disc covered by the Moon's. All angles in radians.
export function obscuration(sepRad, rSunRad, rMoonRad) {
  const d = Math.abs(sepRad);
  if (d >= rSunRad + rMoonRad) return 0;
  if (d <= Math.abs(rMoonRad - rSunRad)) return Math.min(1, (rMoonRad / rSunRad) ** 2);
  const clamp = (x) => Math.max(-1, Math.min(1, x));
  const a = Math.acos(clamp((d * d + rSunRad ** 2 - rMoonRad ** 2) / (2 * d * rSunRad)));
  const b = Math.acos(clamp((d * d + rMoonRad ** 2 - rSunRad ** 2) / (2 * d * rMoonRad)));
  // Two circular segments.
  const area = rSunRad ** 2 * (a - Math.sin(2 * a) / 2) + rMoonRad ** 2 * (b - Math.sin(2 * b) / 2);
  return area / (Math.PI * rSunRad ** 2);
}

// Clear-sky illuminance on level ground, [Sun altitude deg, log10 lux]:
// https://stjarnhimlen.se/comp/radfaq.html  (section 10)
const ILLUMINANCE = [
  [-18, -3.19], [-15, -2.69], [-12, -2.09], [-9, -0.93], [-6, 0.53], [-3, 1.90], [0, 2.88],
  [5, 3.66], [10, 4.05], [20, 4.44], [30, 4.67], [60, 5.01], [90, 5.11],
];

function interpolate(x, from, to) {
  const last = ILLUMINANCE.length - 1;
  if (x <= ILLUMINANCE[0][from]) return ILLUMINANCE[0][to];
  for (let i = 1; i <= last; i++) {
    const a = ILLUMINANCE[i - 1], b = ILLUMINANCE[i];
    if (x <= b[from]) return a[to] + ((b[to] - a[to]) * (x - a[from])) / (b[from] - a[from]);
  }
  return ILLUMINANCE[last][to];
}

// The Sun altitude whose ground illuminance matches the eclipsed one.
export function equivalentSunAlt(sunAltDeg, obscured) {
  if (!(obscured > 0)) return sunAltDeg;
  const lux = interpolate(sunAltDeg, 0, 1) + Math.log10(Math.max(1 - obscured, 1e-4));
  return Math.min(sunAltDeg, interpolate(lux, 1, 0));
}

// Earth's shadow at the Moon's distance, from geocentric Sun and Moon vectors in km.
// Optional `out` object avoids per-frame allocations when passed.
export function earthShadow(sunGeoKm, moonGeoKm, out) {
  const target = out || { axisDistKm: 0, umbraKm: 0, penumbraKm: 0 };
  const sx = -sunGeoKm[0], sy = -sunGeoKm[1], sz = -sunGeoKm[2];
  const mx = moonGeoKm[0], my = moonGeoKm[1], mz = moonGeoKm[2];
  // u: how far beyond the Earth the Moon is, in Sun distances.
  const u = (sx * mx + sy * my + sz * mz) / (sx * sx + sy * sy + sz * sz);
  target.axisDistKm = Math.hypot(u * sx - mx, u * sy - my, u * sz - mz);
  if (u <= 0) {
    target.umbraKm = 0;
    target.penumbraKm = 0;
    return target;
  }
  target.umbraKm = SUN_RADIUS_KM - (1 + u) * (SUN_RADIUS_KM - SHADOW_EARTH_KM);
  target.penumbraKm = -SUN_RADIUS_KM + (1 + u) * (SUN_RADIUS_KM + SHADOW_EARTH_KM);
  return target;
}

// Direct sunlight, 0 to 1, at a distance from the shadow axis.
export function shadowLight(axisDistKm, umbraKm, penumbraKm) {
  if (axisDistKm >= penumbraKm) return 1;
  if (axisDistKm <= umbraKm) return 0;
  return (axisDistKm - umbraKm) / (penumbraKm - umbraKm);
}

const RINGS = 6;
const SPOKES = 16;

// Mean direct light over the Moon's disc. The floor stands for the light bent into the umbra.
export function eclipseFactor({ axisDistKm, umbraKm, penumbraKm }, moonRadiusKm = 1737.4) {
  if (axisDistKm - moonRadiusKm >= penumbraKm) return 1;
  let sum = 0;
  for (let i = 0; i < RINGS; i++) {
    // Rings of equal area.
    const r = moonRadiusKm * Math.sqrt((i + 0.5) / RINGS);
    for (let j = 0; j < SPOKES; j++) {
      const a = (2 * Math.PI * (j + 0.5)) / SPOKES;
      const d = Math.hypot(axisDistKm + r * Math.cos(a), r * Math.sin(a));
      sum += shadowLight(d, umbraKm, penumbraKm);
    }
  }
  return Math.min(1, sum / (RINGS * SPOKES) + 1e-4);
}

// The same for an instant (an astronomy-engine time), for callers with no ephemeris at hand.
export function eclipseFactorAt(time) {
  const km = (v) => [v.x * KM_PER_AU, v.y * KM_PER_AU, v.z * KM_PER_AU];
  return eclipseFactor(earthShadow(km(Astronomy.GeoVector('Sun', time, true)), km(Astronomy.GeoMoon(time))));
}
