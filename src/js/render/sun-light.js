// The Sun's disc, the glare and the low Sun's glow. Pure; sun.js and sky-dome.js draw them.
// Rule: on screen the disc is brighter than the sky beside it, which is brighter than the sky
// further out (tests/unit/sun-light).
import { f } from './glsl.js';
import { fromDisplay } from './tone-map.js';

export const SUN_DIAMETER_DEG = 0.53;

// [Sun altitude, colour of the disc on screen]. As in a photograph, a low Sun is overexposed to
// warm white and the colour is in the glow around it. ACES pulls a bright orange towards lime,
// so the scene colour is solved backwards from what should be seen.
const DISC_LOOK = [
  [0, [255, 214, 125]], [0.5, [255, 228, 160]], [1, [255, 238, 190]],
  [3, [255, 246, 215]], [8, [255, 250, 232]],
];
const HIGH_ALT = 15; // from here up the disc is white sunlight at HIGH_PEAK
const HIGH_PEAK = 40;

// Artistic glow of a low Sun: the sky is blended towards the disc's colour next to the limb,
// through gold to the colour of the light further out. Angles in degrees beyond the limb.
export const GLOW = Object.freeze({
  near: 0.6, nearWidth: 0.3, far: 0.3, farWidth: 1.0, // near + far < 1 keeps it below the disc
  warmWidth: 0.4, // from the disc's colour to the orange of the light
  orangePeak: 3,
  // The aureole is lowered a little around a low Sun, or nothing could stand out against it.
  dim: 0.22, dimWidth: 6,
});

// Artistic glare: three exponentials of the angle beyond the limb, degrees.
export const GLARE = Object.freeze({
  core: 12, coreWidth: 0.35, inner: 1.6, innerWidth: 2.5, outer: 0.5, outerWidth: 9,
  limbWhiten: 0.6,
  fullTransmittance: 0.75, // luminance of direct sunlight at which the glare is at full strength
  dimPower: 3, // steep, so that a low Sun loses its glare and keeps a clean disc
});

const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

const smoothstep = (lo, hi, x) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

const look = [0, 0, 0];
const low = [0, 0, 0];
const lowest = DISC_LOOK[DISC_LOOK.length - 1][0];

function lowDisc(alt, out) {
  let i = 1;
  while (i < DISC_LOOK.length - 1 && alt > DISC_LOOK[i][0]) i++;
  const [a0, c0] = DISC_LOOK[i - 1];
  const [a1, c1] = DISC_LOOK[i];
  const t = Math.min(1, Math.max(0, (alt - a0) / (a1 - a0)));
  for (let c = 0; c < 3; c++) look[c] = c0[c] + t * (c1[c] - c0[c]);
  return fromDisplay(look, out);
}

// transmittance: RGB of direct sunlight, all zero once the Earth hides the Sun. Writes the disc
// colour, the glare's colour times strength, and `halo`: the colour of the light, then the
// weights of the low-Sun glow and of the aureole dimming.
export function sunLight(transmittance, sunAltDeg, disc, glare, halo) {
  const max = Math.max(transmittance[0], transmittance[1], transmittance[2]);
  const strength = Math.min(1, luminance(transmittance) / GLARE.fullTransmittance) ** GLARE.dimPower;
  if (sunAltDeg < HIGH_ALT) lowDisc(sunAltDeg, low);
  const high = smoothstep(lowest, HIGH_ALT, sunAltDeg);
  for (let c = 0; c < 3; c++) {
    const hue = max > 0 ? transmittance[c] / max : 0;
    const white = hue * HIGH_PEAK;
    disc[c] = max > 0 ? (high < 1 ? low[c] + high * (white - low[c]) : white) : 0;
    glare[c] = hue * strength;
    halo.hue[c] = hue;
  }
  // Both are over before the twilight the sky model was calibrated for, and before noon.
  const risen = max > 0 ? smoothstep(-1.5, 0.5, sunAltDeg) : 0;
  halo.glow = risen * (1 - high);
  halo.dim = risen * (1 - smoothstep(5, 10, sunAltDeg));
}

// Glare added to the sky `a` degrees outside the limb. Only a strong glare is white-hot.
export function glareRadiance(a, glare, out3) {
  const peak = Math.max(glare[0], glare[1], glare[2]);
  const white = GLARE.limbWhiten * smoothstep(0.4, 0.9, peak);
  const core = GLARE.core * Math.exp(-a / GLARE.coreWidth);
  const wide = GLARE.inner * Math.exp(-a / GLARE.innerWidth) + GLARE.outer * Math.exp(-a / GLARE.outerWidth);
  for (let c = 0; c < 3; c++) out3[c] = core * (glare[c] + white * (peak - glare[c])) + wide * glare[c];
  return out3;
}

// The sky `a` degrees outside the limb with the Sun's own light added, all in scene units.
export function sunSky(sky, a, disc, glare, halo, out3) {
  glareRadiance(a, glare, out3);
  const dim = 1 - GLOW.dim * halo.dim * Math.exp(-a / GLOW.dimWidth);
  const w = halo.glow * (GLOW.near * Math.exp(-a / GLOW.nearWidth) + GLOW.far * Math.exp(-a / GLOW.farWidth));
  const warm = Math.exp(-a / GLOW.warmWidth);
  for (let c = 0; c < 3; c++) {
    const lit = sky[c] * dim + out3[c];
    const orange = halo.hue[c] * GLOW.orangePeak;
    out3[c] = lit + w * (orange + warm * (disc[c] - orange) - lit);
  }
  return out3;
}

// GLSL twin of glareRadiance() and sunSky().
export const SUN_GLSL = /* glsl */ `
  vec3 glareRadiance(float a, vec3 glare) {
    float peak = max(glare.r, max(glare.g, glare.b));
    vec3 limb = mix(glare, vec3(peak), ${f(GLARE.limbWhiten)} * smoothstep(0.4, 0.9, peak));
    return ${f(GLARE.core)} * exp(-a / ${f(GLARE.coreWidth)}) * limb
      + (${f(GLARE.inner)} * exp(-a / ${f(GLARE.innerWidth)}) + ${f(GLARE.outer)} * exp(-a / ${f(GLARE.outerWidth)})) * glare;
  }
  vec3 sunSky(vec3 sky, float a, vec3 disc, vec3 glare, vec3 hue, vec2 weight) { // glow, dim
    vec3 lit = sky * (1.0 - ${f(GLOW.dim)} * weight.y * exp(-a / ${f(GLOW.dimWidth)})) + glareRadiance(a, glare);
    float w = weight.x * (${f(GLOW.near)} * exp(-a / ${f(GLOW.nearWidth)}) + ${f(GLOW.far)} * exp(-a / ${f(GLOW.farWidth)}));
    vec3 orange = hue * ${f(GLOW.orangePeak)};
    return mix(lit, mix(orange, disc, exp(-a / ${f(GLOW.warmWidth)})), w);
  }
`;
