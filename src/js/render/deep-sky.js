// Deep-sky objects (Messier/Caldwell/NGC) plus comet coma slots:
//   - 1 InstancedBufferGeometry draw call for smooth surface-brightness glows (LAYERS.DEEP_SKY)
//   - 1 Points draw call reusing the M3 star shader compiled STEADY for compact objects
//   - 1 InstancedBufferGeometry draw call for chart outlines (off by default)
import * as THREE from 'three';
import { DEG, raDecToVec } from '../astro/frames.js';
import { twilightLimitOffset } from '../astro/night-sky.js';
import {
  PROFILES,
  glowLuminance,
  glowMagnitude,
  meanBrightnessNl,
  profileScale,
  profileShape,
  twilightNanolamberts,
} from '../astro/surface-brightness.js';
import { EXTINCTION_GLSL, f } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';
import { createStarShaderMaterial } from './stars.js';

const RAD_TO_DEG = 180 / Math.PI;
const ARCMIN_TO_RAD = DEG / 60;
const QUAD_MARGIN = 1.05; // encloses catalog ellipse with room for soft edge
const OUTLINE_MIN_PX = 6; // CSS px minimum semi-axis so compact targets stay clickable
const OUTLINE_AUTO_DIAM_PX = 12; // always outline objects larger than this diameter
const OUTLINE_PAD_PX = 3; // margin past outline stroke for AA
const OUTLINE_LUM = 0.045; // neutral linear luminance, matching constellation lines
const SMALL_TELESCOPE_GAIN = 5 * Math.log10(200 / 7); // ~7.28 mag over a 7 mm pupil

// Derive display curve constants directly from surface-brightness.js so they live in one place.
const CURVE_GAIN_AT_65 = glowLuminance(1, 0, 6.5);
const CURVE_POWER = Math.log2(glowLuminance(2, 0, 6.5) / CURVE_GAIN_AT_65);

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Normalise RGB tints to exact unit luminance so magnitude carries all flux.
function normLum(rgb) {
  const l = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return [rgb[0] / l, rgb[1] / l, rgb[2] / l];
}

const TINT_WARM = normLum([1.05, 1.00, 0.92]); // elliptical, lenticular, globular
const TINT_COOL = normLum([0.98, 1.00, 1.05]); // spiral, reflection, open
const TINT_EMISSION = normLum([0.97, 1.01, 1.00]); // nebula, planetary, remnant, coma

function tintFor(type) {
  if (type === 'elliptical' || type === 'lenticular' || type === 'globular') return TINT_WARM;
  if (type === 'spiral' || type === 'reflection' || type === 'open') return TINT_COOL;
  return TINT_EMISSION;
}

// Map catalog types onto the distinct GLSL profile IDs.
const PROFILE_ID_BY_TYPE = Object.freeze({
  spiral: 0,
  elliptical: 1,
  lenticular: 1,
  globular: 2,
  open: 3,
  nebula: 3,
  reflection: 3,
  planetary: 4,
  remnant: 4,
});
const COMA_PROFILE_ID = 5;

const PROFILE_REPS = [
  { id: 0, type: 'spiral' },
  { id: 1, type: 'elliptical' },
  { id: 2, type: 'globular' },
  { id: 3, type: 'nebula' },
  { id: 4, type: 'planetary' },
];

// 1/rho comet coma profile with core floor to avoid the origin singularity; scaled to mean 1.
const COMA_CORE = 0.05;
const COMA_EDGE = 0.85;
function comaProfileShape(rho) {
  if (rho >= 1) return 0;
  const t = Math.max(0, (rho - COMA_EDGE) / (1 - COMA_EDGE));
  return (1 / Math.max(rho, COMA_CORE)) * (1 - t * t * (3 - 2 * t));
}
const COMA_SCALE = (() => {
  const n = 2000;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const rho = (i + 0.5) / n;
    sum += (2 * rho * comaProfileShape(rho)) / n;
  }
  return 1 / sum;
})();

function buildProfileExpr(type) {
  const p = PROFILES[type];
  const scale = profileScale(type);
  const edge = `(1.0 - smoothstep(${f(p.edgeStart)}, 1.0, rho))`;
  if (p.kind === 'exponential') return `${f(scale)} * exp(-${f(p.k)} * rho) * ${edge}`;
  if (p.kind === 'gaussian') return `${f(scale)} * exp(-${f(p.k)} * rho * rho) * ${edge}`;
  if (p.kind === 'power') {
    return `${f(scale)} * pow(1.0 + (rho / ${f(p.core)}) * (rho / ${f(p.core)}), -${f(p.power)}) * ${edge}`;
  }
  return `${f(scale)} * ${edge}`;
}

const PROFILE_GLSL = /* glsl */ `
  float dsoProfile(float id, float rho) {
    if (rho >= 1.0) return 0.0;
    ${PROFILE_REPS.map(({ id, type }) => `if (id < ${f(id + 0.5)}) return ${buildProfileExpr(type)};`).join('\n    ')}
    return ${f(COMA_SCALE)} * (1.0 / max(rho, ${f(COMA_CORE)})) * (1.0 - smoothstep(${f(COMA_EDGE)}, 1.0, rho));
  }
`;

// Chart outline symbol IDs: 0 = plain ellipse, 1 = dashed circle, 2 = circle with cross.
function symbolFor(type) {
  if (type === 'open') return 1;
  if (type === 'globular') return 2;
  return 0;
}

