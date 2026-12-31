// Interactive 3D Star System / Solar System orrery / Planet-Moons model.
// 200% real catalog data only (zero simulated/fake planets or companions).
// ZERO flat spheres:
//   - Host stars & binary companions use real animated NASA/SDO createStarModel shaders!
//   - Solar System planets use real CC BY 4.0 2K equirectangular maps (+ clouds, rings, city lights)!
//   - Confirmed NASA exoplanets use rich procedural PBR biome shaders driven by real catalog eqTempK/radEarth!
//   - Planetary moons use rich cratered/volcanic/icy/hazy procedural shaders (Titan, Enceladus, Europa, Io...)!
import * as THREE from 'three';
import { moonFacts } from '../../data/systems.js';
import { BODY_TEXTURE_FILES, resolveBodyMapFile, tryGetTexture } from '../texture-cache.js';
import { createBodyModel } from './body-model.js';
import { createStarModel } from './star-model.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const SATURN_RING_IN_R = 1.239;   // C ring inner / Saturn eq radius (74658 / 60268)
const SATURN_RING_OUT_R = 2.270;  // A ring outer / Saturn eq radius (136780 / 60268)
const FEATURED_SMALL_BODY_IDS = new Set(['ceres', 'vesta', 'pallas', 'juno', '1p', '67p', 'c2020f3']);

const NOISE_GLSL = /* glsl */ `
  float sHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float sNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(sHash31(i), sHash31(i + vec3(1,0,0)), u.x),
          mix(sHash31(i + vec3(0,1,0)), sHash31(i + vec3(1,1,0)), u.x), u.y),
      mix(mix(sHash31(i + vec3(0,0,1)), sHash31(i + vec3(1,0,1)), u.x),
          mix(sHash31(i + vec3(0,1,1)), sHash31(i + vec3(1,1,1)), u.x), u.y),
      u.z
    );
  }
  float sFbm3(vec3 p) {
    float v = 0.52 * sNoise3(p);
    p = p * 2.07 + vec3(7.1, 13.3, 5.9);
    v += 0.28 * sNoise3(p);
    p = p * 2.03 + vec3(19.4, 3.2, 11.7);
    v += 0.13 * sNoise3(p);
    p = p * 2.11 + vec3(2.8, 17.6, 8.1);
    v += 0.07 * sNoise3(p);
    return v;
  }
`;

function solveKepler(M, ecc) {
  let E = M;
  for (let k = 0; k < 5; k++) {
    E -= (E - ecc * Math.sin(E) - M) / Math.max(1e-4, 1 - ecc * Math.cos(E));
  }
  return E;
}

// 3D Campbell orbital orientation R_y(node) * R_x(incl) * R_y(omega) in Y-up orrery coordinates.
function projectOrbit3D(out, a, ecc, E, inclRad = 0, nodeRad = 0, omegaRad = 0) {
  const e = clamp(Number.isFinite(ecc) ? ecc : 0, 0, 0.92);
  const b = a * Math.sqrt(Math.max(0.02, 1 - e * e));
  const ox = Math.cos(E) * a - a * e;
  const oz = Math.sin(E) * b;
  const cw = Math.cos(omegaRad);
  const sw = Math.sin(omegaRad);
  const x1 = ox * cw - oz * sw;
  const z1 = ox * sw + oz * cw;
  const ci = Math.cos(inclRad);
  const si = Math.sin(inclRad);
  const ty = z1 * si;
  const tz = z1 * ci;
  const cn = Math.cos(nodeRad);
  const sn = Math.sin(nodeRad);
  out.set(x1 * cn - tz * sn, ty, x1 * sn + tz * cn);
}

