// Zero-texture, zero-network procedural 3D small-body model builder (asteroids & comets).
// Renders strictly before post.js so night-vision and tone-mapping pipelines stay intact.
import * as THREE from 'three';
import { getTexture } from '../texture-cache.js';

const TAU = Math.PI * 2;
const DEFAULT_TO_SUN = [1, 0, 0];
const DEFAULT_VELOCITY = [0, 0, 1];

// ── Deterministic hashing & seamless 3D noise ─────────────────────────────────

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(ix, iy, iz, seed) {
  let h = (
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647) +
    Math.imul(seed | 0, 1597334677)
  ) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 2147483647.5 - 1.0;
}

function noise3(x, y, z, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = n000 + (n100 - n000) * sx;
  const nx10 = n010 + (n110 - n010) * sx;
  const nx01 = n001 + (n101 - n001) * sx;
  const nx11 = n011 + (n111 - n011) * sx;
  const nxy0 = nx00 + (nx10 - nx00) * sy;
  const nxy1 = nx01 + (nx11 - nx01) * sy;
  return nxy0 + (nxy1 - nxy0) * sz;
}

function fbm3(x, y, z, seed) {
  return (
    0.50 * noise3(x, y, z, seed) +
    0.26 * noise3(x * 2.03 + 11.7, y * 2.03 + 5.3, z * 2.03 + 17.9, seed + 17) +
    0.15 * noise3(x * 4.11 + 3.1, y * 4.11 + 23.4, z * 4.11 + 7.2, seed + 37) +
    0.09 * noise3(x * 8.17 + 19.2, y * 8.17 + 2.8, z * 8.17 + 13.5, seed + 71)
  );
}

