// Comets and asteroids renderer (M7 Slice 7c):
//   - 1 Points draw call (reusing M3 star shader compiled STEADY) for nuclei & asteroids
//   - 1 Mesh draw call for comet anti-solar ion tails and curved dust tails
//   - Preallocated coma array fed straight into deep-sky.js's trailing coma slots
import * as THREE from 'three';
import { KM_PER_AU } from '../data/bodies.js';
import { glowLuminance, meanBrightnessNl } from '../astro/surface-brightness.js';
import { EXTINCTION_GLSL, f } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';
import { createStarShaderMaterial } from './stars.js';

const MU_AU = 0.01720209895 * 0.01720209895; // Gaussian gravitational constant squared (AU^3/day^2)
const COMA_DIAM_KM = 100000; // illustrative coma diameter
const ION_TAIL_LEN_AU = 0.1; // scaled by 1 / r
const DUST_TAU_MAX = 40; // days
const TAIL_SEGMENTS = 12; // ribbon steps per tail
const TAIL_LIGHT_SHARE = 0.4; // tails share 40% of coma flux
const RAD_TO_DEG = 180 / Math.PI;
const ARCMIN_PER_RAD = (180 * 60) / Math.PI;

const CURVE_GAIN_AT_65 = glowLuminance(1, 0, 6.5);
const CURVE_POWER = Math.log2(glowLuminance(2, 0, 6.5) / CURVE_GAIN_AT_65);

const ION_COLOR = [0.94, 1.00, 1.08];
const DUST_COLOR = [1.06, 1.00, 0.90];
const COMET_COLOR = [0.96, 1.00, 1.02];
const ASTEROID_COLOR = [1.02, 0.99, 0.93];

const tailVertexShader = /* glsl */ `
  attribute vec3 aColor;
  attribute vec2 aUv;       // x = along tail [0..1], y = across [-1..1]
  attribute float aMeanNl;

  varying vec3 vColor;
  varying vec2 vUv;
  varying vec3 vEqj;
  varying vec3 vWorld;
  varying float vMeanNl;

  void main() {
    vColor = aColor;
    vUv = aUv;
    vEqj = position;
    vWorld = mat3(modelMatrix) * position;
    vMeanNl = aMeanNl;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const tailFragmentShader = /* glsl */ `
  uniform float uSkyNl;
  uniform float uSkyPow;
  uniform float uGlowGain;
  uniform float uTwilight;
  uniform float uExtinction;
  uniform vec3 uMoonDir;
  uniform float uMoonChord;

  varying vec3 vColor;
  varying vec2 vUv;
  varying vec3 vEqj;
  varying vec3 vWorld;
  varying float vMeanNl;

  ${EXTINCTION_GLSL}

  void main() {
    if (uTwilight <= 0.0 || vMeanNl <= 0.0) discard;
    if (uMoonChord > 0.0 && length(normalize(vEqj) - uMoonDir) < uMoonChord) discard;

    float along = exp(-3.2 * vUv.x) * (1.0 - smoothstep(0.75, 1.0, vUv.x));
    float across = exp(-4.5 * vUv.y * vUv.y) * (1.0 - smoothstep(0.72, 1.0, abs(vUv.y)));
    float b = vMeanNl * 6.5 * along * across;
    float lum = uGlowGain * (pow(uSkyNl + b, ${f(CURVE_POWER)}) - uSkyPow);
    if (lum <= 0.0) discard;

    vec3 w = normalize(vWorld);
    float altDeg = degrees(asin(clamp(w.y, -1.0, 1.0)));
    float x = mix(1.0, airmass(altDeg), uExtinction);
    vec3 ext = pow(vec3(10.0), -0.4 * K_RGB * (x - 1.0));
    gl_FragColor = vec4(vColor * (lum * uTwilight) * ext, 1.0);
  }