function buildOrbitEllipse(a, ecc, segs = 128, inclRad = 0, ascNodeRad = 0, omegaRad = 0) {
  const e = clamp(Number.isFinite(ecc) ? ecc : 0, 0, 0.92);
  const pts = new Float32Array(segs * 3);
  const tmp = new THREE.Vector3();
  for (let i = 0; i < segs; i++) {
    const th = (i / segs) * TAU;
    projectOrbit3D(tmp, a, e, th, inclRad, ascNodeRad, omegaRad);
    pts[i * 3] = tmp.x;
    pts[i * 3 + 1] = tmp.y;
    pts[i * 3 + 2] = tmp.z;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  return g;
}

function positionOnOrbit(out, a, ecc, angle, inclRad = 0, ascNodeRad = 0, omegaRad = 0) {
  projectOrbit3D(out, a, ecc, angle, inclRad, ascNodeRad, omegaRad);
}

// Build a subtle log-compressed heliocentric small-body orbit (closed ellipse or open parabolic arc).
function buildSmallBodyOrbitLine(sb, mapAu, maxDisplayR, track) {
  const set = sb.sets?.[0] ?? sb;
  const e = Number.isFinite(set.e) ? set.e : (Number.isFinite(set.ecc) ? set.ecc : NaN);
  const q = Number.isFinite(set.q) ? set.q : (
    Number.isFinite(set.smaAu) && Number.isFinite(e) && e < 1 ? set.smaAu * (1 - e)
      : (Number.isFinite(set.a) && Number.isFinite(e) && e < 1 ? set.a * (1 - e) : NaN)
  );
  if (!Number.isFinite(e) || e < 0 || !Number.isFinite(q) || q <= 0) return null;

  const incl = (Number.isFinite(set.i) ? set.i : (Number.isFinite(set.inclDeg) ? set.inclDeg : 0)) * DEG;
  const node = (Number.isFinite(set.node) ? set.node : (Number.isFinite(set.nodeDeg) ? set.nodeDeg : 0)) * DEG;
  const peri = (Number.isFinite(set.peri) ? set.peri : (Number.isFinite(set.omegaDeg) ? set.omegaDeg : 0)) * DEG;
  const cw = Math.cos(peri);
  const sw = Math.sin(peri);
  const co = Math.cos(node);
  const so = Math.sin(node);
  const ci = Math.cos(incl);
  const si = Math.sin(incl);

  const p = q * (1 + e);
  const isClosed = e < 0.96;
  const rCapAu = 48;
  const maxCos = isClosed ? -1 : clamp((p / rCapAu - 1) / Math.max(e, 1e-4), -0.9999, 0.9999);
  const maxNu = isClosed ? Math.PI : Math.acos(maxCos);
  const segs = isClosed ? 128 : 96;
  const pts = new Float32Array((segs + (isClosed ? 0 : 1)) * 3);
  const count = isClosed ? segs : segs + 1;

  for (let s = 0; s < count; s++) {
    const nu = isClosed ? (s / segs) * TAU : -maxNu + (s / segs) * (2 * maxNu);
    const denom = 1 + e * Math.cos(nu);
    if (denom <= 1e-4) continue;
    const rAu = Math.min(rCapAu, p / denom);
    const px = rAu * Math.cos(nu);
    const py = rAu * Math.sin(nu);
    // Standard J2000 ecliptic rotation (matches two-body.js elementsToEcliptic) -> Three.js Y-up (x, z, -y).
    const x1 = px * cw - py * sw;
    const y1 = px * sw + py * cw;
    const xE = x1 * co - y1 * ci * so;
    const yE = x1 * so + y1 * ci * co;
    const zE = y1 * si;
    const rDisp = clamp(mapAu(rAu), 1.05, maxDisplayR);
    const scale = rDisp / Math.max(rAu, 1e-6);
    pts[s * 3] = xE * scale;
    pts[s * 3 + 1] = zE * scale;
    pts[s * 3 + 2] = -yE * scale;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  const isComet = sb.type === 'comet' || e > 0.5;
  const m = new THREE.LineDashedMaterial({
    color: isComet ? 0x7aa4cc : 0xb8a88e,
    transparent: true,
    opacity: isComet ? 0.16 : 0.18,
    dashSize: isComet ? 0.16 : 0.22,
    gapSize: isComet ? 0.16 : 0.14,
    depthWrite: false,
  });
  track(g, m);
  const line = isClosed ? new THREE.LineLoop(g, m) : new THREE.Line(g, m);
  line.computeLineDistances();
  line.name = `small-body-orbit:${sb.id ?? 'body'}`;
  return line;
}

// High-detail real CC BY 4.0 textured Solar System planet inside the orrery
function createOrreryPlanet(p, rad, track) {
  const files = BODY_TEXTURE_FILES[p.id];
  const mapFile = resolveBodyMapFile(p.id);
  const mapTex = mapFile ? tryGetTexture(mapFile, { srgb: true, repeat: true }) : null;
  const g = new THREE.SphereGeometry(rad, 40, 28);
  const grp = new THREE.Group();
  const tiltGroup = new THREE.Group();
  if (p.hasRings) tiltGroup.rotation.z = -0.4665; // Saturn's 26.73° obliquity
  grp.add(tiltGroup);

  if (mapTex) {
    const nightTex = files?.night ? tryGetTexture(files.night, { srgb: true, repeat: true }) : null;
    const specTex = files?.specular ? tryGetTexture(files.specular, { srgb: false, repeat: true }) : null;
    const ringTex = p.hasRings ? tryGetTexture(files?.ring ?? 'saturn_ring.png', { srgb: true, repeat: false }) : null;
    const m = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: mapTex },
        uNight: { value: nightTex },
        uHasNight: { value: nightTex ? 1 : 0 },
        uSpec: { value: specTex },
        uHasSpec: { value: specTex ? 1 : 0 },
        uRingTex: { value: ringTex },
        uHasRingTex: { value: ringTex ? 1 : 0 },
        uHasRings: { value: p.hasRings ? 1 : 0 },
        uRad: { value: rad },
      },
      vertexShader: /* glsl */ `
        uniform float uRad;
        varying vec2 vUv;
        varying vec3 vWP;
        varying vec3 vNW;
        varying vec3 vPosLocal;
        varying vec3 vSunLocal;
        void main() {
          vUv = uv;
          vPosLocal = position / max(uRad, 1e-4);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWP = wp.xyz;
          vNW = normalize(mat3(modelMatrix) * normal);
          vec3 c0 = normalize(modelMatrix[0].xyz);
          vec3 c1 = normalize(modelMatrix[1].xyz);
          vec3 c2 = normalize(modelMatrix[2].xyz);
          vec3 wToSun = -wp.xyz;
          vSunLocal = normalize(vec3(dot(c0, wToSun), dot(c1, wToSun), dot(c2, wToSun)));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform sampler2D uNight;
        uniform float uHasNight;
        uniform sampler2D uSpec;
        uniform float uHasSpec;
        uniform sampler2D uRingTex;
        uniform float uHasRingTex;
        uniform float uHasRings;
        varying vec2 vUv;
        varying vec3 vWP;
        varying vec3 vNW;
        varying vec3 vPosLocal;
        varying vec3 vSunLocal;
        void main() {
          vec3 N = normalize(vNW);
          vec3 L = normalize(-vWP);
          vec3 V = normalize(cameraPosition - vWP);
          float ndl = dot(N, L);
          float diff = max(0.0, ndl);
          vec3 alb = texture2D(uMap, vUv).rgb;
          // Real Saturn ring shadow cast onto the cloud deck (modulated by ring opacity & Cassini division).
          if (uHasRings > 0.5 && abs(vSunLocal.y) > 1e-4) {
            float tS = -vPosLocal.y / vSunLocal.y;
            if (tS > 0.0) {
              vec3 pHit = vPosLocal + tS * vSunLocal;
              float rr = length(pHit.xz);
              float ru = (rr - ${SATURN_RING_IN_R.toFixed(4)}) / ${(SATURN_RING_OUT_R - SATURN_RING_IN_R).toFixed(4)};
              if (ru >= 0.0 && ru <= 1.0) {
                float rOp = 0.0;
                if (uHasRingTex > 0.5) {
                  float a0 = texture2D(uRingTex, vec2(clamp(ru - 0.005, 0.0, 1.0), 0.5)).a;
                  float a1 = texture2D(uRingTex, vec2(ru, 0.5)).a;
                  float a2 = texture2D(uRingTex, vec2(clamp(ru + 0.005, 0.0, 1.0), 0.5)).a;
                  rOp = 0.25 * a0 + 0.5 * a1 + 0.25 * a2;
                } else {
                  float cassini = 1.0 - smoothstep(0.66, 0.70, ru) * (1.0 - smoothstep(0.71, 0.75, ru));
                  rOp = 0.85 * cassini * smoothstep(0.0, 0.15, ru) * (1.0 - smoothstep(0.95, 1.0, ru));
                }
                diff *= (1.0 - 0.82 * rOp);
              }
            }
          }
          vec3 col = alb * (0.14 + 1.12 * diff);
          if (uHasSpec > 0.5 && diff > 0.0) {
            float ocean = texture2D(uSpec, vUv).r;
            vec3 H = normalize(L + V);
            float sp = pow(max(0.0, dot(N, H)), 38.0) * ocean * diff * 0.55;
            col += vec3(0.95, 0.96, 1.0) * sp;
          }
          if (uHasNight > 0.5) {
            float dark = 1.0 - smoothstep(-0.18, 0.14, ndl);
            col += texture2D(uNight, vUv).rgb * vec3(1.15, 0.88, 0.52) * dark * 0.95;
          }
          // Subtle sunlit atmosphere rim
          float rim = pow(max(0.0, 1.0 - clamp(dot(N, V), 0.0, 1.0)), 3.5) * smoothstep(-0.2, 0.6, ndl);
          col += vec3(0.45, 0.72, 1.0) * rim * (uHasNight > 0.5 ? 0.35 : 0.08);
          gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(1.5)), 1.0);
        }
      `,
    });
    track(g, m);
    const mesh = new THREE.Mesh(g, m);
    tiltGroup.add(mesh);

    if (files?.clouds) {
      const cTex = tryGetTexture(files.clouds, { srgb: true, repeat: true });
      if (cTex) {
        const cg = new THREE.SphereGeometry(rad * 1.022, 32, 22);
        const cm = new THREE.MeshBasicMaterial({
          map: cTex,
          transparent: true,
          opacity: p.id === 'venus' ? 0.72 : 0.45,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        track(cg, cm);
        tiltGroup.add(new THREE.Mesh(cg, cm));
      }
    }

    if (p.hasRings) {
      const rIn = rad * SATURN_RING_IN_R;
      const rOut = rad * SATURN_RING_OUT_R;
      const rg = new THREE.RingGeometry(rIn, rOut, 84);
      rg.rotateX(-Math.PI * 0.5);
      const rm = new THREE.ShaderMaterial({
        uniforms: {
          uRingTex: { value: ringTex },
          uHasRingTex: { value: ringTex ? 1 : 0 },
          uRad: { value: rad },
        },
        vertexShader: /* glsl */ `
          uniform float uRad;
          varying vec3 vPosLocal;
          varying vec3 vSunLocal;
          void main() {
            vPosLocal = position / max(uRad, 1e-4);
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vec3 c0 = normalize(modelMatrix[0].xyz);
            vec3 c1 = normalize(modelMatrix[1].xyz);
            vec3 c2 = normalize(modelMatrix[2].xyz);
            vec3 wToSun = -wp.xyz;
            vSunLocal = normalize(vec3(dot(c0, wToSun), dot(c1, wToSun), dot(c2, wToSun)));
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uRingTex;
          uniform float uHasRingTex;
          varying vec3 vPosLocal;
          varying vec3 vSunLocal;
          void main() {
            float rr = length(vPosLocal.xz);
            float ru = (rr - ${SATURN_RING_IN_R.toFixed(4)}) / ${(SATURN_RING_OUT_R - SATURN_RING_IN_R).toFixed(4)};
            if (ru < 0.0 || ru > 1.0) discard;
            float alpha = 0.0;
            vec3 col = vec3(0.92, 0.85, 0.72);
            if (uHasRingTex > 0.5) {
              vec4 rt = texture2D(uRingTex, vec2(ru, 0.5));
              alpha = clamp(rt.a * 0.94, 0.0, 0.94);
              col = mix(rt.rgb * 1.45, vec3(0.95, 0.88, 0.74), 0.25);
            } else {
              float cassini = 1.0 - smoothstep(0.66, 0.70, ru) * (1.0 - smoothstep(0.71, 0.75, ru));
              alpha = 0.82 * cassini * smoothstep(0.0, 0.14, ru) * (1.0 - smoothstep(0.95, 1.0, ru));
            }
            if (alpha <= 0.004) discard;
            // Saturn's globe shadow cast onto the rings.
            vec3 pS = vec3(vPosLocal.x, 0.0, vPosLocal.z);
            vec3 sS = normalize(vSunLocal);
            float b = dot(pS, sS);
            float dMin = sqrt(max(0.0, dot(pS, pS) - b * b));
            float occ = 1.0 - smoothstep(0.96, 1.04, dMin);
            float lit = b < 0.0 ? mix(1.0, 0.10, occ) : 1.0;
            gl_FragColor = vec4(col * (0.08 + 0.98 * lit), alpha);
          }
        `,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      track(rg, rm);
      tiltGroup.add(new THREE.Mesh(rg, rm));
    }

    return { group: grp, mesh };
  }

  // Fallback rich procedural biome for Pluto or unmapped worlds
  return createExoplanetMesh(p, rad, track);
}

// Rich procedural PBR biome shader for confirmed NASA exoplanets (zero flat spheres!).
function createExoplanetMesh(p, rad, track) {
  const t = Number.isFinite(p.eqTempK) ? p.eqTempK : 280;
  const rE = Number.isFinite(p.radEarth) ? p.radEarth : 1.5;
  const isGas = rE >= 3.8;
  const isLava = t >= 1050 && !isGas;
  const isHotGas = t >= 850 && isGas;
  const isTemperate = t >= 200 && t <= 360 && !isGas;
  const seedVal = ((String(p.name ?? '').charCodeAt(0) || 7) * 1.73 + (String(p.letter ?? 'b').charCodeAt(0) * 3.1)) % 17;

  const g = new THREE.SphereGeometry(rad, 36, 26);
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uSeed: { value: seedVal },
      uMode: { value: isLava ? 0 : isHotGas ? 1 : isGas ? 2 : isTemperate ? 3 : 4 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vObj;
      varying vec3 vWP;
      varying vec3 vNW;
      void main() {
        vObj = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vNW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSeed;
      uniform float uMode;
      uniform float uTime;
      varying vec3 vObj;
      varying vec3 vWP;
      varying vec3 vNW;
      ${NOISE_GLSL}
      void main() {
        vec3 N = normalize(vNW);
        vec3 L = normalize(-vWP);
        vec3 V = normalize(cameraPosition - vWP);
        float ndl = dot(N, L);
        float diff = max(0.0, ndl);
        float om = 1.0 - clamp(dot(N, V), 0.0, 1.0);
        vec3 p = vObj * 3.6 + vec3(uSeed, uSeed * 0.6, uSeed * 1.2);
        float macro = sFbm3(p);
        float fine = sFbm3(p * 3.1 + vec3(4.2, 8.7, 2.1));
        vec3 alb = vec3(0.7);
        vec3 emis = vec3(0.0);
        vec3 atmo = vec3(0.45, 0.72, 1.0);
        float atmoGain = 0.25;

        if (uMode < 0.5) {
          // Ultra-hot lava world: dark basalt crust + glowing molten magma fissures facing star!
          float cracks = 1.0 - smoothstep(0.0, 0.14, abs(fine - 0.5));
          alb = mix(vec3(0.14, 0.11, 0.10), vec3(0.32, 0.24, 0.19), macro);
          emis = vec3(1.35, 0.38, 0.06) * cracks * (0.35 + 0.85 * smoothstep(-0.2, 0.7, ndl));
          atmo = vec3(1.0, 0.45, 0.15);
          atmoGain = 0.30;
        } else if (uMode < 1.5) {
          // Hot Jupiter: turbulent swirling crimson/amber/indigo atmospheric bands
          float warp = sFbm3(vObj * 3.2 + vec3(uSeed));
          float band = 0.5 + 0.5 * sin(vObj.y * 14.0 + warp * 5.0 + uTime * 0.2);
          alb = mix(vec3(0.32, 0.14, 0.12), vec3(0.92, 0.58, 0.32), band * 0.7 + fine * 0.3);
          atmo = vec3(1.0, 0.62, 0.34);
          atmoGain = 0.38;
        } else if (uMode < 2.5) {
          // Cool / temperate gas giant or sub-Neptune: zonal cream/azure bands & ovals
          float warp = sFbm3(vObj * 2.8 + vec3(uSeed));
          float band = 0.5 + 0.5 * sin(vObj.y * 11.5 + warp * 3.8);
          alb = mix(vec3(0.30, 0.52, 0.78), vec3(0.84, 0.88, 0.94), band * 0.68 + fine * 0.32);
          atmo = vec3(0.50, 0.78, 1.0);
          atmoGain = 0.34;
        } else if (uMode < 3.5) {
          // Temperate ocean/continental candidate (TRAPPIST-1 e/f/g etc.)
          float land = smoothstep(0.50, 0.62, macro * 0.75 + fine * 0.25);
          float ice = smoothstep(0.66, 0.84, abs(vObj.y) + (fine - 0.5) * 0.25);
          float clouds = smoothstep(0.56, 0.82, sFbm3(vObj * 4.5 + vec3(uSeed + uTime * 0.04, 2.3, 6.1)));
          vec3 ocean = mix(vec3(0.08, 0.24, 0.52), vec3(0.14, 0.42, 0.68), fine);
          vec3 terrain = mix(vec3(0.24, 0.36, 0.22), vec3(0.56, 0.48, 0.36), fine);
          alb = mix(ocean, terrain, land);
          alb = mix(alb, vec3(0.88, 0.92, 0.96), ice);
          alb = mix(alb, vec3(0.95, 0.96, 0.98), clouds * 0.58);
          atmo = vec3(0.42, 0.74, 1.0);
          atmoGain = 0.42;
        } else {
          // Rocky / desert / icy world
          float ice = smoothstep(0.70, 0.86, abs(vObj.y));
          alb = mix(vec3(0.46, 0.39, 0.33), vec3(0.82, 0.74, 0.64), macro * 0.65 + fine * 0.35);
          alb = mix(alb, vec3(0.88, 0.90, 0.94), ice * 0.85);
          atmo = vec3(0.72, 0.68, 0.62);
          atmoGain = 0.14;
        }

        vec3 col = alb * (0.14 + 1.12 * diff) + emis;
        col += atmo * pow(om, 3.2) * smoothstep(-0.18, 0.65, ndl) * atmoGain;
        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(1.5)), 1.0);
      }
    `,
  });
  track(g, m);
  const mesh = new THREE.Mesh(g, m);
  return { group: mesh, mesh, mat: m };
}

// Rich procedural moon shader (Titan haze, Enceladus fissures, Europa lineae, Io volcanism, Charon polar cap!)
function createMoonMesh(m, moonR, toSun, track) {
  const id = String(m.id ?? '').toLowerCase();
  const base = new THREE.Color(m.color ?? 0xc8c0b4);
  const isTitan = id === 'titan';
  const isIce = id === 'enceladus' || id === 'europa' || id === 'triton';
  const isIo = id === 'io';
  const isCharon = id === 'charon';

  const mapFile = resolveBodyMapFile(id) ?? BODY_TEXTURE_FILES[id]?.map ?? null;
  const mapTex = mapFile ? tryGetTexture(mapFile, { srgb: true, repeat: true }) : null;

  const g = new THREE.SphereGeometry(moonR, 28, 22);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Vector3(base.r, base.g, base.b) },
      uSun: { value: toSun.clone() },
      uKind: { value: isTitan ? 1 : isIce ? 2 : isIo ? 3 : isCharon ? 4 : 0 },
      uSeed: { value: ((id.charCodeAt(0) || 3) * 2.17) % 13 },
      uMap: { value: mapTex },
      uHasMap: { value: mapTex ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vObj;
      varying vec3 vNW;
      varying vec3 vWP;
      void main() {
        vUv = uv;
        vObj = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vNW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBase;
      uniform vec3 uSun;
      uniform float uKind;
      uniform float uSeed;
      uniform sampler2D uMap;
      uniform float uHasMap;
      varying vec2 vUv;
      varying vec3 vObj;
      varying vec3 vNW;
      varying vec3 vWP;
      ${NOISE_GLSL}
      void main() {
        vec3 N = normalize(vNW);
        vec3 L = normalize(uSun);
        vec3 V = normalize(cameraPosition - vWP);
        float ndl = dot(N, L);
        float diff = max(0.0, ndl);
        float om = 1.0 - clamp(dot(N, V), 0.0, 1.0);
        float f1 = sFbm3(vObj * 5.0 + vec3(uSeed));
        float f2 = sFbm3(vObj * 13.0 + vec3(3.7, 8.2, 1.9));
        vec3 alb = uBase * (0.72 + 0.56 * f1) * (0.85 + 0.30 * f2);
        vec3 rim = vec3(0.0);

        if (uHasMap > 0.5) {
          alb = texture2D(uMap, vUv).rgb;
          if (uKind > 0.5 && uKind < 1.5) {
            rim = vec3(1.0, 0.74, 0.32) * pow(max(0.0, om), 2.5) * smoothstep(-0.24, 0.6, ndl) * 0.52;
          } else if (uKind > 1.5 && uKind < 2.5) {
            rim = vec3(0.72, 0.88, 1.0) * pow(max(0.0, om), 3.4) * smoothstep(-0.1, 0.6, ndl) * 0.16;
          }
        } else if (uKind > 0.5 && uKind < 1.5) {
          // Titan thick golden-amber nitrogen/methane haze
          float band = 0.5 + 0.5 * sin(vObj.y * 6.0 + f1 * 2.2);
          alb = mix(vec3(0.76, 0.52, 0.22), vec3(0.95, 0.76, 0.42), band * 0.6 + f2 * 0.4);
          rim = vec3(1.0, 0.76, 0.36) * pow(om, 2.8) * smoothstep(-0.2, 0.6, ndl) * 0.48;
        } else if (uKind > 1.5 && uKind < 2.5) {
          // Icy moons with fine surface fissures / lineae
          float lineae = 1.0 - smoothstep(0.0, 0.09, abs(f2 - 0.5));
          alb = mix(uBase * 1.08, vec3(0.58, 0.44, 0.36), lineae * 0.55);
          rim = vec3(0.72, 0.88, 1.0) * pow(om, 3.4) * smoothstep(-0.1, 0.6, ndl) * 0.18;
        } else if (uKind > 2.5 && uKind < 3.5) {
          // Io volcanic calderas
          float cal = smoothstep(0.74, 0.86, f2);
          alb = mix(mix(vec3(0.88, 0.56, 0.20), vec3(1.0, 0.92, 0.42), f1), vec3(0.18, 0.12, 0.08), cal);
        } else if (uKind > 3.5) {
          // Charon Mordor Macula dark reddish north pole
          float cap = smoothstep(0.58, 0.82, vObj.y + (f1 - 0.5) * 0.2);
          alb = mix(alb, vec3(0.46, 0.26, 0.20), cap * 0.82);
        }
        gl_FragColor = vec4(clamp(alb * (0.14 + 1.08 * diff) + rim, vec3(0.0), vec3(1.4)), 1.0);
      }
    `,
  });
  track(g, mat);
  return new THREE.Mesh(g, mat);
}

