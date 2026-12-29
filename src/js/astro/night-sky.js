// Bortle (2001) mid-range naked-eye limits. Luminances and Milky Way gains are artistic
// values in linear display-adapted scene units (0.015 ≈ dark night sky, 1 ≈ display white).
export const BORTLE = Object.freeze([
  Object.freeze({ nelm: 7.8, zenith: 0.0105, horizon: 0.016, milkyWay: 1.00 }),
  Object.freeze({ nelm: 7.3, zenith: 0.0120, horizon: 0.019, milkyWay: 0.90 }),
  Object.freeze({ nelm: 6.8, zenith: 0.0145, horizon: 0.026, milkyWay: 0.72 }),
  Object.freeze({ nelm: 6.3, zenith: 0.0185, horizon: 0.040, milkyWay: 0.50 }),
  Object.freeze({ nelm: 5.8, zenith: 0.0250, horizon: 0.062, milkyWay: 0.30 }),
  Object.freeze({ nelm: 5.5, zenith: 0.0340, horizon: 0.090, milkyWay: 0.12 }),
  Object.freeze({ nelm: 5.0, zenith: 0.0460, horizon: 0.125, milkyWay: 0.00 }),
  Object.freeze({ nelm: 4.5, zenith: 0.0600, horizon: 0.165, milkyWay: 0.00 }),
  Object.freeze({ nelm: 4.0, zenith: 0.0750, horizon: 0.210, milkyWay: 0.00 }),
]);

const TWILIGHT_LIMIT_KNOTS = Object.freeze([
  Object.freeze([-18, 0]),
  Object.freeze([-15, -0.3]),
  Object.freeze([-12, -1.5]),
  Object.freeze([-9, -3]),
  Object.freeze([-6, -5]),
  Object.freeze([-3, -7.5]),
  Object.freeze([0, -10]),
  Object.freeze([5, -14]),
]);

function entry(bortle) {
  const i = Math.max(1, Math.min(9, Math.round(bortle))) - 1;
  return BORTLE[i];
}

export function nakedEyeLimit(bortle) {
  return entry(bortle).nelm;
}

export function nightLuminance(altDeg, bortle) {
  const { zenith, horizon } = entry(bortle);
  const alt = Math.max(0, altDeg);
  return zenith + (horizon - zenith) * Math.exp(-alt / 12);
}

// Classes 1-4 share a slight cool tint of unit luminance, so twilight keeps its brightness;
// from there it warms linearly to the sodium cast of class 9.
export function nightColor(bortle, out3) {
  const t = (Math.max(4, Math.min(9, bortle)) - 4) / 5;
  out3[0] = 0.93 + (1.25 - 0.93) * t;
  out3[1] = 1.00 + (0.96 - 1.00) * t;
  out3[2] = 1.22 + (0.66 - 1.22) * t;
  return out3;
}
// Artistic lift so a dark-site night does not read as pure black (class 3 zenith about
// (7,8,11)). It comes in slower than twilight fades, so the sky never brightens at dusk.
export function nightLift(sunAltDeg, bortle) {
  const dark = Math.max(0, Math.min(1, (-9 - sunAltDeg) / 9));
  const site = Math.max(0, Math.min(1, (6 - bortle) / 2));
  return 1 + 0.16 * dark * site;
}

export function milkyWayGain(bortle) {
  return entry(bortle).milkyWay;
}

// Twilight magnitude-limit offset D(h), linearly interpolated and clamped at the ends.
export function twilightLimitOffset(sunAltDeg) {
  const knots = TWILIGHT_LIMIT_KNOTS;
  if (sunAltDeg <= knots[0][0]) return knots[0][1];
  const last = knots[knots.length - 1];
  if (sunAltDeg >= last[0]) return last[1];
  for (let i = 0; i < knots.length - 1; i++) {
    const [h0, d0] = knots[i];
    const [h1, d1] = knots[i + 1];
    if (sunAltDeg <= h1) {
      return d0 + (d1 - d0) * ((sunAltDeg - h0) / (h1 - h0));
    }
  }
  return last[1];
}

// moonDrop: magnitudes of naked-eye limit lost to moonlight (moonlight.js). It comes off the
// site's limit before the cap at 6.5, so a very dark site has headroom to lose first.
export function drawnMagLimit({ fovLimit, bortle, sunAltDeg, cap = null, atmosphere = true, moonDrop = 0 }) {
  let limit = atmosphere
    ? Math.min(6.5, nakedEyeLimit(bortle) - moonDrop) + (fovLimit - 6.5) + twilightLimitOffset(sunAltDeg)
    : fovLimit;
  if (cap != null) limit = Math.min(limit, cap);
  return limit;
}
