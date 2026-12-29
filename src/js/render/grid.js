// Full-screen exact-distance sky coordinate grids and reference lines (M8 Slice 8a).
// One draw call total when any line/grid is enabled; zero draw calls when all are off.
// Exact analytical pixel distance abs(F)/length(g) avoids fwidth wrap seams at 0h/180 deg.
import * as THREE from 'three';
import { EQJ_TO_GAL } from '../astro/galactic.js';
import { gridLevel } from './grid-spec.js';
import { LAYERS, OVERLAY } from './layers.js';

const DEG = Math.PI / 180;
const HALF_PI = Math.PI * 0.5;
const TINT = [0.97, 1.00, 1.04];

// Row-major world (+X East, +Y Up, +Z South) -> horizontal (x North, y East, z Up).
// Reflection is intentional for reading compass azimuth clockwise.
const WORLD_TO_HOR = new THREE.Matrix3().set(
  0, 0, -1,
  1, 0, 0,
  0, 1, 0,
);

const vertexShader = /* glsl */ `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uRight;
  uniform vec3 uUp;
  uniform vec3 uForward;
  uniform float uTanX;
  uniform float uTanY;
  uniform vec2 uViewportPx;
  uniform float uPixelRatio;

  uniform mat3 uWorldToEqd;
  uniform mat3 uWorldToGal;
  uniform mat3 uWorldToHor;
  uniform vec3 uEclPoleEqd;
  uniform float uMonthLon[12];

  uniform float uEquator;
  uniform float uEcliptic;
  uniform float uMeridian;
  uniform float uGridEq;
  uniform float uGridHor;
  uniform float uGridGal;

  uniform float uStepRad;
  uniform float uCoarseRad;
  uniform float uFineFade;
  uniform float uDaylight;

  varying vec2 vNdc;

  float cov(float px) {
    float halfW = 0.5 * uPixelRatio;
    return clamp(halfW + 0.5 - px, 0.0, 1.0);
  }

  float gridCoverage(vec3 r, vec3 dx, vec3 dy, float stepRad, float coarseRad, float fineFade) {
    float rLen = length(r);
    vec3 u = r / rLen;
    float lon = atan(u.y, u.x);
    float lat = asin(clamp(u.z, -1.0, 1.0));
    float dxLen = max(length(dx), 1e-9);

    // Nearest meridian great circle.
    float kLon = floor(lon / stepRad + 0.5);
    float a = kLon * stepRad;
    vec3 nMer = vec3(-sin(a), cos(a), 0.0);
    float pxMer = abs(dot(r, nMer)) / max(length(vec2(dot(dx, nMer), dot(dy, nMer))), 1e-9);
    float isCoarseLon = step(abs(mod(abs(kLon) + 0.001, max(1.0, floor(coarseRad / stepRad + 0.5)))), 0.01);
    float is90 = step(abs(mod(abs(a) + 0.001, ${HALF_PI.toFixed(7)})), 0.01);
    float spacingPx = stepRad * max(cos(lat), 0.0) * rLen / dxLen;
    float crowd = mix(smoothstep(10.0 * uPixelRatio, 28.0 * uPixelRatio, spacingPx), 1.0, is90);
    float merA = cov(pxMer) * crowd * mix(fineFade, 1.0, isCoarseLon);

    // Nearest parallel small circle (skip poles).
    float kLat = floor(lat / stepRad + 0.5);
    float phi = kLat * stepRad;
    float parA = 0.0;
    if (abs(phi) < 1.569) {
      float s = sin(phi);
      float F = r.z - s * rLen;
      vec2 g = vec2(dx.z - s * dot(r, dx) / rLen, dy.z - s * dot(r, dy) / rLen);
      float pxPar = abs(F) / max(length(g), 1e-9);
      float isCoarseLat = step(abs(mod(abs(kLat) + 0.001, max(1.0, floor(coarseRad / stepRad + 0.5)))), 0.01);
      parA = cov(pxPar) * mix(fineFade, 1.0, isCoarseLat);
    }

    return max(merA, parA);
  }

  void main() {
    float sx = vNdc.x * uTanX;
    float sy = vNdc.y * uTanY;
    vec3 rW = uForward + sx * uRight + sy * uUp;
    // Discard below -10 deg altitude where ground occludes anyway.
    if (rW.y / length(rW) < -0.17365) discard;

    vec3 dxW = (2.0 * uTanX / uViewportPx.x) * uRight;
    vec3 dyW = (2.0 * uTanY / uViewportPx.y) * uUp;

    float light = 0.0;
    float period = max(uStepRad / 5.0, 0.004);

    if (uGridEq > 0.0 || uEquator > 0.0 || uEcliptic > 0.0) {
      vec3 r = uWorldToEqd * rW;
      vec3 dx = uWorldToEqd * dxW;
      vec3 dy = uWorldToEqd * dyW;

      if (uGridEq > 0.0) {
        light = max(light, 0.011 * gridCoverage(r, dx, dy, uStepRad, uCoarseRad, uFineFade));
      }
      if (uEquator > 0.0) {
        float px = abs(r.z) / max(length(vec2(dx.z, dy.z)), 1e-9);
        light = max(light, 0.022 * cov(px));
      }
      if (uEcliptic > 0.0) {
        float F = dot(r, uEclPoleEqd);
        float px = abs(F) / max(length(vec2(dot(dx, uEclPoleEqd), dot(dy, uEclPoleEqd))), 1e-9);
        if (px < 7.5 * uPixelRatio) {
          // Ecliptic basis: x = vernal equinox (1,0,0), y = cross(uEclPoleEqd, x).
          vec3 eX = normalize(vec3(1.0, 0.0, 0.0) - uEclPoleEqd * uEclPoleEqd.x);
          vec3 eY = cross(uEclPoleEqd, eX);
          float lon = atan(dot(r, eY), dot(r, eX));
          float dash = step(0.3333, fract(lon / period)); // long dash 2:1
          light = max(light, 0.022 * cov(px) * dash);

          // 12 month ticks along the ecliptic (±6 CSS px).
          float tickPx = 6.0 * uPixelRatio;
          if (px <= tickPx) {
            float rLen = length(r);
            float lonDeg = mod(degrees(lon) + 360.0, 360.0);
            for (int i = 0; i < 12; i++) {
              float dDeg = abs(lonDeg - uMonthLon[i]);
              if (dDeg > 180.0) dDeg = 360.0 - dDeg;
              if (dDeg < 2.0) {
                float mRad = radians(uMonthLon[i]);
                vec3 nTick = -sin(mRad) * eX + cos(mRad) * eY;
                float tPx = abs(dot(r, nTick)) / max(length(vec2(dot(dx, nTick), dot(dy, nTick))), 1e-9);
                float endMask = 1.0 - smoothstep(tickPx - 0.5, tickPx + 0.5, px);
                light = max(light, 0.022 * cov(tPx) * endMask);
              }
            }
          }
        }
      }
    }

    if (uGridHor > 0.0 || uMeridian > 0.0) {
      vec3 r = uWorldToHor * rW;
      vec3 dx = uWorldToHor * dxW;
      vec3 dy = uWorldToHor * dyW;
      if (uGridHor > 0.0) {
        light = max(light, 0.011 * gridCoverage(r, dx, dy, uStepRad, uCoarseRad, uFineFade));
      }
      if (uMeridian > 0.0) {
        // Meridian is the y = 0 plane in horizontal frame (x North, y East, z Up).
        float px = abs(r.y) / max(length(vec2(dx.y, dy.y)), 1e-9);
        float alt = atan(r.z, abs(r.x));
        float dash = step(0.5, fract(alt / period)); // short dash 1:1
        light = max(light, 0.018 * cov(px) * dash);
      }
    }

    if (uGridGal > 0.0) {
      vec3 r = uWorldToGal * rW;
      vec3 dx = uWorldToGal * dxW;
      vec3 dy = uWorldToGal * dyW;
      light = max(light, 0.011 * gridCoverage(r, dx, dy, uStepRad, uCoarseRad, uFineFade));
      float px = abs(r.z) / max(length(vec2(dx.z, dy.z)), 1e-9);
      float lon = atan(r.y, r.x);
      float p = fract(lon / (period * 1.4));
      float dash = max(step(p, 0.52), step(0.68, p) * step(p, 0.84)); // long-short
      light = max(light, 0.018 * cov(px) * dash);
    }

    if (light <= 0.0) discard;
    float gain = mix(1.0, 8.0, uDaylight);
    gl_FragColor = vec4(vec3(${TINT[0]}, ${TINT[1]}, ${TINT[2]}) * (light * gain), 1.0);
  }
`;

