// How bright and how large a star is drawn: one fixed point-spread function scaled by
// catalogue flux, so tone mapping (not a size formula) makes bright stars look larger. Pure.
// Artistic, not physical: stars around magnitude 3 are lifted up to 2 times, the colour of the
// halo is exaggerated, and the exposure rises as the view zooms in.
import { f } from './glsl.js';

export const STAR = Object.freeze({
  peakAtMag6: 0.048, // scene luminance of a mag 6 core at wide field
  limitSoftness: 0.3, // magnitudes either side of the limit over which stars fade
  visiblePeak: 0.01, // drawn core below this cannot be told from the sky, so cannot be picked
  // Smooth lift of the middle magnitudes, which carry the constellation figures. Small enough
  // against the 0.92 per magnitude fall (natural log) that brightness still falls monotonically.
  liftAmount: 1.0,
  liftCentre: 3,
  liftWidth: 1.8,
  haloSaturation: 1.7, // exponent on the colour of the wings
  coreSigma: 0.75, // CSS px
  wingShare: 0.08,
  wingRadius: 1.6,
  wingPower: 1.25,
  edgeLevel: 0.002, // the sprite ends where the profile falls to this
  minRadius: 2.5,
  maxRadius: 24,
  spikeShare: 0.02,
  spikeLength: 4,
  spikeWidth: 0.6,
  spikeFadeStart: 1.0, // magnitude: no spikes fainter than this
  spikeFull: 0.5,
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function starPeak(mag, fovLimit) {
  const lift = 1 + STAR.liftAmount * Math.exp(-(((mag - STAR.liftCentre) / STAR.liftWidth) ** 2));
  return STAR.peakAtMag6 * 10 ** (-0.4 * (mag - 6)) * 10 ** (0.4 * (fovLimit - 6.5)) * lift;
}

// Fade across the magnitude limit; `mag` includes extinction.
export function starShown(mag, limit) {
  const t = clamp((mag - (limit - STAR.limitSoftness)) / (2 * STAR.limitSoftness), 0, 1);
  return 1 - t * t * (3 - 2 * t);
}

export function starVisible(mag, limit, fovLimit) {
  return starPeak(mag, fovLimit) * starShown(mag, limit) >= STAR.visiblePeak;
}

// Radius where the unwindowed core or wing, whichever reaches further, hits the edge level.
export function starRadius(peak) {
  const core = STAR.coreSigma * Math.sqrt(2 * Math.max(0, Math.log(peak / STAR.edgeLevel)));
  const ratio = (STAR.wingShare * peak) / STAR.edgeLevel;
  const wing = STAR.wingRadius * Math.sqrt(Math.max(0, ratio ** (1 / STAR.wingPower) - 1));
  return clamp(Math.max(core, wing), STAR.minRadius, STAR.maxRadius);
}

export function starProfile(r, peak, radius) {
  const core = Math.exp(-(r * r) / (2 * STAR.coreSigma ** 2));
  const window = Math.max(0, 1 - (r / radius) ** 2) ** 2;
  const wing = STAR.wingShare * (1 + (r / STAR.wingRadius) ** 2) ** -STAR.wingPower * window;
  return peak * (core + wing);
}

export function starAppearance(mag, fovLimit, pixelRatio, out = {}) {
  const peak = starPeak(mag, fovLimit);
  const t = clamp((STAR.spikeFadeStart - mag) / (STAR.spikeFadeStart - STAR.spikeFull), 0, 1);
  out.peak = peak;
  out.radiusPx = starRadius(peak);
  out.pointSize = 2 * out.radiusPx * pixelRatio;
  out.spike = peak * STAR.spikeShare * t * t * (3 - 2 * t);
  return out;
}

// GLSL twin of the functions above. Needs uFovLimit.
export const STAR_GLSL = /* glsl */ `
  float starPeak(float mag) {
    float q = (mag - ${f(STAR.liftCentre)}) / ${f(STAR.liftWidth)};
    float lift = 1.0 + ${f(STAR.liftAmount)} * exp(-q * q);
    return ${f(STAR.peakAtMag6)} * pow(10.0, -0.4 * (mag - 6.0)) * pow(10.0, 0.4 * (uFovLimit - 6.5)) * lift;
  }
  float starShown(float mag, float limit) {
    return 1.0 - smoothstep(limit - ${f(STAR.limitSoftness)}, limit + ${f(STAR.limitSoftness)}, mag);
  }
  float starRadius(float peak) {
    float core = ${f(STAR.coreSigma)} * sqrt(2.0 * max(0.0, log(peak / ${f(STAR.edgeLevel)})));
    float ratio = ${f(STAR.wingShare)} * peak / ${f(STAR.edgeLevel)};
    float wing = ${f(STAR.wingRadius)} * sqrt(max(0.0, pow(ratio, 1.0 / ${f(STAR.wingPower)}) - 1.0));
    return clamp(max(core, wing), ${f(STAR.minRadius)}, ${f(STAR.maxRadius)});
  }
`;

export const STAR_PROFILE_GLSL = /* glsl */ `
  float starWindow(float r, float radius) {
    float w = max(0.0, 1.0 - r * r / (radius * radius));
    return w * w;
  }
  float starCore(float r) {
    return exp(-r * r / ${f(2 * STAR.coreSigma ** 2)});
  }
  float starWing(float r, float window) {
    float q = r / ${f(STAR.wingRadius)};
    return ${f(STAR.wingShare)} * pow(1.0 + q * q, -${f(STAR.wingPower)}) * window;
  }
  float starSpike(vec2 p, float r, float window) { // p in CSS px from the centre
    float q = r / ${f(STAR.spikeLength)};
    vec2 arm = exp(-p * p / ${f(STAR.spikeWidth ** 2)});
    return (arm.x + arm.y) * window / (1.0 + q * q);
  }
`;
