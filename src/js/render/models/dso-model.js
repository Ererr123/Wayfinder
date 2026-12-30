// Zero-texture, zero-network procedural 3D deep-sky object (DSO) model builder.
// Builds true 3D volumetric/particle structures meant to be orbited 360 degrees.
// Renders strictly before post.js so night-vision and tone-mapping pipelines stay intact.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// ── Deterministic PRNG & math helpers ────────────────────────────────────────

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

function randGauss(rng) {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(TAU * u2);
}

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mixRgb(a, b, t) {
  const k = clamp(t, 0, 1);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

function normalizeDsoType(rawType) {
  const t = String(rawType ?? 'spiral').trim().toLowerCase();
  if (t === 'spiral' || t === 'galaxy' || t === 'barred' || t === 'sa' || t === 'sb' || t === 'sc') {
    return 'spiral';
  }
  if (t === 'lenticular' || t === 's0') return 'lenticular';
  if (t === 'elliptical' || t === 'e') return 'elliptical';
  if (t === 'globular' || t === 'gc') return 'globular';
  if (t === 'open' || t === 'oc' || t === 'starcloud' || t === 'stars' || t === 'asterism') return 'open';
  if (t === 'planetary' || t === 'pn') return 'planetary';
  if (t === 'remnant' || t === 'snr') return 'remnant';
  if (t === 'reflection' || t === 'rn') return 'reflection';
  if (t === 'dark' || t === 'dn') return 'dark';
  return 'nebula';
}

// ── Shared GLSL noise (zero pow(neg), zero reversed smoothstep, zero atan) ──

const GLSL_NOISE_3D = /* glsl */ `
  float dsoHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float dsoNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = dsoHash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = dsoHash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = dsoHash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = dsoHash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = dsoHash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = dsoHash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = dsoHash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = dsoHash31(i + vec3(1.0, 1.0, 1.0));
    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);
    float nxy0 = mix(nx00, nx10, u.y);
    float nxy1 = mix(nx01, nx11, u.y);
    return mix(nxy0, nxy1, u.z);
  }

  float dsoFbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * dsoNoise3(p);
      p = p * 2.07 + vec3(11.3, 6.7, 17.9);
      a *= 0.5;
    }
    return v;
  }

  float dsoRidgedFbm3(vec3 p) {
    float v = 0.0;
    float a = 0.55;
    for (int i = 0; i < 4; i++) {
      float n = 1.0 - abs(dsoNoise3(p) * 2.0 - 1.0);
      v += a * n * n;
      p = p * 2.13 + vec3(4.1, 13.7, 9.3);
      a *= 0.48;
    }
    return v;
  }
`;

// ── Shared soft circular Gaussian star particle shader ────────────────────────

const STAR_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aPhase;

  uniform float uScale;
  uniform float uTime;
  uniform float uTwinkle;
  uniform float uMinSize;
  uniform float uMaxSize;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(0.85, -mvPos.z);
    float twinkle = 1.0 + uTwinkle * 0.08 * sin(uTime * 1.4 + aPhase * 6.2831853);
    vColor = aColor;
    vAlpha = aAlpha * twinkle;
    gl_PointSize = clamp(aSize * uScale / dist, uMinSize, uMaxSize);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const STAR_FRAG = /* glsl */ `
  uniform float uCoreSharpness;
  uniform float uHaloWeight;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(uv, uv);
    if (r2 >= 1.0) discard;

    float core = exp(-r2 * uCoreSharpness);
    float halo = exp(-r2 * 2.8) * uHaloWeight;
    float edge = 1.0 - smoothstep(0.60, 1.0, r2);
    float profile = (core + halo) * edge;
    float alpha = vAlpha * profile;
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(vColor * alpha, alpha);
  }
`;

function createStarPoints({
  positions,
  colors,
  sizes,
  alphas,
  phases,
  scale = 7.5,
  twinkle = 0.0,
  minSize = 1.15,
  maxSize = 26.0,
  coreSharpness = 11.0,
  haloWeight = 0.24,
  renderOrder = 2,
}) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geom.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const uniforms = {
    uScale: { value: scale },
    uTime: { value: 0.0 },
    uTwinkle: { value: twinkle },
    uMinSize: { value: minSize },
    uMaxSize: { value: maxSize },
    uCoreSharpness: { value: coreSharpness },
    uHaloWeight: { value: haloWeight },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const pts = new THREE.Points(geom, mat);
  pts.renderOrder = renderOrder;
  return { pts, geom, mat, uniforms };
}

// ── Shared volumetric radial glow sphere (elliptical/bulge/globular core) ────

const GLOW_SPHERE_VERT = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vLocalPos = position;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const GLOW_SPHERE_FRAG = /* glsl */ `
  uniform vec3 uInnerColor;
  uniform vec3 uOuterColor;
  uniform float uIntensity;
  uniform float uCoreTightness;
  uniform float uRimPower;

  varying vec3 vLocalPos;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(-vViewPos);
    float ndotv = abs(dot(N, V));
    float softEdge = pow(max(0.0, ndotv), uRimPower);
    float core = exp(-(1.0 - ndotv) * uCoreTightness);
    float alpha = (0.22 * softEdge + 0.78 * core) * smoothstep(0.04, 0.36, ndotv) * uIntensity;
    if (alpha <= 0.001) discard;
    vec3 col = mix(uOuterColor, uInnerColor, smoothstep(0.20, 0.94, ndotv));
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

function createVolumetricGlowSphere({
  radius = 1.0,
  scale = [1, 1, 1],
  innerColor = [1.0, 0.88, 0.66],
  outerColor = [0.85, 0.64, 0.42],
  intensity = 0.24,
  coreTightness = 5.5,
  rimPower = 2.6,
  renderOrder = 0,
}) {
  const geom = new THREE.SphereGeometry(radius, 32, 22);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uInnerColor: { value: new THREE.Color(...innerColor) },
      uOuterColor: { value: new THREE.Color(...outerColor) },
      uIntensity: { value: intensity },
      uCoreTightness: { value: coreTightness },
      uRimPower: { value: rimPower },
    },
    vertexShader: GLOW_SPHERE_VERT,
    fragmentShader: GLOW_SPHERE_FRAG,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.scale.set(scale[0], scale[1], scale[2]);
  mesh.renderOrder = renderOrder;
  return { mesh, geom, mat };
}

// ── Branch-cut-free logarithmic spiral dust lane plane ───────────────────────

const DUST_LANE_FRAG = /* glsl */ `
  uniform float uRadius;
  uniform float uPitch;
  uniform float uSeed;
  uniform float uStrength;

  varying vec2 vPlanePos;
  varying vec3 vNormalWorld;
  varying vec3 vPosWorld;

  ${GLSL_NOISE_3D}

  void main() {
    float r = length(vPlanePos);
    float nr = r / max(0.01, uRadius);
    if (nr >= 1.0) discard;

    // Rotate unit vector by logarithmic spiral twist: zero atan, zero seam!
    vec2 dir = vPlanePos / max(r, 1e-4);
    float twist = uPitch * log(1.0 + nr * 4.814) + uSeed;
    float cs = cos(twist);
    float sn = sin(twist);
    vec2 rot = vec2(dir.x * cs - dir.y * sn, dir.x * sn + dir.y * cs);
    float twoArm = 0.5 + 0.5 * (rot.x * rot.x - rot.y * rot.y);

    vec3 np = vec3(vPlanePos * 1.65, uSeed * 0.3);
    float wisps = dsoFbm3(np);
    float fine = dsoFbm3(np * 2.4 + vec3(5.2, 1.7, 3.3));
    float dustMask = smoothstep(0.32, 0.85, 0.58 * twoArm + 0.42 * wisps) * (0.55 + 0.45 * fine);

    // Clear innermost bulge core and taper cleanly at outer disc edge.
    float radialEnv = smoothstep(0.08, 0.28, nr) * (1.0 - smoothstep(0.62, 0.98, nr));

    // Slightly stronger darkening when viewed edge-on (iconic M31 / NGC 4565 silhouette).
    vec3 V = normalize(cameraPosition - vPosWorld);
    float faceOn = abs(dot(normalize(vNormalWorld), V));
    float edgeBoost = mix(1.45, 0.62, smoothstep(0.08, 0.72, faceOn));

    float alpha = clamp(dustMask * radialEnv * edgeBoost * uStrength, 0.0, 0.56);
    if (alpha <= 0.004) discard;

    vec3 dustCol = vec3(0.032, 0.022, 0.018);
    gl_FragColor = vec4(dustCol, alpha);
  }
`;

// ── Domain-warped 3D cloud puff shader (emission / reflection / dark nebulae) ─

const CLOUD_PUFF_VERT = /* glsl */ `
  varying vec3 vLocalDir;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vLocalDir = normalize(position + vec3(1e-5, 0.0, 0.0));
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CLOUD_PUFF_FRAG = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uOpacity;
  uniform float uSeedOffset;
  uniform float uTime;
  uniform float uIsDark;

  varying vec3 vLocalDir;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  ${GLSL_NOISE_3D}

  void main() {
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(-vViewPos);
    float ndotv = abs(dot(N, V));

    // Smooth sphere edge dissolve so overlapping volumetric puffs show zero hard rims.
    float sphereFade = pow(max(0.0, ndotv), mix(2.1, 1.65, uIsDark));
    if (sphereFade <= 0.002) discard;

    vec3 p = vLocalDir * 1.9 + vec3(uSeedOffset, uSeedOffset * 0.63, uSeedOffset * 1.19);
    float drift = uTime * 0.025;
    vec3 warp = vec3(
      dsoFbm3(p + vec3(drift, 1.7, 4.3)),
      dsoFbm3(p + vec3(5.2, -drift, 2.8)),
      dsoFbm3(p + vec3(2.1, 8.3, drift * 0.7))
    );
    float cloud = dsoFbm3(p * 1.35 + (warp - 0.5) * 1.6);
    float ridge = dsoRidgedFbm3(p * 2.1 + warp * 0.85);
    float density = smoothstep(0.26, 0.86, 0.68 * cloud + 0.32 * ridge);

    float alpha = density * sphereFade * uOpacity;
    if (alpha <= 0.002) discard;

    if (uIsDark > 0.5) {
      // Dark obscuring dust with whisper-faint backlit slate/amber rim.
      float rim = pow(max(0.0, 1.0 - ndotv), 2.2) * smoothstep(0.35, 0.8, ridge);
      vec3 col = mix(uColorA, uColorB, rim * 0.65);
      gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
    } else {
      vec3 col = mix(uColorA, uColorB, smoothstep(0.22, 0.82, 0.55 * warp.x + 0.45 * ridge));
      gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
    }
  }
`;

// ── Warped glowing 3D shell shader (planetary nebulae & supernova remnants) ──

const SHELL_VERT = /* glsl */ `
  uniform float uWarpAmp;
  uniform float uWarpFreq;
  uniform float uSeedOffset;
  uniform float uTime;

  varying vec3 vLocalDir;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vWarpVal;

  ${GLSL_NOISE_3D}

  void main() {
    vec3 dir = normalize(position + vec3(1e-5, 0.0, 0.0));
    float w = dsoFbm3(dir * uWarpFreq + vec3(uSeedOffset, uTime * 0.04, uSeedOffset * 0.7)) - 0.5;
    vec3 displaced = position + normal * (w * uWarpAmp);
    vLocalDir = dir;
    vWarpVal = w;

    vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
    vViewPos = mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const SHELL_FRAG = /* glsl */ `
  uniform vec3 uColorInner;
  uniform vec3 uColorOuter;
  uniform float uOpacity;
  uniform float uSeedOffset;
  uniform float uTime;
  uniform float uFilamentSharpness;

  varying vec3 vLocalDir;
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vWarpVal;

  ${GLSL_NOISE_3D}

  void main() {
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(-vViewPos);
    float ndotv = abs(dot(N, V));

    // Limb-brightened optically thin ionized shell (soft edge rolloff avoids harsh silhouette).
    float shellLimb = pow(max(0.0, 1.0 - ndotv), 1.45) * (0.28 + 0.72 * smoothstep(0.02, 0.24, ndotv));
    float bodyVeil = 0.24 * pow(max(0.0, ndotv), 0.7);
    float opticalDepth = shellLimb + bodyVeil;

    vec3 p = vLocalDir * 2.8 + vec3(uSeedOffset, uSeedOffset * 0.41, uSeedOffset * 1.13);
    float flow = uTime * 0.045;
    vec3 q = p + vec3(
      dsoFbm3(p + vec3(flow, 2.3, 1.1)) - 0.5,
      dsoFbm3(p + vec3(4.1, -flow, 3.7)) - 0.5,
      dsoFbm3(p + vec3(1.9, 5.2, flow * 0.6)) - 0.5
    ) * 1.35;

    float filA = dsoRidgedFbm3(q * 1.15);
    float filB = dsoFbm3(q * 2.25);
    float filaments = mix(
      smoothstep(0.22, 0.85, 0.55 * filA + 0.45 * filB),
      pow(max(0.0, filA), 1.85),
      uFilamentSharpness
    );

    float alpha = (0.22 + 0.92 * filaments) * opticalDepth * uOpacity;
    if (alpha <= 0.002) discard;

    float rimMix = smoothstep(0.18, 0.82, 1.0 - ndotv + vWarpVal * 0.5);
    vec3 col = mix(uColorInner, uColorOuter, rimMix);
    gl_FragColor = vec4(col * alpha, clamp(alpha, 0.0, 1.0));
  }
`;

// ── Builder helpers per DSO morphology ───────────────────────────────────────

function buildSpiralOrLenticular({ isLenticular, axisRatio, paDeg, seed, rng, track, group }) {
  const count = 12000;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const alphas = new Float32Array(count);
  const phases = new Float32Array(count);

  const armCount = 2;
  const pitchK = isLenticular ? 0.0 : 2.35 + rng() * 1.15;
  const armTightness = isLenticular ? 1.0 : 0.34 + rng() * 0.14;
  const maxR = 3.25;
  const coreSpin = rng() * TAU;

  const colBulge = [1.0, 0.86, 0.64];
  const colBulgeDeep = [0.95, 0.72, 0.48];
  const colArmBlue = [0.68, 0.82, 1.0];
  const colArmWhite = [0.92, 0.94, 0.99];
  const colHiiRose = [0.92, 0.44, 0.56];
  const colLenticularEdge = [0.84, 0.78, 0.72];

  const tiltGroup = new THREE.Group();
  tiltGroup.name = isLenticular ? 'lenticular-body' : 'spiral-body';

  for (let i = 0; i < count; i++) {
    const u = rng();
    const isBulge = isLenticular ? u < 0.34 : u < 0.22;
    const isHii = !isLenticular && u >= 0.89 && u < 0.965;
    const isHalo = u >= 0.965;

    let x = 0;
    let y = 0;
    let z = 0;
    let rgb = colBulge;
    let size = 1.6;
    let alpha = 0.2;

    if (isBulge) {
      // Oblate central spheroid bulge with warm golden-ivory giants.
      const r = Math.pow(rng(), 2.1) * (isLenticular ? 1.25 : 0.96);
      const cosT = rng() * 2 - 1;
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = rng() * TAU;
      x = r * sinT * Math.cos(phi);
      z = r * sinT * Math.sin(phi);
      y = r * cosT * (isLenticular ? 0.56 : 0.50);
      rgb = mixRgb(colBulge, colBulgeDeep, rng() * 0.65);
      size = 1.2 + Math.pow(rng(), 2.2) * 2.2;
      alpha = 0.085 + rng() * 0.095;
    } else if (isHalo) {
      // Sparse outer halo stars framing the 3D thickness.
      const r = 0.7 + Math.pow(rng(), 0.7) * 2.85;
      const cosT = rng() * 2 - 1;
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = rng() * TAU;
      x = r * sinT * Math.cos(phi);
      z = r * sinT * Math.sin(phi);
      y = r * cosT * 0.42;
      rgb = mixRgb(colBulge, colArmWhite, 0.35 + rng() * 0.5);
      size = 1.0 + rng() * 1.4;
      alpha = 0.14 + rng() * 0.18;
    } else if (isLenticular) {
      // Smooth S0 disc with flared vertical thickness and zero spiral arm contrast.
      const r = Math.sqrt(rng()) * maxR * 0.94;
      const phi = rng() * TAU;
      const scaleH = 0.24 * Math.exp(-r / 0.95) + 0.065 * (0.35 + 0.65 * Math.pow(r / maxR, 1.3));
      x = r * Math.cos(phi);
      z = r * Math.sin(phi);
      y = randGauss(rng) * scaleH;
      const t = clamp(r / maxR, 0, 1);
      rgb = mixRgb(colBulge, colLenticularEdge, Math.pow(t, 0.85));
      size = 1.1 + Math.pow(rng(), 2.4) * 2.0;
      alpha = 0.09 + 0.13 * (1.0 - 0.55 * t);
    } else {
      // Logarithmic 2-arm (+ faint spur) spiral disc with realistic flared vertical thickness.
      const rNorm = Math.pow(rng(), 0.78);
      const r = 0.16 + rNorm * (maxR - 0.16);
      const isSpur = rng() < 0.20;
      const armIdx = Math.floor(rng() * armCount);
      const armBase = coreSpin + (armIdx * TAU) / armCount + (isSpur ? Math.PI * 0.5 : 0.0);
      const wind = pitchK * Math.log(1.0 + r * 1.45);
      const scatterScale = isHii
        ? 0.09 + 0.08 * rNorm
        : isSpur
          ? 0.34 + 0.26 * rNorm
          : armTightness * (0.55 + 0.95 * rNorm);
      const dTheta = randGauss(rng) * scatterScale;
      const theta = armBase + wind + dTheta;

      // Subtle radial perturbation makes arms feel organic instead of rigid curves.
      const rJit = Math.max(0.08, r + randGauss(rng) * (isHii ? 0.045 : 0.095) * (0.4 + rNorm));
      const scaleH = 0.26 * Math.exp(-rJit / 0.82) + 0.052 * (0.28 + 0.72 * Math.pow(clamp(rJit / maxR, 0, 1), 1.35));

      x = rJit * Math.cos(theta);
      z = rJit * Math.sin(theta);
      y = randGauss(rng) * scaleH * (isHii ? 0.55 : 1.0);

      if (isHii) {
        // Dusty-rose H-II star-forming knots hugging spiral arm ridges.
        rgb = mixRgb(colHiiRose, [0.98, 0.66, 0.72], rng() * 0.45);
        size = 2.4 + rng() * 2.8;
        alpha = 0.18 + rng() * 0.18;
      } else {
        const outerT = clamp(rJit / maxR, 0, 1);
        const armMix = clamp(Math.exp(-dTheta * dTheta * 3.8), 0, 1);
        const base = mixRgb(colBulge, colArmBlue, Math.pow(outerT, 0.72) * (0.58 + 0.42 * armMix));
        rgb = mixRgb(base, colArmWhite, rng() * 0.36 * armMix);
        size = 1.55 + Math.pow(rng(), 2.1) * 3.0;
        alpha = (0.28 + 0.36 * armMix) * (1.0 - 0.22 * outerT);
      }
    }

    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
    sizes[i] = size;
    alphas[i] = alpha;
    phases[i] = rng();
  }

  const stars = createStarPoints({
    positions,
    colors,
    sizes,
    alphas,
    phases,
    scale: 8.8,
    minSize: 1.05,
    maxSize: 24.0,
    coreSharpness: 14.0,
    haloWeight: 0.24,
    renderOrder: 2,
  });
  track(stars.geom, stars.mat);
  tiltGroup.add(stars.pts);

  // Soft seamless volumetric core bulge (smoothly vanishes before sphere boundary).
  const bulge = createVolumetricGlowSphere({
    radius: 1.25,
    scale: [1.10, isLenticular ? 0.50 : 0.40, 1.10],
    innerColor: [1.28, 1.04, 0.72],
    outerColor: [0.80, 0.52, 0.28],
    intensity: isLenticular ? 0.42 : 0.32,
    coreTightness: 24.0,
    rimPower: 8.0,
    renderOrder: 0,
  });
  track(bulge.geom, bulge.mat);
  tiltGroup.add(bulge.mesh);

  // Luminous spiral galaxy disk haze (sweeping glowing sapphire/ivory arms beneath 3D starfield).
  if (!isLenticular) {
    const glowDiskGeom = new THREE.CircleGeometry(3.45, 72);
    glowDiskGeom.rotateX(-Math.PI * 0.5);
    const glowDiskMat = new THREE.ShaderMaterial({
      uniforms: {
        uRadius: { value: 3.45 },
        uPitch: { value: -pitchK },
        uSeed: { value: -coreSpin },
      },
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() {
          vP = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uRadius;
        uniform float uPitch;
        uniform float uSeed;
        varying vec2 vP;
        ${GLSL_NOISE_3D}
        void main() {
          float r = length(vP);
          float nr = r / max(0.01, uRadius);
          if (nr >= 1.0) discard;
          vec2 dir = vP / max(r, 1e-4);
          float twist = uPitch * log(1.0 + nr * 4.8) + uSeed;
          float c = cos(twist);
          float s = sin(twist);
          vec2 rot = vec2(dir.x * c - dir.y * s, dir.x * s + dir.y * c);
          float arms = 0.5 + 0.5 * (rot.x * rot.x - rot.y * rot.y);
          float armRidge = pow(clamp(arms, 0.0, 1.0), 3.8);
          float clump = dsoFbm3(vec3(rot * 5.4, nr * 6.5));
          float core = exp(-nr * nr * 18.0);
          float disc = (1.0 - smoothstep(0.06, 0.98, nr));
          float lum = core * 0.78 + disc * (0.04 + 0.42 * armRidge * (0.35 + 1.05 * clump));
          vec3 armCol = mix(vec3(0.32, 0.58, 1.15), vec3(0.96, 0.68, 0.58), smoothstep(0.64, 0.90, clump) * (1.0 - nr * 0.7));
          vec3 col = mix(armCol, vec3(1.24, 0.98, 0.66), clamp(core * 1.6 + (1.0 - smoothstep(0.0, 0.28, nr)) * 0.70, 0.0, 1.0));
          gl_FragColor = vec4(col * lum, lum);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const glowDisk = new THREE.Mesh(glowDiskGeom, glowDiskMat);
    glowDisk.renderOrder = 1;
    track(glowDiskGeom, glowDiskMat);
    tiltGroup.add(glowDisk);
  }

  // Faint equatorial dust-lane plane for spiral galaxies (iconic M31 / NGC 4565 edge-on look).
  if (!isLenticular) {
    const dustGeom = new THREE.CircleGeometry(3.32, 64);
    dustGeom.rotateX(-Math.PI * 0.5);
    const dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uRadius: { value: 3.32 },
        uPitch: { value: -pitchK },
        uSeed: { value: -coreSpin + 0.22 },
        uStrength: { value: 0.18 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vPlanePos;
        varying vec3 vNormalWorld;
        varying vec3 vPosWorld;
        void main() {
          vPlanePos = position.xz;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vPosWorld = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: DUST_LANE_FRAG,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      transparent: true,
      depthWrite: false,
    });
    track(dustGeom, dustMat);
    const dustMesh = new THREE.Mesh(dustGeom, dustMat);
    dustMesh.name = 'dust-lane';
    dustMesh.renderOrder = 1;
    tiltGroup.add(dustMesh);
  }

  // Natural initial 3D viewing tilt informed by axisRatio (clamped so spiral structure reads right away).
  const inclRad = clamp(Math.acos(clamp(axisRatio, 0.15, 0.98)), 24 * DEG, 68 * DEG);
  tiltGroup.rotation.x = inclRad;
  tiltGroup.rotation.z = ((paDeg % 360) - 180) * DEG * 0.25;
  group.add(tiltGroup);

  return {
    spinTarget: tiltGroup,
    spinRate: 0.022,
    uniformLists: [stars.uniforms],
  };
}

function buildElliptical({ axisRatio, paDeg, rng, track, group }) {
  const count = 7000;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const alphas = new Float32Array(count);
  const phases = new Float32Array(count);

  const ax = 1.0;
  const ay = clamp(axisRatio, 0.42, 0.92);
  const az = 0.68 + rng() * 0.24;
  const maxR = 3.05;

  const colCore = [1.0, 0.91, 0.72];
  const colOuter = [0.90, 0.77, 0.58];

  const body = new THREE.Group();
  body.name = 'elliptical-body';

  for (let i = 0; i < count; i++) {
    // de Vaucouleurs r^(1/4)-inspired concentrated core with soft extended envelope.
    const u = rng();
    const r = Math.pow(u, 2.35) * maxR;
    const cosT = rng() * 2 - 1;
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const phi = rng() * TAU;

    positions[i * 3] = r * ax * sinT * Math.cos(phi);
    positions[i * 3 + 1] = r * ay * cosT;
    positions[i * 3 + 2] = r * az * sinT * Math.sin(phi);

    const t = clamp(r / maxR, 0, 1);
    const rgb = mixRgb(colCore, colOuter, Math.pow(t, 0.65) * 0.8 + rng() * 0.2);
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
    sizes[i] = 1.15 + Math.pow(rng(), 2.4) * 2.0;
    alphas[i] = (0.095 + 0.12 * (1.0 - t)) * (0.7 + 0.6 * rng());
    phases[i] = rng();
  }

  const stars = createStarPoints({
    positions,
    colors,
    sizes,
    alphas,
    phases,
    scale: 8.0,
    minSize: 1.05,
    maxSize: 22.0,
    coreSharpness: 9.5,
    haloWeight: 0.30,
  });
  track(stars.geom, stars.mat);
  body.add(stars.pts);

  const glow = createVolumetricGlowSphere({
    radius: 1.95,
    scale: [ax, ay, az],
    innerColor: [1.0, 0.90, 0.70],
    outerColor: [0.82, 0.66, 0.44],
    intensity: 0.28,
    coreTightness: 7.2,
    rimPower: 3.1,
  });
  track(glow.geom, glow.mat);
  body.add(glow.mesh);

  body.rotation.x = 0.28;
  body.rotation.z = ((paDeg % 360) * DEG) * 0.2;
  group.add(body);

  return {
    spinTarget: body,
    spinRate: 0.015,
    uniformLists: [stars.uniforms],
  };
}

function buildGlobular({ rng, track, group }) {
  const count = 6000;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const alphas = new Float32Array(count);
  const phases = new Float32Array(count);

  const plummerScale = 0.68;
  const maxR = 3.1;
  const colWarmWhite = [0.96, 0.91, 0.80];
  const colOrangeGiant = [1.0, 0.68, 0.38];
  const colBlueHB = [0.64, 0.82, 1.0];

  const body = new THREE.Group();
  body.name = 'globular-body';

  for (let i = 0; i < count; i++) {
    // Exact Plummer sphere inverse CDF clamped smoothly inside maxR.
    const u = Math.max(0.002, Math.min(0.996, rng()));
    const denom = Math.max(1e-5, Math.pow(u, -2.0 / 3.0) - 1.0);
    let r = plummerScale / Math.sqrt(denom);
    if (r > maxR) r = maxR * (0.65 + 0.35 * rng());

    const cosT = rng() * 2 - 1;
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const phi = rng() * TAU;

    positions[i * 3] = r * sinT * Math.cos(phi);
    positions[i * 3 + 1] = r * cosT;
    positions[i * 3 + 2] = r * sinT * Math.sin(phi);

    const pop = rng();
    let rgb = colWarmWhite;
    let size = 1.2 + Math.pow(rng(), 2.8) * 1.9;
    let alpha = 0.14 + rng() * 0.16;

    if (pop < 0.18) {
      // Bright warm orange-amber giant branch stars.
      rgb = mixRgb(colOrangeGiant, [1.0, 0.80, 0.56], rng() * 0.45);
      size = 2.0 + rng() * 2.1;
      alpha = 0.24 + rng() * 0.20;
    } else if (pop > 0.89) {
      // Crisp blue-white horizontal branch stars.
      rgb = mixRgb(colBlueHB, [0.86, 0.94, 1.0], rng() * 0.4);
      size = 1.7 + rng() * 1.6;
      alpha = 0.22 + rng() * 0.18;
    }

    // Dampen slightly right inside the crowded center so the core glows naturally instead of clipping.
    const coreDamp = 0.52 + 0.48 * clamp(r / 0.85, 0, 1);
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
    sizes[i] = size;
    alphas[i] = alpha * coreDamp;
    phases[i] = rng();
  }

  const stars = createStarPoints({
    positions,
    colors,
    sizes,
    alphas,
    phases,
    scale: 8.6,
    minSize: 1.1,
    maxSize: 22.0,
    coreSharpness: 12.0,
    haloWeight: 0.26,
  });
  track(stars.geom, stars.mat);
  body.add(stars.pts);

  const coreHalo = createVolumetricGlowSphere({
    radius: 1.25,
    scale: [1, 1, 1],
    innerColor: [1.0, 0.92, 0.76],
    outerColor: [0.84, 0.72, 0.56],
    intensity: 0.30,
    coreTightness: 8.5,
    rimPower: 3.4,
  });
  track(coreHalo.geom, coreHalo.mat);
  body.add(coreHalo.mesh);

  group.add(body);

  return {
    spinTarget: body,
    spinRate: 0.016,
    uniformLists: [stars.uniforms],
  };
}

function buildOpenCluster({ rng, seed, track, group }) {
  const count = 450;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const alphas = new Float32Array(count);
  const phases = new Float32Array(count);

  const body = new THREE.Group();
  body.name = 'open-cluster-body';

  // Build 3-4 loose sub-clumps for an authentic open cluster layout (Pleiades feel).
  const clumpCount = 3 + Math.floor(rng() * 2);
  const clumps = [];
  for (let c = 0; c < clumpCount; c++) {
    clumps.push({
      x: randGauss(rng) * 0.75,
      y: randGauss(rng) * 0.52,
      z: randGauss(rng) * 0.75,
      spread: 0.45 + rng() * 0.65,
    });
  }

  for (let i = 0; i < count; i++) {
    const useClump = rng() < 0.72;
    let x = 0;
    let y = 0;
    let z = 0;
    if (useClump) {
      const cl = clumps[Math.floor(rng() * clumpCount)];
      x = cl.x + randGauss(rng) * cl.spread;
      y = cl.y + randGauss(rng) * cl.spread * 0.8;
      z = cl.z + randGauss(rng) * cl.spread;
    } else {
      x = randGauss(rng) * 1.45;
      y = randGauss(rng) * 1.15;
      z = randGauss(rng) * 1.45;
    }

    positions[i * 3] = clamp(x, -3.2, 3.2);
    positions[i * 3 + 1] = clamp(y, -2.6, 2.6);
    positions[i * 3 + 2] = clamp(z, -3.2, 3.2);

    const spec = rng();
    let rgb = [0.76, 0.87, 1.0];
    let size = 2.0 + Math.pow(rng(), 2.8) * 5.8;
    let alpha = 0.52 + rng() * 0.42;

    if (i < 16) {
      // Hero luminous blue-white B-type cluster giants.
      rgb = mixRgb([0.66, 0.82, 1.0], [0.90, 0.96, 1.0], rng() * 0.4);
      size = 6.5 + rng() * 5.5;
      alpha = 0.88;
    } else if (spec < 0.08) {
      // Occasional golden giant.
      rgb = mixRgb([1.0, 0.72, 0.44], [1.0, 0.84, 0.62], rng() * 0.45);
      size = 3.2 + rng() * 3.8;
      alpha = 0.72 + rng() * 0.2;
    } else if (spec < 0.24) {
      rgb = [0.95, 0.95, 0.94];
    }

    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
    sizes[i] = size;
    alphas[i] = alpha;
    phases[i] = rng();
  }

  const stars = createStarPoints({
    positions,
    colors,
    sizes,
    alphas,
    phases,
    scale: 10.5,
    twinkle: 0.6,
    minSize: 1.4,
    maxSize: 32.0,
    coreSharpness: 13.5,
    haloWeight: 0.34,
    renderOrder: 2,
  });
  track(stars.geom, stars.mat);
  body.add(stars.pts);

  // Delicate whisper-soft reflection wisps around the brightest stars.
  const puffGeom = new THREE.SphereGeometry(1.0, 26, 18);
  const puffUniforms = [];
  for (let i = 0; i < 4; i++) {
    const cl = clumps[i % clumpCount];
    const u = {
      uColorA: { value: new THREE.Color(0.28, 0.46, 0.72) },
      uColorB: { value: new THREE.Color(0.48, 0.66, 0.88) },
      uOpacity: { value: 0.14 + rng() * 0.05 },
      uSeedOffset: { value: (seed % 97) * 0.71 + i * 7.3 },
      uTime: { value: 0.0 },
      uIsDark: { value: 0.0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: CLOUD_PUFF_VERT,
      fragmentShader: CLOUD_PUFF_FRAG,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(puffGeom, mat);
    const mesh = new THREE.Mesh(puffGeom, mat);
    mesh.position.set(cl.x + (rng() - 0.5) * 0.5, cl.y + (rng() - 0.5) * 0.4, cl.z + (rng() - 0.5) * 0.5);
    const s = 1.05 + rng() * 0.85;
    mesh.scale.set(s * (1.0 + rng() * 0.35), s * (0.7 + rng() * 0.3), s);
    mesh.renderOrder = 0;
    body.add(mesh);
    puffUniforms.push(u);
  }

  group.add(body);

  return {
    spinTarget: body,
    spinRate: 0.018,
    uniformLists: [stars.uniforms, ...puffUniforms],
  };
}

function buildPlanetaryOrRemnant({ isRemnant, rng, seed, track, group }) {
  const body = new THREE.Group();
  body.name = isRemnant ? 'remnant-body' : 'planetary-body';
  const uniformLists = [];

  if (isRemnant) {
    // Filamentary supernova remnant: layered warped 3D shock shells.
    const outerGeom = new THREE.SphereGeometry(2.15, 56, 40);
    const outerUniforms = {
      uWarpAmp: { value: 0.48 },
      uWarpFreq: { value: 1.85 },
      uSeedOffset: { value: (seed % 113) * 0.53 },
      uTime: { value: 0.0 },
      uColorInner: { value: new THREE.Color(0.24, 0.56, 0.62) },
      uColorOuter: { value: new THREE.Color(0.76, 0.34, 0.30) },
      uOpacity: { value: 0.54 },
      uFilamentSharpness: { value: 0.72 },
    };
    const outerMat = new THREE.ShaderMaterial({
      uniforms: outerUniforms,
      vertexShader: SHELL_VERT,
      fragmentShader: SHELL_FRAG,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(outerGeom, outerMat);
    const outerMesh = new THREE.Mesh(outerGeom, outerMat);
    outerMesh.scale.set(1.06, 0.92, 0.98);
    body.add(outerMesh);
    uniformLists.push(outerUniforms);

    const innerGeom = new THREE.SphereGeometry(1.42, 44, 32);
    const innerUniforms = {
      uWarpAmp: { value: 0.34 },
      uWarpFreq: { value: 2.3 },
      uSeedOffset: { value: (seed % 113) * 0.53 + 14.7 },
      uTime: { value: 0.0 },
      uColorInner: { value: new THREE.Color(0.42, 0.56, 0.74) },
      uColorOuter: { value: new THREE.Color(0.78, 0.52, 0.32) },
      uOpacity: { value: 0.42 },
      uFilamentSharpness: { value: 0.62 },
    };
    const innerMat = new THREE.ShaderMaterial({
      uniforms: innerUniforms,
      vertexShader: SHELL_VERT,
      fragmentShader: SHELL_FRAG,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(innerGeom, innerMat);
    const innerMesh = new THREE.Mesh(innerGeom, innerMat);
    body.add(innerMesh);
    uniformLists.push(innerUniforms);

    // Sparse ejecta knots inside the remnant.
    const knotCount = 90;
    const pos = new Float32Array(knotCount * 3);
    const col = new Float32Array(knotCount * 3);
    const sz = new Float32Array(knotCount);
    const al = new Float32Array(knotCount);
    const ph = new Float32Array(knotCount);
    for (let i = 0; i < knotCount; i++) {
      const r = 0.25 + Math.pow(rng(), 0.8) * 1.75;
      const cosT = rng() * 2 - 1;
      const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const phi = rng() * TAU;
      pos[i * 3] = r * sinT * Math.cos(phi);
      pos[i * 3 + 1] = r * cosT * 0.92;
      pos[i * 3 + 2] = r * sinT * Math.sin(phi);
      const rgb = rng() < 0.5 ? [0.80, 0.44, 0.38] : [0.46, 0.72, 0.78];
      col[i * 3] = rgb[0];
      col[i * 3 + 1] = rgb[1];
      col[i * 3 + 2] = rgb[2];
      sz[i] = 1.6 + rng() * 2.8;
      al[i] = 0.28 + rng() * 0.24;
      ph[i] = rng();
    }
    const knots = createStarPoints({
      positions: pos,
      colors: col,
      sizes: sz,
      alphas: al,
      phases: ph,
      scale: 8.5,
      minSize: 1.2,
      maxSize: 18.0,
      coreSharpness: 8.0,
      haloWeight: 0.35,
    });
    track(knots.geom, knots.mat);
    body.add(knots.pts);
    uniformLists.push(knots.uniforms);
  } else {
    // Planetary nebula: toroidal ionized main ring + softer outer barrel shell + white dwarf core.
    const torusGeom = new THREE.TorusGeometry(1.18, 0.52, 28, 56);
    const torusUniforms = {
      uWarpAmp: { value: 0.16 },
      uWarpFreq: { value: 2.1 },
      uSeedOffset: { value: (seed % 89) * 0.67 },
      uTime: { value: 0.0 },
      uColorInner: { value: new THREE.Color(0.24, 0.68, 0.72) },
      uColorOuter: { value: new THREE.Color(0.76, 0.34, 0.44) },
      uOpacity: { value: 0.56 },
      uFilamentSharpness: { value: 0.40 },
    };
    const torusMat = new THREE.ShaderMaterial({
      uniforms: torusUniforms,
      vertexShader: SHELL_VERT,
      fragmentShader: SHELL_FRAG,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(torusGeom, torusMat);
    const torusMesh = new THREE.Mesh(torusGeom, torusMat);
    torusMesh.name = 'planetary-torus';
    body.add(torusMesh);
    uniformLists.push(torusUniforms);

    const outerShellGeom = new THREE.SphereGeometry(1.78, 44, 32);
    const outerShellUniforms = {
      uWarpAmp: { value: 0.22 },
      uWarpFreq: { value: 1.6 },
      uSeedOffset: { value: (seed % 89) * 0.67 + 9.4 },
      uTime: { value: 0.0 },
      uColorInner: { value: new THREE.Color(0.20, 0.58, 0.64) },
      uColorOuter: { value: new THREE.Color(0.70, 0.30, 0.42) },
      uOpacity: { value: 0.34 },
      uFilamentSharpness: { value: 0.32 },
    };
    const outerShellMat = new THREE.ShaderMaterial({
      uniforms: outerShellUniforms,
      vertexShader: SHELL_VERT,
      fragmentShader: SHELL_FRAG,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(outerShellGeom, outerShellMat);
    const outerShellMesh = new THREE.Mesh(outerShellGeom, outerShellMat);
    outerShellMesh.scale.set(1.0, 1.0, 1.18);
    outerShellMesh.name = 'planetary-outer-shell';
    body.add(outerShellMesh);
    uniformLists.push(outerShellUniforms);

    // Pinpoint bright blue-white central white dwarf right at (0,0,0).
    const wd = createStarPoints({
      positions: new Float32Array([0, 0, 0]),
      colors: new Float32Array([0.80, 0.92, 1.0]),
      sizes: new Float32Array([11.5]),
      alphas: new Float32Array([1.0]),
      phases: new Float32Array([0.0]),
      scale: 12.0,
      twinkle: 0.35,
      minSize: 5.0,
      maxSize: 28.0,
      coreSharpness: 16.0,
      haloWeight: 0.42,
      renderOrder: 4,
    });
    wd.pts.name = 'central-white-dwarf';
    track(wd.geom, wd.mat);
    body.add(wd.pts);
    uniformLists.push(wd.uniforms);

    body.rotation.set(0.46, 0.32, 0.14);
  }

  group.add(body);

  return {
    spinTarget: body,
    spinRate: isRemnant ? 0.018 : 0.028,
    uniformLists,
  };
}

function buildVolumetricNebula({ mode, rng, seed, track, group }) {
  const isReflection = mode === 'reflection';
  const isDark = mode === 'dark';

  const body = new THREE.Group();
  body.name = `${mode}-nebula-body`;
  const uniformLists = [];

  // Shared sphere geometry across 8 overlapping volumetric cloud puffs.
  const puffCount = 8;
  const puffGeom = new THREE.SphereGeometry(1.0, 28, 20);

  const palettes = isDark
    ? [
        [[0.03, 0.024, 0.028], [0.22, 0.28, 0.38]],
        [[0.025, 0.022, 0.025], [0.30, 0.24, 0.22]],
      ]
    : isReflection
      ? [
          [[0.26, 0.44, 0.72], [0.54, 0.70, 0.90]],
          [[0.22, 0.36, 0.62], [0.46, 0.60, 0.82]],
        ]
      : [
          [[0.66, 0.28, 0.38], [0.30, 0.24, 0.50]],
          [[0.20, 0.48, 0.54], [0.68, 0.34, 0.42]],
          [[0.32, 0.24, 0.52], [0.76, 0.42, 0.44]],
        ];

  for (let i = 0; i < puffCount; i++) {
    const pal = palettes[i % palettes.length];
    const u = {
      uColorA: { value: new THREE.Color(...pal[0]) },
      uColorB: { value: new THREE.Color(...pal[1]) },
      uOpacity: { value: isDark ? 0.58 + rng() * 0.20 : isReflection ? 0.30 + rng() * 0.14 : 0.32 + rng() * 0.16 },
      uSeedOffset: { value: (seed % 131) * 0.61 + i * 11.7 },
      uTime: { value: 0.0 },
      uIsDark: { value: isDark ? 1.0 : 0.0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: CLOUD_PUFF_VERT,
      fragmentShader: CLOUD_PUFF_FRAG,
      side: THREE.BackSide,
      blending: isDark ? THREE.NormalBlending : THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    track(puffGeom, mat);
    const mesh = new THREE.Mesh(puffGeom, mat);

    const spread = i === 0 ? 0.25 : 1.45;
    mesh.position.set(
      (rng() - 0.5) * 2.0 * spread,
      (rng() - 0.5) * 1.4 * spread,
      (rng() - 0.5) * 1.8 * spread,
    );
    const baseScale = i === 0 ? 1.55 : 0.95 + rng() * 0.95;
    mesh.scale.set(
      baseScale * (0.85 + rng() * 0.48),
      baseScale * (0.72 + rng() * 0.42),
      baseScale * (0.85 + rng() * 0.48),
    );
    mesh.renderOrder = isDark ? 1 : 0;
    body.add(mesh);
    uniformLists.push(u);
  }

  // 120 embedded young hot stars (or faint backdrop field stars for dark nebulae).
  const starCount = 120;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const sizes = new Float32Array(starCount);
  const alphas = new Float32Array(starCount);
  const phases = new Float32Array(starCount);

  for (let i = 0; i < starCount; i++) {
    const r = isDark
      ? 1.8 + rng() * 1.8
      : Math.pow(rng(), 1.2) * 1.85;
    const cosT = rng() * 2 - 1;
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    const phi = rng() * TAU;
    positions[i * 3] = r * sinT * Math.cos(phi);
    positions[i * 3 + 1] = r * cosT * 0.78;
    positions[i * 3 + 2] = r * sinT * Math.sin(phi);

    const isHot = !isDark && (i < 10 || rng() < 0.65);
    const rgb = isHot
      ? mixRgb([0.66, 0.82, 1.0], [0.94, 0.97, 1.0], rng() * 0.5)
      : mixRgb([0.96, 0.88, 0.76], [0.80, 0.88, 1.0], rng());
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
    sizes[i] = isHot && i < 6 ? 4.8 + rng() * 4.0 : 1.5 + Math.pow(rng(), 2.2) * 2.8;
    alphas[i] = isHot ? 0.62 + rng() * 0.32 : 0.38 + rng() * 0.30;
    phases[i] = rng();
  }

  const stars = createStarPoints({
    positions,
    colors,
    sizes,
    alphas,
    phases,
    scale: 9.8,
    twinkle: 0.45,
    minSize: 1.2,
    maxSize: 26.0,
    coreSharpness: 12.5,
    haloWeight: 0.32,
    renderOrder: isDark ? 0 : 2,
  });
  track(stars.geom, stars.mat);
  body.add(stars.pts);
  uniformLists.push(stars.uniforms);

  group.add(body);

  return {
    spinTarget: body,
    spinRate: 0.014,
    uniformLists,
  };
}

// ── Public builder ───────────────────────────────────────────────────────────

export function createDsoModel(params = {}) {
  const {
    dsoType = 'spiral',
    id = 'dso',
    axisRatio,
    paDeg,
    seed,
  } = params;

  const mode = normalizeDsoType(dsoType);
  const numericSeed = Number.isFinite(seed)
    ? (seed >= 0 && seed < 1 ? (Math.floor(seed * 4294967296) >>> 0) : (seed | 0) >>> 0)
    : hashString(`${id}:${mode}`);
  const rng = makeRng(numericSeed);

  const safeAxisRatio = Number.isFinite(axisRatio) ? clamp(axisRatio, 0.08, 1.0) : 0.46;
  const safePaDeg = Number.isFinite(paDeg) ? paDeg : 0;

  const group = new THREE.Group();
  group.name = `dso:${id}`;

  const geometries = new Set();
  const materials = new Set();
  const track = (geom, mat) => {
    geometries.add(geom);
    materials.add(mat);
  };

  let handle;
  if (mode === 'spiral' || mode === 'lenticular') {
    handle = buildSpiralOrLenticular({
      isLenticular: mode === 'lenticular',
      axisRatio: safeAxisRatio,
      paDeg: safePaDeg,
      seed: numericSeed,
      rng,
      track,
      group,
    });
  } else if (mode === 'elliptical') {
    handle = buildElliptical({ axisRatio: safeAxisRatio, paDeg: safePaDeg, rng, track, group });
  } else if (mode === 'globular') {
    handle = buildGlobular({ rng, track, group });
  } else if (mode === 'open') {
    handle = buildOpenCluster({ rng, seed: numericSeed, track, group });
  } else if (mode === 'planetary' || mode === 'remnant') {
    handle = buildPlanetaryOrRemnant({ isRemnant: mode === 'remnant', rng, seed: numericSeed, track, group });
  } else {
    handle = buildVolumetricNebula({ mode, rng, seed: numericSeed, track, group });
  }

  let elapsed = 0;

  function update(dtSeconds) {
    const dt = Number.isFinite(dtSeconds) ? clamp(dtSeconds, 0, 0.25) : 0;
    elapsed += dt;
    if (dt > 0 && handle.spinTarget) {
      handle.spinTarget.rotateY(handle.spinRate * dt);
    }
    for (let i = 0; i < handle.uniformLists.length; i++) {
      const u = handle.uniformLists[i];
      if (u.uTime) u.uTime.value = elapsed;
    }
  }

  function dispose() {
    for (const geom of geometries) geom.dispose();
    for (const mat of materials) mat.dispose();
    geometries.clear();
    materials.clear();
  }

  return { group, update, dispose };
}