// Compute semi-axes (rad) and PA (rad). Unequal axes without a PA draw an equal-area circle.
function resolvedAxes(obj) {
  if (obj.maj === null || !(obj.maj > 0)) return { semiMajRad: 0, semiMinRad: 0, paRad: 0, hasSize: false };
  const minArcmin = obj.min !== null && obj.min > 0 ? obj.min : obj.maj;
  if (obj.pa === null && obj.maj !== minArcmin) {
    const eqSemi = 0.5 * Math.sqrt(obj.maj * minArcmin) * ARCMIN_TO_RAD;
    return { semiMajRad: eqSemi, semiMinRad: eqSemi, paRad: 0, hasSize: true };
  }
  return {
    semiMajRad: 0.5 * obj.maj * ARCMIN_TO_RAD,
    semiMinRad: 0.5 * minArcmin * ARCMIN_TO_RAD,
    paRad: (obj.pa ?? 0) * DEG,
    hasSize: true,
  };
}

// Exact tangent basis at EQJ unit vector p with pole guard: east = normalize(z x p), north = p x east.
function tangentAxes(p, paRad, uOut, vOut) {
  let ex = -p[1];
  let ey = p[0];
  let len = Math.hypot(ex, ey);
  if (len < 1e-6) {
    ex = 1;
    ey = 0;
    len = 1;
  }
  ex /= len;
  ey /= len;
  // north = p x east where east = (ex, ey, 0)
  const nx = -p[2] * ey;
  const ny = p[2] * ex;
  const nz = p[0] * ey - p[1] * ex;
  const cp = Math.cos(paRad);
  const sp = Math.sin(paRad);
  // Long axis measured north through east; v = sin*N - cos*E keeps u x v = +p for BackSide.
  uOut[0] = cp * nx + sp * ex;
  uOut[1] = cp * ny + sp * ey;
  uOut[2] = cp * nz;
  vOut[0] = sp * nx - cp * ex;
  vOut[1] = sp * ny - cp * ey;
  vOut[2] = sp * nz;
}

const quadPositions = new Float32Array([
  -1, -1, 0,  1, -1, 0,  1,  1, 0,
  -1, -1, 0,  1,  1, 0, -1,  1, 0,
]);

const glowVertexShader = /* glsl */ `
  attribute vec3 aPos;
  attribute vec2 aAxes;    // (semiMajRad, semiMinRad)
  attribute float aPa;     // radians, north through east
  attribute vec2 aNl;      // (meanNl at fovLimit 6.5, meanNl at fovLimit 8.5)
  attribute vec3 aColor;
  attribute float aProfile;

  uniform float uPxPerRad;
  uniform float uFovLimit;
  uniform float uTwilight;

  varying vec2 vLocal;
  varying vec3 vEqj;
  varying vec3 vWorld;
  varying vec3 vColor;
  varying float vMeanNl;
  varying float vProfile;
  varying float vWeight;
  varying float vDetail;
  varying float vSeed;

  void main() {
    if (uTwilight <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float tLimit = clamp((uFovLimit - 6.5) * 0.5, 0.0, 1.0);
    float meanNl = mix(aNl.x, aNl.y, tLimit);
    if (meanNl <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    float tanA = tan(aAxes.x);
    float tanB = tan(aAxes.y);
    float rGeoPx = sqrt(tanA * tanB) * uPxPerRad;
    float majorPx = 2.0 * tanA * uPxPerRad;
    // Comas stay visible regardless of pixel radius; catalog objects cross-fade to points.
    float weight = aProfile > ${f(COMA_PROFILE_ID - 0.5)} ? 1.0 : smoothstep(1.5, 4.0, rGeoPx);
    if (weight <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    // Tangent basis with pole guard; u x v = +aPos so BackSide faces the origin camera.
    vec3 east = vec3(-aPos.y, aPos.x, 0.0);
    float elen = length(east);
    east = elen < 1e-6 ? vec3(1.0, 0.0, 0.0) : east / elen;
    vec3 north = cross(aPos, east);
    float cp = cos(aPa);
    float sp = sin(aPa);
    vec3 uAxis = cp * north + sp * east;
    vec3 vAxis = sp * north - cp * east;

    vec2 local = position.xy * ${f(QUAD_MARGIN)};
    vec3 eqj = aPos + local.x * uAxis * tanA + local.y * vAxis * tanB;

    vec3 spHash = fract(aPos * 0.1031);
    spHash += dot(spHash, spHash.yzx + 33.33);

    vLocal = local;
    vEqj = eqj;
    vWorld = mat3(modelMatrix) * eqj;
    vColor = aColor;
    vMeanNl = meanNl;
    vProfile = aProfile;
    vWeight = weight;
    vDetail = aProfile < ${f(COMA_PROFILE_ID - 0.5)} ? smoothstep(14.0, 75.0, majorPx) : 0.0;
    vSeed = fract((spHash.x + spHash.y) * spHash.z);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(eqj, 1.0);
  }
`;