// Helper: store transpose of row-major Float64Array(9) into Three.js Matrix3 (column-major).
function setTransposedMat3(out, m) {
  // Three.js Matrix3.set() accepts arguments in row-major order.
  // Passing transpose of row-major m maps world -> frame.
  out.set(
    m[0], m[3], m[6],
    m[1], m[4], m[7],
    m[2], m[5], m[8],
  );
}

export function createGrid() {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -1, -1, 0,
     3, -1, 0,
    -1,  3, 0,
  ]), 3));

  const months = new Float32Array(12);
  const uniforms = {
    uRight: { value: new THREE.Vector3(1, 0, 0) },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uForward: { value: new THREE.Vector3(0, 0, -1) },
    uTanX: { value: 1 },
    uTanY: { value: 1 },
    uViewportPx: { value: new THREE.Vector2(1, 1) },
    uPixelRatio: { value: 1 },

    uWorldToEqd: { value: new THREE.Matrix3() },
    uWorldToGal: { value: new THREE.Matrix3() },
    uWorldToHor: { value: WORLD_TO_HOR.clone() },
    uEclPoleEqd: { value: new THREE.Vector3(0, 0.3978, 0.9175) },
    uMonthLon: { value: months },

    uEquator: { value: 0 },
    uEcliptic: { value: 0 },
    uMeridian: { value: 0 },
    uGridEq: { value: 0 },
    uGridHor: { value: 0 },
    uGridGal: { value: 0 },

    uStepRad: { value: 15 * DEG },
    uCoarseRad: { value: 15 * DEG },
    uFineFade: { value: 1 },
    uDaylight: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader,
    fragmentShader,
  });

  const object = new THREE.Mesh(geom, material);
  object.renderOrder = LAYERS.GRID;
  object.frustumCulled = false;
  object.visible = false;

  const levelTmp = { step: 15, coarse: 15, fade: 1 };
  let anyOn = false;
  let shown = true;

  function syncVisible() {
    object.visible = anyOn && shown;
  }

  // Row-major world->gal = EQJ_TO_GAL * transpose(eqjToWorld).
  const w2g = new Float64Array(9);

  return {
    object,
    setLines(s) {
      uniforms.uEquator.value = s.equator ? 1 : 0;
      uniforms.uEcliptic.value = s.ecliptic ? 1 : 0;
      uniforms.uMeridian.value = s.meridian ? 1 : 0;
      uniforms.uGridEq.value = s.gridEquatorial ? 1 : 0;
      uniforms.uGridHor.value = s.gridHorizontal ? 1 : 0;
      uniforms.uGridGal.value = s.gridGalactic ? 1 : 0;
      anyOn = Boolean(s.equator || s.ecliptic || s.meridian || s.gridEquatorial || s.gridHorizontal || s.gridGalactic);
      syncVisible();
    },
    setVisible(v) {
      shown = Boolean(v);
      syncVisible();
    },
    setSky(eqdToWorld, eqjToWorld, eclPoleEqd, tickLongitudes) {
      setTransposedMat3(uniforms.uWorldToEqd.value, eqdToWorld);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) {
          w2g[r * 3 + c] =
            EQJ_TO_GAL[r * 3 + 0] * eqjToWorld[c * 3 + 0] +
            EQJ_TO_GAL[r * 3 + 1] * eqjToWorld[c * 3 + 1] +
            EQJ_TO_GAL[r * 3 + 2] * eqjToWorld[c * 3 + 2];
        }
      }
      uniforms.uWorldToGal.value.set(
        w2g[0], w2g[1], w2g[2],
        w2g[3], w2g[4], w2g[5],
        w2g[6], w2g[7], w2g[8],
      );
      if (eclPoleEqd) uniforms.uEclPoleEqd.value.set(eclPoleEqd[0], eclPoleEqd[1], eclPoleEqd[2]);
      if (tickLongitudes) {
        for (let i = 0; i < 12; i++) months[i] = tickLongitudes[i];
      }
    },
    setView(right, up, forward, tanX, tanY, widthPx, heightPx, fovDeg, pixelRatio) {
      uniforms.uRight.value.set(right[0], right[1], right[2]);
      uniforms.uUp.value.set(up[0], up[1], up[2]);
      uniforms.uForward.value.set(forward[0], forward[1], forward[2]);
      uniforms.uTanX.value = tanX;
      uniforms.uTanY.value = tanY;
      uniforms.uViewportPx.value.set(Math.max(1, widthPx), Math.max(1, heightPx));
      uniforms.uPixelRatio.value = Math.max(1, pixelRatio || 1);
      gridLevel(fovDeg, levelTmp);
      uniforms.uStepRad.value = levelTmp.step * DEG;
      uniforms.uCoarseRad.value = levelTmp.coarse * DEG;
      uniforms.uFineFade.value = levelTmp.fade;
    },
    setDaylight(f) {
      uniforms.uDaylight.value = Math.max(0, Math.min(1, f));
    },
    dispose() {
      geom.dispose();
      material.dispose();
    },
  };
}
