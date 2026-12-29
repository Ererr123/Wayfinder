// Single-scattering sky (Hillaire 2020, "A Scalable and Production Ready Sky and Atmosphere
// Rendering Technique"), with brightness pinned to a table. This is the CPU twin of the GPU
// sky-view lookup: the renderer generates its GLSL from these constants.
// Lengths in km, coefficients per km, angles in degrees.
import { DEG } from './frames.js';

export const ATMOSPHERE = Object.freeze({
  groundRadius: 6360,
  topRadius: 6460,
  observerHeight: 0.1,
  rayleighScattering: Object.freeze([5.802e-3, 13.558e-3, 33.1e-3]),
  rayleighScaleHeight: 8,
  mieScattering: 3.996e-3,
  mieAbsorption: 4.40e-3,
  mieScaleHeight: 1.2,
  mieG: 0.8,
  ozoneAbsorption: Object.freeze([0.650e-3, 1.881e-3, 0.085e-3]),
  ozoneCentre: 25,
  ozoneHalfWidth: 15,
  viewSteps: 32,
  sunSteps: 12,
  shadowPerigee: Object.freeze([-4, 0]),
  // Arbitrary, because calibration divides it out. It lifts faint twilight values into the
  // range a half-float lookup can hold.
  sunIrradiance: 1000,
  // Stands in for multiple scattering. Luminance 1.
  fillColor: Object.freeze([0.45, 0.99, 2.75]),
  // Horizon brightening of the fill: everywhere, plus extra on the Sun's side.
  fillHorizonBase: 0.35,
  fillHorizonSun: 0.45,
  // Most of the zenith single scattering may supply; the fill keeps the rest, so the Earth's
  // shadow opposite a set Sun stays blue-grey instead of near black.
  maxSingleShare: 0.6,
});

// [sun altitude, S = zenith luminance, H = luminance at alt 5 towards the Sun]
// H must reach 0 by -15. By then single scattering is squeezed into the lowest degree, so any
// H above 0 there amplifies vanishing values into a glaring strip on the horizon. The knots at
// -12 and -14 spread the fade; without them the glow stalls and then dies within minutes.
export const TWILIGHT_KNOTS = Object.freeze([
  [-20, 0, 0], [-18, 0.0005, 0], [-15, 0.0025, 0], [-14, 0.004, 0.002], [-12, 0.007, 0.020],
  [-9, 0.0155, 0.08],
  [-6, 0.030, 0.25], [-3, 0.055, 0.6], [0, 0.090, 1.2], [10, 0.175, 1.2], [26, 0.245, 1.2],
  [60, 0.325, 1.2],
].map(Object.freeze));

const A = ATMOSPHERE;
const NEGLIGIBLE = 1e-9;
const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

const rayleighDensity = (h) => Math.exp(-h / A.rayleighScaleHeight);
const mieDensity = (h) => Math.exp(-h / A.mieScaleHeight);
const ozoneDensity = (h) => Math.max(0, 1 - Math.abs(h - A.ozoneCentre) / A.ozoneHalfWidth);

// Optical depth per channel = R * rayleigh[c] + M * (mie ext) + O * ozone[c].
function transmittance(rayleighColumn, mieColumn, ozoneColumn, c) {
  return Math.exp(-(
    rayleighColumn * A.rayleighScattering[c]
    + mieColumn * (A.mieScattering + A.mieAbsorption)
    + ozoneColumn * A.ozoneAbsorption[c]
  ));
}

