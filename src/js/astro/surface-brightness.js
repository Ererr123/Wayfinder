// How bright an extended object looks against the sky. Brightness B is in nanolamberts, surface
// brightness in V magnitudes per square arcsecond, both as in moonlight.js. Pure.
import { nightBrightness } from './moonlight.js';
import { twilightLimitOffset } from './night-sky.js';

// B averaged over the catalog ellipse (full axes, arcmin).
export function meanBrightnessNl(vMag, majArcmin, minArcmin) {
  const s = vMag + 2.5 * Math.log10((Math.PI / 4) * majArcmin * minArcmin * 3600);
  // Equation 1 of Krisciunas and Schaefer, inverting skyMagnitude.
  return 34.08 * Math.exp(20.7233 - 0.92104 * s);
}

// Display constants, the curve used for moonlight (moonlight.js).
const SCENE_DARK = 0.0105;
const DARK_NL = 54;
const SCENE_POWER = 0.51;
const GLOW_GAIN = 3;

const scene = (nl) => SCENE_DARK * (nl / DARK_NL) ** SCENE_POWER;

// Scene luminance to add where the object's brightness is objectNl. The fovLimit factor is a
// concession: a telescope makes a nebula larger, never brighter per unit area.
export function glowLuminance(objectNl, skyNl, fovLimit) {
  if (!(objectNl > 0)) return 0;
  return GLOW_GAIN * 10 ** (0.2 * (fovLimit - 6.5)) * (scene(skyNl + objectNl) - scene(skyNl));
}

export const skyNanolamberts = (nightLuminance, moonNl = 0) => nightBrightness(nightLuminance) + moonNl;

// Profile shapes over the elliptical radius rho, 1 at the catalog edge. edgeStart is where the
// fade to zero begins. The renderer builds its GLSL from these.
export const PROFILES = Object.freeze({
  spiral: Object.freeze({ kind: 'exponential', k: 3.2, edgeStart: 0.85 }),
  elliptical: Object.freeze({ kind: 'power', core: 0.12, power: 1, edgeStart: 0.85 }),
  lenticular: Object.freeze({ kind: 'power', core: 0.12, power: 1, edgeStart: 0.85 }),
  globular: Object.freeze({ kind: 'power', core: 0.2, power: 1.5, edgeStart: 0.85 }),
  open: Object.freeze({ kind: 'gaussian', k: 2, edgeStart: 0.85 }),
  nebula: Object.freeze({ kind: 'gaussian', k: 2, edgeStart: 0.85 }),
  reflection: Object.freeze({ kind: 'gaussian', k: 2, edgeStart: 0.85 }),
  planetary: Object.freeze({ kind: 'flat', edgeStart: 0.8 }),
  remnant: Object.freeze({ kind: 'flat', edgeStart: 0.8 }),
});

function shape(p, rho) {
  if (p.kind === 'exponential') return Math.exp(-p.k * rho);
  if (p.kind === 'gaussian') return Math.exp(-p.k * rho * rho);
  if (p.kind === 'power') return (1 + (rho / p.core) ** 2) ** -p.power;
  return 1;
}

// Unscaled profile with its soft edge.
export function profileShape(type, rho) {
  const p = PROFILES[type];
  if (!p || rho >= 1) return 0;
  const t = Math.max(0, (rho - p.edgeStart) / (1 - p.edgeStart));
  return shape(p, rho) * (1 - t * t * (3 - 2 * t));
}

// Makes the mean over the ellipse 1, so that the flux is right whatever the shape.
const SCALES = new Map(Object.keys(PROFILES).map((type) => {
  const n = 2000;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const rho = (i + 0.5) / n;
    sum += (2 * rho * profileShape(type, rho)) / n;
  }
  return [type, 1 / sum];
}));

export const profileScale = (type) => SCALES.get(type) ?? 0;

// Zenith V of twilight at Paranal for the Sun 5 to 15 degrees down, with z its zenith distance:
// 11.84 + 1.518 (z - 95) - 0.057 (z - 95)^2 mag per square arcsecond. Patat, Ugolnikov and
// Postylyakov 2006, A&A 455, 385, Table 1, https://arxiv.org/abs/astro-ph/0604128
// The dark sky there is V 21.6 (Patat 2003, A&A 400, 1183); what exceeds it is the twilight.
const PARANAL_DARK_V = 21.6;
const nanolamberts = (v) => 34.08 * Math.exp(20.7233 - 0.92104 * v);

export function twilightNanolamberts(sunAltDeg) {
  // Beyond 16 degrees down the fit reaches the dark sky; above 5 it is held at its first value.
  if (!(sunAltDeg > -16)) return 0;
  const x = Math.max(0, Math.min(11, -sunAltDeg - 5));
  return Math.max(0, nanolamberts(11.84 + 1.518 * x - 0.057 * x * x) - nanolamberts(PARANAL_DARK_V));
}

// Aperture gains over a 7 mm pupil.
const gain = (apertureMm) => 5 * Math.log10(apertureMm / 7);
export const BINOCULARS = gain(50);
const SMALL_TELESCOPE = gain(200);

// A cluster's light without the stars seen singly by eye: its magnitude may be mostly one of them.
export const glowMagnitude = (obj) => obj.rest?.[0] ?? obj.vEst;

// The brightest part against the mean over the ellipse.
const peakOf = (type) => (PROFILES[type] ? profileScale(type) * profileShape(type, 0) : 1);

// An estimate of what it takes to see the object. env = { altDeg, extinction (mag), skyNl (night
// and Moon; twilight is added here), nelm, moonDrop (moonLoss), sunAltDeg }. Null when the object
// has no magnitude.
export function visibility(obj, env) {
  if (obj.vEst === null) return null;
  const light = glowMagnitude(obj);
  let contrast = 0;
  if (obj.maj !== null) {
    const peak = meanBrightnessNl(light, obj.maj, obj.min) * peakOf(obj.type);
    const ratio = peak / (env.skyNl + twilightNanolamberts(env.sunAltDeg));
    contrast = Math.max(0, 5 * Math.log10(0.1 / ratio));
  }
  const effMag = light + env.extinction + contrast;
  // One magnitude is lost for being extended.
  const limit = env.nelm - env.moonDrop + twilightLimitOffset(env.sunAltDeg) - 1;
  let verdict = 'Not visible now';
  if (env.altDeg < 0) verdict = 'Below the horizon';
  else if (effMag <= limit) verdict = 'Naked eye';
  else if (effMag <= limit + BINOCULARS) verdict = 'Binoculars';
  else if (effMag <= limit + SMALL_TELESCOPE) verdict = 'Small telescope';
  return { effMag, limit, verdict };
}