const glowFragmentShader = /* glsl */ `
  uniform float uSkyNl;
  uniform float uSkyPow;
  uniform float uGlowGain;
  uniform float uTwilight;
  uniform float uExtinction;
  uniform vec3 uMoonDir;
  uniform float uMoonChord;

  varying vec2 vLocal;
  varying vec3 vEqj;
  varying vec3 vWorld;
  varying vec3 vColor;
  varying float vMeanNl;
  varying float vProfile;
  varying float vWeight;
  varying float vDetail;
  varying float vSeed;

  ${EXTINCTION_GLSL}
  ${PROFILE_GLSL}

  // Pure object-local deterministic noise & fBM (zero screen-space grain, zero textures).
  float dsoHash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float dsoNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 fl = fract(p);
    vec2 u = fl * fl * (3.0 - 2.0 * fl);
    float a = dsoHash21(i);
    float b = dsoHash21(i + vec2(1.0, 0.0));
    float c = dsoHash21(i + vec2(0.0, 1.0));
    float d = dsoHash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float dsoFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * dsoNoise(p);
      p = rot * p * 2.03 + vec2(17.1, 9.7);
      a *= 0.5;
    }
    return v;
  }

  // Subtle deterministic star-pinpoint layer in local object coordinates for globular clusters.
  float dsoStarLayer(vec2 q, float freq, float qPx, float rho, float seedOff) {
    vec2 g = q * freq + vec2(seedOff, seedOff * 1.37);
    vec2 cell = floor(g);
    vec2 fc = fract(g);
    float h = dsoHash21(cell + seedOff * 0.71);
    // Higher star probability near core, sparse pinpoints in outer halo.
    float density = mix(0.92, 0.18, smoothstep(0.10, 0.90, rho));
    if (h > density) return 0.0;
    vec2 center = vec2(
      0.24 + 0.52 * dsoHash21(cell + vec2(13.7, 5.1) + seedOff),
      0.24 + 0.52 * dsoHash21(cell + vec2(3.3, 19.9) + seedOff)
    );
    float d = length(fc - center);
    float rCore = 0.08 + 0.08 * fract(h * 17.3);
    float soft = clamp(qPx * freq * 0.9, 0.07, 0.36);
    float amp = 0.42 + 0.58 * fract(h * 31.7);
    return amp * (1.0 - smoothstep(rCore, rCore + soft, d));
  }

  void main() {
    // Keep fwidth outside all branches and discards.
    float qPx = max(length(fwidth(vLocal)), 0.0015);
    float rho = length(vLocal);
    if (rho >= 1.0) discard;
    // Chord comparison avoids float32 dot-product collapse at quarter-degree radii.
    if (uMoonChord > 0.0 && length(normalize(vEqj) - uMoonDir) < uMoonChord) discard;

    float prof = dsoProfile(vProfile, rho);
    if (prof <= 0.0) discard;

    vec3 tint = vColor;
    if (vDetail > 0.001) {
      vec2 q = vLocal;
      float ang = rho > 1e-6 ? atan(q.y, q.x) : 0.0;
      float morph = 1.0;
      vec3 morphTint = vec3(1.0);

      if (vProfile < 0.5) {
        // Spiral (0): two tilted logarithmic spiral arms + dust lanes + warm core / cool arms.
        float spin = fract(vSeed * 7.13) > 0.5 ? 1.0 : -1.0;
        float logR = log(max(rho, 0.045));
        float wind = 3.1 + 0.6 * fract(vSeed * 3.7);
        float armWarp = (dsoFbm(q * 3.6 + vSeed * 11.3) - 0.5) * 0.55;
        float spiralPhase = 2.0 * ang - spin * wind * logR + armWarp;
        float arm = cos(spiralPhase);
        float clump = (dsoFbm(q * 7.8 + vSeed * 23.1) - 0.5) * 0.30;
        // Inter-arm dust lane offset slightly inside the luminous arm crest, zero-mean adjusted.
        float dustPhase = spiralPhase + spin * 0.65;
        float dustBase = max(0.0, -cos(dustPhase));
        float dustLane = dustBase > 1e-5 ? pow(dustBase, 2.5) : 0.0;
        float dustTex = 0.65 + 0.35 * dsoFbm(q * 11.0 + vSeed * 5.9);
        float armMask = smoothstep(0.08, 0.30, rho) * (1.0 - 0.30 * smoothstep(0.75, 1.0, rho));
        float bulge = 0.20 * exp(-(rho * rho) / 0.025);
        morph = 1.0 + bulge + armMask * (0.28 * arm + 0.22 * clump - 0.26 * (dustLane - 0.22) * dustTex);

        float coreW = exp(-(rho * rho) / 0.045);
        float armCool = smoothstep(0.16, 0.58, rho) * max(0.0, arm);
        vec3 warmCore = vec3(1.06, 1.00, 0.90);
        vec3 coolArm = vec3(0.93, 0.99, 1.10);
        morphTint = mix(vec3(1.0), warmCore, 0.80 * coreW);
        morphTint = mix(morphTint, coolArm, 0.72 * armCool);
      } else if (vProfile >= 1.5 && vProfile < 2.5) {
        // Globular (2): crisp radial-seeded resolved star pinpoints fading outward from core.
        mat2 rotA = mat2(0.84, -0.54, 0.54, 0.84);
        mat2 rotB = mat2(0.46, 0.89, -0.89, 0.46);
        float stars = 0.58 * dsoStarLayer(rotA * q, 7.5, qPx, rho, vSeed * 19.3 + 2.1)
          + 0.42 * dsoStarLayer(rotB * q, 11.5, qPx, rho, vSeed * 29.7 + 11.4);
        float polarRing = floor(rho * 9.0 + 0.5) / 9.0;
        float polarAng = floor((ang / 6.2831853 + 0.5) * 18.0);
        float speck = dsoHash21(vec2(polarRing * 17.3 + vSeed * 7.0, polarAng + vSeed * 13.0));
        float radialPin = smoothstep(0.76, 0.98, speck) * (1.0 - smoothstep(0.35, 0.95, rho));
        float unresolved = mix(0.86, 0.94, smoothstep(0.45, 0.95, rho));
        float fadeOut = 1.0 - smoothstep(0.72, 1.0, rho);
        morph = unresolved + fadeOut * (0.62 * stars + 0.24 * radialPin);
        morphTint = mix(vec3(1.0), vec3(1.04, 1.00, 0.94), 0.35 * exp(-(rho * rho) / 0.08));
      } else if (vProfile >= 2.5 && vProfile < 3.5) {
        // Nebula / Open (3): soft deterministic multi-octave filamentary clouds in local q.
        vec2 qn = q * 3.1 + vec2(vSeed * 13.7, vSeed * 5.3);
        vec2 warp = vec2(dsoFbm(qn + vec2(1.7, 9.2)), dsoFbm(qn + vec2(8.3, 2.8))) - 0.5;
        float cloud = dsoFbm(qn + warp * 1.15);
        float ridge = 1.0 - abs(2.0 * dsoFbm(qn * 1.75 + warp * 0.9 + vec2(4.1, 6.7)) - 1.0);
        ridge = ridge * ridge;
        morph = 1.0 + 0.72 * (cloud - 0.48) + 0.44 * (ridge - 0.42);
        morphTint = mix(vec3(0.95, 1.00, 1.05), vec3(1.04, 0.99, 0.96), smoothstep(0.32, 0.72, cloud));
      } else if (vProfile >= 3.5 && vProfile < 4.5) {
        // Planetary / Remnant (4): delicate glowing shell ring, dimmer cavity, faint white dwarf.
        float shellNoise = 0.88 + 0.24 * dsoFbm(vec2(cos(ang), sin(ang)) * 1.8 + vSeed * 9.7);
        float ds = (rho - 0.68) / 0.16;
        float shell = exp(-ds * ds) * shellNoise;
        float cavity = 1.0 - smoothstep(0.42, 0.70, rho);
        float dwarf = exp(-(rho * rho) / 0.0014);
        morph = 0.74 + 0.52 * shell - 0.18 * cavity + 0.56 * dwarf;
        vec3 dwarfTint = vec3(0.90, 0.97, 1.16);
        morphTint = mix(vec3(1.0), dwarfTint, (1.0 - smoothstep(0.0, 0.08, rho)) * 0.75);
      }

      morph = clamp(morph, 0.55, 1.55);
      prof *= mix(1.0, morph, vDetail);
      tint *= mix(vec3(1.0), morphTint, vDetail);
    }

    float b = vMeanNl * prof;
    float lum = uGlowGain * (pow(uSkyNl + b, ${f(CURVE_POWER)}) - uSkyPow);
    if (lum <= 0.0) discard;

    vec3 w = normalize(vWorld);
    float altDeg = degrees(asin(clamp(w.y, -1.0, 1.0)));
    float x = mix(1.0, airmass(altDeg), uExtinction);
    vec3 ext = pow(vec3(10.0), -0.4 * K_RGB * (x - 1.0));

    gl_FragColor = vec4(tint * (lum * uTwilight * vWeight) * ext, 1.0);
  }
`;

