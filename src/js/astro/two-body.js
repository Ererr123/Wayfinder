// Position on a heliocentric two-body orbit, one formula for every eccentricity (universal
// variables with Stumpff functions). Distances in AU, times in days (TDB). Pure.

export const GAUSS_K = 0.01720209895;
const MU = GAUSS_K * GAUSS_K;
const DEG = Math.PI / 180;
// Longer periods are not reduced: the remainder of so large a number loses precision.
const MAX_REDUCED_PERIOD = 1e6;
const MAX_ITERATIONS = 60;

// [c0, c1, c2, c3] of z.
export function stumpff(z, out) {
  let c2, c3;
  if (Math.abs(z) < 0.1) {
    // The closed forms cancel badly here.
    c2 = 1 / 2 - z * (1 / 24 - z * (1 / 720 - z * (1 / 40320 - z / 3628800)));
    c3 = 1 / 6 - z * (1 / 120 - z * (1 / 5040 - z * (1 / 362880 - z / 39916800)));
  } else if (z > 0) {
    const x = Math.sqrt(z);
    c2 = (1 - Math.cos(x)) / z;
    c3 = (x - Math.sin(x)) / (z * x);
  } else {
    const x = Math.sqrt(-z);
    c2 = (Math.cosh(x) - 1) / -z;
    c3 = (Math.sinh(x) - x) / (-z * x);
  }
  out[0] = 1 - z * c2;
  out[1] = 1 - z * c3;
  out[2] = c2;
  out[3] = c3;
  return out;
}

const C = [0, 0, 0, 0];

// Solves q s + mu e s^3 c3 = t for t >= 0. The left side rises with slope r >= q.
function solveAnomaly(q, e, a, t) {
  let lo = 0;
  let hi = t / q;
  // Start from the parabola with the same q: a cubic with one real root.
  const p = (6 * q) / MU;
  let s = 2 * Math.sqrt(p / 3) * Math.sinh(Math.asinh(((9 * t) / (MU * p)) * Math.sqrt(3 / p)) / 3);
  if (!(s > lo && s < hi)) s = (lo + hi) / 2;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    stumpff(a * s * s, C);
    const f = q * s + MU * e * s * s * s * C[3] - t;
    if (f > 0) hi = s;
    else lo = s;
    let next = s - f / (q + MU * e * s * s * C[2]);
    if (!(next > lo && next < hi)) next = (lo + hi) / 2;
    if (Math.abs(next - s) <= 1e-14 * Math.abs(next)) return next;
    s = next;
  }
  return s;
}

// [x, y, r] in the orbit plane, x towards perihelion; dtDays is the time since perihelion.
export function perifocal(q, e, dtDays, out) {
  const a = (MU * (1 - e)) / q;
  let dt = dtDays;
  if (e < 1) {
    const axis = q / (1 - e);
    const period = (2 * Math.PI * Math.sqrt(axis * axis * axis)) / GAUSS_K;
    if (period <= MAX_REDUCED_PERIOD) dt -= period * Math.round(dt / period);
  }
  const s = dt === 0 ? 0 : Math.sign(dt) * solveAnomaly(q, e, a, Math.abs(dt));
  stumpff(a * s * s, C);
  out[0] = q - MU * s * s * C[2];
  out[1] = s * C[1] * Math.sqrt(MU * q * (1 + e));
  out[2] = q + MU * e * s * s * C[2];
  return out;
}

const P = [0, 0, 0];

// set = { q, e, i, node, peri (deg, J2000 ecliptic), tpJd }. Heliocentric ecliptic position.
export function elementsToEcliptic(set, jdTdb, out) {
  perifocal(set.q, set.e, jdTdb - set.tpJd, P);
  const w = set.peri * DEG, o = set.node * DEG, i = set.i * DEG;
  const cw = Math.cos(w), sw = Math.sin(w), co = Math.cos(o), so = Math.sin(o);
  const ci = Math.cos(i), si = Math.sin(i);
  // Turned by the argument of perihelion, tilted, then turned to the node.
  const u = P[0] * cw - P[1] * sw;
  const v = P[0] * sw + P[1] * cw;
  out[0] = u * co - v * ci * so;
  out[1] = u * so + v * ci * co;
  out[2] = v * si;
  return out;
}