function ridgedFbm3(x, y, z, seed) {
  let sum = 0;
  let amp = 0.54;
  let freq = 1.0;
  let weight = 1.0;
  for (let i = 0; i < 4; i++) {
    const n = 1.0 - Math.abs(noise3(x * freq + i * 7.3, y * freq + i * 13.1, z * freq + i * 3.7, seed + i * 29));
    const r = n * n * weight;
    weight = Math.min(1.0, Math.max(0.25, r * 1.4));
    sum += r * amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function safeNorm3(v, fallback) {
  const x = Number.isFinite(v?.[0]) ? v[0] : fallback[0];
  const y = Number.isFinite(v?.[1]) ? v[1] : fallback[1];
  const z = Number.isFinite(v?.[2]) ? v[2] : fallback[2];
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return new THREE.Vector3(fallback[0], fallback[1], fallback[2]).normalize();
  return new THREE.Vector3(x / len, y / len, z / len);
}

// ── Shared GLSL noise snippet (no pow(neg), no reversed smoothstep, no atan) ─

const GLSL_NOISE_3D = /* glsl */ `
  float sbHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float sbNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = sbHash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = sbHash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = sbHash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = sbHash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = sbHash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = sbHash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = sbHash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = sbHash31(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);
    float nxy0 = mix(nx00, nx10, u.y);
    float nxy1 = mix(nx01, nx11, u.y);
    return mix(nxy0, nxy1, u.z);
  }

  float sbFbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * sbNoise3(p);
      p = p * 2.07 + vec3(13.1, 7.7, 19.3);
      a *= 0.5;
    }
    return v;
  }
`;

// ── Nucleus shaders (Oren-Nayar dusty charcoal regolith + icy comet vents) ────

const NUCLEUS_VERT = /* glsl */ `
  attribute float aHeight;
  attribute float aVent;

  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  varying vec3 vLocalDir;
  varying float vHeight;
  varying float vVent;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vPosWorld = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vLocalDir = normalize(position + vec3(1e-5, 0.0, 0.0));
    vHeight = aHeight;
    vVent = aVent;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const NUCLEUS_FRAG = /* glsl */ `
  uniform vec3 uToSun;
  uniform float uActivity;
  uniform float uIsComet;
  uniform float uSeedOffset;

  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;
  varying vec3 vLocalDir;
  varying float vHeight;
  varying float vVent;

  ${GLSL_NOISE_3D}

  // Oren-Nayar diffuse reflectance for dusty matte regolith (strictly clamped safe math).
  float orenNayar(vec3 n, vec3 l, vec3 v, float sigma) {
    float ndotl = max(0.0, dot(n, l));
    if (ndotl <= 0.0) return 0.0;
    float ndotv = max(0.0, dot(n, v));
    float s2 = sigma * sigma;
    float A = 1.0 - 0.5 * (s2 / (s2 + 0.33));
    float B = 0.45 * (s2 / (s2 + 0.09));

    vec3 lp = l - n * ndotl;
    vec3 vp = v - n * ndotv;
    float lpLen = length(lp);
    float vpLen = length(vp);
    float cosPhi = 0.0;
    if (lpLen > 1e-4 && vpLen > 1e-4) {
      cosPhi = max(0.0, dot(lp / lpLen, vp / vpLen));
    }

    float sinAlpha = sqrt(max(0.0, 1.0 - min(ndotl, ndotv) * min(ndotl, ndotv)));
    float tanBeta = sqrt(max(0.0, 1.0 - max(ndotl, ndotv) * max(ndotl, ndotv))) / max(0.08, max(ndotl, ndotv));
    return ndotl * (A + B * cosPhi * sinAlpha * min(tanBeta, 3.0));
  }

  void main() {
    vec3 N = normalize(vNormalWorld);
    vec3 L = normalize(uToSun);
    vec3 V = normalize(cameraPosition - vPosWorld);

    // Fine procedural regolith grain & rocky mottling (zero UV seams).
    vec3 sampleP = vLocalDir * 6.5 + vec3(uSeedOffset, uSeedOffset * 0.47, uSeedOffset * 1.13);
    float macroGrain = sbFbm3(sampleP);
    float fineGrain = sbFbm3(sampleP * 3.8 + vec3(4.2, 9.1, 2.7));
    float regolithVar = mix(0.76, 1.24, 0.62 * macroGrain + 0.38 * fineGrain);

    // Dusty matte charcoal for comets; slightly warmer silicate-grey charcoal for asteroids.
    vec3 cometBase = vec3(0.24, 0.23, 0.215);
    vec3 asteroidBase = vec3(0.32, 0.295, 0.265);
    vec3 baseAlbedo = mix(asteroidBase, cometBase, uIsComet);

    // Darken crater basins slightly; expose subtly brighter dust on sharp ridges/rims.
    float heightShade = clamp(0.84 + vHeight * 0.55, 0.58, 1.28);
    vec3 albedo = baseAlbedo * regolithVar * heightShade;

    // Active comet frosty sublimation vents & exposed pale icy patches.
    float act = clamp(uActivity, 0.0, 1.6);
    float frostMicro = smoothstep(0.46, 0.78, sbFbm3(sampleP * 2.1 + vec3(11.3, 3.7, 8.9)));
    float ventMask = uIsComet * clamp(vVent * (0.65 + 0.55 * frostMicro), 0.0, 1.0) * clamp(0.25 + 0.75 * act, 0.0, 1.25);
    vec3 frostColor = vec3(0.72, 0.84, 0.94);
    albedo = mix(albedo, frostColor, ventMask * 0.72);

    float ndotl = dot(N, L);
    float sigma = mix(0.72, 0.82, uIsComet);
    float diffuse = orenNayar(N, L, V, sigma);

    // Subtle soft terminator wrap + faint sunlit fill so dark side reads clearly in 3D orbit.
    float backFill = 0.06 + 0.025 * (0.5 - 0.5 * ndotl);
    vec3 sunTint = vec3(1.04, 1.00, 0.95);
    vec3 fillTint = mix(vec3(0.68, 0.74, 0.86), vec3(0.56, 0.74, 0.92), uIsComet);

    vec3 color = albedo * (diffuse * sunTint * 1.12 + backFill * fillTint);

    // Subtle dusty forward-scatter / frost limb lift on active comets.
    float ndotv = clamp(dot(N, V), 0.0, 1.0);
    float fresnel = pow(max(0.0, 1.0 - ndotv), 3.4);
    float sunLimb = smoothstep(-0.25, 0.65, ndotl);
    color += frostColor * (fresnel * sunLimb * 0.14 * uIsComet * clamp(act, 0.0, 1.2));

    // Gentle glowing sublimation tint directly on active sunlit vents.
    color += vec3(0.45, 0.70, 0.92) * (ventMask * smoothstep(-0.1, 0.55, ndotl) * 0.22 * clamp(act, 0.0, 1.3));

    gl_FragColor = vec4(color, 1.0);
  }
`;

// ── Comet coma shell shader (exact view-ray impact parameter, zero seam) ─────

const COMA_VERT = /* glsl */ `
  varying vec3 vViewPos;
  varying vec3 vCenterView;
  varying vec3 vLocalDir;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    vCenterView = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vLocalDir = normalize(position + vec3(1e-5, 0.0, 0.0));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const COMA_FRAG = /* glsl */ `
  uniform float uRadius;
  uniform float uActivity;
  uniform float uTime;
  uniform vec3 uToSunLocal;

  varying vec3 vViewPos;
  varying vec3 vCenterView;
  varying vec3 vLocalDir;

  ${GLSL_NOISE_3D}

  void main() {
    float rayLen = length(vViewPos);
    if (rayLen < 1e-4) discard;
    vec3 rd = vViewPos / rayLen;

    // Closest distance from camera ray to coma center (0,0,0 in local space).
    float tClosest = max(0.0, dot(vCenterView, rd));
    float b = length(vCenterView - rd * tClosest) / max(0.01, uRadius);
    if (b >= 1.0) discard;

    // Smooth 1/r^2-like profile with core floor and exact zero envelope at b = 1.
    float b2 = b * b;
    float coreFalloff = 1.0 / (0.085 + b2 * 5.2);
    float outerFade = pow(max(0.0, 1.0 - b2), 2.15);

    // Subtle wispy animated gas drift.
    float wisp = 0.88 + 0.24 * sbFbm3(vLocalDir * 2.4 - uToSunLocal * (uTime * 0.14));
    float sunwardBias = 0.86 + 0.22 * clamp(dot(normalize(vLocalDir), normalize(uToSunLocal)), -1.0, 1.0);

    float act = clamp(uActivity, 0.0, 1.8);
    float intensity = coreFalloff * outerFade * wisp * sunwardBias * (0.14 + 0.26 * act);

    // Pale icy cyan-white inner coma transitioning softly to cool cyan outer halo.
    vec3 innerCol = vec3(0.84, 0.94, 1.0);
    vec3 outerCol = vec3(0.46, 0.75, 0.98);
    vec3 col = mix(innerCol, outerCol, smoothstep(0.08, 0.78, b));

    gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
  }
`;

// ── Comet anti-solar ion tail shader (seamless cylindrical rays) ─────────────

const ION_TAIL_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ION_TAIL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uActivity;
  uniform float uSeedOffset;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  ${GLSL_NOISE_3D}

  void main() {
    // vUv.y = 1.0 at nucleus neck (y = 0), 0.0 at tail tip (y = -6.5).
    float t = clamp(1.0 - vUv.y, 0.0, 1.0);

    // Soft cylindrical volumetric silhouette fade (no hard edges from any orbit angle).
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(-vViewPos);
    float ndotv = abs(dot(N, V));
    float bodyFade = pow(max(0.0, ndotv), 1.45);
    float spine = pow(max(0.0, ndotv), 4.2);

    // Seamless wrapped coordinates around the cylinder circumference (zero UV seam).
    float angle = vUv.x * 6.28318530718;
    vec2 ring = vec2(cos(angle), sin(angle));
    vec3 flowA = vec3(ring * 2.6, t * 2.2 - uTime * 0.42 + uSeedOffset);
    vec3 flowB = vec3(ring * 5.2, t * 4.8 - uTime * 0.78 + uSeedOffset * 1.7);

    float rayA = sbFbm3(flowA);
    float rayB = sbFbm3(flowB);
    float rays = 0.46 + 0.78 * smoothstep(0.28, 0.82, 0.62 * rayA + 0.38 * rayB);

    // Subtle filament streamers concentrated along the tail axis.
    float fineStreak = 0.76 + 0.32 * sin(angle * 5.0 + rayA * 4.2 + uSeedOffset) * (0.4 + 0.6 * t);

    float headIn = smoothstep(0.0, 0.075, t);
    float lengthOut = exp(-1.95 * t) * (1.0 - smoothstep(0.62, 1.0, t));
    float act = clamp(uActivity, 0.0, 1.8);

    float alpha = (0.34 * bodyFade + 0.48 * spine) * rays * fineStreak * headIn * lengthOut * (0.18 + 0.56 * act);
    if (alpha <= 0.001) discard;

    vec3 ionColor = vec3(0.45, 0.72, 1.0);
    vec3 coreColor = vec3(0.76, 0.90, 1.0);
    vec3 col = mix(ionColor, coreColor, spine * (1.0 - 0.55 * t));

    gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
  }
`;

// ── Comet curved dust tail shader (broader, warmer pale cream-amber) ─────────

const DUST_TAIL_VERT = /* glsl */ `
  attribute float aAlong;

  varying vec2 vUv;
  varying float vAlong;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vAlong = aAlong;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const DUST_TAIL_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uActivity;
  uniform float uSeedOffset;

  varying vec2 vUv;
  varying float vAlong;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  ${GLSL_NOISE_3D}

  void main() {
    float t = clamp(vAlong, 0.0, 1.0);

    vec3 N = normalize(vNormalView);
    vec3 V = normalize(-vViewPos);
    float ndotv = abs(dot(N, V));
    float edgeFade = pow(max(0.0, ndotv), 1.35);

    // Seamless broad dust striations drifting slowly outward.
    float angle = vUv.x * 6.28318530718;
    vec2 ring = vec2(cos(angle), sin(angle));
    float dustNoise = sbFbm3(vec3(ring * 1.45, t * 2.0 - uTime * 0.08 + uSeedOffset + 5.7));
    float grain = sbFbm3(vec3(ring * 3.1, t * 4.5 - uTime * 0.14 + uSeedOffset));
    float wisp = 0.62 + 0.56 * (0.65 * dustNoise + 0.35 * grain);

    float headIn = smoothstep(0.0, 0.11, t);
    float lengthOut = exp(-1.65 * t) * (1.0 - smoothstep(0.55, 1.0, t));
    float act = clamp(uActivity, 0.0, 1.8);

    float alpha = edgeFade * wisp * headIn * lengthOut * (0.14 + 0.42 * act);
    if (alpha <= 0.001) discard;

    vec3 dustBase = vec3(1.0, 0.90, 0.72);
    vec3 dustWarm = vec3(0.95, 0.80, 0.58);
    vec3 col = mix(dustBase, dustWarm, smoothstep(0.15, 0.9, t));

    gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
  }
`;

// ── Geometry builders ────────────────────────────────────────────────────────

function buildNucleusGeometry({ isComet, seed }) {
  const rng = makeRng(seed ^ (isComet ? 0x9e3779b9 : 0x7f4a7c15));
  const geom = new THREE.IcosahedronGeometry(0.65, 4);

  // Random orthonormal basis so elongation/lobes vary naturally across bodies.
  const rotEuler = new THREE.Euler(rng() * TAU, rng() * TAU, rng() * TAU);
  const rotMat = new THREE.Matrix4().makeRotationFromEuler(rotEuler);
  const invRot = rotMat.clone().invert();

  // Bilobed / potato elongation parameters.
  const sx = isComet ? 1.18 + rng() * 0.28 : 1.08 + rng() * 0.32;
  const sy = isComet ? 0.72 + rng() * 0.18 : 0.78 + rng() * 0.20;
  const sz = isComet ? 0.64 + rng() * 0.18 : 0.68 + rng() * 0.22;
  const isBilobed = isComet ? rng() < 0.78 : rng() < 0.28;
  const pinchStrength = isBilobed ? 0.16 + rng() * 0.14 : 0.03 + rng() * 0.05;
  const pinchWidth = 0.24 + rng() * 0.12;
  const lobeSkew = (rng() - 0.5) * 0.18;

  // Seeded seamless spherical crater bank (zero UV seams).
  const craterCount = isComet ? 15 : 22;
  const craters = [];
  for (let i = 0; i < craterCount; i++) {
    const z = rng() * 2 - 1;
    const phi = rng() * TAU;
    const rad = Math.sqrt(Math.max(0, 1 - z * z));
    craters.push({
      dx: rad * Math.cos(phi),
      dy: z,
      dz: rad * Math.sin(phi),
      radius: 0.12 + Math.pow(rng(), 1.8) * 0.34,
      depth: 0.04 + rng() * 0.07,
    });
  }

  // Localized icy vent centers for active comets.
  const ventCenters = [];
  if (isComet) {
    const ventCount = 5 + Math.floor(rng() * 4);
    for (let i = 0; i < ventCount; i++) {
      const z = rng() * 2 - 1;
      const phi = rng() * TAU;
      const rad = Math.sqrt(Math.max(0, 1 - z * z));
      ventCenters.push({
        dx: rad * Math.cos(phi),
        dy: z,
        dz: rad * Math.sin(phi),
        width: 0.18 + rng() * 0.22,
        strength: 0.6 + rng() * 0.4,
      });
    }
  }

  const posAttr = geom.attributes.position;
  const vertCount = posAttr.count;
  const heights = new Float32Array(vertCount);
  const vents = new Float32Array(vertCount);
  const v = new THREE.Vector3();
  const baseRadius = 0.65;

  for (let i = 0; i < vertCount; i++) {
    v.fromBufferAttribute(posAttr, i).normalize();
    const ox = v.x;
    const oy = v.y;
    const oz = v.z;

    // Shape vector in nucleus principal-axis space.
    v.applyMatrix4(invRot);
    const px = v.x;
    const py = v.y;
    const pz = v.z;

    // Bilobed neck pinch along X axis + subtle lobe asymmetry.
    const neck = pinchStrength * Math.exp(-(px * px) / Math.max(0.04, pinchWidth * pinchWidth));
    const asym = lobeSkew * px;

    // Seamless angular ridges and boulder-scale roughness.
    const ridge = ridgedFbm3(ox * 2.15 + 3.1, oy * 2.15 + 7.4, oz * 2.15 + 1.9, seed + 101);
    const broad = fbm3(ox * 1.45 - 2.3, oy * 1.45 + 4.7, oz * 1.45 - 5.1, seed + 211);
    const detail = fbm3(ox * 4.2 + 9.2, oy * 4.2 - 3.4, oz * 4.2 + 6.1, seed + 307);

    // Crater bowls and subtle raised rims evaluated by chord distance on unit sphere.
    let craterDisp = 0;
    for (let c = 0; c < craterCount; c++) {
      const cr = craters[c];
      const dot = ox * cr.dx + oy * cr.dy + oz * cr.dz;
      const chord = Math.sqrt(Math.max(0, 2 - 2 * Math.min(1, Math.max(-1, dot))));
      const u = chord / cr.radius;
      if (u < 1.38) {
        const bowl = 1.0 - smoothstep(0.0, 0.90, u);
        const rim = Math.exp(-((u - 0.96) * (u - 0.96)) / 0.065);
        craterDisp += cr.depth * (0.34 * rim - 1.0 * bowl);
      }
    }

    const disp = 1.0 - neck + asym + 0.14 * broad + (isComet ? 0.12 : 0.09) * (ridge - 0.45) + 0.045 * detail + craterDisp;
    const clampedDisp = clamp(disp, 0.56, 1.36);

    // Reapply principal axis stretch and rotate back to object space.
    v.set(px * sx * baseRadius * clampedDisp, py * sy * baseRadius * clampedDisp, pz * sz * baseRadius * clampedDisp);
    v.applyMatrix4(rotMat);
    posAttr.setXYZ(i, v.x, v.y, v.z);

    heights[i] = clamp((clampedDisp - 0.92) * 1.85 + craterDisp * 2.2, -1.0, 1.0);

    // Comet frost / active vent probability.
    if (isComet) {
      let vent = 0;
      for (let j = 0; j < ventCenters.length; j++) {
        const vc = ventCenters[j];
        const dot = ox * vc.dx + oy * vc.dy + oz * vc.dz;
        const chord = Math.sqrt(Math.max(0, 2 - 2 * Math.min(1, Math.max(-1, dot))));
        const u = chord / vc.width;
        if (u < 1.2) {
          vent = Math.max(vent, vc.strength * (1.0 - smoothstep(0.15, 1.0, u)));
        }
      }
      // Subtle extra frosting inside sunlit-exposed crevices & high ridge edges.
      const ridgeFrost = Math.max(0, ridge - 0.62) * 0.65;
      vents[i] = clamp(vent + ridgeFrost, 0.0, 1.0);
    } else {
      vents[i] = 0.0;
    }
  }

  geom.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));
  geom.setAttribute('aVent', new THREE.BufferAttribute(vents, 1));
  geom.computeVertexNormals();

  // IcosahedronGeometry is non-indexed; average face normals across coincident vertices
  // so craters and bilobed ridges shade smoothly without faceted triangle seams.
  const nrmAttr = geom.attributes.normal;
  const accum = new Map();
  for (let i = 0; i < vertCount; i++) {
    const key = `${Math.round(posAttr.getX(i) * 1e4)},${Math.round(posAttr.getY(i) * 1e4)},${Math.round(posAttr.getZ(i) * 1e4)}`;
    let acc = accum.get(key);
    if (!acc) {
      acc = [0, 0, 0];
      accum.set(key, acc);
    }
    acc[0] += nrmAttr.getX(i);
    acc[1] += nrmAttr.getY(i);
    acc[2] += nrmAttr.getZ(i);
  }
  for (let i = 0; i < vertCount; i++) {
    const key = `${Math.round(posAttr.getX(i) * 1e4)},${Math.round(posAttr.getY(i) * 1e4)},${Math.round(posAttr.getZ(i) * 1e4)}`;
    const acc = accum.get(key);
    const len = Math.hypot(acc[0], acc[1], acc[2]) || 1;
    nrmAttr.setXYZ(i, acc[0] / len, acc[1] / len, acc[2] / len);
  }
  nrmAttr.needsUpdate = true;

  return geom;
}

function buildIonTailGeometry() {
  // Narrow neck (0.08) at local y = 0, flared end (0.72) at local y = -6.5 (aligned along -toSun).
  const length = 6.5;
  const geom = new THREE.CylinderGeometry(0.08, 0.72, length, 24, 1, true);
  geom.translate(0, -length * 0.5 - 0.05, 0);
  return geom;
}

function buildDustTailGeometry(curveOffset = 1.55) {
  // Wider, shorter, smoothly bent open cylinder sweeping along local +X (perpendicular to -toSun).
  const length = 5.4;
  const geom = new THREE.CylinderGeometry(0.14, 1.38, length, 24, 28, true);
  geom.translate(0, -length * 0.5 - 0.02, 0);

  const posAttr = geom.attributes.position;
  const count = posAttr.count;
  const along = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const t = clamp((-y - 0.02) / length, 0, 1);
    along[i] = t;

    // Slight flattening out of the orbital plane + smooth parabolic lag sweep along +X.
    const sweep = curveOffset * (0.28 * t + 0.72 * t * t);
    const flatten = 1.0 - 0.28 * t;
    posAttr.setXYZ(i, x * (1.0 + 0.14 * t) + sweep, y + 0.08 * t * t, z * flatten);
  }

  geom.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
  geom.computeVertexNormals();
  return geom;
}

// Compute right-handed basis where +Y aligns with toSun and +X aligns with bendDir (perp to -toSun).
function orientTailBasis(toSunVec, velocityVec) {
  const yAxis = toSunVec.clone().normalize();
  const antiSun = yAxis.clone().negate();

  // Project velocityHint strictly perpendicular to -toSun.
  const proj = velocityVec.clone().addScaledVector(antiSun, -velocityVec.dot(antiSun));
  if (proj.lengthSq() < 1e-6) {
    // Deterministic fallback perpendicular if velocity is parallel to Sun line.
    const ref = Math.abs(yAxis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    proj.crossVectors(ref, yAxis);
  }
  // Dust tail lags behind orbital motion (opposite velocityHint).
  const xAxis = proj.negate().normalize();
  const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
  xAxis.crossVectors(yAxis, zAxis).normalize();

  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
  return new THREE.Quaternion().setFromRotationMatrix(basis);
}

// ── Public builder ───────────────────────────────────────────────────────────

export function createSmallBodyModel(params = {}) {
  const {
    bodyId = 'small-body',
    isComet = false,
    sunDistAu = 1.0,
    toSun = DEFAULT_TO_SUN,
    velocityHint = DEFAULT_VELOCITY,
    activity,
    seed,
  } = params;

  const numericSeed = Number.isFinite(seed)
    ? (seed >= 0 && seed < 1 ? (Math.floor(seed * 4294967296) >>> 0) : (seed | 0) >>> 0)
    : hashString(`${bodyId}:${isComet ? 'comet' : 'asteroid'}`);
  const rng = makeRng(numericSeed);

  const safeSunDist = Number.isFinite(sunDistAu) && sunDistAu > 0.05 ? sunDistAu : 1.0;
  const resolvedActivity = Number.isFinite(activity)
    ? clamp(activity, 0, 2.0)
    : isComet
      ? clamp(1.0 / Math.max(0.35, safeSunDist * safeSunDist), 0.15, 1.5)
      : 0.0;

  const sunDir = safeNorm3(toSun, DEFAULT_TO_SUN);
  const velDir = safeNorm3(velocityHint, DEFAULT_VELOCITY);

  const group = new THREE.Group();
  group.name = `small-body:${bodyId}`;

  const geometries = new Set();
  const materials = new Set();
  const track = (geom, mat) => {
    geometries.add(geom);
    materials.add(mat);
    return { geom, mat };
  };

  const isCeres = String(bodyId).toLowerCase() === 'ceres';
  let nucleusGeom;
  let nucleusMat;
  let nucleusUniforms;
  if (isCeres) {
    // The map is an invented surface (2k_ceres_fictional.jpg); the card says so.
    nucleusGeom = new THREE.SphereGeometry(0.88, 64, 48);
    const ceresTex = getTexture('ceres.jpg', { srgb: true, repeat: true });
    nucleusUniforms = {
      uMap: { value: ceresTex },
      uToSun: { value: sunDir.clone() },
    };
    nucleusMat = new THREE.ShaderMaterial({
      uniforms: nucleusUniforms,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNW;
        void main() {
          vUv = uv;
          vNW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uToSun;
        varying vec2 vUv;
        varying vec3 vNW;
        void main() {
          vec3 N = normalize(vNW);
          vec3 L = normalize(uToSun);
          float diff = max(0.0, dot(N, L));
          vec3 alb = texture2D(uMap, vUv).rgb;
          vec3 col = alb * (0.10 + 1.15 * diff);
          gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(1.4)), 1.0);
        }
      `,
    });
  } else {
    nucleusGeom = buildNucleusGeometry({ isComet: Boolean(isComet), seed: numericSeed });
    nucleusUniforms = {
      uToSun: { value: sunDir.clone() },
      uActivity: { value: resolvedActivity },
      uIsComet: { value: isComet ? 1.0 : 0.0 },
      uSeedOffset: { value: rng() * 50.0 },
    };
    nucleusMat = new THREE.ShaderMaterial({
      uniforms: nucleusUniforms,
      vertexShader: NUCLEUS_VERT,
      fragmentShader: NUCLEUS_FRAG,
      transparent: false,
      depthWrite: true,
      depthTest: true,
    });
  }
  track(nucleusGeom, nucleusMat);
  const nucleusMesh = new THREE.Mesh(nucleusGeom, nucleusMat);
  nucleusMesh.name = 'nucleus';
  group.add(nucleusMesh);

  let comaUniforms = null;
  let ionUniforms = null;
  let dustUniforms = null;
  let tailRoot = null;

  if (isComet) {
    // Shared orientation frame: local +Y = +toSun (so -Y = -toSun), local +X = perpendicular bend dir.
    const tailQuat = orientTailBasis(sunDir, velDir);
    tailRoot = new THREE.Group();
    tailRoot.name = 'comet-tails';
    tailRoot.quaternion.copy(tailQuat);
    group.add(tailRoot);

    // 2. Soft additive 3D coma shell (BackSide SphereGeometry r = 1.6)
    const comaRadius = 1.6;
    const comaGeom = new THREE.SphereGeometry(comaRadius, 36, 24);
    comaUniforms = {
      uRadius: { value: comaRadius },
      uActivity: { value: resolvedActivity },
      uTime: { value: 0.0 },
      uToSunLocal: { value: sunDir.clone() },
    };
    const comaMat = new THREE.ShaderMaterial({
      uniforms: comaUniforms,
      vertexShader: COMA_VERT,
      fragmentShader: COMA_FRAG,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(comaGeom, comaMat);
    const comaMesh = new THREE.Mesh(comaGeom, comaMat);
    comaMesh.name = 'coma';
    comaMesh.renderOrder = 1;
    group.add(comaMesh);

    // 3. Straight 3D anti-solar ion tail (along -toSun)
    const ionGeom = buildIonTailGeometry();
    ionUniforms = {
      uTime: { value: 0.0 },
      uActivity: { value: resolvedActivity },
      uSeedOffset: { value: rng() * 40.0 },
    };
    const ionMat = new THREE.ShaderMaterial({
      uniforms: ionUniforms,
      vertexShader: ION_TAIL_VERT,
      fragmentShader: ION_TAIL_FRAG,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(ionGeom, ionMat);
    const ionMesh = new THREE.Mesh(ionGeom, ionMat);
    ionMesh.name = 'ion-tail';
    ionMesh.renderOrder = 2;
    tailRoot.add(ionMesh);

    // 4. Curved 3D dust tail sweeping along velocityHint perpendicular to -toSun
    const dustGeom = buildDustTailGeometry(1.45 + rng() * 0.45);
    dustUniforms = {
      uTime: { value: 0.0 },
      uActivity: { value: resolvedActivity },
      uSeedOffset: { value: rng() * 40.0 },
    };
    const dustMat = new THREE.ShaderMaterial({
      uniforms: dustUniforms,
      vertexShader: DUST_TAIL_VERT,
      fragmentShader: DUST_TAIL_FRAG,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(dustGeom, dustMat);
    const dustMesh = new THREE.Mesh(dustGeom, dustMat);
    dustMesh.name = 'dust-tail';
    dustMesh.renderOrder = 1;
    tailRoot.add(dustMesh);
  }

  // Slow restrained tumble for nucleus only so tails stay locked to solar direction.
  const spinAxis = new THREE.Vector3(rng() - 0.5, 0.8 + rng() * 0.4, rng() - 0.5).normalize();
  const spinRate = isComet ? 0.09 : 0.14;
  let elapsed = 0;

  function update(dtSeconds) {
    const dt = Number.isFinite(dtSeconds) ? clamp(dtSeconds, 0, 0.25) : 0;
    elapsed += dt;
    if (dt > 0) {
      nucleusMesh.rotateOnAxis(spinAxis, spinRate * dt);
    }
    if (comaUniforms) comaUniforms.uTime.value = elapsed;
    if (ionUniforms) ionUniforms.uTime.value = elapsed;
    if (dustUniforms) dustUniforms.uTime.value = elapsed;
  }

  function dispose() {
    for (const geom of geometries) geom.dispose();
    for (const mat of materials) mat.dispose();
    geometries.clear();
    materials.clear();
  }

  return { group, update, dispose };
}