const outlineVertexShader = /* glsl */ `
  attribute vec3 aPos;
  attribute vec2 aAxes;   // (semiMajRad, semiMinRad)
  attribute float aPa;    // radians, north through east
  attribute vec4 aMeta;   // (symbolId, lightMag, peakNl, isSelected)

  uniform float uPxPerRad;
  uniform float uSkyNlTotal;
  uniform float uOutlineLimit; // visLimit + small-telescope gain
  uniform float uExtinction;

  varying vec2 vPx;
  varying vec2 vSemi;
  varying float vSymbol;

  ${EXTINCTION_GLSL}

  void main() {
    float symbol = aMeta.x;
    float lightMag = aMeta.y;
    float peakNl = aMeta.z;
    float selected = aMeta.w;

    float tanA = tan(aAxes.x);
    float tanB = tan(aAxes.y);
    float majorPx = 2.0 * tanA * uPxPerRad;

    // Drawn for selected objects, objects without magnitude, objects > 12 px, or effMag <= limit + 7.3.
    bool draw = selected > 0.5 || lightMag > 500.0 || majorPx > ${f(OUTLINE_AUTO_DIAM_PX)};
    if (!draw) {
      vec3 world = mat3(modelMatrix) * aPos;
      float altDeg = degrees(asin(clamp(world.y, -1.0, 1.0)));
      float x = mix(1.0, airmass(altDeg), uExtinction);
      float ext = K_RGB.g * (x - 1.0);
      float contrast = peakNl > 0.0
        ? max(0.0, 5.0 * log(max(1e-12, 0.1 * uSkyNlTotal / peakNl)) / log(10.0))
        : 0.0;
      draw = (lightMag + ext + contrast) <= uOutlineLimit;
    }
    if (!draw) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float minTan = ${f(OUTLINE_MIN_PX)} / uPxPerRad;
    float drawnTanA = max(tanA, minTan);
    float drawnTanB = symbol > 0.5 ? drawnTanA : max(tanB, minTan);
    float padTan = ${f(OUTLINE_PAD_PX)} / uPxPerRad;

    // Tangent basis with pole guard; u x v = +aPos so BackSide faces the origin camera.
    vec3 east = vec3(-aPos.y, aPos.x, 0.0);
    float elen = length(east);
    east = elen < 1e-6 ? vec3(1.0, 0.0, 0.0) : east / elen;
    vec3 north = cross(aPos, east);
    float cp = cos(aPa);
    float sp = sin(aPa);
    vec3 uAxis = cp * north + sp * east;
    vec3 vAxis = sp * north - cp * east;

    vec2 halfTan = vec2(drawnTanA + padTan, drawnTanB + padTan);
    vec2 localTan = position.xy * halfTan;
    vec3 eqj = aPos + localTan.x * uAxis + localTan.y * vAxis;

    vPx = localTan * uPxPerRad;
    vSemi = vec2(drawnTanA, drawnTanB) * uPxPerRad;
    vSymbol = symbol;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(eqj, 1.0);
  }
`;

