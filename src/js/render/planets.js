// Planets, Pluto, and the four Galilean moons:
//   - 1 Points draw call reusing the M3 star shader compiled with STEADY (no twinkle, no spikes),
//     attenuated by (1 - w) as each body resolves into a disc.
//   - 1 Instanced quad draw call (12 instances) for oblate Minnaert-shaded discs, belts, Mars
//     polar caps, Saturn's mutual-shadow rings, Moon occultation, and fwidth limb AA.
import * as THREE from 'three';
import { starRgb } from '../astro/star-color.js';
import { BODIES, KM_PER_AU, SATURN_RINGS } from '../data/bodies.js';
import { EXTINCTION_GLSL, f } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';
import { starVisible } from './star-appearance.js';
import { createStarShaderMaterial } from './stars.js';

const PLANET_DEFS = BODIES.filter((b) => b.id !== 'sun' && b.id !== 'moon');
const COUNT = PLANET_DEFS.length; // 12: Mercury..Pluto + Io..Callisto
const MOONS = PLANET_DEFS.map((d, i) => (d.parent === 'jupiter' ? i : -1)).filter((i) => i >= 0);
const JUPITER = PLANET_DEFS.findIndex((d) => d.id === 'jupiter');
const SATURN_EQ_KM = BODIES.find((b) => b.id === 'saturn').eqKm;
const RING_C_IN = SATURN_RINGS[0].innerKm / SATURN_EQ_KM;
const RING_C_OUT = SATURN_RINGS[0].outerKm / SATURN_EQ_KM;
const RING_B_OUT = SATURN_RINGS[1].outerKm / SATURN_EQ_KM;
const RING_CAS_OUT = SATURN_RINGS[2].outerKm / SATURN_EQ_KM;
const RING_A_OUT = SATURN_RINGS[3].outerKm / SATURN_EQ_KM;

const RING_OPAC = SATURN_RINGS.map((r) => r.opacity);
const RING_BRIT = SATURN_RINGS.map((r) => r.brightness);

const RAD = Math.PI / 180;
const ENLARGE_FACTOR = 4.0;
const DISC_EXTENT = 1.08;
const SATURN_EXTENT = 2.45; // encloses A ring outer edge (~2.27 R) with AA room

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function tangentBasis(p, east, north) {
  let ex = -p[1];
  let ey = p[0];
  let ez = 0;
  let len = Math.hypot(ex, ey);
  if (len < 1e-6) {
    ex = 1;
    ey = 0;
    len = 1;
  }
  ex /= len;
  ey /= len;
  east[0] = ex;
  east[1] = ey;
  east[2] = ez;
  north[0] = p[1] * ez - p[2] * ey;
  north[1] = p[2] * ex - p[0] * ez;
  north[2] = p[0] * ey - p[1] * ex;
}

