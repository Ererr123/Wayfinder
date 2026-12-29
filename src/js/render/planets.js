// Planets, Pluto, and the four Galilean moons:
//   - 1 Points draw call reusing the M3 star shader compiled with STEADY (no twinkle, no spikes),
//     attenuated by (1 - w) as each body resolves into a disc.
//   - 1 Instanced quad draw call (12 instances) for oblate Minnaert-shaded discs, belts, Mars
//     polar caps, Saturn's mutual-shadow rings, Moon occultation, and fwidth limb AA.
import * as THREE from 'three';
import { starRgb } from '../astro/star-color.js';
import { BODIES, SATURN_RINGS } from '../data/bodies.js';
import { EXTINCTION_GLSL, f } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';
import { starVisible } from './star-appearance.js';
import { createStarShaderMaterial } from './stars.js';

const PLANET_DEFS = BODIES.filter((b) => b.id !== 'sun' && b.id !== 'moon');
const COUNT = PLANET_DEFS.length; // 12: Mercury..Pluto + Io..Callisto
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

  // Softened latitude band mask between loDeg and hiDeg (inclusive).
  float band(float latDeg, float loDeg, float hiDeg) {
    return smoothstep(loDeg - 1.5, loDeg + 1.5, latDeg)
      * (1.0 - smoothstep(hiDeg - 1.5, hiDeg + 1.5, latDeg));
  }

  vec3 planetAlbedo(float kind, float latDeg) {
    if (kind < 0.5) return vec3(1.08, 0.99, 0.87); // Mercury
    if (kind < 1.5) return vec3(1.05, 1.00, 0.88); // Venus
    if (kind < 2.5) { // Mars with small polar caps above 80 deg
      float cap = smoothstep(78.0, 82.0, abs(latDeg));
      return mix(vec3(1.75, 0.83, 0.45), vec3(1.0, 1.0, 1.0), cap);
    }
    if (kind < 3.5) { // Jupiter belts
      vec3 base = vec3(1.08, 0.99, 0.86);
      float belt = clamp(
        band(latDeg, 7.0, 17.0)
        + band(latDeg, -20.0, -7.0)
        + 0.5 * band(latDeg, 24.0, 31.0)
        + 0.5 * band(latDeg, -33.0, -27.0),
        0.0, 1.0
      );
      vec3 col = base * mix(vec3(1.0), vec3(0.86, 0.76, 0.62), belt);
      float polar = smoothstep(48.0, 62.0, abs(latDeg));
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      return mix(col, vec3(luma * 0.92), 0.45 * polar);
    }
    if (kind < 4.5) { // Saturn faint bands at 1/3 Jupiter's contrast
      vec3 base = vec3(1.14, 0.98, 0.72);
      float belt = clamp(
        band(latDeg, 7.0, 17.0)
        + band(latDeg, -20.0, -7.0)
        + 0.5 * band(latDeg, 24.0, 31.0)
        + 0.5 * band(latDeg, -33.0, -27.0),
        0.0, 1.0
      ) * (1.0 / 3.0);
      return base * mix(vec3(1.0), vec3(0.86, 0.76, 0.62), belt);
    }
    if (kind < 5.5) return vec3(0.72, 1.07, 1.13); // Uranus
    if (kind < 6.5) return vec3(0.62, 1.05, 1.52); // Neptune
    return vec3(1.0, 1.0, 1.0); // Pluto & Galilean moons: plain grey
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

      float latDeg = degrees(asin(clamp(pB.z / max(length(pB), 1e-6), -1.0, 1.0)));
      globeRgb = planetAlbedo(kind, latDeg) * (discLum * shade);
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

  const discUniforms = { uExtinction: { value: 1 } };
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

  return {
    points,
    discs,
    defs: PLANET_DEFS,
    count: COUNT,
    indexById,
    drawnPos,
    drawnAngR,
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

        if (!b || b.distAu <= 0 || b.hidden) {
          ptMag[i] = 99;
          ptFade[i] = 0;
          aFlags[i4 + 1] = 0;
          aFlags[i4 + 3] = 0;
          radiusPxArr[i] = 0;
          pointWeightArr[i] = 0;
          drawnAngR[i] = 0;
          continue;
        }

        // Compute drawn EQJ unit direction (enlarge Galilean offsets from Jupiter when active).
        const dp = drawnPos[i];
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

        const angR = Math.min(b.angRadius * scale, 0.25);
        drawnAngR[i] = angR;
        const tanR = Math.tan(angR);
        const radiusPx = tanR * halfHeightTan;
        const w = smoothstep(0.75, 2.0, radiusPx);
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
      if (i === undefined || drawnAngR[i] <= 0) return false;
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
