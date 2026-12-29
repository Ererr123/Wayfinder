// Linear space motion on the tangent plane, in J2000. Radial motion is ignored.
// pmRa already includes cos(Dec), as Hipparcos and HYG publish it.
import { raDecToVec, vecToRaDec, DEG } from './frames.js';

const MAS_TO_RAD = DEG / 3600000;

// Vector form, so the pole needs no special case. Writes a unit vector at out[offset].
function moveInto(raRad, decRad, pmRa, pmDec, years, out, offset) {
  const sa = Math.sin(raRad), ca = Math.cos(raRad);
  const sd = Math.sin(decRad), cd = Math.cos(decRad);
  const da = pmRa * MAS_TO_RAD * years, dd = pmDec * MAS_TO_RAD * years;
  const x = cd * ca - da * sa - dd * sd * ca;
  const y = cd * sa + da * ca - dd * sd * sa;
  const z = sd + dd * cd;
  const r = Math.sqrt(x * x + y * y + z * z);
  out[offset] = x / r;
  out[offset + 1] = y / r;
  out[offset + 2] = z / r;
}

export function propagate({ raHours, decDeg, pmRa, pmDec }, yearsSinceJ2000) {
  if (yearsSinceJ2000 === 0) return { raHours, decDeg };
  const v = raDecToVec(raHours, decDeg, [0, 0, 0]);
  moveInto(raHours * 15 * DEG, decDeg * DEG, pmRa ?? 0, pmDec ?? 0, yearsSinceJ2000, v, 0);
  const [ra, dec] = vecToRaDec(v, [0, 0]);
  return { raHours: ra, decDeg: dec };
}

// cols are the raw catalog columns: ra 1e-6 h, dec 1e-6 deg, pm 0.01 mas/yr.
export function propagateTier(cols, n, years, outPos) {
  const { ra, dec, pmra, pmdec } = cols;
  for (let i = 0; i < n; i++) {
    moveInto((ra[i] / 1e6) * 15 * DEG, (dec[i] / 1e6) * DEG, pmra[i] / 100, pmdec[i] / 100, years, outPos, i * 3);
  }
  return outPos;
}