const discVertexShader = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec3 aEast;
  attribute vec3 aNorth;
  attribute vec3 aBodyX;     // columns of bodyToEqj (prime meridian, 90E, north pole)
  attribute vec3 aBodyY;
  attribute vec3 aBodyZ;
  attribute vec3 aToSun;
  attribute vec4 aParams;    // (tanDrawnAngR, polarRatio, discLum, minnaertK)
  attribute vec4 aFlags;     // (kindId, weightW, halfExtent, isDrawn)
  attribute vec3 aOccluder;  // Moon (dx, dy, r) in body local units; r <= 0 inactive

  varying vec2 vLocal;
  varying vec3 vWorld;
  varying vec3 vCenter;
  varying vec3 vEast;
  varying vec3 vNorth;
  varying vec3 vBodyX;
  varying vec3 vBodyY;
  varying vec3 vBodyZ;
  varying vec3 vToSun;
  varying vec4 vParams;
  varying vec4 vFlags;
  varying vec3 vOccluder;

  void main() {
    if (aFlags.w < 0.5 || aFlags.y <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec2 local = position.xy * aFlags.z;
    vec3 eqj = aCenter + (local.x * aEast + local.y * aNorth) * aParams.x;
    vLocal = local;
    vWorld = mat3(modelMatrix) * eqj;
    vCenter = aCenter;
    vEast = aEast;
    vNorth = aNorth;
    vBodyX = aBodyX;
    vBodyY = aBodyY;
    vBodyZ = aBodyZ;
    vToSun = aToSun;
    vParams = aParams;
    vFlags = aFlags;
    vOccluder = aOccluder;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(eqj, 1.0);
  }
`;

const discFragmentShader = /* glsl */ `
  uniform float uExtinction;
  uniform int uOctaves; // 4
  // Jupiter's Galilean moons as they affect Jupiter's own disc.
  uniform vec4 uTransit[${MOONS.length}]; // in front: (dx, dy, r) on disc, and blend weight
  uniform vec4 uShadow[${MOONS.length}];  // moon centre from Jupiter's (body axes, eq radii), radius; w <= 0 none

  varying vec2 vLocal;
  varying vec3 vWorld;
  varying vec3 vCenter;
  varying vec3 vEast;
  varying vec3 vNorth;
  varying vec3 vBodyX;
  varying vec3 vBodyY;
  varying vec3 vBodyZ;
  varying vec3 vToSun;
  varying vec4 vParams;
  varying vec4 vFlags;
  varying vec3 vOccluder;

  ${EXTINCTION_GLSL}

  vec3 toBody(vec3 v) {
    return vec3(dot(vBodyX, v), dot(vBodyY, v), dot(vBodyZ, v));
  }

  // Returns vec2(opacity, brightness) for Saturn's rings at radius rr (equatorial radii),
  // blending smoothly across +/-0.5*aa at every zone boundary to prevent 1-px staircases.
  vec2 ringZone(float rr, float aa) {
    float w = max(aa * 0.5, 1e-4);
    float cIn = smoothstep(${f(RING_C_IN)} - w, ${f(RING_C_IN)} + w, rr);
    float tCB = smoothstep(${f(RING_C_OUT)} - w, ${f(RING_C_OUT)} + w, rr);
    float tBC = smoothstep(${f(RING_B_OUT)} - w, ${f(RING_B_OUT)} + w, rr);
    float tCA = smoothstep(${f(RING_CAS_OUT)} - w, ${f(RING_CAS_OUT)} + w, rr);
    float aOut = 1.0 - smoothstep(${f(RING_A_OUT)} - w, ${f(RING_A_OUT)} + w, rr);

    vec2 rz = mix(
      vec2(${f(RING_OPAC[0])}, ${f(RING_BRIT[0])}),
      vec2(${f(RING_OPAC[1])}, ${f(RING_BRIT[1])}),
      tCB
    );
    rz = mix(rz, vec2(${f(RING_OPAC[2])}, ${f(RING_BRIT[2])}), tBC);
    rz = mix(rz, vec2(${f(RING_OPAC[3])}, ${f(RING_BRIT[3])}), tCA);
    rz.x *= cIn * aOut;
    return rz;
  }

  // Sin-free deterministic 3D lattice hash -> [0, 1).
  float hash31(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  // hash31 for four points at once.
  vec4 hash34(vec4 x, vec4 y, vec4 z) {
    x = fract(x * 0.1031);
    y = fract(y * 0.1031);
    z = fract(z * 0.1031);
    vec4 d = x * (z + 31.32) + y * (y + 31.32) + z * (x + 31.32);
    x += d;
    y += d;
    z += d;
    return fract((x + y) * z);
  }

  // Smooth trilinear 3D value noise on body-fixed coordinates -> [0, 1].
  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    // The corners (0,0), (1,0), (0,1), (1,1) in x and y, at both ends in z.
    vec4 cx = i.x + vec4(0.0, 1.0, 0.0, 1.0);
    vec4 cy = i.y + vec4(0.0, 0.0, 1.0, 1.0);
    vec4 n = mix(hash34(cx, cy, vec4(i.z)), hash34(cx, cy, vec4(i.z + 1.0)), u.z);
    vec2 m = mix(n.xz, n.yw, u.x);
    return mix(m.x, m.y, u.y);
  }

  // Normalized 4-octave seamless 3D fBM -> [0, 1], centered near 0.5.
  // The loop's end is a uniform so that it cannot be unrolled: written out at every call, the
  // octaves took Direct3D's compiler almost six seconds.
  float fbm3(vec3 p) {
    float v = 0.0;
    float weight = 0.52;
    for (int octave = 0; octave < uOctaves; octave++) {
      v += weight * noise3(p);
      if (octave == 0) { p = p * 2.07 + vec3(11.3, 5.7, 19.1); weight = 0.28; }
      else if (octave == 1) { p = p * 2.03 + vec3(3.1, 23.9, 7.3); weight = 0.14; }
      else { p = p * 2.11 + vec3(17.7, 2.9, 13.5); weight = 0.06; }
    }
    return v;
  }

  // Cell-bounded seamless 3D crater pattern (positive rim, negative floor).
  float craterField(vec3 u, float freq, float density, vec3 seed) {
    vec3 p = u * freq + seed;
    vec3 i = floor(p);
    vec3 f = fract(p);
    if (hash31(i + vec3(13.0, 29.0, 47.0)) < density) return 0.0;
    vec3 c = vec3(0.5) + 0.12 * (vec3(
      hash31(i + vec3(3.0, 7.0, 11.0)),
      hash31(i + vec3(19.0, 5.0, 23.0)),
      hash31(i + vec3(31.0, 17.0, 2.0))
    ) - 0.5);
    float r = 0.10 + 0.18 * hash31(i + vec3(41.0, 37.0, 53.0));
    float d = length(f - c) / r;
    if (d > 1.35) return 0.0;
    float rim = exp(-((d - 0.94) * (d - 0.94)) / 0.08);
    float bowl = 1.0 - smoothstep(0.0, 0.88, d);
    return 0.65 * rim - 0.50 * bowl;
  }

  // Cell-bounded seamless 3D spot field (bright impact dots on icy worlds or dark calderas on Io).
  float spotField(vec3 u, float freq, float density, float minR, float maxR, vec3 seed) {
    vec3 p = u * freq + seed;
    vec3 i = floor(p);
    vec3 f = fract(p);
    if (hash31(i + vec3(7.0, 19.0, 43.0)) < density) return 0.0;
    vec3 c = vec3(0.5) + 0.18 * (vec3(
      hash31(i + vec3(5.0, 13.0, 29.0)),
      hash31(i + vec3(23.0, 3.0, 17.0)),
      hash31(i + vec3(37.0, 11.0, 31.0))
    ) - 0.5);
    float r = mix(minR, maxR, hash31(i + vec3(47.0, 41.0, 59.0)));
    float d = length(f - c) / r;
    return 1.0 - smoothstep(0.25, 1.0, d);
  }

  // Returns tangent-plane offset (east, north) relative to a unit direction (latDeg, lonDeg).
  // Returns z = dot(u, c) for front-hemisphere masking without pole or wrap singularities.
  vec3 featureCoords(vec3 u, float latDeg, float lonDeg) {
    float la = radians(latDeg);
    float lo = radians(lonDeg);
    float cla = cos(la);
    float clo = cos(lo);
    float slo = sin(lo);
    vec3 c = vec3(cla * clo, cla * slo, sin(la));
    vec3 e = vec3(-slo, clo, 0.0);
    vec3 n = cross(c, e);
    return vec3(dot(u, e), dot(u, n), dot(u, c));
  }

  // Softened latitude band mask between loDeg and hiDeg (inclusive).
  float band(float latDeg, float loDeg, float hiDeg) {
    return smoothstep(loDeg - 1.5, loDeg + 1.5, latDeg)
      * (1.0 - smoothstep(hiDeg - 1.5, hiDeg + 1.5, latDeg));
  }

  vec3 planetAlbedo(float kind, float latDeg, vec3 u, float aaG) {
    // Smoothly attenuate high-frequency surface detail when the disc is small to prevent shimmer.
    float detailLod = 1.0 - smoothstep(0.015, 0.09, aaG);
    float fineLod = 1.0 - smoothstep(0.006, 0.035, aaG);

    if (kind < 0.5) { // 0: Mercury — cratered silicate grey-warm regolith & ejecta patches
      float macro = fbm3(u * 2.8 + vec3(1.7, 4.3, 8.9));
      float grain = noise3(u * 13.5 + vec3(6.2, 2.1, 11.4)) - 0.5;
      float craters = craterField(u, 4.5, 0.28, vec3(2.3, 7.1, 1.9))
        + 0.72 * craterField(u, 9.0, 0.22, vec3(14.5, 3.8, 9.2)) * detailLod;
      float ejecta = smoothstep(0.67, 0.87, fbm3(u * 5.2 + vec3(7.1, 13.4, 3.2)));
      vec3 base = mix(vec3(0.95, 0.87, 0.77), vec3(1.16, 1.07, 0.94), macro);
      base += vec3(0.14, 0.13, 0.11) * ejecta;
      base *= 1.0 + 0.18 * craters + 0.08 * grain * fineLod;
      return base;
    }
    if (kind < 1.5) { // 1: Venus — smooth golden-cream swirling sulfuric cloud chevrons
      float latRad = asin(clamp(u.z, -1.0, 1.0));
      float warp = fbm3(u * 2.4 + vec3(1.3, 4.7, 2.9)) - 0.5;
      float ang = 1.65 * latRad * latRad + 0.42 * warp;
      float cs = cos(ang);
      float sn = sin(ang);
      vec3 uw = vec3(u.x * cs - u.y * sn, u.x * sn + u.y * cs, u.z * 2.1);
      float swirl = fbm3(uw * vec3(1.5, 1.5, 2.6) + vec3(3.7, 1.1, 5.9));
      float zonal = 0.5 + 0.5 * cos(latRad * 6.5 + 2.2 * warp);
      float cloud = mix(zonal, swirl, 0.68);
      float polar = smoothstep(55.0, 82.0, abs(latDeg));
      vec3 dark = vec3(0.96, 0.89, 0.74);
      vec3 light = vec3(1.13, 1.08, 0.97);
      vec3 col = mix(dark, light, smoothstep(0.22, 0.78, cloud));
      return mix(col, vec3(1.09, 1.06, 0.97), 0.35 * polar);
    }
    if (kind < 2.5) { // 2: Mars — iron-oxide highlands, dark basaltic maria, textured polar caps
      float warp = fbm3(u * 2.3 + vec3(8.1, 2.4, 5.7)) - 0.5;
      float mariaNoise = fbm3(u * 2.6 + vec3(warp * 1.4, -warp * 0.9, 3.2));
      float latFade = 1.0 - smoothstep(42.0, 72.0, abs(latDeg));
      float maria = smoothstep(0.49, 0.67, mariaNoise) * latFade;
      float dust = fbm3(u * 6.2 + vec3(12.3, 4.8, 1.5)) - 0.5;
      float fine = (noise3(u * 15.0 + vec3(3.5, 9.1, 7.6)) - 0.5) * fineLod;
      vec3 highland = vec3(1.78, 0.84, 0.45) + vec3(0.18, 0.14, 0.08) * dust;
      vec3 basalt = vec3(1.04, 0.50, 0.31) * (1.0 + 0.16 * dust);
      vec3 surface = mix(highland, basalt, 0.72 * maria) * (1.0 + 0.08 * fine);
      float capEdge = 77.5 + 4.5 * (fbm3(u * 4.8 + vec3(5.2, 1.7, 9.1)) - 0.5);
      float cap = smoothstep(capEdge - 1.8, capEdge + 1.8, abs(latDeg));
      float capTex = 0.95 + 0.09 * fbm3(u * 9.5 + vec3(2.9, 6.4, 11.2)) * detailLod;
      return mix(surface, vec3(1.02, 1.00, 0.98) * capTex, cap);
    }
    if (kind < 3.5) { // 3: Jupiter — creamy zones, ochre/rust belts, festoons, Great Red Spot
      vec3 grs = featureCoords(u, -22.0, 40.0);
      float grsEll = length(vec2(grs.x / 0.21, grs.y / 0.105));
      float grsFront = smoothstep(0.2, 0.5, grs.z);
      // Deflect belts smoothly around the Great Red Spot.
      float ySide = smoothstep(-0.05, 0.05, grs.y) * 2.0 - 1.0;
      float deflect = grsFront * (1.0 - smoothstep(0.7, 1.7, grsEll)) * ySide * 4.2;

      float turb1 = fbm3(u * vec3(3.2, 3.2, 10.5) + vec3(2.1, 7.4, 3.9)) - 0.5;
      float turb2 = (noise3(u * vec3(8.5, 8.5, 22.0) + vec3(turb1 * 2.5, 5.1, 1.7)) - 0.5) * detailLod;
      float wLat = latDeg + deflect + 2.4 * turb1 + 0.95 * turb2;

      vec3 base = vec3(1.08, 0.99, 0.86);
      float belt = clamp(
        band(wLat, 7.0, 17.0)
        + band(wLat, -20.0, -7.0)
        + 0.5 * band(wLat, 24.0, 31.0)
        + 0.5 * band(wLat, -33.0, -27.0),
        0.0, 1.0
      );
      float fineStripe = sin(radians(wLat * 9.0 + turb1 * 18.0)) * 0.032 * detailLod;
      vec3 beltTint = mix(vec3(0.82, 0.69, 0.54), vec3(0.89, 0.77, 0.63), 0.5 + turb1);
      vec3 col = base * mix(vec3(1.0 + fineStripe), beltTint, belt);

      // Subtle bluish-slate turbulent festoons along the equatorial edge of the NEB.
      float festoonBand = band(wLat, 4.0, 9.0);
      float festoon = smoothstep(0.55, 0.78, fbm3(u * vec3(6.5, 6.5, 16.0) + vec3(turb1 * 2.0, 3.1, 9.4)));
      col = mix(col, vec3(0.76, 0.79, 0.82), 0.28 * festoonBand * festoon * detailLod);

      // Great Red Spot oval near lat -22, lon 40 with soft pale collar and swirled terracotta core.
      if (grsFront > 0.0 && grsEll < 1.35) {
        float collar = smoothstep(0.82, 1.06, grsEll) * (1.0 - smoothstep(1.06, 1.32, grsEll));
        col = mix(col, vec3(1.12, 1.04, 0.92), 0.35 * collar * grsFront);
        float spotMask = (1.0 - smoothstep(0.68, 1.00, grsEll)) * grsFront;
        float swirl = 0.90 + 0.10 * cos(grsEll * 8.0 + turb1 * 4.5);
        vec3 spotCol = vec3(1.08, 0.60, 0.39) * swirl;
        col = mix(col, spotCol, 0.85 * spotMask);
      }

      float polar = smoothstep(48.0, 62.0, abs(latDeg));
      float polarMottle = 0.92 + 0.08 * fbm3(u * 5.0 + vec3(1.2, 9.3, 4.7)) * detailLod;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      return mix(col, vec3(luma * polarMottle), 0.45 * polar);
    }
    if (kind < 4.5) { // 4: Saturn — pale golden faint bands, subtle turbulence, delicate polar darkening
      float turb = fbm3(u * vec3(2.8, 2.8, 9.0) + vec3(4.2, 1.9, 6.3)) - 0.5;
      float wLat = latDeg + 1.15 * turb;
      vec3 base = vec3(1.14, 0.98, 0.72);
      float belt = clamp(
        band(wLat, 7.0, 17.0)
        + band(wLat, -20.0, -7.0)
        + 0.5 * band(wLat, 24.0, 31.0)
        + 0.5 * band(wLat, -33.0, -27.0),
        0.0, 1.0
      ) * (1.0 / 3.0);
      float fineBand = sin(radians(wLat * 7.5)) * 0.022 * detailLod;
      vec3 col = base * mix(vec3(1.0 + fineBand), vec3(0.86, 0.76, 0.62), belt);
      float polar = smoothstep(54.0, 82.0, abs(latDeg));
      vec3 polarCol = col * vec3(0.84, 0.88, 0.92);
      return mix(col, polarCol, 0.45 * polar);
    }
    if (kind < 5.5) { // 5: Uranus — pale cyan-teal atmosphere, subtle bright polar hood & faint banding
      float faint = 0.028 * sin(radians(latDeg * 6.0)) + 0.018 * (fbm3(u * vec3(2.2, 2.2, 6.0)) - 0.5);
      float hood = smoothstep(38.0, 78.0, abs(latDeg));
      vec3 base = vec3(0.71, 1.07, 1.14) * (1.0 + faint);
      return mix(base, vec3(0.85, 1.15, 1.19), 0.42 * hood);
    }
    if (kind < 6.5) { // 6: Neptune — deep azure, delicate methane cirrus streaks & subtle dark oval storm
      float warp = fbm3(u * vec3(2.2, 2.2, 7.5) + vec3(3.1, 6.4, 2.2)) - 0.5;
      float zonal = 0.06 * sin(radians(latDeg * 5.2 + warp * 14.0));
      vec3 col = vec3(0.58, 1.02, 1.54) * (1.0 + zonal);

      // Subtle dark oval storm near lat -20, lon 120.
      vec3 spot = featureCoords(u, -20.0, 120.0);
      float sEll = length(vec2(spot.x / 0.19, spot.y / 0.10));
      float sFront = smoothstep(0.2, 0.5, spot.z);
      float sMask = (1.0 - smoothstep(0.58, 1.0, sEll)) * sFront;
      col = mix(col, vec3(0.38, 0.68, 1.14), 0.70 * sMask);

      // Delicate bright pale methane cirrus streaks & companion rim wisp.
      float midBand = band(abs(latDeg), 12.0, 58.0);
      float cirrusN = fbm3(u * vec3(2.6, 2.6, 14.5) + vec3(warp * 2.2, 4.9, 1.3));
      float cirrus = smoothstep(0.66, 0.85, cirrusN) * midBand;
      float compWisp = exp(-((spot.y + 0.11) * (spot.y + 0.11)) / 0.0012)
        * (1.0 - smoothstep(0.08, 0.24, abs(spot.x))) * sFront;
      return mix(col, vec3(0.95, 1.32, 1.72), clamp(0.45 * cirrus + 0.35 * compWisp, 0.0, 0.6) * (0.4 + 0.6 * detailLod));
    }
    if (kind < 7.5) { // 7: Pluto — warm tan/rust tholin plains & bright icy heart-shaped Tombaugh region
      float m = fbm3(u * 2.8 + vec3(4.3, 1.8, 9.7));
      float darkMac = smoothstep(0.48, 0.72, fbm3(u * 2.6 + vec3(9.2, 5.4, 2.1)))
        * (1.0 - smoothstep(28.0, 62.0, abs(latDeg)));
      vec3 plains = mix(vec3(0.92, 0.76, 0.63), vec3(1.14, 0.99, 0.85), m);
      plains = mix(plains, vec3(0.64, 0.42, 0.32), 0.58 * darkMac);

      // Heart-shaped Tombaugh-like icy basin near lon 180, lat +6.
      vec3 tc = featureCoords(u, 6.0, 180.0);
      float heartFront = smoothstep(0.15, 0.45, tc.z);
      if (heartFront > 0.0) {
        vec2 h = vec2(tc.x / 0.34, (tc.y + 0.04) / 0.32);
        float lobeL = length((h - vec2(-0.34, 0.22)) / vec2(0.56, 0.62));
        float lobeR = length((h - vec2(0.32, 0.24)) / vec2(0.52, 0.60));
        float tip = length((h - vec2(0.0, -0.22)) / vec2(0.52 - 0.18 * clamp(-h.y, 0.0, 1.0), 0.66));
        float heartD = min(min(lobeL, lobeR), tip) + 0.10 * (fbm3(u * 6.5 + vec3(1.1, 3.7, 8.2)) - 0.5);
        float heart = (1.0 - smoothstep(0.76, 1.02, heartD)) * heartFront;
        vec3 iceCol = vec3(1.26, 1.20, 1.11) * (0.96 + 0.08 * fbm3(u * 8.0) * detailLod);
        plains = mix(plains, iceCol, heart);
      }
      return plains;
    }
    if (kind < 8.5) { // 8: Io — sulfur-yellow & muted orange volcanic plains with dark caldera spots
      float warp = fbm3(u * 3.1 + vec3(2.4, 8.8, 5.1)) - 0.5;
      float m = fbm3(u * 3.6 + vec3(warp * 1.3, 4.1, 7.3));
      float frost = smoothstep(0.68, 0.88, fbm3(u * 4.5 + vec3(8.3, 1.9, 12.2)));
      vec3 col = mix(vec3(1.14, 0.72, 0.34), vec3(1.16, 1.06, 0.56), smoothstep(0.28, 0.72, m));
      col = mix(col, vec3(1.26, 1.20, 0.84), 0.55 * frost);
      float cal = max(
        spotField(u, 5.5, 0.70, 0.10, 0.22, vec3(3.7, 11.2, 6.4)),
        spotField(u, 9.5, 0.78, 0.08, 0.18, vec3(15.1, 2.8, 9.3)) * detailLod
      );
      return mix(col, vec3(0.28, 0.20, 0.14), 0.78 * cal);
    }
    if (kind < 9.5) { // 9: Europa — bright icy cream-white shell crisscrossed with reddish-brown lineae
      float chaos = smoothstep(0.56, 0.82, fbm3(u * 3.1 + vec3(5.3, 2.7, 8.9)));
      vec3 col = mix(vec3(1.09, 1.04, 0.95), vec3(0.98, 0.86, 0.74), 0.42 * chaos);
      float r1 = 1.0 - abs(2.0 * noise3(u * vec3(4.2, 2.4, 5.8) + vec3(1.2, 7.3, 3.8)) - 1.0);
      float r2 = 1.0 - abs(2.0 * noise3(u * vec3(2.8, 6.1, 4.0) + vec3(9.4, 2.1, 5.2)) - 1.0);
      float r3 = 1.0 - abs(2.0 * noise3(u * vec3(6.4, 4.8, 2.6) + vec3(4.7, 11.6, 1.9)) - 1.0);
      float lineae = max(
        smoothstep(0.86, 0.98, r1),
        max(smoothstep(0.87, 0.985, r2), smoothstep(0.88, 0.99, r3))
      );
      return mix(col, vec3(0.76, 0.54, 0.42), 0.45 * lineae * (0.35 + 0.65 * detailLod));
    }
    if (kind < 10.5) { // 10: Ganymede — mottled grey-brown cratered terrain mixed with paler grooved ice
      float grooveMask = smoothstep(0.44, 0.64, fbm3(u * 2.9 + vec3(4.1, 8.7, 2.3)));
      float mottle = fbm3(u * 6.0 + vec3(11.4, 3.2, 7.6)) - 0.5;
      float grooves = sin(dot(u, vec3(18.0, 7.0, 22.0)) + mottle * 6.0) * 0.045 * detailLod;
      vec3 dark = vec3(0.80, 0.74, 0.66) * (1.0 + 0.14 * mottle);
      vec3 light = vec3(1.15, 1.11, 1.05) * (1.0 + grooves);
      vec3 col = mix(dark, light, grooveMask);
      float craters = craterField(u, 5.0, 0.34, vec3(6.1, 2.3, 13.7))
        + 0.65 * craterField(u, 9.5, 0.30, vec3(1.8, 9.9, 4.5)) * detailLod;
      float brightDot = spotField(u, 7.0, 0.86, 0.06, 0.13, vec3(12.2, 5.5, 3.1));
      col *= 1.0 + 0.14 * craters * (1.0 - 0.5 * grooveMask);
      return mix(col, vec3(1.30, 1.27, 1.21), 0.45 * brightDot);
    }
    // 11: Callisto — dark charcoal-brown heavily cratered crust speckled with subtle bright impact dots
    float m = fbm3(u * 3.4 + vec3(7.2, 4.1, 10.6));
    vec3 col = mix(vec3(0.68, 0.61, 0.54), vec3(0.88, 0.80, 0.72), m);
    float craters = craterField(u, 5.5, 0.22, vec3(9.4, 1.7, 5.8))
      + 0.75 * craterField(u, 11.0, 0.20, vec3(3.2, 13.5, 8.1)) * detailLod;
    col *= 1.0 + 0.20 * craters;
    float dots = max(
      spotField(u, 7.5, 0.76, 0.05, 0.11, vec3(4.3, 8.9, 2.6)),
      spotField(u, 13.0, 0.80, 0.05, 0.10, vec3(11.7, 3.4, 14.2)) * detailLod
    );
    return mix(col, vec3(1.36, 1.30, 1.22), 0.65 * dots);
  }

  void main() {
    float kind = vFlags.x;
    bool isSaturn = kind > 3.5 && kind < 4.5;
    float invP = 1.0 / vParams.y;
    float discLum = vParams.z;
    float minnaertK = vParams.w;

    // Parallel orthographic ray through the local tangent plane (units of equatorial radius).
    // Keep p0B relative to Saturn's centre so clamping an edge-on ring never offsets tRing.
    vec3 p0B = toBody(vLocal.x * vEast + vLocal.y * vNorth);
    vec3 rdB = toBody(vCenter);
    vec3 roB = p0B - 10.0 * rdB;
    vec3 sB = normalize(toBody(vToSun));
    vec3 eB = -rdB;

    // Intersect oblate ellipsoid by scaling Z by 1/polarRatio.
    vec3 ros = vec3(roB.x, roB.y, roB.z * invP);
    vec3 rds = vec3(rdB.x, rdB.y, rdB.z * invP);
    float a = dot(rds, rds);
    float b = dot(ros, rds);
    float c = dot(ros, ros) - 1.0;
    float disc = b * b - a * c;

    // Exact elliptical limb distance.
    float d2 = c - (b * b) / a;
    float rEll = sqrt(max(0.0, d2 + 1.0));

    // Exact ring-plane intersection relative to Saturn's centre; tiny clamp prevents div-by-zero
    // while the analytical edge-on hairline below handles sub-pixel inclinations smoothly.
    float signZ = rdB.z >= 0.0 ? 1.0 : -1.0;
    float denom = abs(rdB.z) < 1e-4 ? signZ * 1e-4 : rdB.z;
    float dt = -p0B.z / denom;
    float tRing = 10.0 + dt;
    vec3 pR = p0B + dt * rdB;
    float rr = length(pR.xy);

    // Equatorial major-axis coordinate for continuous edge-on hairline coverage.
    float xyLen = length(rdB.xy);
    vec3 uMaj = xyLen > 1e-4 ? vec3(-rdB.y / xyLen, rdB.x / xyLen, 0.0) : vec3(1.0, 0.0, 0.0);
    float sMaj = dot(p0B, uMaj);

    // Moon occluder distance.
    float occD = length(vLocal - vOccluder.xy);

    // Compute all screen-space derivatives unconditionally before any non-uniform branch or discard.
    // Euclidean gradient length avoids diagonal sqrt(2) over-blurring on the Cassini Division and hairline.
    float aaG = max(fwidth(rEll), 1e-4);
    float aaR = max(length(vec2(dFdx(rr), dFdy(rr))), 1e-4);
    float pxPz = max(length(vec2(dFdx(p0B.z), dFdy(p0B.z))), 1e-5);
    float aaMaj = max(length(vec2(dFdx(sMaj), dFdy(sMaj))), 1e-4);
    float occAA = max(fwidth(occD), 1e-4);

    float occVis = 1.0;
    if (vOccluder.z > 0.0) {
      occVis = smoothstep(vOccluder.z - occAA, vOccluder.z + occAA, occD);
      if (occVis <= 0.0) discard;
    }

    float globeAlpha = 1.0 - smoothstep(1.0 - aaG, 1.0 + aaG, rEll);
    float tGlobe = 1e6;
    vec3 globeRgb = vec3(0.0);

    if (globeAlpha > 0.0) {
      tGlobe = (-b - sqrt(max(0.0, disc))) / a;
      vec3 pB = roB + tGlobe * rdB;
      vec3 nB = normalize(vec3(pB.x, pB.y, pB.z * invP * invP));
      float mu0 = max(0.0, dot(nB, sB));
      float mu = max(0.001, dot(nB, eB));
      float shade = mu0 > 0.0 ? pow(mu0, minnaertK) * pow(mu, minnaertK - 1.0) : 0.0;

      // Ring shadow cast onto Saturn's globe (small soft penumbra width avoids derivatives in branch).
      if (isSaturn && abs(sB.z) > 1e-5) {
        float tS = -pB.z / sB.z;
        if (tS > 0.0) {
          float rrS = length((pB + tS * sB).xy);
          float rOp = ringZone(rrS, 0.015).x;
          shade *= (1.0 - 0.8 * rOp);
        }
      }

      vec3 uB = normalize(vec3(pB.x, pB.y, pB.z * invP));
      float latDeg = degrees(asin(clamp(pB.z / max(length(pB), 1e-6), -1.0, 1.0)));
      globeRgb = planetAlbedo(kind, latDeg, uB, aaG) * (discLum * shade);

      if (kind > 2.5 && kind < 3.5) {
        for (int i = 0; i < ${MOONS.length}; i++) {
          // Shadow transit: ray from Jupiter's oblate surface point pB toward the Sun sB
          // checked against each Galilean moon sphere, with a soft solar penumbra rim.
          vec4 m = uShadow[i];
          if (m.w > 0.0) {
            vec3 toMoon = m.xyz - pB;
            float along = dot(toMoon, sB);
            if (along > 0.0) {
              float pen = max(aaG, m.w * 0.14);
              float sh = smoothstep(m.w * 0.88 - pen, m.w * 1.12 + pen, length(toMoon - along * sB));
              globeRgb *= mix(0.06, 1.0, sh);
            }
          }
          // Transit depth ordering: discs are additive, so Jupiter yields to a nearer moon disc.
          vec4 t = uTransit[i];
          if (t.z > 0.0) {
            globeRgb *= 1.0 - t.w * (1.0 - smoothstep(t.z - aaG, t.z + aaG, length(vLocal - t.xy)));
          }
        }
      }
    }

    vec3 outRgb = globeRgb * globeAlpha;
    if (isSaturn) {
      // Cross-fade into an analytical equatorial hairline when the projected ring semi-minor axis
      // drops below ~2.5 px so edge-on crossings never break into disconnected pixels.
      float ringHalfPx = (${f(RING_A_OUT)} * abs(rdB.z)) / pxPz;
      float edgeBlend = 1.0 - smoothstep(0.8, 2.5, ringHalfPx);

      vec3 openRgb = outRgb;
      if (edgeBlend < 1.0 && rr >= ${f(RING_C_IN)} - aaR && rr <= ${f(RING_A_OUT)} + aaR) {
        vec2 rz = ringZone(rr, aaR);
        float ringAlpha = clamp(rz.x, 0.0, 1.0);

        if (ringAlpha > 0.0) {
          // Globe shadow cast onto Saturn's rings.
          pR.z = 0.0;
          vec3 pRs = vec3(pR.x, pR.y, 0.0);
          vec3 sBs = vec3(sB.x, sB.y, sB.z * invP);
          float aS = dot(sBs, sBs);
          float bS = dot(pRs, sBs);
          float cS = dot(pRs, pRs) - 1.0;
          float ringLit = (bS < 0.0 && bS * bS - aS * cS > 0.0) ? 0.0 : 1.0;

          // Opposite side from Sun is darkened to 0.15, smoothly across exact crossing.
          float sideMult = mix(0.15, 1.0, smoothstep(-0.005, 0.005, (-rdB.z) * sB.z));
          vec3 ringRgb = vec3(1.14, 1.03, 0.86) * (discLum * rz.y * ringLit * sideMult);

          if (tRing < tGlobe) {
            // Ring in front of globe.
            openRgb = mix(globeRgb * globeAlpha, ringRgb, ringAlpha);
          } else {
            // Ring behind globe.
            openRgb = globeRgb * globeAlpha + ringRgb * ringAlpha * (1.0 - globeAlpha);
          }
        }
      }

      vec3 hairOut = outRgb;
      if (edgeBlend > 0.0) {
        float distPlanePx = abs(p0B.z) / pxPz;
        float rMaj = abs(sMaj);
        float ansaMask = 1.0 - smoothstep(${f(RING_A_OUT)} - aaMaj, ${f(RING_A_OUT)} + aaMaj, rMaj);
        float lineCov = (1.0 - smoothstep(0.15, 1.05, distPlanePx)) * ansaMask;

        if (lineCov > 0.0) {
          // Evaluate globe shadow on the frontmost visible arc of the ring plane.
          float chord = sqrt(max(0.0, ${f(RING_A_OUT * RING_A_OUT)} - sMaj * sMaj));
          vec3 pFront = sMaj * uMaj - chord * vec3(rdB.x, rdB.y, 0.0);
          vec3 sBs = vec3(sB.x, sB.y, sB.z * invP);
          float aS = dot(sBs, sBs);
          float bS = dot(pFront, sBs);
          float cS = dot(pFront, pFront) - 1.0;
          float hairLit = (bS < 0.0 && bS * bS - aS * cS > 0.0) ? 0.35 : 1.0;

          float tipFade = 1.0 - 0.35 * smoothstep(${f(RING_B_OUT)}, ${f(RING_A_OUT)}, rMaj);
          // Smooth floor keeps the edge-on needle visible even on the slightly unlit face.
          float hairSide = mix(0.45, 1.0, smoothstep(-0.02, 0.02, (-rdB.z) * sB.z));
          vec3 hairRgb = vec3(1.14, 1.03, 0.86) * (discLum * 0.82 * tipFade * hairLit * hairSide);
          float hairAlpha = clamp(lineCov * (globeAlpha > 0.0 ? 0.72 : 1.0), 0.0, 1.0);
          hairOut = mix(globeRgb * globeAlpha, hairRgb, hairAlpha);
        }
      }

      outRgb = mix(openRgb, hairOut, edgeBlend);
    } else if (globeAlpha <= 0.0) {
      discard;
    }

    if (outRgb.r + outRgb.g + outRgb.b <= 0.0) discard;

    // Display extinction concession (0.35) keeps low planets visible.
    vec3 w = normalize(vWorld);
    float altDeg = degrees(asin(clamp(w.y, -1.0, 1.0)));
    float x = mix(1.0, airmass(altDeg), uExtinction);
    vec3 ext = pow(vec3(10.0), -0.4 * K_RGB * (x - 1.0) * 0.35);

    gl_FragColor = vec4(outRgb * ext * (vFlags.y * occVis), 1.0);
  }
`;

export function createPlanets(maxPointSize) {
  // ── 1. Points draw call (STEADY star shader variant) ──────────────────────
  const ptPos = new Float32Array(COUNT * 3);
  const ptColor = new Float32Array(COUNT * 3);
  const ptMag = new Float32Array(COUNT);
  const ptFade = new Float32Array(COUNT);
  const tmpRgb = [0, 0, 0];
  const indexById = new Map();
  for (let i = 0; i < COUNT; i++) {
    const def = PLANET_DEFS[i];
    indexById.set(def.id, i);
    starRgb(def.bv, null, tmpRgb);
    ptColor[i * 3] = tmpRgb[0];
    ptColor[i * 3 + 1] = tmpRgb[1];
    ptColor[i * 3 + 2] = tmpRgb[2];
    ptMag[i] = 99;
    ptFade[i] = 1;
  }

  const ptGeom = new THREE.BufferGeometry();
  const ptPosAttr = new THREE.BufferAttribute(ptPos, 3);
  const ptMagAttr = new THREE.BufferAttribute(ptMag, 1);
  const ptFadeAttr = new THREE.BufferAttribute(ptFade, 1);
  ptGeom.setAttribute('position', ptPosAttr);
  ptGeom.setAttribute('aColor', new THREE.BufferAttribute(ptColor, 3));
  ptGeom.setAttribute('aMag', ptMagAttr);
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
  const ptMaterial = createStarShaderMaterial({ steady: true, uniforms: ptUniforms });
  const points = new THREE.Points(ptGeom, ptMaterial);
  points.renderOrder = LAYERS.BODIES;
  points.frustumCulled = false;

  // ── 2. Instanced disc draw call (12 instances) ────────────────────────────
  const instGeom = new THREE.InstancedBufferGeometry();
  instGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -1, -1, 0,  1, -1, 0,  1,  1, 0,
    -1, -1, 0,  1,  1, 0, -1,  1, 0,
  ]), 3));

  const aCenter = new Float32Array(COUNT * 3);
  const aEast = new Float32Array(COUNT * 3);
  const aNorth = new Float32Array(COUNT * 3);
  const aBodyX = new Float32Array(COUNT * 3);
  const aBodyY = new Float32Array(COUNT * 3);
  const aBodyZ = new Float32Array(COUNT * 3);
  const aToSun = new Float32Array(COUNT * 3);
  const aParams = new Float32Array(COUNT * 4);
  const aFlags = new Float32Array(COUNT * 4);
  const aOccluder = new Float32Array(COUNT * 3);

  for (let i = 0; i < COUNT; i++) {
    const def = PLANET_DEFS[i];
    const discLum = def.disc ?? 0.45;
    const minnaert = def.minnaert ?? 0.7;
    aParams[i * 4 + 1] = def.polarKm / def.eqKm;
    aParams[i * 4 + 2] = discLum;
    aParams[i * 4 + 3] = minnaert;
    aFlags[i * 4] = i;
    aFlags[i * 4 + 2] = def.id === 'saturn' ? SATURN_EXTENT : DISC_EXTENT;
    aOccluder[i * 3 + 2] = -1;
  }

  const centerAttr = new THREE.InstancedBufferAttribute(aCenter, 3);
  const eastAttr = new THREE.InstancedBufferAttribute(aEast, 3);
  const northAttr = new THREE.InstancedBufferAttribute(aNorth, 3);
  const bodyXAttr = new THREE.InstancedBufferAttribute(aBodyX, 3);
  const bodyYAttr = new THREE.InstancedBufferAttribute(aBodyY, 3);
  const bodyZAttr = new THREE.InstancedBufferAttribute(aBodyZ, 3);
  const toSunAttr = new THREE.InstancedBufferAttribute(aToSun, 3);
  const paramsAttr = new THREE.InstancedBufferAttribute(aParams, 4);
  const flagsAttr = new THREE.InstancedBufferAttribute(aFlags, 4);
  const occAttr = new THREE.InstancedBufferAttribute(aOccluder, 3);

  instGeom.setAttribute('aCenter', centerAttr);
  instGeom.setAttribute('aEast', eastAttr);
  instGeom.setAttribute('aNorth', northAttr);
  instGeom.setAttribute('aBodyX', bodyXAttr);
  instGeom.setAttribute('aBodyY', bodyYAttr);
  instGeom.setAttribute('aBodyZ', bodyZAttr);
  instGeom.setAttribute('aToSun', toSunAttr);
  instGeom.setAttribute('aParams', paramsAttr);
  instGeom.setAttribute('aFlags', flagsAttr);
  instGeom.setAttribute('aOccluder', occAttr);
  instGeom.instanceCount = COUNT;

  const discUniforms = {
    uOctaves: { value: 4 },
    uExtinction: { value: 1 },
    uTransit: { value: MOONS.map(() => new THREE.Vector4()) },
    uShadow: { value: MOONS.map(() => new THREE.Vector4()) },
  };
  const discMaterial = new THREE.ShaderMaterial({
    ...OVERLAY,
    side: THREE.BackSide, // east × north = +pos points away from the observer at the origin
    blending: THREE.AdditiveBlending,
    uniforms: discUniforms,
    vertexShader: discVertexShader,
    fragmentShader: discFragmentShader,
  });
  const discs = new THREE.Mesh(instGeom, discMaterial);
  discs.renderOrder = LAYERS.BODIES;
  discs.frustumCulled = false;

  // Per-body cached drawn values (zero allocations, used by picking & test hooks).
  const drawnPos = Array.from({ length: COUNT }, () => new Float64Array(3));
  const drawnAngR = new Float64Array(COUNT);
  const radiusPxArr = new Float64Array(COUNT);
  const pointWeightArr = new Float64Array(COUNT);
  const eastTmp = new Float64Array(3);
  const northTmp = new Float64Array(3);

  // Until its long shader is linked, a planet stays a point at every size.
  let discsReady = false;

  // Where Jupiter's Galilean moons stand in front of it and cast shadow transits onto its cloud bands.
  // A hidden or eclipsed moon lies beyond Jupiter and does neither.
  function moonsOnJupiter(ephemeris) {
    const jupiter = ephemeris.byId('jupiter');
    const resolved = aFlags[JUPITER * 4 + 3] > 0;
    for (let k = 0; k < MOONS.length; k++) {
      const i = MOONS[k];
      const def = PLANET_DEFS[i];
      const b = ephemeris.byId(def.id);
      const transit = discUniforms.uTransit.value[k];
      const shadow = discUniforms.uShadow.value[k];
      transit.set(0, 0, -1, 0);
      shadow.set(0, 0, 0, -1);
      if (!resolved || !jupiter || !(jupiter.distAu > 0) || !b || !(b.distAu > 0) || b.hidden || b.eclipsed) continue;

      const rx = b.pos[0] * b.distAu - jupiter.pos[0] * jupiter.distAu;
      const ry = b.pos[1] * b.distAu - jupiter.pos[1] * jupiter.distAu;
      const rz = b.pos[2] * b.distAu - jupiter.pos[2] * jupiter.distAu;
      const s = jupiter.toSun;
      if (rx * s[0] + ry * s[1] + rz * s[2] > 0) {
        // Compute small vector difference in Float64 before uploading to the shader.
        const m = jupiter.bodyToEqj;
        const unit = KM_PER_AU / PLANET_DEFS[JUPITER].eqKm;
        shadow.set(
          (m[0] * rx + m[3] * ry + m[6] * rz) * unit,
          (m[1] * rx + m[4] * ry + m[7] * rz) * unit,
          (m[2] * rx + m[5] * ry + m[8] * rz) * unit,
          def.eqKm / PLANET_DEFS[JUPITER].eqKm,
        );
      }

      if (b.distAu >= jupiter.distAu) continue;
      const jp = drawnPos[JUPITER];
      const mp = drawnPos[i];
      tangentBasis(jp, eastTmp, northTmp);
      const tanR = Math.tan(drawnAngR[JUPITER]);
      const denom = (mp[0] * jp[0] + mp[1] * jp[1] + mp[2] * jp[2]) * tanR;
      if (denom <= 1e-9) continue;
      const inv = 1 / denom;
      const dx = (mp[0] * eastTmp[0] + mp[1] * eastTmp[1] + mp[2] * eastTmp[2]) * inv;
      const dy = (mp[0] * northTmp[0] + mp[1] * northTmp[1] + mp[2] * northTmp[2]) * inv;
      const r = Math.tan(drawnAngR[i]) / tanR;
      if (Math.hypot(dx, dy) >= 1 + r) continue;
      transit.set(dx, dy, r, aFlags[i * 4 + 3] > 0 ? aFlags[i * 4 + 1] : 0);
      // Suppress unresolved additive point directly in front of Jupiter's bright disc.
      if (Math.hypot(dx, dy) < 1) ptFade[i] = 0;
    }
  }

  return {
    points,
    discs,
    defs: PLANET_DEFS,
    count: COUNT,
    indexById,
    drawnPos,
    drawnAngR,
    showDiscs() { discsReady = true; },
    setPixelRatio(r) { ptUniforms.uPixelRatio.value = r; },
    setMoon(dir, chord) {
      ptUniforms.uMoonDir.value.set(dir[0], dir[1], dir[2]);
      ptUniforms.uMoonChord.value = chord;
    },
    // Updates both draw calls in place. Zero allocations.
    update(ephemeris, moonBody, moonDrawnR, enlargeActive, fovDeg, heightPx, limit, fovLimit, atmosphere) {
      ptUniforms.uLimit.value = limit;
      ptUniforms.uFovLimit.value = fovLimit;
      ptUniforms.uExtinction.value = atmosphere ? 1 : 0;
      discUniforms.uExtinction.value = atmosphere ? 1 : 0;

      const jupiter = ephemeris.byId('jupiter');
      const halfHeightTan = (heightPx * 0.5) / Math.tan((fovDeg * 0.5) * RAD);
      const scale = enlargeActive ? ENLARGE_FACTOR : 1.0;

      for (let i = 0; i < COUNT; i++) {
        const def = PLANET_DEFS[i];
        const b = ephemeris.byId(def.id);
        const i3 = i * 3;
        const i4 = i * 4;

        const dp = drawnPos[i];
        const placed = b && b.distAu > 0;
        if (placed) {
          // Compute drawn EQJ unit direction (enlarge Galilean offsets from Jupiter when active).
          if (enlargeActive && b.parent === 'jupiter' && jupiter && jupiter.distAu > 0) {
            const jx = jupiter.pos[0], jy = jupiter.pos[1], jz = jupiter.pos[2];
            let x = jx + (b.pos[0] - jx) * ENLARGE_FACTOR;
            let y = jy + (b.pos[1] - jy) * ENLARGE_FACTOR;
            let z = jz + (b.pos[2] - jz) * ENLARGE_FACTOR;
            const n = Math.hypot(x, y, z) || 1;
            dp[0] = x / n;
            dp[1] = y / n;
            dp[2] = z / n;
          } else {
            dp[0] = b.pos[0];
            dp[1] = b.pos[1];
            dp[2] = b.pos[2];
          }
        }

        // Placed first: the ring around a chosen moon still marks it while it cannot be seen.
        if (!placed || b.hidden || b.eclipsed) {
          ptMag[i] = 99;
          ptFade[i] = 0;
          aFlags[i4 + 1] = 0;
          aFlags[i4 + 3] = 0;
          radiusPxArr[i] = 0;
          pointWeightArr[i] = 0;
          drawnAngR[i] = 0;
          continue;
        }

        const angR = Math.min(b.angRadius * scale, 0.25);
        drawnAngR[i] = angR;
        const tanR = Math.tan(angR);
        const radiusPx = tanR * halfHeightTan;
        const w = discsReady ? smoothstep(0.75, 2.0, radiusPx) : 0;
        const ptW = 1 - w;
        radiusPxArr[i] = radiusPx;
        pointWeightArr[i] = ptW;

        ptPos[i3] = dp[0];
        ptPos[i3 + 1] = dp[1];
        ptPos[i3 + 2] = dp[2];
        ptMag[i] = b.mag;
        ptFade[i] = ptW;

        const drawDisc = w > 0 && (fovDeg < 10 || starVisible(b.mag, limit, fovLimit));
        aFlags[i4 + 1] = w;
        aFlags[i4 + 3] = drawDisc ? 1 : 0;

        if (!drawDisc) continue;

        tangentBasis(dp, eastTmp, northTmp);
        aCenter[i3] = dp[0];
        aCenter[i3 + 1] = dp[1];
        aCenter[i3 + 2] = dp[2];
        aEast[i3] = eastTmp[0];
        aEast[i3 + 1] = eastTmp[1];
        aEast[i3 + 2] = eastTmp[2];
        aNorth[i3] = northTmp[0];
        aNorth[i3 + 1] = northTmp[1];
        aNorth[i3 + 2] = northTmp[2];

        const m = b.bodyToEqj;
        aBodyX[i3] = m[0]; aBodyX[i3 + 1] = m[3]; aBodyX[i3 + 2] = m[6];
        aBodyY[i3] = m[1]; aBodyY[i3 + 1] = m[4]; aBodyY[i3 + 2] = m[7];
        aBodyZ[i3] = m[2]; aBodyZ[i3 + 1] = m[5]; aBodyZ[i3 + 2] = m[8];

        aToSun[i3] = b.toSun[0];
        aToSun[i3 + 1] = b.toSun[1];
        aToSun[i3 + 2] = b.toSun[2];
        aParams[i4] = tanR;

        // Moon occluder in this planet's local units (computed in Float64).
        if (moonBody && moonBody.distAu > 0 && moonBody.distAu < b.distAu) {
          const mp = moonBody.pos;
          const denom = mp[0] * dp[0] + mp[1] * dp[1] + mp[2] * dp[2];
          if (denom > 0.1) {
            const inv = 1 / (denom * tanR);
            const dx = (mp[0] * eastTmp[0] + mp[1] * eastTmp[1] + mp[2] * eastTmp[2]) * inv;
            const dy = (mp[0] * northTmp[0] + mp[1] * northTmp[1] + mp[2] * northTmp[2]) * inv;
            const r = Math.tan(moonDrawnR) / tanR;
            const ext = aFlags[i4 + 2];
            if (Math.hypot(dx, dy) <= ext + r + 0.1) {
              aOccluder[i3] = dx;
              aOccluder[i3 + 1] = dy;
              aOccluder[i3 + 2] = r;
            } else {
              aOccluder[i3 + 2] = -1;
            }
          } else {
            aOccluder[i3 + 2] = -1;
          }
        } else {
          aOccluder[i3 + 2] = -1;
        }
      }

      moonsOnJupiter(ephemeris);

      ptPosAttr.needsUpdate = true;
      ptMagAttr.needsUpdate = true;
      ptFadeAttr.needsUpdate = true;
      centerAttr.needsUpdate = true;
      eastAttr.needsUpdate = true;
      northAttr.needsUpdate = true;
      bodyXAttr.needsUpdate = true;
      bodyYAttr.needsUpdate = true;
      bodyZAttr.needsUpdate = true;
      toSunAttr.needsUpdate = true;
      paramsAttr.needsUpdate = true;
      flagsAttr.needsUpdate = true;
      occAttr.needsUpdate = true;
    },
    drawnPosition(id, out) {
      const i = indexById.get(id);
      // All zero until the body has been placed once. A moon that is not drawn still has a place.
      if (i === undefined || !drawnPos[i].some(Boolean)) return false;
      const dp = drawnPos[i];
      out[0] = dp[0];
      out[1] = dp[1];
      out[2] = dp[2];
      return true;
    },
    getInfo(id, out) {
      const i = indexById.get(id);
      if (i === undefined) return false;
      out.radiusPx = radiusPxArr[i];
      out.pointWeight = pointWeightArr[i];
      out.pos = drawnPos[i];
      out.angRadius = drawnAngR[i];
      return true;
    },
  };
}
