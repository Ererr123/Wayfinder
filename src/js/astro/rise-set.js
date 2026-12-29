// Next rise, transit, and set instants from apparent (of-date) equatorial coordinates.
// Standard horizon refraction (-34 arcmin) applies to rise and set, not transit altitude.

export const RISE_ALT_DEG = -34 / 60;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const SIDEREAL_PER_SOLAR = 1.00273790935;
const HOUR_MS = 3600000;

function wrap24(hours) {
  return ((hours % 24) + 24) % 24;
}

export function riseTransitSet({ raHours, decDeg, latDeg, lstHours, utcMs, riseAltDeg = RISE_ALT_DEG }) {
  const latRad = latDeg * DEG_TO_RAD;
  const decRad = decDeg * DEG_TO_RAD;
  const h0Rad = riseAltDeg * DEG_TO_RAD;

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinDec = Math.sin(decRad);
  const cosDec = Math.cos(decRad);
  const denom = cosLat * cosDec;

  const transitAltDeg = 90 - Math.abs(latDeg - decDeg);
  const currentHa = lstHours - raHours;
  const nextEventMs = (targetHa) => utcMs + (wrap24(targetHa - currentHa) / SIDEREAL_PER_SOLAR) * HOUR_MS;

  if (denom < 1e-9) {
    // Observer or object at a pole: the altitude never changes.
    const kind = transitAltDeg > riseAltDeg ? 'circumpolar' : 'never';
    return {
      kind,
      riseMs: null,
      transitMs: kind === 'circumpolar' ? nextEventMs(0) : null,
      setMs: null,
      transitAltDeg,
    };
  }

  const cosH0 = (Math.sin(h0Rad) - sinLat * sinDec) / denom;
  if (cosH0 > 1) {
    return { kind: 'never', riseMs: null, transitMs: null, setMs: null, transitAltDeg };
  }
  if (cosH0 < -1) {
    return { kind: 'circumpolar', riseMs: null, transitMs: nextEventMs(0), setMs: null, transitAltDeg };
  }

  const h0Hours = (Math.acos(cosH0) * RAD_TO_DEG) / 15;
  return {
    kind: 'rises',
    riseMs: nextEventMs(-h0Hours),
    transitMs: nextEventMs(0),
    setMs: nextEventMs(h0Hours),
    transitAltDeg,
  };
}