function mapOrbitRadii(items) {
  if (!items.length) return [];
  const raw = items.map((it, idx) => {
    if (Number.isFinite(it.smaAu) && it.smaAu > 0) return Math.log10(it.smaAu);
    if (Number.isFinite(it.periodDays) && it.periodDays > 0) return Math.log10((it.periodDays / 365.25) ** (2 / 3));
    return -1 + idx * 0.35;
  });
  const lo = Math.min(...raw);
  const hi = Math.max(...raw);
  const span = Math.max(0.5, hi - lo);
  const out = raw.map((v) => 2.45 + ((v - lo) / span) * 7.8);
  const order = items.map((_, i) => i).sort((a, b) => out[a] - out[b]);
  for (let k = 1; k < order.length; k++) {
    const prev = order[k - 1];
    const cur = order[k];
    if (out[cur] < out[prev] + 0.95) out[cur] = out[prev] + 0.95;
  }
  return out;
}

function buildStarSystem(params, track) {
  const group = new THREE.Group();
  group.name = `system:${params.id ?? 'star'}`;
  const pickTargets = [];
  const labelEntries = [];
  const orbiters = [];
  const subModels = [];

  // REAL animated NASA/SDO star shader at center (ZERO flat spheres!)
  const hostRadius = 0.88;
  const hostStar = createStarModel({
    rgb: params.starRgb ?? [1.0, 0.90, 0.68],
    tempK: params.hostTempK ?? 5778,
    cellScale: 5.5,
    cellContrast: 0.34,
    spotStrength: 0.28,
    coronaStrength: 0.56,
    limbDarkening: 0.58,
  });
  hostStar.group.scale.setScalar(hostRadius);
  group.add(hostStar.group);
  subModels.push(hostStar);
  const hostHit = hostStar.group.getObjectByName('photosphere') ?? hostStar.group;
  const hostPos = new THREE.Vector3(0, 0, 0);
  pickTargets.push({
    mesh: hostHit,
    pos: hostPos,
    info: {
      kind: 'host',
      name: params.hostName ?? params.title ?? 'Host star',
      subtitle: params.hostSubtitle ?? 'Host star',
      facts: params.hostFacts ?? [],
    },
  });
  labelEntries.push({
    text: params.hostName ?? params.title ?? 'Host star',
    pos: hostPos,
    priority: 115,
    isCenter: true,
    isNamed: true,
  });

  const bodies = [];
  for (const p of params.planets ?? []) bodies.push({ role: 'planet', ...p });
  for (const c of params.companions ?? []) bodies.push({ role: 'companion', ...c });
  const radii = mapOrbitRadii(bodies);
  const maxOrbit = radii.length ? Math.max(...radii) : 4.5;

  const auSamples = bodies.filter((b) => Number.isFinite(b.smaAu) && b.smaAu > 0);
  const logVals = auSamples.map((b) => Math.log10(b.smaAu));
  const logLo = logVals.length ? Math.min(...logVals) : -0.5;
  const logHi = logVals.length ? Math.max(...logVals) : 1.6;
  const logSpan = Math.max(0.5, logHi - logLo);
  const mapAu = (au) => 2.45 + ((Math.log10(Math.max(0.05, au)) - logLo) / logSpan) * 7.8;

  // Habitable zone annulus when host luminosity is known
  const lumSolar = params.lumSolar;
  if (Number.isFinite(lumSolar) && lumSolar > 0 && auSamples.length > 0) {
    const hzInAu = Math.sqrt(lumSolar / 1.1);
    const hzOutAu = Math.sqrt(lumSolar / 0.53);
    const rIn = mapAu(hzInAu);
    const rOut = mapAu(hzOutAu);
    if (rOut > 1.35 && rIn < maxOrbit + 1.5) {
      const safeIn = clamp(rIn, 1.45, maxOrbit + 1.0);
      const safeOut = clamp(rOut, safeIn + 0.35, maxOrbit + 1.8);
      const hzg = new THREE.RingGeometry(safeIn, safeOut, 96, 1);
      hzg.rotateX(-Math.PI * 0.5);
      const hzm = new THREE.MeshBasicMaterial({
        color: 0x3b8f62,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      track(hzg, hzm);
      group.add(new THREE.Mesh(hzg, hzm));
    }
  }

  // Subtle toggleable heliocentric small-body orbits inside the Sun's System view.
  const smallBodyOrbitsGroup = new THREE.Group();
  smallBodyOrbitsGroup.name = 'small-body-orbits';
  let smallBodyOrbitCount = 0;
  if (Array.isArray(params.smallBodies) && params.smallBodies.length > 0 && auSamples.length > 0) {
    const wanted = params.smallBodies.filter((sb) => FEATURED_SMALL_BODY_IDS.has(String(sb.id ?? '').toLowerCase()));
    const sbList = wanted.length > 0 ? wanted : params.smallBodies.slice(0, 7);
    for (const sb of sbList) {
      const line = buildSmallBodyOrbitLine(sb, mapAu, maxOrbit + 2.2, track);
      if (line) {
        smallBodyOrbitsGroup.add(line);
        smallBodyOrbitCount++;
      }
    }
    if (smallBodyOrbitCount > 0) {
      smallBodyOrbitsGroup.visible = true;
      group.add(smallBodyOrbitsGroup);
    }
  }

  const nowYear = 2000 + (Date.now() - Date.UTC(2000, 0, 1)) / (365.25 * 86400000);

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const a = radii[i];
    const ecc = clamp(b.ecc ?? 0, 0, 0.72);
    const isComp = b.role === 'companion';
    const o3 = (isComp && !b.noOrbit && b.orbit3d) ? b.orbit3d : null;
    const inclRad = o3 && Number.isFinite(o3.inclDeg) ? o3.inclDeg * DEG : 0;
    const nodeRad = o3 && Number.isFinite(o3.nodeDeg) ? o3.nodeDeg * DEG : 0;
    const omegaRad = o3 && Number.isFinite(o3.omegaDeg) ? o3.omegaDeg * DEG : 0;

    const og = buildOrbitEllipse(a, ecc, 128, inclRad, nodeRad, omegaRad);
    const om = new THREE.LineBasicMaterial({
      color: isComp ? 0xe0c898 : 0x8ea4be,
      transparent: true,
      opacity: isComp ? 0.34 : 0.24,
      depthWrite: false,
    });
    track(og, om);
    const line = new THREE.LineLoop(og, om);
    group.add(line);

    let holder;
    let mesh;
    let spinMat = null;
    if (isComp) {
      const compR = b.type === 'whitedwarf' ? 0.22 : clamp(0.30 + 0.22 * (b.radSolar ?? 0.6), 0.28, 0.56);
      const compStar = createStarModel({
        rgb: b.rgb ?? [0.85, 0.90, 1.0],
        tempK: b.tempK ?? 12000,
        cellScale: 6.5,
        cellContrast: b.type === 'whitedwarf' ? 0.20 : 0.32,
        spotStrength: b.type === 'whitedwarf' ? 0.02 : 0.22,
        coronaStrength: 0.45,
        limbDarkening: 0.52,
      });
      compStar.group.scale.setScalar(compR);
      holder = compStar.group;
      mesh = compStar.group.getObjectByName('photosphere') ?? compStar.group;
      subModels.push(compStar);
    } else {
      const rad = Number.isFinite(b.radEarth) && b.radEarth > 0
        ? clamp(0.14 + 0.105 * Math.log2(1 + b.radEarth), 0.15, 0.48)
        : 0.22;
      const builtPlanet = params.isSolarSystem
        ? createOrreryPlanet(b, rad, track)
        : createExoplanetMesh(b, rad, track);
      holder = builtPlanet.group;
      mesh = builtPlanet.mesh;
      spinMat = builtPlanet.mat ?? null;
    }

    const pDays = Number.isFinite(b.periodDays) && b.periodDays > 0 ? b.periodDays : 365 * (a / 3) ** 1.5;
    let meanAnomaly0 = bodies.length === 1 && isComp
      ? 2.35
      : ((i * 2.399963 + 0.7) % TAU);
    if (o3 && Number.isFinite(o3.t0Year) && Number.isFinite(b.periodDays) && b.periodDays > 0) {
      const periodYr = b.periodDays / 365.25;
      meanAnomaly0 = ((((nowYear - o3.t0Year) / periodYr) % 1) + 1) % 1 * TAU;
    }
    const omega = clamp(1.0 / Math.pow(pDays / 30, 0.36), 0.04, 1.3);
    const useKepler3d = Boolean(o3);
    const initAngle = useKepler3d ? solveKepler(meanAnomaly0, ecc) : meanAnomaly0;

    projectOrbit3D(holder.position, a, ecc, initAngle, inclRad, nodeRad, omegaRad);
    group.add(holder);

    const facts = [];
    if (isComp) {
      if (b.spect) facts.push({ label: 'Spectral type', value: b.spect });
      if (Number.isFinite(b.tempK)) facts.push({ label: 'Temperature', value: `${Math.round(b.tempK).toLocaleString('en-US')} K` });
      if (Number.isFinite(b.massSolar)) facts.push({ label: 'Mass', value: `${b.massSolar.toFixed(2)} M☉` });
      if (b.noOrbit) facts.push({ label: 'Orbit', value: 'Not measured; its place here is illustrative' });
      else if (Number.isFinite(b.smaAu)) facts.push({ label: 'Separation', value: `${b.smaAu >= 100 ? Math.round(b.smaAu).toLocaleString('en-US') : b.smaAu.toFixed(1)} AU` });
      if (b.wideNote) facts.push({ label: 'Note', value: b.wideNote });
    } else {
      if (Number.isFinite(b.smaAu)) facts.push({ label: 'Semi-major axis', value: `${b.smaAu >= 1 ? b.smaAu.toFixed(3) : b.smaAu.toFixed(4)} AU` });
      if (Number.isFinite(b.periodDays)) facts.push({ label: 'Orbital period', value: b.periodDays >= 600 ? `${(b.periodDays / 365.25).toFixed(2)} yr` : `${b.periodDays.toFixed(2)} d` });
      if (Number.isFinite(b.ecc) && b.ecc > 0) facts.push({ label: 'Eccentricity', value: b.ecc.toFixed(3) });
      if (Number.isFinite(b.radEarth)) facts.push({ label: 'Radius', value: `${b.radEarth.toFixed(2)} R⊕` });
      if (Number.isFinite(b.massEarth)) facts.push({ label: 'Mass', value: `${b.massEarth >= 100 ? Math.round(b.massEarth).toLocaleString('en-US') : b.massEarth.toFixed(2)} M⊕` });
      if (Number.isFinite(b.eqTempK)) facts.push({ label: 'Eq. temp.', value: `~${Math.round(b.eqTempK).toLocaleString('en-US')} K` });
      if (b.method) facts.push({ label: 'Discovery', value: `${b.method}${b.discYear ? ` (${b.discYear})` : ''}` });
    }

    const drillTarget = isComp
      ? (b.exoticId
        ? { kind: 'exotic', id: b.exoticId }
        : {
          kind: 'detail-star',
          id: b.name,
          title: b.name,
          subtitle: b.spect ? `${b.spect} companion star` : 'Companion star',
          facts,
          tempK: b.tempK ?? 5800,
          rgb: b.rgb ?? [0.85, 0.90, 1.0],
        })
      : (params.isSolarSystem && b.id
        ? { kind: 'body', id: b.id }
        : {
          kind: 'detail-world',
          id: b.id ?? b.name,
          title: b.name,
          subtitle: 'Confirmed exoplanet',
          facts,
          worldKind: 'exoplanet',
          eqTempK: b.eqTempK ?? 280,
          radEarth: b.radEarth ?? 1.5,
        });

    pickTargets.push({
      mesh,
      orbitLine: line,
      pos: holder.position,
      baseOpacity: om.opacity,
      info: {
        kind: isComp ? 'companion' : 'exoplanet',
        name: b.name,
        subtitle: isComp ? (b.type === 'whitedwarf' ? 'White dwarf companion' : 'Binary companion star') : (params.isSolarSystem ? 'Planet' : 'Confirmed exoplanet'),
        facts,
        drillTarget,
        canOpenDetail: true,
      },
    });
    labelEntries.push({
      text: b.name,
      pos: holder.position,
      priority: isComp ? 92 : 76 - i * 2,
      isNamed: true,
    });
    orbiters.push({
      holder,
      mesh,
      a,
      ecc,
      inclRad,
      nodeRad,
      omegaRad,
      angle: meanAnomaly0,
      omega,
      useKepler3d,
      spinMat,
    });
  }

  function setSmallBodyOrbitsVisible(on) {
    smallBodyOrbitsGroup.visible = Boolean(on) && smallBodyOrbitCount > 0;
  }

  return {
    group,
    maxRadius: maxOrbit + 1.4,
    pickTargets,
    labelEntries,
    setSmallBodyOrbitsVisible,
    smallBodyOrbitCount,
    update(dt) {
      for (const sm of subModels) sm.update(dt);
      for (const o of orbiters) {
        o.angle += o.omega * dt;
        const E = o.useKepler3d ? solveKepler(o.angle, o.ecc) : o.angle;
        projectOrbit3D(o.holder.position, o.a, o.ecc, E, o.inclRad, o.nodeRad, o.omegaRad);
        if (dt > 0) o.mesh.rotation.y += 0.22 * dt;
        if (o.spinMat?.uniforms?.uTime) o.spinMat.uniforms.uTime.value += dt;
      }
    },
    disposeExtra() {
      for (const sm of subModels) sm.dispose();
    },
  };
}

function buildPlanetMoons(params, track) {
  const group = new THREE.Group();
  group.name = `moons:${params.bodyId}`;
  const hostBody = createBodyModel({
    ...(params.bodyModel ?? {}),
    moons: [],
  });
  group.add(hostBody.group);

  const rawSun = params.bodyModel?.toSun ?? [1, 0.25, 0.6];
  const toSun = new THREE.Vector3(rawSun[0], rawSun[1], rawSun[2]).normalize();
  const hostEqKm = params.bodyModel?.eqKm ?? 60000;

  const moonList = params.moons ?? [];
  const pickTargets = [];
  const labelEntries = [];
  const orbiters = [];
  let maxOrbit = params.bodyModel?.hasRings ? 3.2 : 2.5;
  const hostPos = new THREE.Vector3(0, 0, 0);
  labelEntries.push({
    text: params.hostName ?? params.bodyId,
    pos: hostPos,
    priority: 115,
    isCenter: true,
    isNamed: true,
  });

  const sharedMinorGeom = new THREE.SphereGeometry(0.048, 8, 6);
  const minorMatPro = new THREE.MeshBasicMaterial({ color: 0x9aa4b2 });
  const minorMatRetro = new THREE.MeshBasicMaterial({ color: 0x7b96b8 });
  track(sharedMinorGeom, minorMatPro);
  track(sharedMinorGeom, minorMatRetro);

  const minorProRows = [];
  const minorRetroRows = [];
  for (let i = 0; i < moonList.length; i++) {
    const m = moonList[i];
    if (m.isMajor === false) {
      if ((m.periodDays ?? 1) < 0) minorRetroRows.push(m);
      else minorProRows.push(m);
    }
  }

  // Two GPU instanced draw calls for ALL irregular outer moonlets (e.g. 280 Saturnian moons -> 2 draw calls!)
  const minorProInst = minorProRows.length
    ? new THREE.InstancedMesh(sharedMinorGeom, minorMatPro, minorProRows.length)
    : null;
  const minorRetroInst = minorRetroRows.length
    ? new THREE.InstancedMesh(sharedMinorGeom, minorMatRetro, minorRetroRows.length)
    : null;
  if (minorProInst) {
    minorProInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    minorProInst.frustumCulled = false;
    minorProInst.name = `minor-pro:${params.bodyId}`;
    group.add(minorProInst);
  }
  if (minorRetroInst) {
    minorRetroInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    minorRetroInst.frustumCulled = false;
    minorRetroInst.name = `minor-retro:${params.bodyId}`;
    group.add(minorRetroInst);
  }

  const tmpMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const zeroScale = new THREE.Vector3(0, 0, 0);
  const filterEntries = [];
  let nextProIdx = 0;
  let nextRetroIdx = 0;

  for (let i = 0; i < moonList.length; i++) {
    const m = moonList[i];
    const isMajor = m.isMajor !== false;
    const isRetro = (m.periodDays ?? 1) < 0;
    const r = m.orbitRadiiHost ?? (2.0 + i * 0.75);
    if (r > maxOrbit) maxOrbit = r;
    const incl = m.inclRad ?? 0;
    const asc = m.ascNodeRad ?? 0;

    // Show crisp orbit lines for major moons; keep minor moonlet orbits hidden until clicked/focused!
    const og = buildOrbitEllipse(r, 0, isMajor ? 96 : 64, incl, asc);
    const baseOp = isMajor ? 0.22 : 0.0;
    const om = new THREE.LineBasicMaterial({
      color: isRetro ? 0x7aa2d0 : 0xa8bcd2,
      transparent: true,
      opacity: baseOp,
      depthWrite: false,
    });
    track(og, om);
    const line = new THREE.LineLoop(og, om);
    line.visible = isMajor;
    group.add(line);

    const ang = Number.isFinite(m.angleRad) ? m.angleRad : (i * 1.9);
    const pos = new THREE.Vector3();
    positionOnOrbit(pos, r, 0, ang, incl, asc);

    const pDays = m.periodDays ?? 5;
    const sign = pDays < 0 ? -1 : 1;
    const omega = sign * clamp(0.55 / Math.pow(Math.max(0.25, Math.abs(pDays)), 0.42), 0.025, 0.9);

    const facts = moonFacts(m).map((fact) => (
      m.radiusEstimated && fact.label === 'Diameter' && !/\(est\.\)/i.test(fact.value)
        ? { ...fact, value: `${fact.value} (est.)` }
        : fact
    ));

    const hasNativeBody = ['moon', 'io', 'europa', 'ganymede', 'callisto'].includes(String(m.id).toLowerCase());
    const drillTarget = hasNativeBody
      ? { kind: 'body', id: String(m.id).toLowerCase() }
      : {
        kind: 'detail-world',
        id: m.id,
        title: m.name,
        subtitle: `Natural satellite of ${params.hostName ?? params.bodyId}`,
        facts,
        worldKind: 'moon',
        color: m.color,
      };

    let pickMesh;
    let instanceId;
    let labelRef = null;
    let orbiter;
    if (isMajor) {
      const moonR = clamp(0.06 + 0.08 * Math.sqrt((m.radiusKm ?? 1000) / Math.max(hostEqKm, 1000)), 0.075, 0.22);
      const mesh = createMoonMesh(m, moonR, toSun, track);
      mesh.position.copy(pos);
      group.add(mesh);
      pickMesh = mesh;
      labelRef = {
        text: m.name,
        pos: mesh.position,
        priority: 60 + Math.min(35, Math.sqrt(m.radiusKm ?? 10)),
        isNamed: true,
        visible: true,
      };
      labelEntries.push(labelRef);
      orbiter = { mesh, pos: mesh.position, r, angle: ang, omega, incl, asc, visible: true };
    } else {
      const inst = isRetro ? minorRetroInst : minorProInst;
      instanceId = isRetro ? nextRetroIdx++ : nextProIdx++;
      const s = clamp(0.65 + Math.log10(Math.max(1, m.radiusKm ?? 1)) * 0.35, 0.65, 1.5);
      tmpScale.setScalar(s);
      tmpMat.compose(pos, tmpQuat, tmpScale);
      inst.setMatrixAt(instanceId, tmpMat);
      pickMesh = inst;
      orbiter = { inst, instanceId, baseScale: s, pos, r, angle: ang, omega, incl, asc, visible: true };
    }
    orbiters.push(orbiter);

    const target = {
      mesh: pickMesh,
      instanceId,
      orbitLine: line,
      pos: orbiter.pos,
      baseOpacity: baseOp,
      isMinor: !isMajor,
      isRetro,
      visible: true,
      info: {
        kind: 'moon',
        name: m.name,
        subtitle: `${isMajor ? 'Major' : 'Minor'} satellite of ${params.hostName ?? params.bodyId}`,
        facts,
        drillTarget,
        canOpenDetail: true,
      },
    };
    pickTargets.push(target);
    filterEntries.push({
      nameLower: String(m.name ?? '').toLowerCase(),
      isMajor,
      isRetro,
      orbiter,
      target,
      line,
      labelRef,
    });
  }

  function flushMinorMatrices() {
    if (minorProInst) minorProInst.instanceMatrix.needsUpdate = true;
    if (minorRetroInst) minorRetroInst.instanceMatrix.needsUpdate = true;
  }
  flushMinorMatrices();

  function setMoonFilter(mode = 'all', query = '') {
    const m = mode === 'major' || mode === 'prograde' || mode === 'retrograde' ? mode : 'all';
    const q = String(query ?? '').trim().toLowerCase();
    let shown = 0;
    for (let i = 0; i < filterEntries.length; i++) {
      const e = filterEntries[i];
      const matchMode = m === 'all'
        || (m === 'major' && e.isMajor)
        || (m === 'prograde' && !e.isRetro)
        || (m === 'retrograde' && e.isRetro);
      const matchQuery = !q || e.nameLower.includes(q);
      const show = matchMode && matchQuery;
      if (show) shown++;
      e.orbiter.visible = show;
      e.target.visible = show;
      if (e.isMajor) {
        e.orbiter.mesh.visible = show;
        e.line.visible = show;
        if (e.labelRef) e.labelRef.visible = show;
      } else {
        if (!show) e.line.visible = false;
        tmpScale.setScalar(show ? e.orbiter.baseScale : 0);
        tmpMat.compose(e.orbiter.pos, tmpQuat, show ? tmpScale : zeroScale);
        e.orbiter.inst.setMatrixAt(e.orbiter.instanceId, tmpMat);
      }
    }
    flushMinorMatrices();
    return { shown, total: filterEntries.length };
  }

  return {
    group,
    maxRadius: Math.min(maxOrbit + 0.8, 14.0),
    pickTargets,
    labelEntries,
    setMoonFilter,
    moonCount: filterEntries.length,
    update(dt) {
      hostBody.update(dt);
      let touchedPro = false;
      let touchedRetro = false;
      for (const o of orbiters) {
        if (dt > 0) o.angle += o.omega * dt;
        positionOnOrbit(o.pos, o.r, 0, o.angle, o.incl, o.asc);
        if (o.inst) {
          tmpScale.setScalar(o.visible ? o.baseScale : 0);
          tmpMat.compose(o.pos, tmpQuat, o.visible ? tmpScale : zeroScale);
          o.inst.setMatrixAt(o.instanceId, tmpMat);
          if (o.inst === minorProInst) touchedPro = true;
          else touchedRetro = true;
        }
      }
      if (touchedPro) minorProInst.instanceMatrix.needsUpdate = true;
      if (touchedRetro) minorRetroInst.instanceMatrix.needsUpdate = true;
    },
    disposeExtra() {
      hostBody.dispose();
    },
  };
}

export function createSystemModel(params = {}) {
  const geometries = new Set();
  const materials = new Set();
  const track = (g, m) => { geometries.add(g); materials.add(m); };

  const built = params.mode === 'planet-moons'
    ? buildPlanetMoons(params, track)
    : buildStarSystem(params, track);

  let selectedTarget = null;
  function highlightTarget(infoOrNull) {
    if (selectedTarget?.orbitLine) {
      selectedTarget.orbitLine.material.opacity = selectedTarget.baseOpacity;
      if (selectedTarget.isMinor) selectedTarget.orbitLine.visible = false;
    }
    selectedTarget = infoOrNull;
    if (selectedTarget?.orbitLine) {
      selectedTarget.orbitLine.visible = true;
      selectedTarget.orbitLine.material.opacity = 0.82;
    }
  }

  return {
    group: built.group,
    maxRadius: built.maxRadius,
    pickTargets: built.pickTargets,
    labelEntries: built.labelEntries,
    highlightTarget,
    setMoonFilter: built.setMoonFilter ?? null,
    setSmallBodyOrbitsVisible: built.setSmallBodyOrbitsVisible ?? null,
    smallBodyOrbitCount: built.smallBodyOrbitCount ?? 0,
    moonCount: built.moonCount ?? 0,
    update(dtSeconds) {
      const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
      built.update(dt);
    },
    dispose() {
      built.disposeExtra();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