const outlineFragmentShader = /* glsl */ `
  uniform float uPixelRatio;

  varying vec2 vPx;
  varying vec2 vSemi;
  varying float vSymbol;

  void main() {
    // First-order Euclidean distance in CSS px to the ellipse (x/a)^2 + (y/b)^2 = 1.
    vec2 q = vPx / vSemi;
    vec2 grad = 2.0 * vPx / (vSemi * vSemi);
    float distPx = abs(dot(q, q) - 1.0) / max(length(grad), 1e-6);

    float halfStroke = 0.5;
    float aa = 0.5 / max(uPixelRatio, 0.5);
    float alpha = 1.0 - smoothstep(halfStroke - aa, halfStroke + aa, distPx);

    if (vSymbol > 0.5 && vSymbol < 1.5) {
      // Open cluster: dashed circle.
      float dashes = clamp(floor(6.2831853 * vSemi.x / 10.0), 8.0, 24.0);
      float ang = atan(vPx.y, vPx.x);
      float phase = fract((ang / 6.2831853 + 0.5) * dashes);
      float dashMask = smoothstep(0.0, 0.08, phase) * (1.0 - smoothstep(0.55, 0.63, phase));
      alpha *= dashMask;
    } else if (vSymbol >= 1.5) {
      // Globular cluster: circle with internal cross.
      float crossDist = min(abs(vPx.x), abs(vPx.y));
      float inside = 1.0 - smoothstep(vSemi.x - aa, vSemi.x + aa, length(vPx));
      float crossAlpha = (1.0 - smoothstep(halfStroke - aa, halfStroke + aa, crossDist)) * inside;
      alpha = max(alpha, crossAlpha);
    }

    if (alpha <= 0.0) discard;
    gl_FragColor = vec4(vec3(${f(OUTLINE_LUM)} * alpha), 1.0);
  }
`;