`;

function norm3(v, out) {
  const l = Math.hypot(v[0], v[1], v[2]);
  if (l < 1e-12) return false;
  out[0] = v[0] / l;
  out[1] = v[1] / l;
  out[2] = v[2] / l;
  return true;
}

function cross3(a, b, out) {
  out[0] = a[1] * b[2] - a[2] * b[1];
  out[1] = a[2] * b[0] - a[0] * b[2];
  out[2] = a[0] * b[1] - a[1] * b[0];
}

// Compute tangent-space position angle (east from north, 0..360) of unit direction d from point p.
function paDegAt(p, d) {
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
  const nx = -p[2] * ey;
  const ny = p[2] * ex;
  const nz = p[0] * ey - p[1] * ex;
  const ve = d[0] * ex + d[1] * ey;
  const vn = d[0] * nx + d[1] * ny + d[2] * nz;
  return (Math.atan2(ve, vn) * RAD_TO_DEG + 360) % 360;
}

export function createSmallBodiesRenderer(smallBodies, { maxPointSize = 64, maxComas = 12 } = {}) {
  const bodies = smallBodies.bodies;
  const count = bodies.length;
  const cometIndices = [];
  for (let i = 0; i < count; i++) {
    if (bodies[i].type === 'comet') cometIndices.push(i);
  }
  const cometCount = cometIndices.length;

  // ── 1. Nucleus / asteroid steady points ────────────────────────────────────
  const ptPos = new Float32Array(Math.max(1, count) * 3);
  const ptColor = new Float32Array(Math.max(1, count) * 3);
  const ptMag = new Float32Array(Math.max(1, count));
  const ptFade = new Float32Array(Math.max(1, count));
  for (let i = 0; i < count; i++) {
    const col = bodies[i].type === 'comet' ? COMET_COLOR : ASTEROID_COLOR;
    ptColor[i * 3] = col[0];
    ptColor[i * 3 + 1] = col[1];
    ptColor[i * 3 + 2] = col[2];
    ptMag[i] = 99;
    ptFade[i] = 1;
  }
  const ptPosAttr = new THREE.BufferAttribute(ptPos, 3);
  const ptMagAttr = new THREE.BufferAttribute(ptMag, 1);
  const ptGeom = new THREE.BufferGeometry();
  ptGeom.setAttribute('position', ptPosAttr);
  ptGeom.setAttribute('aColor', new THREE.BufferAttribute(ptColor, 3));
  ptGeom.setAttribute('aMag', ptMagAttr);
  ptGeom.setAttribute('aFade', new THREE.BufferAttribute(ptFade, 1));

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
  points.renderOrder = LAYERS.BODIES - 1;
  points.frustumCulled = false;

  // ── 2. Ion + dust tails (one ribbon mesh, 2 tails per comet) ───────────────
  const tailsTotal = cometCount * 2;
  const vertsPerTail = (TAIL_SEGMENTS + 1) * 2;
  const idxPerTail = TAIL_SEGMENTS * 6;
  const tPos = new Float32Array(Math.max(1, tailsTotal * vertsPerTail) * 3);
  const tCol = new Float32Array(Math.max(1, tailsTotal * vertsPerTail) * 3);
  const tUv = new Float32Array(Math.max(1, tailsTotal * vertsPerTail) * 2);
  const tNl = new Float32Array(Math.max(1, tailsTotal * vertsPerTail));
  const tIdx = new Uint16Array(Math.max(1, tailsTotal * idxPerTail));

  for (let t = 0; t < tailsTotal; t++) {
    const vBase = t * vertsPerTail;
    const iBase = t * idxPerTail;
    for (let s = 0; s < TAIL_SEGMENTS; s++) {
      const a = vBase + s * 2;
      tIdx[iBase + s * 6] = a;
      tIdx[iBase + s * 6 + 1] = a + 1;
      tIdx[iBase + s * 6 + 2] = a + 2;
      tIdx[iBase + s * 6 + 3] = a + 2;
      tIdx[iBase + s * 6 + 4] = a + 1;
      tIdx[iBase + s * 6 + 5] = a + 3;
    }
  }

  const tPosAttr = new THREE.BufferAttribute(tPos, 3);
  const tColAttr = new THREE.BufferAttribute(tCol, 3);
  const tUvAttr = new THREE.BufferAttribute(tUv, 2);
  const tNlAttr = new THREE.BufferAttribute(tNl, 1);
  const tailGeom = new THREE.BufferGeometry();
  tailGeom.setAttribute('position', tPosAttr);
  tailGeom.setAttribute('aColor', tColAttr);
  tailGeom.setAttribute('aUv', tUvAttr);
  tailGeom.setAttribute('aMeanNl', tNlAttr);
  tailGeom.setIndex(new THREE.BufferAttribute(tIdx, 1));
  tailGeom.setDrawRange(0, 0);

  const tailUniforms = {
    uSkyNl: { value: 102 },
    uSkyPow: { value: 102 ** CURVE_POWER },
    uGlowGain: { value: CURVE_GAIN_AT_65 },
    uTwilight: { value: 1 },
    uExtinction: { value: 1 },
    uMoonDir: { value: new THREE.Vector3(1, 0, 0) },
    uMoonChord: { value: -1 },
  };
  const tailMat = new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: tailUniforms,
    vertexShader: tailVertexShader,
    fragmentShader: tailFragmentShader,
  });
  const tails = new THREE.Mesh(tailGeom, tailMat);
  tails.renderOrder = LAYERS.DEEP_SKY;
  tails.frustumCulled = false;

  // Preallocated coma entries fed to deepSky.setComas().
  const comas = Array.from({ length: Math.min(maxComas, Math.max(1, cometCount)) }, () => ({
    pos: new Float64Array(3),
    radiusRad: 0,
    meanNl: 0,
    color: COMET_COLOR,
  }));
  let comaCount = 0;

  // Preallocated direction telemetry per comet for test-hook.js smallBody(id).
  const tailPa = new Map();
  for (let i = 0; i < cometCount; i++) {
    tailPa.set(bodies[cometIndices[i]].id, { ionPaDeg: null, dustPaDeg: null, sunPaDeg: null });
  }

  // Scratch vectors (zero per-frame heap allocations).
  const earthPos = [0, 0, 0];
  const antiSun = [0, 0, 0];
  const tangVel = [0, 0, 0];
  const ptSpace = [0, 0, 0];
  const dirA = [0, 0, 0];
  const dirB = [0, 0, 0];
  const side = [0, 0, 0];
  const spine = Array.from({ length: TAIL_SEGMENTS + 1 }, () => new Float64Array(3));

  function writeRibbon(slot, pts, halfWidthRad0, halfWidthRad1, color, meanNl) {
    const vBase = slot * vertsPerTail;
    for (let s = 0; s <= TAIL_SEGMENTS; s++) {
      const u = s / TAIL_SEGMENTS;
      const cur = pts[s];
      const next = pts[Math.min(TAIL_SEGMENTS, s + 1)];
      const prev = pts[Math.max(0, s - 1)];
      dirA[0] = next[0] - prev[0];
      dirA[1] = next[1] - prev[1];
      dirA[2] = next[2] - prev[2];
      cross3(cur, dirA, side);
      if (!norm3(side, side)) {
        side[0] = 0;
        side[1] = 0;
        side[2] = 1;
      }
      const hw = halfWidthRad0 + (halfWidthRad1 - halfWidthRad0) * u;
      for (let k = 0; k < 2; k++) {
        const sign = k === 0 ? -1 : 1;
        const vi = vBase + s * 2 + k;
        tPos[vi * 3] = cur[0] + side[0] * hw * sign;
        tPos[vi * 3 + 1] = cur[1] + side[1] * hw * sign;
        tPos[vi * 3 + 2] = cur[2] + side[2] * hw * sign;
        tCol[vi * 3] = color[0];
        tCol[vi * 3 + 1] = color[1];
        tCol[vi * 3 + 2] = color[2];
        tUv[vi * 2] = u;
        tUv[vi * 2 + 1] = sign;
        tNl[vi] = meanNl;
      }
    }
  }

  function update() {
    let writtenTails = 0;
    comaCount = 0;

    for (let i = 0; i < count; i++) {
      const b = bodies[i];
      const valid = b.distAu > 0 && b.validity !== 'none' && b.mag !== null;
      ptPos[i * 3] = b.pos[0];
      ptPos[i * 3 + 1] = b.pos[1];
      ptPos[i * 3 + 2] = b.pos[2];
      ptMag[i] = valid ? b.mag : 99;

      if (b.type !== 'comet') continue;
      const paRec = tailPa.get(b.id);
      if (!valid || !(b.sunDistAu > 0)) {
        paRec.ionPaDeg = null;
        paRec.dustPaDeg = null;
        paRec.sunPaDeg = null;
        continue;
      }

      // Earth position in EQJ AU: helio - delta*pos.
      earthPos[0] = b.helio[0] - b.pos[0] * b.distAu;
      earthPos[1] = b.helio[1] - b.pos[1] * b.distAu;
      earthPos[2] = b.helio[2] - b.pos[2] * b.distAu;
      antiSun[0] = -b.toSun[0];
      antiSun[1] = -b.toSun[1];
      antiSun[2] = -b.toSun[2];

      // Coma glow (illustrative 100,000 km diameter).
      const comaDiamRad = 2 * Math.atan(COMA_DIAM_KM / (2 * b.distAu * KM_PER_AU));
      const comaArcmin = Math.max(0.5, comaDiamRad * ARCMIN_PER_RAD);
      // Wait: check if coma uses mean brightness cleanly; match design illustrative 100,000 km sphere.
      const comaMeanNl = meanBrightnessNl(b.mag, comaArcmin, comaArcmin);
      if (comaCount < comas.length) {
        const c = comas[comaCount++];
        c.pos[0] = b.pos[0];
        c.pos[1] = b.pos[1];
        c.pos[2] = b.pos[2];
        c.radiusRad = 0.5 * comaDiamRad;
        c.meanNl = comaMeanNl * (1 - TAIL_LIGHT_SHARE);
      }

      // Sun direction on screen from nucleus.
      paRec.sunPaDeg = paDegAt(b.pos, b.toSun);

      // Ion tail: slender straight anti-solar ray in 3D space (length 0.1 AU / r).
      const ionLenAu = ION_TAIL_LEN_AU / Math.max(0.2, b.sunDistAu);
      for (let s = 0; s <= TAIL_SEGMENTS; s++) {
        const f = s / TAIL_SEGMENTS;
        ptSpace[0] = b.helio[0] + antiSun[0] * ionLenAu * f - earthPos[0];
        ptSpace[1] = b.helio[1] + antiSun[1] * ionLenAu * f - earthPos[1];
        ptSpace[2] = b.helio[2] + antiSun[2] * ionLenAu * f - earthPos[2];
        norm3(ptSpace, spine[s]);
      }
      const ionArcmin = Math.max(1, Math.acos(Math.max(-1, Math.min(1,
        spine[0][0] * spine[TAIL_SEGMENTS][0] + spine[0][1] * spine[TAIL_SEGMENTS][1] + spine[0][2] * spine[TAIL_SEGMENTS][2],
      ))) * ARCMIN_PER_RAD);
      const ionWidth0 = Math.max(comaDiamRad * 0.25, 0.0004);
      const ionWidth1 = Math.max(ionWidth0 * 2.5, (ionArcmin / ARCMIN_PER_RAD) * 0.045);
      const ionAreaNl = meanBrightnessNl(b.mag - 2.5 * Math.log10(TAIL_LIGHT_SHARE * 0.5), ionArcmin, Math.max(0.5, ionWidth1 * 2 * ARCMIN_PER_RAD));
      writeRibbon(writtenTails++, spine, ionWidth0, ionWidth1, ION_COLOR, ionAreaNl);
      dirB[0] = spine[TAIL_SEGMENTS][0] - spine[0][0];
      dirB[1] = spine[TAIL_SEGMENTS][1] - spine[0][1];
      dirB[2] = spine[TAIL_SEGMENTS][2] - spine[0][2];
      paRec.ionPaDeg = norm3(dirB, dirB) ? paDegAt(b.pos, dirB) : null;

      // Dust tail: curved syndyne using radial radiation pressure + trailing angular momentum lag.
      const g = (0.5 * MU_AU) / Math.max(0.04, b.sunDistAu * b.sunDistAu);
      const vDotR = b.vel[0] * antiSun[0] + b.vel[1] * antiSun[1] + b.vel[2] * antiSun[2];
      tangVel[0] = b.vel[0] - antiSun[0] * vDotR;
      tangVel[1] = b.vel[1] - antiSun[1] * vDotR;
      tangVel[2] = b.vel[2] - antiSun[2] * vDotR;
      const w = Math.hypot(tangVel[0], tangVel[1], tangVel[2]) / Math.max(0.2, b.sunDistAu);
      norm3(tangVel, tangVel);
      for (let s = 0; s <= TAIL_SEGMENTS; s++) {
        const tau = (s / TAIL_SEGMENTS) * DUST_TAU_MAX;
        const dr = 0.5 * g * tau * tau;
        const dt = (g * w * tau * tau * tau) / 3;
        ptSpace[0] = b.helio[0] + antiSun[0] * dr - tangVel[0] * dt - earthPos[0];
        ptSpace[1] = b.helio[1] + antiSun[1] * dr - tangVel[1] * dt - earthPos[1];
        ptSpace[2] = b.helio[2] + antiSun[2] * dr - tangVel[2] * dt - earthPos[2];
        norm3(ptSpace, spine[s]);
      }
      const dustArcmin = Math.max(1, Math.acos(Math.max(-1, Math.min(1,
        spine[0][0] * spine[TAIL_SEGMENTS][0] + spine[0][1] * spine[TAIL_SEGMENTS][1] + spine[0][2] * spine[TAIL_SEGMENTS][2],
      ))) * ARCMIN_PER_RAD);
      const dustWidth0 = Math.max(comaDiamRad * 0.45, 0.0003);
      const dustWidth1 = Math.max(dustWidth0 * 3.5, dustArcmin / ARCMIN_PER_RAD * 0.14);
      const dustAreaNl = meanBrightnessNl(b.mag - 2.5 * Math.log10(TAIL_LIGHT_SHARE * 0.5), dustArcmin, Math.max(0.5, dustWidth1 * 2 * ARCMIN_PER_RAD));
      writeRibbon(writtenTails++, spine, dustWidth0, dustWidth1, DUST_COLOR, dustAreaNl);
      dirB[0] = spine[TAIL_SEGMENTS][0] - spine[0][0];
      dirB[1] = spine[TAIL_SEGMENTS][1] - spine[0][1];
      dirB[2] = spine[TAIL_SEGMENTS][2] - spine[0][2];
      paRec.dustPaDeg = norm3(dirB, dirB) ? paDegAt(b.pos, dirB) : null;
    }

    ptPosAttr.needsUpdate = true;
    ptMagAttr.needsUpdate = true;
    tPosAttr.needsUpdate = true;
    tColAttr.needsUpdate = true;
    tUvAttr.needsUpdate = true;
    tNlAttr.needsUpdate = true;
    tailGeom.setDrawRange(0, writtenTails * idxPerTail);
    tails.visible = writtenTails > 0;
  }

  return {
    objects: [points, tails],
    get comas() { return comas; },
    get comaCount() { return comaCount; },
    update,
    setPixelRatio(ratio) {
      ptUniforms.uPixelRatio.value = Math.max(1, ratio || 1);
    },
    setLimits(limit, fovLimit) {
      ptUniforms.uLimit.value = limit;
      ptUniforms.uFovLimit.value = fovLimit;
    },
    setSky({ skyNl, twilight, air }) {
      const s = Math.max(0, skyNl);
      tailUniforms.uSkyNl.value = s;
      tailUniforms.uSkyPow.value = s ** CURVE_POWER;
      tailUniforms.uTwilight.value = twilight;
      tailUniforms.uExtinction.value = air ? 1 : 0;
      ptUniforms.uExtinction.value = air ? 1 : 0;
    },
    setMoon(dir, chord) {
      ptUniforms.uMoonDir.value.set(dir[0], dir[1], dir[2]);
      ptUniforms.uMoonChord.value = chord;
      tailUniforms.uMoonDir.value.set(dir[0], dir[1], dir[2]);
      tailUniforms.uMoonChord.value = chord;
    },
    setVisible(visible) {
      points.visible = visible;
      if (!visible) tails.visible = false;
    },
    tailInfo(id) {
      return tailPa.get(id) ?? null;
    },
    dispose() {
      ptGeom.dispose();
      ptMat.dispose();
      tailGeom.dispose();
      tailMat.dispose();
    },
  };
}