function smoothstep(lo, hi, x) {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

const sunColumns = new Float64Array(3);

// Columns towards the Sun from a point at radius r, where mu = cos(Sun zenith angle there).
// Returns the fraction of sunlight the Earth's limb lets through.
function sunPath(r, mu) {
  let visible = 1;
  if (mu < 0) {
    const perigee = r * Math.sqrt(1 - mu * mu) - A.groundRadius;
    visible = smoothstep(A.shadowPerigee[0], A.shadowPerigee[1], perigee);
  }
  sunColumns.fill(0);
  if (visible === 0) return 0;

  const length = -r * mu + Math.sqrt(r * r * (mu * mu - 1) + A.topRadius * A.topRadius);
  const step = length / A.sunSteps;
  for (let i = 0; i < A.sunSteps; i++) {
    const t = (i + 0.5) * step;
    const h = Math.max(0, Math.sqrt(r * r + t * t + 2 * r * t * mu) - A.groundRadius);
    sunColumns[0] += rayleighDensity(h) * step;
    sunColumns[1] += mieDensity(h) * step;
    sunColumns[2] += ozoneDensity(h) * step;
  }
  return visible;
}

export function sunTransmittance(sunAltDeg, out3) {
  const visible = sunPath(A.groundRadius + A.observerHeight, Math.sin(sunAltDeg * DEG));
  for (let c = 0; c < 3; c++) {
    out3[c] = visible * transmittance(sunColumns[0], sunColumns[1], sunColumns[2], c);
  }
  return out3;
}

const clampAlt = (altDeg) => Math.max(0, altDeg);

// One lookup texel: RGB = Rayleigh in-scatter, A = Mie in-scatter (red). No phase functions.
export function singleScatter(altDeg, relAzDeg, sunAltDeg, out4) {
  const alt = clampAlt(altDeg) * DEG, az = relAzDeg * DEG, sun = sunAltDeg * DEG;
  const vx = Math.cos(alt) * Math.cos(az), vz = Math.sin(alt);
  const sx = Math.cos(sun), sz = Math.sin(sun);
  const viewDotSun = vx * sx + vz * sz;
  const r0 = A.groundRadius + A.observerHeight;
  const tMax = -r0 * vz + Math.sqrt(r0 * r0 * (vz * vz - 1) + A.topRadius * A.topRadius);
  const n = A.viewSteps;

  out4[0] = out4[1] = out4[2] = out4[3] = 0;
  let rayleighColumn = 0, mieColumn = 0, ozoneColumn = 0; // camera to the segment start

  // Samples bunch near the observer, where the air is dense.
  for (let i = 0; i < n; i++) {
    const start = tMax * (i / n) ** 2;
    const end = tMax * ((i + 1) / n) ** 2;
    const t = tMax * ((i + 0.5) / n) ** 2;
    const r = Math.sqrt(r0 * r0 + t * t + 2 * r0 * t * vz);
    const h = Math.max(0, r - A.groundRadius);
    const dR = rayleighDensity(h), dM = mieDensity(h), dO = ozoneDensity(h);

    // dot(position, sun) / r, with position = (0, 0, r0) + t * view.
    const visible = sunPath(r, (r0 * sz + t * viewDotSun) / r);
    if (visible > 0) {
      const toSample = t - start;
      const rc = rayleighColumn + dR * toSample + sunColumns[0];
      const mc = mieColumn + dM * toSample + sunColumns[1];
      const oc = ozoneColumn + dO * toSample + sunColumns[2];
      const weight = visible * (end - start) * A.sunIrradiance;
      for (let c = 0; c < 3; c++) {
        const lit = transmittance(rc, mc, oc, c) * weight;
        out4[c] += lit * dR * A.rayleighScattering[c];
        if (c === 0) out4[3] += lit * dM * A.mieScattering;
      }
    }
    rayleighColumn += dR * (end - start);
    mieColumn += dM * (end - start);
    ozoneColumn += dO * (end - start);
  }
  return out4;
}

const texel = new Float64Array(4);

// Single scattering with both phase functions applied, as the dome shader does per pixel.
function singleRadiance(altDeg, relAzDeg, sunAltDeg, out3) {
  singleScatter(altDeg, relAzDeg, sunAltDeg, texel);
  const alt = clampAlt(altDeg) * DEG;
  const mu = Math.cos(alt) * Math.cos(relAzDeg * DEG) * Math.cos(sunAltDeg * DEG)
    + Math.sin(alt) * Math.sin(sunAltDeg * DEG);
  const g = A.mieG;
  const rayleighPhase = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const miePhase = (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * mu) ** 1.5);
  const perRed = texel[3] / Math.max(texel[0], 1e-6);
  for (let c = 0; c < 3; c++) {
    const mie = perRed * texel[c] * (A.rayleighScattering[0] / A.rayleighScattering[c]);
    out3[c] = texel[c] * rayleighPhase + mie * miePhase;
  }
  return out3;
}

// Brighter towards the horizon on the Sun's side; exactly 1 at the zenith.
function fillShape(altDeg, relAzDeg) {
  const low = (1 - Math.sin(clampAlt(altDeg) * DEG)) ** 2;
  return 1 + low * (A.fillHorizonBase + A.fillHorizonSun * (0.5 + 0.5 * Math.cos(relAzDeg * DEG)));
}

const single = [0, 0, 0];

export function skyRadiance(altDeg, relAzDeg, sunAltDeg, curve, out3) {
  const gain = curve.gain(sunAltDeg);
  const fill = curve.fill(sunAltDeg) * fillShape(altDeg, relAzDeg);
  singleRadiance(altDeg, relAzDeg, sunAltDeg, single);
  for (let c = 0; c < 3; c++) out3[c] = gain * single[c] + fill * A.fillColor[c];
  return out3;
}

// Linear between knots, clamped at the ends.
function knot(sunAltDeg, column) {
  const knots = TWILIGHT_KNOTS;
  if (sunAltDeg <= knots[0][0]) return knots[0][column];
  for (let i = 1; i < knots.length; i++) {
    if (sunAltDeg > knots[i][0]) continue;
    const f = (sunAltDeg - knots[i - 1][0]) / (knots[i][0] - knots[i - 1][0]);
    return knots[i - 1][column] + f * (knots[i][column] - knots[i - 1][column]);
  }
  return knots[knots.length - 1][column];
}

// Zenith twilight luminance S(h) from the calibration table.
export const twilightZenith = (sunAltDeg) => knot(sunAltDeg, 1);

const CURVE_MIN = TWILIGHT_KNOTS[0][0];
const CURVE_MAX = 90;

export function buildTwilightCurve() {
  const count = CURVE_MAX - CURVE_MIN + 1;
  const gains = new Float64Array(count);
  const fills = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const h = CURVE_MIN + i;
    const S = knot(h, 1), H = knot(h, 2);
    const zenith = luminance(singleRadiance(90, 0, h, single));
    const low = luminance(singleRadiance(5, 0, h, single));
    const fromH = low < NEGLIGIBLE ? Infinity : H / low;
    const fromS = zenith < NEGLIGIBLE ? Infinity : (A.maxSingleShare * S) / zenith;
    const gain = Math.min(fromH, fromS);
    gains[i] = Number.isFinite(gain) ? gain : 0;
    fills[i] = S - gains[i] * zenith;
  }

  function sample(table, h, geometric) {
    const x = Math.max(0, Math.min(count - 1, h - CURVE_MIN));
    const i = Math.min(count - 2, Math.floor(x));
    const f = x - i;
    const a = table[i], b = table[i + 1];
    // In twilight single scattering changes by large factors per degree and the gain runs
    // inversely to it. Interpolating the gain geometrically keeps their product smooth.
    if (geometric && a > 0 && b > 0) return a * (b / a) ** f;
    return a + f * (b - a);
  }

  return {
    gain: (h) => sample(gains, h, true),
    fill: (h) => sample(fills, h, false),
  };
}