export function createDeepSky(objects, { maxComas = 12, maxPointSize = 64 } = {}) {
  const list = Array.isArray(objects) ? objects : [];

  // Precompute geometry records once; only uniforms (and compact aFade / coma / selection) change.
  const entries = [];
  const entryById = new Map();
  const glowEntries = [];
  const pointEntries = [];
  const outlineIndexById = new Map();

  for (let i = 0; i < list.length; i++) {
    const obj = list[i];
    const pos = [0, 0, 0];
    raDecToVec(obj.ra, obj.dec, pos);
    const axes = resolvedAxes(obj);
    const profileId = PROFILE_ID_BY_TYPE[obj.type];
    const hasProfile = profileId !== undefined;
    const drawGlow = obj.glow !== 'none' && axes.hasSize && hasProfile && obj.vEst !== null;

    let nl65 = 0;
    let nl85 = 0;
    if (drawGlow) {
      if (obj.rest !== null) {
        nl65 = obj.rest[0] !== null ? meanBrightnessNl(obj.rest[0], obj.maj, obj.min ?? obj.maj) : 0;
        nl85 = obj.rest[1] !== null ? meanBrightnessNl(obj.rest[1], obj.maj, obj.min ?? obj.maj) : 0;
      } else {
        const nl = meanBrightnessNl(obj.vEst, obj.maj, obj.min ?? obj.maj);
        nl65 = nl;
        nl85 = nl;
      }
    }

    // Compact points use rest[0] for clusters so resolved clusters aren't double-drawn.
    const ptMag = obj.rest !== null ? obj.rest[0] : obj.vEst;
    const drawPoint = obj.glow !== 'none' && axes.hasSize && ptMag !== null;

    const lightMag = obj.vEst !== null ? glowMagnitude(obj) : 999;
    let peakNl = 0;
    if (obj.vEst !== null && axes.hasSize) {
      const peakFactor = hasProfile ? profileScale(obj.type) * profileShape(obj.type, 0) : 1;
      peakNl = meanBrightnessNl(lightMag, obj.maj, obj.min ?? obj.maj) * peakFactor;
    }

    const entry = {
      id: obj.id,
      pos,
      semiMajRad: axes.semiMajRad,
      semiMinRad: axes.semiMinRad,
      paRad: axes.paRad,
      hasSize: axes.hasSize,
      hasPa: obj.pa !== null && obj.maj !== null && obj.min !== null && obj.maj !== obj.min,
      tint: tintFor(obj.type),
      profileId: hasProfile ? profileId : -1,
      symbol: symbolFor(obj.type),
      drawGlow,
      nl65,
      nl85,
      drawPoint,
      ptMag,
      lightMag,
      peakNl,
      tanGeo: axes.hasSize ? Math.sqrt(Math.tan(axes.semiMajRad) * Math.tan(axes.semiMinRad)) : 0,
    };

    outlineIndexById.set(obj.id, entries.length);
    entries.push(entry);
    entryById.set(obj.id, entry);
    if (drawGlow && (nl65 > 0 || nl85 > 0)) glowEntries.push(entry);
    if (drawPoint) pointEntries.push(entry);
  }

  // ── 1. Glows (instanced tangent-plane quads + trailing coma slots) ─────────
  const comaSlotCount = Math.max(0, maxComas | 0);
  const comaOffset = glowEntries.length;
  const glowTotal = comaOffset + comaSlotCount;

  const glowPos = new Float32Array(Math.max(1, glowTotal) * 3);
  const glowAxes = new Float32Array(Math.max(1, glowTotal) * 2);
  const glowPa = new Float32Array(Math.max(1, glowTotal));
  const glowNl = new Float32Array(Math.max(1, glowTotal) * 2);
  const glowColor = new Float32Array(Math.max(1, glowTotal) * 3);
  const glowProfile = new Float32Array(Math.max(1, glowTotal));

  for (let i = 0; i < glowEntries.length; i++) {
    const e = glowEntries[i];
    glowPos[i * 3] = e.pos[0];
    glowPos[i * 3 + 1] = e.pos[1];
    glowPos[i * 3 + 2] = e.pos[2];
    glowAxes[i * 2] = e.semiMajRad;
    glowAxes[i * 2 + 1] = e.semiMinRad;
    glowPa[i] = e.paRad;
    glowNl[i * 2] = e.nl65;
    glowNl[i * 2 + 1] = e.nl85;
    glowColor[i * 3] = e.tint[0];
    glowColor[i * 3 + 1] = e.tint[1];
    glowColor[i * 3 + 2] = e.tint[2];
    glowProfile[i] = e.profileId;
  }

  const glowPosAttr = new THREE.InstancedBufferAttribute(glowPos, 3);
  const glowAxesAttr = new THREE.InstancedBufferAttribute(glowAxes, 2);
  const glowPaAttr = new THREE.InstancedBufferAttribute(glowPa, 1);
  const glowNlAttr = new THREE.InstancedBufferAttribute(glowNl, 2);
  const glowColorAttr = new THREE.InstancedBufferAttribute(glowColor, 3);
  const glowProfileAttr = new THREE.InstancedBufferAttribute(glowProfile, 1);

  const glowGeom = new THREE.InstancedBufferGeometry();
  glowGeom.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3));
  glowGeom.setAttribute('aPos', glowPosAttr);
  glowGeom.setAttribute('aAxes', glowAxesAttr);
  glowGeom.setAttribute('aPa', glowPaAttr);
  glowGeom.setAttribute('aNl', glowNlAttr);
  glowGeom.setAttribute('aColor', glowColorAttr);
  glowGeom.setAttribute('aProfile', glowProfileAttr);
  glowGeom.instanceCount = glowTotal;

  const glowUniforms = {
    uPxPerRad: { value: 1 },
    uFovLimit: { value: 6.5 },
    uSkyNl: { value: 102 },
    uSkyPow: { value: 102 ** CURVE_POWER },
    uGlowGain: { value: CURVE_GAIN_AT_65 },
    uTwilight: { value: 1 },
    uExtinction: { value: 1 },
    uMoonDir: { value: new THREE.Vector3(1, 0, 0) },
    uMoonChord: { value: -1 },
  };
  const glowMat = new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: glowUniforms,
    vertexShader: glowVertexShader,
    fragmentShader: glowFragmentShader,
  });
  const glows = new THREE.Mesh(glowGeom, glowMat);
  glows.renderOrder = LAYERS.DEEP_SKY;
  glows.frustumCulled = false;

  // ── 2. Compact points (STEADY star shader) ─────────────────────────────────
  const ptCount = pointEntries.length;
  const ptPos = new Float32Array(Math.max(1, ptCount) * 3);
  const ptColor = new Float32Array(Math.max(1, ptCount) * 3);
  const ptMag = new Float32Array(Math.max(1, ptCount));
  const ptFade = new Float32Array(Math.max(1, ptCount));
  if (ptCount === 0) ptMag[0] = 99;

  for (let i = 0; i < ptCount; i++) {
    const e = pointEntries[i];
    ptPos[i * 3] = e.pos[0];
    ptPos[i * 3 + 1] = e.pos[1];
    ptPos[i * 3 + 2] = e.pos[2];
    ptColor[i * 3] = e.tint[0];
    ptColor[i * 3 + 1] = e.tint[1];
    ptColor[i * 3 + 2] = e.tint[2];
    ptMag[i] = e.ptMag;
    ptFade[i] = 0;
  }

  const ptFadeAttr = new THREE.BufferAttribute(ptFade, 1);
  const ptGeom = new THREE.BufferGeometry();
  ptGeom.setAttribute('position', new THREE.BufferAttribute(ptPos, 3));
  ptGeom.setAttribute('aColor', new THREE.BufferAttribute(ptColor, 3));
  ptGeom.setAttribute('aMag', new THREE.BufferAttribute(ptMag, 1));
  ptGeom.setAttribute('aFade', ptFadeAttr);

  const ptUniforms = {
    uLimit: { value: 6.5 },
    uFovLimit: { value: 6.5 },
    uPixelRatio: { value: 1 },
    uMaxPoint: { value: maxPointSize },
    uExtinction: { value: 1 },
    uTwinkle: { value: 0 },
    uTime: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(1, 0, 0) },
    uMoonChord: { value: -1 },
  };
  const ptMat = createStarShaderMaterial({ steady: true, uniforms: ptUniforms });
  const points = new THREE.Points(ptGeom, ptMat);
  points.renderOrder = LAYERS.DEEP_SKY;
  points.frustumCulled = false;

  // ── 3. Outlines (instanced chart symbols, off by default) ──────────────────
  const outCount = entries.length;
  const outPos = new Float32Array(Math.max(1, outCount) * 3);
  const outAxes = new Float32Array(Math.max(1, outCount) * 2);
  const outPa = new Float32Array(Math.max(1, outCount));
  const outMeta = new Float32Array(Math.max(1, outCount) * 4);

  for (let i = 0; i < outCount; i++) {
    const e = entries[i];
    outPos[i * 3] = e.pos[0];
    outPos[i * 3 + 1] = e.pos[1];
    outPos[i * 3 + 2] = e.pos[2];
    outAxes[i * 2] = e.semiMajRad;
    outAxes[i * 2 + 1] = e.semiMinRad;
    outPa[i] = e.paRad;
    outMeta[i * 4] = e.symbol;
    outMeta[i * 4 + 1] = e.lightMag;
    outMeta[i * 4 + 2] = e.peakNl;
    outMeta[i * 4 + 3] = 0;
  }

  const outMetaAttr = new THREE.InstancedBufferAttribute(outMeta, 4);
  const outGeom = new THREE.InstancedBufferGeometry();
  outGeom.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3));
  outGeom.setAttribute('aPos', new THREE.InstancedBufferAttribute(outPos, 3));
  outGeom.setAttribute('aAxes', new THREE.InstancedBufferAttribute(outAxes, 2));
  outGeom.setAttribute('aPa', new THREE.InstancedBufferAttribute(outPa, 1));
  outGeom.setAttribute('aMeta', outMetaAttr);
  outGeom.instanceCount = outCount;

  const outUniforms = {
    uPxPerRad: { value: 1 },
    uPixelRatio: { value: 1 },
    uSkyNlTotal: { value: 102 },
    uOutlineLimit: { value: 6.5 - 1 + SMALL_TELESCOPE_GAIN },
    uExtinction: { value: 1 },
  };
  const outMat = new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    uniforms: outUniforms,
    vertexShader: outlineVertexShader,
    fragmentShader: outlineFragmentShader,
  });
  const outlines = new THREE.Mesh(outGeom, outMat);
  outlines.renderOrder = LAYERS.DEEP_SKY + 1;
  outlines.frustumCulled = false;
  outlines.visible = false;

  // ── Cached state & scratch (zero per-frame allocations) ────────────────────
  let skyNl = 102;
  let twilight = 1;
  let air = true;
  let fovLimit = 6.5;
  let pxPerRad = 1;
  let viewHeight = 1;
  let hasExplicitLimit = false;
  let hasExplicitNelm = false;
  let visLimit = 5.5;
  let selectedIdx = -1;
  let activeComas = 0;

  const tmpU = [0, 0, 0];
  const tmpV = [0, 0, 0];

  function updateOutlineLimit() {
    outUniforms.uOutlineLimit.value = visLimit + SMALL_TELESCOPE_GAIN;
  }

  function refreshPointWeights() {
    for (let i = 0; i < ptCount; i++) {
      const rGeoPx = pointEntries[i].tanGeo * pxPerRad;
      ptFade[i] = 1 - smoothstep(1.5, 4.0, rGeoPx);
    }
    ptFadeAttr.needsUpdate = true;
  }

  function setSky(opts) {
    if (!opts) return;
    if (opts.skyNl !== undefined) {
      skyNl = Math.max(0, opts.skyNl);
      glowUniforms.uSkyNl.value = skyNl;
      glowUniforms.uSkyPow.value = skyNl ** CURVE_POWER;
    }
    if (opts.twilight !== undefined) {
      twilight = clamp01(opts.twilight);
      glowUniforms.uTwilight.value = twilight;
    }
    if (opts.air !== undefined) {
      air = Boolean(opts.air);
      const extFlag = air ? 1 : 0;
      glowUniforms.uExtinction.value = extFlag;
      ptUniforms.uExtinction.value = extFlag;
      outUniforms.uExtinction.value = extFlag;
    }
    if (opts.limit !== undefined) {
      hasExplicitLimit = true;
      ptUniforms.uLimit.value = opts.limit;
      if (!hasExplicitNelm) {
        visLimit = opts.limit - 1;
        updateOutlineLimit();
      }
    }
    if (opts.nelm !== undefined) {
      hasExplicitNelm = true;
      const moonDrop = opts.moonDrop ?? 0;
      const sunAlt = opts.sunAltDeg ?? -90;
      visLimit = opts.nelm - moonDrop + twilightLimitOffset(sunAlt) - 1;
      updateOutlineLimit();
    }
    const sunAltForNl = opts.sunAltDeg ?? -90;
    outUniforms.uSkyNlTotal.value = skyNl + twilightNanolamberts(sunAltForNl);
  }

  function setView(fov, height, nextFovLimit, limit) {
    const safeFov = Math.max(0.01, fov);
    const safeHeight = Math.max(1, height);
    const nextPxPerRad = (safeHeight * 0.5) / Math.tan(safeFov * 0.5 * DEG);
    const scaleChanged = nextPxPerRad !== pxPerRad;
    pxPerRad = nextPxPerRad;
    viewHeight = safeHeight;
    fovLimit = nextFovLimit;

    glowUniforms.uPxPerRad.value = pxPerRad;
    glowUniforms.uFovLimit.value = fovLimit;
    glowUniforms.uGlowGain.value = CURVE_GAIN_AT_65 * 10 ** (0.2 * (fovLimit - 6.5));
    outUniforms.uPxPerRad.value = pxPerRad;
    ptUniforms.uFovLimit.value = fovLimit;

    if (limit !== undefined) {
      hasExplicitLimit = true;
      ptUniforms.uLimit.value = limit;
      if (!hasExplicitNelm) {
        visLimit = limit - 1;
        updateOutlineLimit();
      }
    } else if (!hasExplicitLimit) {
      ptUniforms.uLimit.value = fovLimit;
      if (!hasExplicitNelm) {
        visLimit = fovLimit - 1;
        updateOutlineLimit();
      }
    }

    if (scaleChanged) refreshPointWeights();
  }

  function setSettings({ glow, outlines: showOutlines } = {}) {
    if (glow !== undefined) {
      const v = Boolean(glow);
      glows.visible = v;
      points.visible = v;
    }
    if (showOutlines !== undefined) {
      outlines.visible = Boolean(showOutlines);
    }
  }

  function setPixelRatio(ratio) {
    const r = Math.max(0.5, ratio || 1);
    ptUniforms.uPixelRatio.value = r;
    outUniforms.uPixelRatio.value = r;
  }

  function setMoon(dir, chord) {
    glowUniforms.uMoonDir.value.set(dir[0], dir[1], dir[2]);
    glowUniforms.uMoonChord.value = chord;
    ptUniforms.uMoonDir.value.set(dir[0], dir[1], dir[2]);
    ptUniforms.uMoonChord.value = chord;
  }

  function setSelected(id) {
    const nextIdx = id !== null && id !== undefined ? (outlineIndexById.get(id) ?? -1) : -1;
    if (nextIdx === selectedIdx) return;
    if (selectedIdx >= 0) outMeta[selectedIdx * 4 + 3] = 0;
    if (nextIdx >= 0) outMeta[nextIdx * 4 + 3] = 1;
    selectedIdx = nextIdx;
    outMetaAttr.needsUpdate = true;
  }

  // Fill trailing coma slots (each entry: { pos, radiusRad, meanNl, color? }).
  function setComas(comas, count) {
    if (comaSlotCount === 0) return;
    const rawCount = count !== undefined ? count : (comas ? comas.length : 0);
    const n = comas ? Math.min(comaSlotCount, Math.max(0, rawCount | 0)) : 0;
    if (n === 0 && activeComas === 0) return;

    for (let i = 0; i < n; i++) {
      const c = comas[i];
      const slot = comaOffset + i;
      if (!c || !(c.meanNl > 0) || !(c.radiusRad > 0)) {
        glowNl[slot * 2] = 0;
        glowNl[slot * 2 + 1] = 0;
        continue;
      }
      glowPos[slot * 3] = c.pos[0];
      glowPos[slot * 3 + 1] = c.pos[1];
      glowPos[slot * 3 + 2] = c.pos[2];
      glowAxes[slot * 2] = c.radiusRad;
      glowAxes[slot * 2 + 1] = c.radiusRad;
      glowPa[slot] = 0;
      glowNl[slot * 2] = c.meanNl;
      glowNl[slot * 2 + 1] = c.meanNl;
      if (c.color) {
        const l = 0.2126 * c.color[0] + 0.7152 * c.color[1] + 0.0722 * c.color[2];
        const inv = l > 0 ? 1 / l : 1;
        glowColor[slot * 3] = c.color[0] * inv;
        glowColor[slot * 3 + 1] = c.color[1] * inv;
        glowColor[slot * 3 + 2] = c.color[2] * inv;
      } else {
        glowColor[slot * 3] = TINT_EMISSION[0];
        glowColor[slot * 3 + 1] = TINT_EMISSION[1];
        glowColor[slot * 3 + 2] = TINT_EMISSION[2];
      }
      glowProfile[slot] = COMA_PROFILE_ID;
    }

    for (let i = n; i < activeComas; i++) {
      const slot = comaOffset + i;
      glowNl[slot * 2] = 0;
      glowNl[slot * 2 + 1] = 0;
    }

    activeComas = n;
    glowPosAttr.needsUpdate = true;
    glowAxesAttr.needsUpdate = true;
    glowPaAttr.needsUpdate = true;
    glowNlAttr.needsUpdate = true;
    glowColorAttr.needsUpdate = true;
    glowProfileAttr.needsUpdate = true;
  }

  // Test hook readout. Optional eqjToClip (column-major mat4) and width compute paScreenDeg anticlockwise from screen up.
  function measure(id, out, eqjToClip = null, width = viewHeight) {
    const e = entryById.get(id);
    if (!e) return null;
    const majorPx = e.hasSize ? 2 * Math.tan(e.semiMajRad) * pxPerRad : 0;
    const minorPx = e.hasSize ? 2 * Math.tan(e.semiMinRad) * pxPerRad : 0;
    const rGeoPx = e.tanGeo * pxPerRad;
    const pointWeight = e.drawPoint ? 1 - smoothstep(1.5, 4.0, rGeoPx) : 0;
    const tLimit = clamp01((fovLimit - 6.5) * 0.5);
    const meanNl = e.drawGlow ? e.nl65 + (e.nl85 - e.nl65) * tLimit : 0;
    const meanLuminance = glowLuminance(meanNl, skyNl, fovLimit) * twilight;

    let paScreenDeg = null;
    if (e.hasPa && eqjToClip) {
      tangentAxes(e.pos, e.paRad, tmpU, tmpV);
      const x0 = e.pos[0];
      const y0 = e.pos[1];
      const z0 = e.pos[2];
      const eps = 1e-3;
      const x1 = x0 + tmpU[0] * eps;
      const y1 = y0 + tmpU[1] * eps;
      const z1 = z0 + tmpU[2] * eps;
      const w0 = eqjToClip[3] * x0 + eqjToClip[7] * y0 + eqjToClip[11] * z0 + eqjToClip[15];
      const w1 = eqjToClip[3] * x1 + eqjToClip[7] * y1 + eqjToClip[11] * z1 + eqjToClip[15];
      if (w0 > 0 && w1 > 0) {
        const nx0 = (eqjToClip[0] * x0 + eqjToClip[4] * y0 + eqjToClip[8] * z0 + eqjToClip[12]) / w0;
        const ny0 = (eqjToClip[1] * x0 + eqjToClip[5] * y0 + eqjToClip[9] * z0 + eqjToClip[13]) / w0;
        const nx1 = (eqjToClip[0] * x1 + eqjToClip[4] * y1 + eqjToClip[8] * z1 + eqjToClip[12]) / w1;
        const ny1 = (eqjToClip[1] * x1 + eqjToClip[5] * y1 + eqjToClip[9] * z1 + eqjToClip[13]) / w1;
        const dx = (nx1 - nx0) * width;
        const dy = (ny1 - ny0) * viewHeight;
        // Anticlockwise from screen up (NDC +Y is up, left is -X).
        let ang = Math.atan2(-dx, dy) * RAD_TO_DEG;
        ang = ((ang % 180) + 180) % 180;
        paScreenDeg = ang;
      }
    }

    out.majorPx = majorPx;
    out.minorPx = minorPx;
    out.paScreenDeg = paScreenDeg;
    out.meanLuminance = meanLuminance;
    out.pointWeight = pointWeight;
    return out;
  }

  function dispose() {
    glowGeom.dispose();
    glowMat.dispose();
    ptGeom.dispose();
    ptMat.dispose();
    outGeom.dispose();
    outMat.dispose();
  }

  return {
    objects: [glows, points, outlines],
    setSky,
    setView,
    setSettings,
    setPixelRatio,
    setMoon,
    setSelected,
    setComas,
    measure,
    dispose,
  };
}
