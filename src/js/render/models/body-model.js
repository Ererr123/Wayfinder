// Standalone procedural 3D Solar System body model builder (zero textures, zero network).
// Supports:
//   - Earth's Moon: 1024x512 baked equirectangular albedo + slope normal map from moon-features.js,
//     Lommel-Seeliger phase shading, earthshine (0.055), and terminator crater relief.
//   - All 12 planets / Galilean moons (kindIndex 0..11): seamless 3D body-fixed procedural shaders
//     matching planets.js, Minnaert shading, subtle dark-side ambient bounce (0.045), and rocky bump.
//   - Saturn's 3D rings with C/B/Cassini/A zones from SATURN_RINGS + mutual globe/ring shadows.
//   - Subtle sunlit atmospheric Fresnel rim shell for Venus, Mars, Jupiter, Saturn, Uranus, Neptune, Pluto.
//   - Companion moon spheres (e.g. Jupiter's 4 Galilean moons) with hairline orbit rings.
import * as THREE from 'three';
import { BODIES, SATURN_RINGS } from '../../data/bodies.js';
import { HIGHLAND_ALBEDO, MARE_ALBEDO, MARIA, SMALL_FEATURES } from '../../data/moon-features.js';
import { f } from '../glsl.js';
import { BODY_TEXTURE_FILES, resolveBodyMapFile, tryGetTexture } from '../texture-cache.js';

const RAD = Math.PI / 180;
const TEX_W = 1024;
const TEX_H = 512;
const ALBEDO_SCALE = 1.25;
const SLOPE_MAX = 0.18;
let cachedMoonTexture = null;

const SATURN_EQ_KM = BODIES.find((b) => b.id === 'saturn').eqKm;
const RING_C_IN = SATURN_RINGS[0].innerKm / SATURN_EQ_KM;
const RING_C_OUT = SATURN_RINGS[0].outerKm / SATURN_EQ_KM;
const RING_B_OUT = SATURN_RINGS[1].outerKm / SATURN_EQ_KM;
const RING_CAS_OUT = SATURN_RINGS[2].outerKm / SATURN_EQ_KM;
const RING_A_OUT = SATURN_RINGS[3].outerKm / SATURN_EQ_KM;
const RING_OPAC = SATURN_RINGS.map((r) => r.opacity);
const RING_BRIT = SATURN_RINGS.map((r) => r.brightness);

const PLANET_DEFS = BODIES.filter((b) => b.id !== 'sun' && b.id !== 'moon');
const KIND_BY_ID = new Map(PLANET_DEFS.map((b, i) => [b.id, i]));

const ATMO_SPECS = Object.freeze({
  venus: { color: [1.0, 0.88, 0.62], intensity: 0.28, scale: 1.032 },
  mars: { color: [0.96, 0.62, 0.44], intensity: 0.14, scale: 1.022 },
  jupiter: { color: [0.95, 0.90, 0.80], intensity: 0.14, scale: 1.024 },
  saturn: { color: [0.96, 0.88, 0.68], intensity: 0.15, scale: 1.024 },
  uranus: { color: [0.62, 0.90, 0.98], intensity: 0.22, scale: 1.028 },
  neptune: { color: [0.42, 0.72, 1.0], intensity: 0.28, scale: 1.030 },
  pluto: { color: [0.68, 0.82, 0.98], intensity: 0.10, scale: 1.024 },
});

const ROT_RATES = Object.freeze({
  moon: 0.014,
  mercury: 0.012,
  venus: -0.008,
  mars: 0.052,
  jupiter: 0.088,
  saturn: 0.082,
  uranus: -0.060,
  neptune: 0.064,
  pluto: -0.020,
  io: 0.028,
  europa: 0.024,
  ganymede: 0.020,
  callisto: 0.016,
});

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const wrap180 = (deg) => {
  let d = (deg + 180) % 360;
  if (d < 0) d += 360;
  return d - 180;
};

// ── Shared Moon procedural bake (matches src/js/render/moon.js) ──────────────
function hash3(ix, iy, iz) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 2147483647.5 - 1.0;
}

function noise3(x, y, z) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);
  const nx00 = n000 + (n100 - n000) * sx;
  const nx10 = n010 + (n110 - n010) * sx;
  const nx01 = n001 + (n101 - n001) * sx;
  const nx11 = n011 + (n111 - n011) * sx;
  const nxy0 = nx00 + (nx10 - nx00) * sy;
  const nxy1 = nx01 + (nx11 - nx01) * sy;
  return nxy0 + (nxy1 - nxy0) * sz;
}

function fbm3(x, y, z) {
  return 0.55 * noise3(x, y, z)
    + 0.30 * noise3(x * 2.07 + 11.3, y * 2.07 + 5.7, z * 2.07 + 19.1)
    + 0.15 * noise3(x * 4.13 + 3.1, y * 4.13 + 23.9, z * 4.13 + 7.3);
}

function fbm4(x, y, z) {
  return 0.50 * noise3(x, y, z)
    + 0.25 * noise3(x * 2.03 + 11.3, y * 2.03 + 5.7, z * 2.03 + 19.1)
    + 0.15 * noise3(x * 4.07 + 3.1, y * 4.07 + 23.9, z * 4.07 + 7.3)
    + 0.10 * noise3(x * 8.13 + 17.7, y * 8.13 + 2.9, z * 8.13 + 13.5);
}

function microCrater(px, py, pz, freq, amp, seed) {
  const x = px * freq + seed;
  const y = py * freq + seed * 1.37;
  const z = pz * freq + seed * 0.73;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  if (hash3(ix + 13, iy + 29, iz + 47) < 0.22) return 0;
  const cx = 0.5 + 0.12 * hash3(ix + 3, iy + 7, iz + 11);
  const cy = 0.5 + 0.12 * hash3(ix + 19, iy + 5, iz + 23);
  const cz = 0.5 + 0.12 * hash3(ix + 31, iy + 17, iz + 2);
  const r = 0.10 + 0.18 * (0.5 + 0.5 * hash3(ix + 41, iy + 37, iz + 53));
  const dx = (x - ix) - cx;
  const dy = (y - iy) - cy;
  const dz = (z - iz) - cz;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / r;
  if (d >= 1.35) return 0;
  const rim = Math.exp(-((d - 0.94) * (d - 0.94)) / 0.09);
  const floor = 1.0 - smoothstep(0.0, 0.85, d);
  return amp * (0.62 * rim - 0.45 * floor);
}

function microCraterHeight(px, py, pz, freq, amp, seed) {
  const x = px * freq + seed;
  const y = py * freq + seed * 1.37;
  const z = pz * freq + seed * 0.73;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  if (hash3(ix + 13, iy + 29, iz + 47) < 0.22) return 0;
  const cx = 0.5 + 0.12 * hash3(ix + 3, iy + 7, iz + 11);
  const cy = 0.5 + 0.12 * hash3(ix + 19, iy + 5, iz + 23);
  const cz = 0.5 + 0.12 * hash3(ix + 31, iy + 17, iz + 2);
  const r = 0.10 + 0.18 * (0.5 + 0.5 * hash3(ix + 41, iy + 37, iz + 53));
  const dx = (x - ix) - cx;
  const dy = (y - iy) - cy;
  const dz = (z - iz) - cz;
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz) / r;
  if (d >= 1.35) return 0;
  const rim = Math.exp(-((d - 0.95) * (d - 0.95)) / 0.08);
  const bowl = 1.0 - smoothstep(0.0, 0.88, d);
  return amp * (0.58 * rim - 0.82 * bowl);
}

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bakeMoonTexture() {
  const maria = MARIA.map((m) => ({
    ...m,
    cosLat: Math.cos(m.lat * RAD),
    boundA: m.a + 8.5,
    boundB: m.b + 8.5,
    warpScale: Math.min(1.25, Math.max(0.45, Math.min(m.a, m.b) / 7.5)),
  }));

  const rayCraters = SMALL_FEATURES.filter((s) => s.effect === 'rays').map((s, idx) => {
    const rng = mulberry32(19690720 + idx * 7919);
    const rays = [];
    const count = 12;
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count + (rng() - 0.5) * 0.42;
      rays.push({
        angle,
        length: s.rayDeg * (0.45 + 0.55 * rng()),
        width: 0.045 + 0.055 * rng(),
        strength: 0.45 + 0.55 * rng(),
      });
    }
    return { ...s, cosLat: Math.cos(s.lat * RAD), rays };
  });

  const spots = SMALL_FEATURES.map((s) => ({ ...s, cosLat: Math.cos(s.lat * RAD) }));
  const data = new Uint8Array(TEX_W * TEX_H * 4);
  const height = new Float32Array(TEX_W * TEX_H);

  for (let y = 0; y < TEX_H; y++) {
    const v = (y + 0.5) / TEX_H;
    const lat = (v - 0.5) * 180;
    const latRad = lat * RAD;
    const sinLat = Math.sin(latRad);
    const cosLat = Math.cos(latRad);

    for (let x = 0; x < TEX_W; x++) {
      const u = (x + 0.5) / TEX_W;
      const lon = (u - 0.5) * 360;
      const lonRad = lon * RAD;
      const px = cosLat * Math.cos(lonRad);
      const py = cosLat * Math.sin(lonRad);
      const pz = sinLat;

      const wx = fbm4(px * 4.5 + 1.3, py * 4.5 + 8.1, pz * 4.5 + 4.7);
      const wy = fbm4(px * 4.5 + 9.2, py * 4.5 + 2.4, pz * 4.5 + 6.9);
      const wz = fbm4(px * 4.5 + 5.6, py * 4.5 + 3.8, pz * 4.5 + 11.4);
      const warpMacro = fbm4(
        px * 6.2 + wx * 0.55 + 2.1,
        py * 6.2 + wy * 0.55 + 6.4,
        pz * 6.2 + wz * 0.55 + 1.8,
      );
      const warpFine = fbm4(px * 19.5 + 13.7, py * 19.5 + 4.3, pz * 19.5 + 9.2);
      const warpNorm = warpMacro * 0.72 + warpFine * 0.28;
      const edgeHalf = 0.85 + 0.75 * (0.5 + 0.5 * warpFine);

      let mareWeight = 0;
      for (let i = 0; i < maria.length; i++) {
        const m = maria[i];
        const dy = lat - m.lat;
        if (Math.abs(dy) > m.boundB) continue;
        const dx = wrap180(lon - m.lon) * m.cosLat;
        if (Math.abs(dx) > m.boundA) continue;
        const q = Math.hypot(dx / m.a, dy / m.b);
        const rDeg = Math.hypot(dx, dy);
        const signedDeg = q > 1e-6 ? rDeg - rDeg / q : -Math.min(m.a, m.b);
        const edgeWarp = 5.4 * m.warpScale * warpNorm;
        const mw = 1.0 - smoothstep(-edgeHalf, edgeHalf, signedDeg + edgeWarp);
        if (mw > mareWeight) mareWeight = mw;
      }

      let albedo = HIGHLAND_ALBEDO + (MARE_ALBEDO - HIGHLAND_ALBEDO) * mareWeight;
      const mareMottle = 0.20 * fbm4(px * 10.5 + 31.4, py * 10.5 + 7.2, pz * 10.5 + 19.8)
        + 0.095 * fbm3(px * 27.0 + 8.3, py * 27.0 + 15.6, pz * 27.0 + 2.7);
      const highlandMottle = 0.11 * fbm4(px * 5.8 + 42.1, py * 5.8 + 11.9, pz * 5.8 + 27.3)
        + 0.085 * fbm4(px * 17.5 + 14.5, py * 17.5 + 33.1, pz * 17.5 + 6.4)
        + 0.042 * noise3(px * 48.0 + 3.7, py * 48.0 + 21.4, pz * 48.0 + 12.8);
      albedo *= 1.0 + highlandMottle + (mareMottle - highlandMottle) * mareWeight;

      const craterScale = 1.0 - 0.50 * mareWeight;
      albedo += (
        microCrater(px, py, pz, 18.0, 0.088, 5.1)
        + microCrater(px, py, pz, 36.0, 0.052, 17.3)
      ) * craterScale;

      const roughScale = 1.0 - 0.76 * mareWeight;
      const rimWall = 0.08 * Math.exp(-((mareWeight - 0.25) * (mareWeight - 0.25)) / 0.042);
      const mareRidge = 0.05 * mareWeight * (1.0 - Math.abs(fbm3(px * 14.0 + 2.1, py * 14.0 + 18.4, pz * 14.0 + 7.7)));
      let elev = 0.30 * (1.0 - mareWeight) + rimWall + mareRidge
        + (0.36 * fbm4(px * 7.2 + 4.3, py * 7.2 + 12.1, pz * 7.2 + 23.5)
          + 0.18 * fbm3(px * 21.0 + 9.4, py * 21.0 + 3.2, pz * 21.0 + 16.7)) * roughScale
        + (microCraterHeight(px, py, pz, 9.5, 0.42, 2.7)
          + microCraterHeight(px, py, pz, 18.0, 0.34, 5.1)
          + microCraterHeight(px, py, pz, 36.0, 0.20, 17.3)) * (1.0 - 0.62 * mareWeight);

      for (let i = 0; i < spots.length; i++) {
        const sp = spots[i];
        const dy = lat - sp.lat;
        const pad = Math.max(sp.radius * 2.5, 2.0);
        if (Math.abs(dy) > pad) continue;
        const dx = wrap180(lon - sp.lon) * sp.cosLat;
        if (Math.abs(dx) > pad) continue;
        const d = Math.hypot(dx, dy);
        const rNorm = d / Math.max(sp.radius, 0.35);
        if (rNorm < 1.65) {
          const cRim = Math.exp(-((rNorm - 1.0) * (rNorm - 1.0)) / 0.08);
          const cBowl = 1.0 - smoothstep(0.0, 0.90, rNorm);
          elev += 0.32 * (0.65 * cRim - 0.85 * cBowl);
        }
        const rim = 1.0 - smoothstep(sp.radius * 0.5, sp.radius * 1.15, d);
        if (rim <= 0) continue;
        if (sp.effect === 'dark') {
          const dark = MARE_ALBEDO * 0.88;
          albedo += (dark - albedo) * rim;
        } else if (sp.effect === 'brightest') {
          albedo += 0.22 * rim;
        } else if (sp.effect === 'bright') {
          albedo += 0.14 * rim;
        } else if (sp.effect === 'slightly bright') {
          albedo += 0.08 * rim;
        } else if (sp.effect === 'rays') {
          albedo += 0.15 * rim;
        }
      }

      let rayBoost = 0;
      const rayNoise = 0.72 + 0.28 * fbm3(px * 24.0 + 7.1, py * 24.0 + 3.9, pz * 24.0 + 15.2);
      for (let i = 0; i < rayCraters.length; i++) {
        const rc = rayCraters[i];
        const dy = lat - rc.lat;
        if (Math.abs(dy) > rc.rayDeg) continue;
        const dx = wrap180(lon - rc.lon) * rc.cosLat;
        if (Math.abs(dx) > rc.rayDeg) continue;
        const d = Math.hypot(dx, dy);
        if (d < rc.radius * 0.4 || d > rc.rayDeg) continue;
        const ang = Math.atan2(dy, dx);
        for (let j = 0; j < rc.rays.length; j++) {
          const ray = rc.rays[j];
          if (d > ray.length) continue;
          let da = Math.abs(ang - ray.angle);
          if (da > Math.PI) da = 2 * Math.PI - da;
          if (da > ray.width * 2.5) continue;
          const cross = Math.exp(-(da * da) / (2 * ray.width * ray.width));
          const along = (1.0 - d / ray.length) ** 1.6;
          const boost = 0.14 * ray.strength * cross * along * rayNoise;
          if (boost > rayBoost) rayBoost = boost;
        }
      }
      albedo += rayBoost;

      const idx = y * TEX_W + x;
      const off = idx * 4;
      data[off] = Math.round(clamp01(albedo / ALBEDO_SCALE) * 255);
      data[off + 3] = 255;
      height[idx] = elev;
    }
  }

  for (let y = 0; y < TEX_H; y++) {
    const v = (y + 0.5) / TEX_H;
    const cosLat = Math.cos((v - 0.5) * Math.PI);
    const eastScale = Math.min(2.5, 1.0 / Math.max(0.15, cosLat));
    const ym = Math.max(0, y - 1);
    const yp = Math.min(TEX_H - 1, y + 1);
    const rowOff = y * TEX_W;
    const rowM = ym * TEX_W;
    const rowP = yp * TEX_W;
    for (let x = 0; x < TEX_W; x++) {
      const xm = x === 0 ? TEX_W - 1 : x - 1;
      const xp = x === TEX_W - 1 ? 0 : x + 1;
      const gx = (height[rowOff + xp] - height[rowOff + xm]) * 0.5 * eastScale;
      const gy = (height[rowP + x] - height[rowM + x]) * 0.5;
      const off = (rowOff + x) * 4;
      data[off + 1] = 128 + Math.round(clamp(gx / SLOPE_MAX, -1, 1) * 127);
      data[off + 2] = 128 + Math.round(clamp(gy / SLOPE_MAX, -1, 1) * 127);
    }
  }

  const texture = new THREE.DataTexture(data, TEX_W, TEX_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

// ── Shared GLSL fragments ────────────────────────────────────────────────────
const RING_ZONE_GLSL = /* glsl */ `
  // Returns vec2(opacity, brightness) for Saturn's rings at radius rr (equatorial radii).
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
`;

const NOISE_GLSL = /* glsl */ `
  float hash31(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.52 * noise3(p);
    p = p * 2.07 + vec3(11.3, 5.7, 19.1);
    v += 0.28 * noise3(p);
    p = p * 2.03 + vec3(3.1, 23.9, 7.3);
    v += 0.14 * noise3(p);
    p = p * 2.11 + vec3(17.7, 2.9, 13.5);
    v += 0.06 * noise3(p);
    return v;
  }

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
    float d = length(f - c) / max(r, 1e-4);
    if (d > 1.35) return 0.0;
    float rim = exp(-((d - 0.94) * (d - 0.94)) / 0.08);
    float bowl = 1.0 - smoothstep(0.0, 0.88, d);
    return 0.65 * rim - 0.50 * bowl;
  }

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
    float d = length(f - c) / max(r, 1e-4);
    return 1.0 - smoothstep(0.25, 1.0, d);
  }
`;

// ── Moon shaders ─────────────────────────────────────────────────────────────
const moonVertexShader = /* glsl */ `
  uniform float uPolarRatio;
  uniform float uGlobeRotY;

  varying vec2 vUv;
  varying vec3 vPosObj;
  varying vec3 vNormalObj;
  varying vec3 vViewDirObj;
  varying vec3 vToSunObj;

  uniform vec3 uToSunTilt;

  vec3 rotYInv(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
  }

  void main() {
    vUv = uv;
    vec3 p = position;
    vPosObj = p;
    float invP = 1.0 / max(uPolarRatio, 0.2);
    vNormalObj = normalize(vec3(p.x, p.y * invP, p.z));

    vec4 worldPos = modelMatrix * vec4(p, 1.0);
    vec3 vWorld = cameraPosition - worldPos.xyz;
    vec3 c0 = normalize(modelMatrix[0].xyz);
    vec3 c1 = normalize(modelMatrix[1].xyz);
    vec3 c2 = normalize(modelMatrix[2].xyz);
    vViewDirObj = vec3(dot(c0, vWorld), dot(c1, vWorld), dot(c2, vWorld));

    vToSunObj = rotYInv(uToSunTilt, uGlobeRotY);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const moonFragmentShader = /* glsl */ `
  uniform sampler2D uAlbedo;

  varying vec2 vUv;
  varying vec3 vPosObj;
  varying vec3 vNormalObj;
  varying vec3 vViewDirObj;
  varying vec3 vToSunObj;

  void main() {
    vec3 nObj = normalize(vNormalObj);
    vec3 vObj = normalize(vViewDirObj);
    vec3 sObj = normalize(vToSunObj);

    vec4 tex = texture2D(uAlbedo, vUv);
    float albedo = tex.r * ${ALBEDO_SCALE.toFixed(2)};
    float dhEast = (tex.g * 255.0 - 128.0) / 127.0;
    float dhNorth = (tex.b * 255.0 - 128.0) / 127.0;

    // Terminator-weighted slope normal perturbation matching SphereGeometry UV orientation:
    // u increases eastward (+X toward -Z), v increases northward (+Y).
    float muSun = dot(nObj, sObj);
    float termWeight = smoothstep(0.0, 0.38, 1.0 - muSun) * smoothstep(-0.02, 0.09, muSun);
    vec3 nLit = nObj;
    if (termWeight > 0.001) {
      vec3 eObj = vec3(nObj.z, 0.0, -nObj.x);
      float eLen = length(eObj);
      eObj = eLen > 1e-4 ? eObj / eLen : vec3(1.0, 0.0, 0.0);
      vec3 northObj = cross(nObj, eObj);
      float raking = mix(0.18, 1.0, 1.0 - smoothstep(0.08, 0.50, muSun));
      float relief = 0.65 * termWeight * raking;
      nLit = normalize(nObj - relief * (dhEast * eObj + dhNorth * northObj));
    }

    // Lommel-Seeliger lunar phase shading.
    float mu = max(0.015, dot(nObj, vObj));
    float mu0 = max(0.0, dot(nLit, sObj));
    float lommel = mu0 > 0.0 ? (2.0 * mu0) / (mu0 + mu) : 0.0;

    // Subtle cool earthshine on the night hemisphere (0.055) keeps craters legible while orbiting.
    vec3 earthshine = vec3(0.055) * vec3(0.84, 0.94, 1.24);
    vec3 lit = vec3(1.02, 1.00, 0.97) * (lommel * 1.05);
    vec3 surface = vec3(albedo) * (lit + earthshine);

    // Subtle warm-neutral mineral micro-tint keeps monochrome regolith authentic, not sterile.
    surface *= vec3(1.01, 0.99, 0.96);
    gl_FragColor = vec4(clamp(surface, vec3(0.0), vec3(1.6)), 1.0);
  }
`;

// ── Planet shaders (all 12 worlds) ───────────────────────────────────────────
const planetVertexShader = /* glsl */ `
  uniform float uPolarRatio;
  uniform float uGlobeRotY;
  uniform vec3 uToSunTilt;

  varying vec3 vPosObj;
  varying vec3 vPosTilt;
  varying vec3 vNormalObj;
  varying vec3 vViewDirObj;
  varying vec3 vToSunObj;

  vec3 rotY(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
  }

  vec3 rotYInv(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
  }

  void main() {
    vec3 p = position;
    vPosObj = p;
    float invP = 1.0 / max(uPolarRatio, 0.2);
    vNormalObj = normalize(vec3(p.x, p.y * invP, p.z));

    vec3 pScaled = vec3(p.x, p.y * uPolarRatio, p.z);
    vPosTilt = rotY(pScaled, uGlobeRotY);

    vec4 worldPos = modelMatrix * vec4(p, 1.0);
    vec3 vWorld = cameraPosition - worldPos.xyz;
    vec3 c0 = normalize(modelMatrix[0].xyz);
    vec3 c1 = normalize(modelMatrix[1].xyz);
    vec3 c2 = normalize(modelMatrix[2].xyz);
    vViewDirObj = vec3(dot(c0, vWorld), dot(c1, vWorld), dot(c2, vWorld));

    vToSunObj = rotYInv(uToSunTilt, uGlobeRotY);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const planetFragmentShader = /* glsl */ `
  uniform float uKind;
  uniform float uMinnaert;
  uniform float uHasRings;
  uniform sampler2D uRingTex;
  uniform float uHasRingTex;
  uniform vec3 uToSunTilt;
  uniform float uTime;

  varying vec3 vPosObj;
  varying vec3 vPosTilt;
  varying vec3 vNormalObj;
  varying vec3 vViewDirObj;
  varying vec3 vToSunObj;

  ${RING_ZONE_GLSL}
  ${NOISE_GLSL}

  // Returns tangent-plane offset (east, north) relative to unit Z-up direction (latDeg, lonDeg).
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

  float band(float latDeg, float loDeg, float hiDeg) {
    return smoothstep(loDeg - 1.5, loDeg + 1.5, latDeg)
      * (1.0 - smoothstep(hiDeg - 1.5, hiDeg + 1.5, latDeg));
  }

  // Lightweight procedural elevation for subtle rocky/cratered terminator relief.
  float rockyHeight(float kind, vec3 uZ) {
    if (kind < 0.5) { // Mercury
      return 0.25 * fbm3(uZ * 3.8 + vec3(1.7, 4.3, 8.9))
        + 0.65 * craterField(uZ, 4.5, 0.28, vec3(2.3, 7.1, 1.9))
        + 0.45 * craterField(uZ, 9.0, 0.22, vec3(14.5, 3.8, 9.2));
    }
    if (kind > 1.5 && kind < 2.5) { // Mars
      return 0.55 * fbm3(uZ * 3.2 + vec3(8.1, 2.4, 5.7))
        + 0.28 * fbm3(uZ * 9.0 + vec3(12.3, 4.8, 1.5))
        + 0.22 * craterField(uZ, 6.0, 0.35, vec3(4.1, 9.2, 2.7));
    }
    if (kind > 6.5 && kind < 7.5) { // Pluto
      return 0.40 * fbm3(uZ * 3.6 + vec3(4.3, 1.8, 9.7))
        + 0.30 * craterField(uZ, 5.5, 0.36, vec3(7.2, 3.1, 11.4));
    }
    if (kind > 9.5 && kind < 10.5) { // Ganymede
      return 0.35 * craterField(uZ, 5.0, 0.34, vec3(6.1, 2.3, 13.7))
        + 0.28 * fbm3(uZ * 5.2 + vec3(11.4, 3.2, 7.6));
    }
    if (kind > 10.5) { // Callisto
      return 0.68 * craterField(uZ, 5.5, 0.22, vec3(9.4, 1.7, 5.8))
        + 0.48 * craterField(uZ, 11.0, 0.20, vec3(3.2, 13.5, 8.1));
    }
    return 0.0;
  }

  vec3 planetAlbedo(float kind, float latDeg, vec3 u) {
    if (kind < 0.5) { // 0: Mercury — cratered silicate regolith & ejecta patches
      float macro = fbm3(u * 2.8 + vec3(1.7, 4.3, 8.9));
      float grain = noise3(u * 13.5 + vec3(6.2, 2.1, 11.4)) - 0.5;
      float craters = craterField(u, 4.5, 0.28, vec3(2.3, 7.1, 1.9))
        + 0.72 * craterField(u, 9.0, 0.22, vec3(14.5, 3.8, 9.2));
      float ejecta = smoothstep(0.67, 0.87, fbm3(u * 5.2 + vec3(7.1, 13.4, 3.2)));
      vec3 base = mix(vec3(0.72, 0.66, 0.59), vec3(0.92, 0.85, 0.75), macro);
      base += vec3(0.11, 0.10, 0.09) * ejecta;
      base *= 1.0 + 0.20 * craters + 0.08 * grain;
      return base;
    }
    if (kind < 1.5) { // 1: Venus — swirling golden-cream sulfuric cloud chevrons
      float latRad = asin(clamp(u.z, -1.0, 1.0));
      float drift = uTime * 0.015;
      float warp = fbm3(u * 2.4 + vec3(1.3 + drift, 4.7, 2.9)) - 0.5;
      float ang = 1.65 * latRad * latRad + 0.42 * warp;
      float cs = cos(ang);
      float sn = sin(ang);
      vec3 uw = vec3(u.x * cs - u.y * sn, u.x * sn + u.y * cs, u.z * 2.1);
      float swirl = fbm3(uw * vec3(1.5, 1.5, 2.6) + vec3(3.7 - drift * 0.7, 1.1, 5.9));
      float zonal = 0.5 + 0.5 * cos(latRad * 6.5 + 2.2 * warp);
      float cloud = mix(zonal, swirl, 0.68);
      float polar = smoothstep(55.0, 82.0, abs(latDeg));
      vec3 dark = vec3(0.84, 0.74, 0.54);
      vec3 light = vec3(1.06, 0.99, 0.84);
      vec3 col = mix(dark, light, smoothstep(0.22, 0.78, cloud));
      return mix(col, vec3(1.02, 0.97, 0.85), 0.35 * polar);
    }
    if (kind < 2.5) { // 2: Mars — iron-oxide highlands, dark basaltic maria, textured polar caps
      float warp = fbm3(u * 2.3 + vec3(8.1, 2.4, 5.7)) - 0.5;
      float mariaNoise = fbm3(u * 2.6 + vec3(warp * 1.4, -warp * 0.9, 3.2));
      float latFade = 1.0 - smoothstep(42.0, 72.0, abs(latDeg));
      float maria = smoothstep(0.49, 0.67, mariaNoise) * latFade;
      float dust = fbm3(u * 6.2 + vec3(12.3, 4.8, 1.5)) - 0.5;
      float fine = noise3(u * 15.0 + vec3(3.5, 9.1, 7.6)) - 0.5;
      vec3 highland = vec3(1.06, 0.51, 0.28) + vec3(0.11, 0.09, 0.05) * dust;
      vec3 basalt = vec3(0.58, 0.28, 0.18) * (1.0 + 0.16 * dust);
      vec3 surface = mix(highland, basalt, 0.72 * maria) * (1.0 + 0.08 * fine);
      float capEdge = 77.5 + 4.5 * (fbm3(u * 4.8 + vec3(5.2, 1.7, 9.1)) - 0.5);
      float cap = smoothstep(capEdge - 1.8, capEdge + 1.8, abs(latDeg));
      float capTex = 0.95 + 0.08 * fbm3(u * 9.5 + vec3(2.9, 6.4, 11.2));
      return mix(surface, vec3(0.96, 0.95, 0.94) * capTex, cap);
    }
    if (kind < 3.5) { // 3: Jupiter — creamy zones, ochre/rust belts, festoons, Great Red Spot
      vec3 grs = featureCoords(u, -22.0, 40.0);
      float grsEll = length(vec2(grs.x / 0.21, grs.y / 0.105));
      float grsFront = smoothstep(0.2, 0.5, grs.z);
      float ySide = smoothstep(-0.05, 0.05, grs.y) * 2.0 - 1.0;
      float deflect = grsFront * (1.0 - smoothstep(0.7, 1.7, grsEll)) * ySide * 4.2;

      float turb1 = fbm3(u * vec3(3.2, 3.2, 10.5) + vec3(2.1, 7.4, 3.9)) - 0.5;
      float turb2 = noise3(u * vec3(8.5, 8.5, 22.0) + vec3(turb1 * 2.5, 5.1, 1.7)) - 0.5;
      float wLat = latDeg + deflect + 2.4 * turb1 + 0.95 * turb2;

      vec3 base = vec3(0.98, 0.90, 0.77);
      float belt = clamp(
        band(wLat, 7.0, 17.0)
        + band(wLat, -20.0, -7.0)
        + 0.5 * band(wLat, 24.0, 31.0)
        + 0.5 * band(wLat, -33.0, -27.0),
        0.0, 1.0
      );
      float fineStripe = sin(radians(wLat * 9.0 + turb1 * 18.0)) * 0.035;
      vec3 beltTint = mix(vec3(0.72, 0.56, 0.42), vec3(0.84, 0.71, 0.57), 0.5 + turb1);
      vec3 col = base * mix(vec3(1.0 + fineStripe), beltTint, belt);

      float festoonBand = band(wLat, 4.0, 9.0);
      float festoon = smoothstep(0.55, 0.78, fbm3(u * vec3(6.5, 6.5, 16.0) + vec3(turb1 * 2.0, 3.1, 9.4)));
      col = mix(col, vec3(0.62, 0.67, 0.72), 0.30 * festoonBand * festoon);

      if (grsFront > 0.0 && grsEll < 1.35) {
        float collar = smoothstep(0.82, 1.06, grsEll) * (1.0 - smoothstep(1.06, 1.32, grsEll));
        col = mix(col, vec3(1.04, 0.97, 0.86), 0.38 * collar * grsFront);
        float spotMask = (1.0 - smoothstep(0.68, 1.00, grsEll)) * grsFront;
        float swirl = 0.88 + 0.12 * cos(grsEll * 8.0 + turb1 * 4.5);
        vec3 spotCol = vec3(0.95, 0.46, 0.30) * swirl;
        col = mix(col, spotCol, 0.88 * spotMask);
      }

      float polar = smoothstep(48.0, 62.0, abs(latDeg));
      float polarMottle = 0.90 + 0.10 * fbm3(u * 5.0 + vec3(1.2, 9.3, 4.7));
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      return mix(col, vec3(luma * polarMottle), 0.48 * polar);
    }
    if (kind < 4.5) { // 4: Saturn — pale golden faint bands & delicate polar darkening
      float turb = fbm3(u * vec3(2.8, 2.8, 9.0) + vec3(4.2, 1.9, 6.3)) - 0.5;
      float wLat = latDeg + 1.15 * turb;
      vec3 base = vec3(0.98, 0.85, 0.62);
      float belt = clamp(
        band(wLat, 7.0, 17.0)
        + band(wLat, -20.0, -7.0)
        + 0.5 * band(wLat, 24.0, 31.0)
        + 0.5 * band(wLat, -33.0, -27.0),
        0.0, 1.0
      ) * 0.38;
      float fineBand = sin(radians(wLat * 7.5)) * 0.025;
      vec3 col = base * mix(vec3(1.0 + fineBand), vec3(0.82, 0.72, 0.58), belt);
      float polar = smoothstep(54.0, 82.0, abs(latDeg));
      vec3 polarCol = col * vec3(0.76, 0.82, 0.86);
      return mix(col, polarCol, 0.50 * polar);
    }
    if (kind < 5.5) { // 5: Uranus — pale cyan-teal atmosphere & polar hood
      float faint = 0.03 * sin(radians(latDeg * 6.0)) + 0.02 * (fbm3(u * vec3(2.2, 2.2, 6.0)) - 0.5);
      float hood = smoothstep(38.0, 78.0, abs(latDeg));
      vec3 base = vec3(0.56, 0.88, 0.94) * (1.0 + faint);
      return mix(base, vec3(0.74, 0.98, 1.02), 0.45 * hood);
    }
    if (kind < 6.5) { // 6: Neptune — deep azure, methane cirrus streaks & Great Dark Spot
      float warp = fbm3(u * vec3(2.2, 2.2, 7.5) + vec3(3.1, 6.4, 2.2)) - 0.5;
      float zonal = 0.065 * sin(radians(latDeg * 5.2 + warp * 14.0));
      vec3 col = vec3(0.32, 0.60, 0.98) * (1.0 + zonal);

      vec3 spot = featureCoords(u, -20.0, 120.0);
      float sEll = length(vec2(spot.x / 0.19, spot.y / 0.10));
      float sFront = smoothstep(0.2, 0.5, spot.z);
      float sMask = (1.0 - smoothstep(0.58, 1.0, sEll)) * sFront;
      col = mix(col, vec3(0.18, 0.36, 0.74), 0.72 * sMask);

      float midBand = band(abs(latDeg), 12.0, 58.0);
      float cirrusN = fbm3(u * vec3(2.6, 2.6, 14.5) + vec3(warp * 2.2, 4.9, 1.3));
      float cirrus = smoothstep(0.65, 0.84, cirrusN) * midBand;
      float compWisp = exp(-((spot.y + 0.11) * (spot.y + 0.11)) / 0.0012)
        * (1.0 - smoothstep(0.08, 0.24, abs(spot.x))) * sFront;
      return mix(col, vec3(0.72, 0.92, 1.12), clamp(0.50 * cirrus + 0.38 * compWisp, 0.0, 0.68));
    }
    if (kind < 7.5) { // 7: Pluto — warm tholin plains & bright heart-shaped Tombaugh region
      float m = fbm3(u * 2.8 + vec3(4.3, 1.8, 9.7));
      float darkMac = smoothstep(0.48, 0.72, fbm3(u * 2.6 + vec3(9.2, 5.4, 2.1)))
        * (1.0 - smoothstep(28.0, 62.0, abs(latDeg)));
      vec3 plains = mix(vec3(0.72, 0.58, 0.46), vec3(0.92, 0.79, 0.66), m);
      plains = mix(plains, vec3(0.44, 0.28, 0.21), 0.60 * darkMac);

      vec3 tc = featureCoords(u, 6.0, 180.0);
      float heartFront = smoothstep(0.15, 0.45, tc.z);
      if (heartFront > 0.0) {
        vec2 h = vec2(tc.x / 0.34, (tc.y + 0.04) / 0.32);
        float lobeL = length((h - vec2(-0.34, 0.22)) / vec2(0.56, 0.62));
        float lobeR = length((h - vec2(0.32, 0.24)) / vec2(0.52, 0.60));
        float tip = length((h - vec2(0.0, -0.22)) / vec2(0.52 - 0.18 * clamp(-h.y, 0.0, 1.0), 0.66));
        float heartD = min(min(lobeL, lobeR), tip) + 0.10 * (fbm3(u * 6.5 + vec3(1.1, 3.7, 8.2)) - 0.5);
        float heart = (1.0 - smoothstep(0.76, 1.02, heartD)) * heartFront;
        vec3 iceCol = vec3(1.04, 0.99, 0.92) * (0.96 + 0.08 * fbm3(u * 8.0));
        plains = mix(plains, iceCol, heart);
      }
      return plains;
    }
    if (kind < 8.5) { // 8: Io — sulfur-yellow & volcanic orange plains with dark calderas
      float warp = fbm3(u * 3.1 + vec3(2.4, 8.8, 5.1)) - 0.5;
      float m = fbm3(u * 3.6 + vec3(warp * 1.3, 4.1, 7.3));
      float frost = smoothstep(0.68, 0.88, fbm3(u * 4.5 + vec3(8.3, 1.9, 12.2)));
      vec3 col = mix(vec3(0.88, 0.54, 0.22), vec3(0.98, 0.88, 0.40), smoothstep(0.28, 0.72, m));
      col = mix(col, vec3(1.06, 1.00, 0.68), 0.55 * frost);
      float cal = max(
        spotField(u, 5.5, 0.70, 0.10, 0.22, vec3(3.7, 11.2, 6.4)),
        spotField(u, 9.5, 0.78, 0.08, 0.18, vec3(15.1, 2.8, 9.3))
      );
      return mix(col, vec3(0.20, 0.13, 0.09), 0.80 * cal);
    }
    if (kind < 9.5) { // 9: Europa — icy cream shell crisscrossed with reddish-brown lineae
      float chaos = smoothstep(0.56, 0.82, fbm3(u * 3.1 + vec3(5.3, 2.7, 8.9)));
      vec3 col = mix(vec3(0.96, 0.91, 0.82), vec3(0.84, 0.72, 0.60), 0.45 * chaos);
      float r1 = 1.0 - abs(2.0 * noise3(u * vec3(4.2, 2.4, 5.8) + vec3(1.2, 7.3, 3.8)) - 1.0);
      float r2 = 1.0 - abs(2.0 * noise3(u * vec3(2.8, 6.1, 4.0) + vec3(9.4, 2.1, 5.2)) - 1.0);
      float r3 = 1.0 - abs(2.0 * noise3(u * vec3(6.4, 4.8, 2.6) + vec3(4.7, 11.6, 1.9)) - 1.0);
      float lineae = max(
        smoothstep(0.85, 0.975, r1),
        max(smoothstep(0.86, 0.98, r2), smoothstep(0.87, 0.985, r3))
      );
      return mix(col, vec3(0.62, 0.40, 0.30), 0.50 * lineae);
    }
    if (kind < 10.5) { // 10: Ganymede — mottled dark cratered terrain & pale grooved ice
      float grooveMask = smoothstep(0.44, 0.64, fbm3(u * 2.9 + vec3(4.1, 8.7, 2.3)));
      float mottle = fbm3(u * 6.0 + vec3(11.4, 3.2, 7.6)) - 0.5;
      float grooves = sin(dot(u, vec3(18.0, 7.0, 22.0)) + mottle * 6.0) * 0.05;
      vec3 dark = vec3(0.56, 0.51, 0.44) * (1.0 + 0.16 * mottle);
      vec3 light = vec3(0.88, 0.85, 0.79) * (1.0 + grooves);
      vec3 col = mix(dark, light, grooveMask);
      float craters = craterField(u, 5.0, 0.34, vec3(6.1, 2.3, 13.7))
        + 0.65 * craterField(u, 9.5, 0.30, vec3(1.8, 9.9, 4.5));
      float brightDot = spotField(u, 7.0, 0.86, 0.06, 0.13, vec3(12.2, 5.5, 3.1));
      col *= 1.0 + 0.16 * craters * (1.0 - 0.5 * grooveMask);
      return mix(col, vec3(1.06, 1.04, 0.99), 0.45 * brightDot);
    }
    // 11: Callisto — dark charcoal-brown heavily cratered crust with bright icy impact dots
    float m = fbm3(u * 3.4 + vec3(7.2, 4.1, 10.6));
    vec3 col = mix(vec3(0.42, 0.37, 0.32), vec3(0.60, 0.53, 0.46), m);
    float craters = craterField(u, 5.5, 0.22, vec3(9.4, 1.7, 5.8))
      + 0.75 * craterField(u, 11.0, 0.20, vec3(3.2, 13.5, 8.1));
    col *= 1.0 + 0.22 * craters;
    float dots = max(
      spotField(u, 7.5, 0.76, 0.05, 0.11, vec3(4.3, 8.9, 2.6)),
      spotField(u, 13.0, 0.80, 0.05, 0.10, vec3(11.7, 3.4, 14.2))
    );
    return mix(col, vec3(1.08, 1.03, 0.96), 0.68 * dots);
  }

  void main() {
    vec3 uY = normalize(vPosObj);
    // Map Three.js Y-up (X=lon 0, Y=north pole, Z=-lon 90E) -> Z-up (x, -z, y) for planets.js math.
    vec3 uZ = vec3(uY.x, -uY.z, uY.y);
    float latDeg = degrees(asin(clamp(uZ.z, -1.0, 1.0)));

    vec3 nObj = normalize(vNormalObj);
    vec3 vObj = normalize(vViewDirObj);
    vec3 sObj = normalize(vToSunObj);

    // Subtle procedural bump relief near terminator for rocky/cratered worlds.
    vec3 nLit = nObj;
    bool rocky = (uKind < 0.5) || (uKind > 1.5 && uKind < 2.5) || (uKind > 6.5 && uKind < 7.5) || (uKind > 9.5);
    float muSunRaw = dot(nObj, sObj);
    if (rocky && muSunRaw > -0.04 && muSunRaw < 0.78) {
      float termW = smoothstep(0.0, 0.42, 1.0 - muSunRaw) * smoothstep(-0.04, 0.12, muSunRaw);
      float eps = 0.012;
      vec3 eObj = vec3(nObj.z, 0.0, -nObj.x);
      float eLen = length(eObj);
      eObj = eLen > 1e-4 ? eObj / eLen : vec3(1.0, 0.0, 0.0);
      vec3 northObj = cross(nObj, eObj);
      float h0 = rockyHeight(uKind, uZ);
      vec3 uE = normalize(uY + eps * eObj);
      vec3 uN = normalize(uY + eps * northObj);
      float dhE = rockyHeight(uKind, vec3(uE.x, -uE.z, uE.y)) - h0;
      float dhN = rockyHeight(uKind, vec3(uN.x, -uN.z, uN.y)) - h0;
      nLit = normalize(nObj - (1.8 * termW) * (dhE * eObj + dhN * northObj));
    }

    // Minnaert phase shading with safe clamps against grazing singularities.
    float mu0 = max(0.0, dot(nLit, sObj));
    float mu = max(0.02, dot(nObj, vObj));
    float k = clamp(uMinnaert, 0.5, 1.0);
    float shade = mu0 > 1e-5 ? clamp(pow(mu0, k) * pow(mu, k - 1.0), 0.0, 1.35) : 0.0;

  // Saturn ring shadow cast across the globe in tiltGroup equatorial frame.
    if (uHasRings > 0.5 && abs(uToSunTilt.y) > 1e-4) {
      float tS = -vPosTilt.y / uToSunTilt.y;
      if (tS > 0.0) {
        vec3 pHit = vPosTilt + tS * uToSunTilt;
        float rrS = length(pHit.xz);
        float rOp = 0.0;
        if (uHasRingTex > 0.5) {
          float ru = (rrS - ${f(RING_C_IN)}) / ${f(RING_A_OUT - RING_C_IN)};
          if (ru >= 0.0 && ru <= 1.0) {
            // 3-tap radial penumbra softens ringlet shadows realistically across cloud tops.
            float a0 = texture2D(uRingTex, vec2(clamp(ru - 0.004, 0.0, 1.0), 0.5)).a;
            float a1 = texture2D(uRingTex, vec2(ru, 0.5)).a;
            float a2 = texture2D(uRingTex, vec2(clamp(ru + 0.004, 0.0, 1.0), 0.5)).a;
            rOp = 0.25 * a0 + 0.5 * a1 + 0.25 * a2;
          }
        } else {
          rOp = ringZone(rrS, 0.015).x;
          float encke = 1.0 - smoothstep(0.002, 0.006, abs(rrS - ${f(133589 / SATURN_EQ_KM)}));
          rOp *= (1.0 - 0.85 * encke);
        }
        shade *= (1.0 - 0.84 * rOp);
      }
    }

    vec3 albedo = planetAlbedo(uKind, latDeg, uZ);
    // Subtle cool dark-side bounce (0.045) keeps the unlit hemisphere softly readable.
    vec3 ambient = vec3(0.045) * vec3(0.86, 0.92, 1.08);
    vec3 surface = albedo * (vec3(shade * 1.12) + ambient);

    gl_FragColor = vec4(clamp(surface, vec3(0.0), vec3(1.5)), 1.0);
  }
`;

// ── Saturn rings shader ──────────────────────────────────────────────────────
const ringVertexShader = /* glsl */ `
  varying vec3 vPosTilt;
  varying vec3 vViewDirTilt;

  void main() {
    vPosTilt = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec3 vWorld = cameraPosition - worldPos.xyz;
    vec3 c0 = normalize(modelMatrix[0].xyz);
    vec3 c1 = normalize(modelMatrix[1].xyz);
    vec3 c2 = normalize(modelMatrix[2].xyz);
    vViewDirTilt = vec3(dot(c0, vWorld), dot(c1, vWorld), dot(c2, vWorld));
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const ringFragmentShader = /* glsl */ `
  uniform float uPolarRatio;
  uniform vec3 uToSunTilt;
  uniform sampler2D uRingTex;
  uniform float uHasRingTex;

  varying vec3 vPosTilt;
  varying vec3 vViewDirTilt;

  ${RING_ZONE_GLSL}

  void main() {
    float rr = length(vPosTilt.xz);
    float aaR = max(length(vec2(dFdx(rr), dFdy(rr))), 1e-4);
    float ru = (rr - ${f(RING_C_IN)}) / ${f(RING_A_OUT - RING_C_IN)};
    float alpha = 0.0;
    vec3 ringTint = vec3(0.95, 0.88, 0.76);
    float bright = 1.0;

    if (uHasRingTex > 0.5) {
      if (ru < 0.0 || ru > 1.0) discard;
      vec4 rt = texture2D(uRingTex, vec2(ru, 0.5));
      alpha = clamp(rt.a * 0.96, 0.0, 0.96);
      // Warm slightly to match Saturn's golden palette while keeping real radial color bands.
      ringTint = mix(rt.rgb * 1.45, vec3(0.96, 0.88, 0.74), 0.28);
      bright = 0.92;
    } else {
      vec2 rz = ringZone(rr, aaR);
      float ringlet = 0.88
        + 0.08 * sin(rr * 195.0)
        + 0.05 * sin(rr * 430.0 + 1.4)
        + 0.03 * cos(rr * 79.0);
      float enckeDist = abs(rr - ${f(133589 / SATURN_EQ_KM)});
      float encke = smoothstep(0.002, 0.006, enckeDist);
      alpha = clamp(rz.x * (0.94 + 0.06 * ringlet) * mix(0.08, 1.0, encke), 0.0, 0.96);
      float tZone = smoothstep(${f(RING_C_OUT)}, ${f(RING_A_OUT)}, rr);
      ringTint = mix(vec3(0.96, 0.86, 0.72), vec3(0.92, 0.88, 0.82), tZone);
      bright = rz.y * ringlet;
    }
    if (alpha <= 0.002) discard;

    // Analytical oblate globe shadow cast onto Saturn's rings.
    float invP = 1.0 / max(uPolarRatio, 0.2);
    vec3 pS = vec3(vPosTilt.x, 0.0, vPosTilt.z);
    vec3 sRaw = vec3(uToSunTilt.x, uToSunTilt.y * invP, uToSunTilt.z);
    float sLen = length(sRaw);
    vec3 sS = sLen > 1e-5 ? sRaw / sLen : vec3(1.0, 0.0, 0.0);
    float b = dot(pS, sS);
    float dMin = sqrt(max(0.0, dot(pS, pS) - b * b));
    float occ = 1.0 - smoothstep(0.975, 1.025, dMin);
    float ringLit = b < 0.0 ? mix(1.0, 0.07, occ) : 1.0;

    // Mild attenuation when viewing from the unlit face of the ring plane.
    vec3 vTilt = normalize(vViewDirTilt);
    float sideMult = mix(0.26, 1.0, smoothstep(-0.04, 0.04, vTilt.y * uToSunTilt.y));

    vec3 ambient = vec3(0.04);
    vec3 col = ringTint * (bright * (ringLit * sideMult * 1.08 + ambient));

    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(1.35)), alpha);
  }
`;

// ── Subtle sunlit atmospheric Fresnel rim shader ─────────────────────────────
const atmoVertexShader = /* glsl */ `
  uniform float uPolarRatio;
  uniform float uGlobeRotY;
  uniform vec3 uToSunTilt;

  varying vec3 vNormalObj;
  varying vec3 vViewDirObj;
  varying vec3 vToSunObj;

  vec3 rotYInv(vec3 v, float a) {
    float c = cos(a);
    float s = sin(a);
    return vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
  }

  void main() {
    vec3 p = position;
    float invP = 1.0 / max(uPolarRatio, 0.2);
    vNormalObj = normalize(vec3(p.x, p.y * invP, p.z));
    vec4 worldPos = modelMatrix * vec4(p, 1.0);
    vec3 vWorld = cameraPosition - worldPos.xyz;
    vec3 c0 = normalize(modelMatrix[0].xyz);
    vec3 c1 = normalize(modelMatrix[1].xyz);
    vec3 c2 = normalize(modelMatrix[2].xyz);
    vViewDirObj = vec3(dot(c0, vWorld), dot(c1, vWorld), dot(c2, vWorld));
    vToSunObj = rotYInv(uToSunTilt, uGlobeRotY);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const atmoFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;

  varying vec3 vNormalObj;
  varying vec3 vViewDirObj;
  varying vec3 vToSunObj;

  void main() {
    vec3 n = normalize(vNormalObj);
    vec3 v = normalize(vViewDirObj);
    vec3 s = normalize(vToSunObj);

    float ndv = clamp(dot(n, v), 0.0, 1.0);
    float f1 = 1.0 - ndv;
    float fresnel = f1 * f1 * f1 * f1;
    // Strictly sunlit hemisphere limb scatter — zero halo on the night side.
    float sunWrap = smoothstep(-0.18, 0.55, dot(n, s));
    float alpha = fresnel * sunWrap * uIntensity;
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(uColor * alpha, alpha);
  }
`;

// ── Simple shaded companion moon shader (day/night crescent matches host) ───
const companionVertexShader = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const companionFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uToSun;

  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;

  void main() {
    vec3 n = normalize(vNormalWorld);
    vec3 s = normalize(uToSun);
    float diff = max(0.0, dot(n, s));
    vec3 col = uColor * (diff * 1.05 + 0.08);
    gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(1.2)), 1.0);
  }
`;

function parseColorVec(color) {
  if (Array.isArray(color)) {
    return new THREE.Vector3(
      clamp(color[0] ?? 0.8, 0, 1.5),
      clamp(color[1] ?? 0.8, 0, 1.5),
      clamp(color[2] ?? 0.8, 0, 1.5),
    );
  }
  const c = new THREE.Color(color ?? 0xc8c0b4);
  return new THREE.Vector3(c.r, c.g, c.b);
}

export function createBodyModel(params = {}) {
  const isMoon = Boolean(params.isMoon) || params.bodyId === 'moon';
  const kindIndex = Number.isFinite(params.kindIndex)
    ? clamp(Math.round(params.kindIndex), 0, 11)
    : (KIND_BY_ID.get(params.bodyId) ?? 2);
  const bodyId = params.bodyId ?? (isMoon ? 'moon' : (PLANET_DEFS[kindIndex]?.id ?? 'mars'));
  const def = BODIES.find((b) => b.id === bodyId);
  const polarRatio = clamp(
    params.polarRatio ?? (def ? def.polarKm / def.eqKm : 1.0),
    0.5,
    1.05,
  );
  const hasRings = Boolean(params.hasRings ?? (bodyId === 'saturn'));
  const ringTiltDeg = Number.isFinite(params.ringTiltDeg) ? params.ringTiltDeg : (hasRings ? 26.73 : 0);
  const rawSun = Array.isArray(params.toSun) ? params.toSun : [1, 0.25, 0.5];
  const toSunVec = new THREE.Vector3(rawSun[0] ?? 1, rawSun[1] ?? 0, rawSun[2] ?? 0);
  if (toSunVec.lengthSq() < 1e-8) toSunVec.set(1, 0.2, 0.4);
  toSunVec.normalize();

  const geometries = [];
  const materials = [];
  const textures = [];

  const group = new THREE.Group();
  group.name = `body-model-${bodyId}`;

  const tiltGroup = new THREE.Group();
  tiltGroup.name = 'body-tilt';
  if (ringTiltDeg !== 0) {
    tiltGroup.rotation.z = -ringTiltDeg * RAD;
  }
  group.add(tiltGroup);

  const tiltInvQuat = tiltGroup.quaternion.clone().invert();
  const toSunTilt = toSunVec.clone().applyQuaternion(tiltInvQuat).normalize();

  // ── Globe mesh ───────────────────────────────────────────────────────────
  const globeGeom = new THREE.SphereGeometry(1, 64, 48);
  geometries.push(globeGeom);

  let globeMat;
  let cloudMesh = null;
  const texFiles = BODY_TEXTURE_FILES[bodyId] ?? null;
  const resolvedMapFile = resolveBodyMapFile(bodyId);
  const ringTex = hasRings
    ? tryGetTexture(texFiles?.ring ?? 'saturn_ring.png', { srgb: true, repeat: false })
    : null;
  const mapTex = resolvedMapFile ? tryGetTexture(resolvedMapFile, { srgb: true, repeat: true }) : null;
  if (mapTex) {
    const nightTex = texFiles?.night ? tryGetTexture(texFiles.night, { srgb: true, repeat: true }) : null;
    const specTex = texFiles?.specular ? tryGetTexture(texFiles.specular, { srgb: false, repeat: true }) : null;
    const cloudTex = texFiles?.clouds ? tryGetTexture(texFiles.clouds, { srgb: true, repeat: true }) : null;
    const hasRingShadow = hasRings ? 1.0 : 0.0;
    const minnaert = def?.minnaert ?? (isMoon ? 0.72 : 0.88);
    const isVenus = bodyId === 'venus';
    const isEarth = bodyId === 'earth';
    globeMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: mapTex },
        uNight: { value: nightTex },
        uHasNight: { value: nightTex ? 1.0 : 0.0 },
        uSpec: { value: specTex },
        uHasSpec: { value: specTex ? 1.0 : 0.0 },
        uClouds: { value: cloudTex },
        uHasCloudShadow: { value: (isEarth && cloudTex) ? 1.0 : 0.0 },
        uCloudRelRot: { value: 0 },
        uRingTex: { value: ringTex },
        uHasRingTex: { value: ringTex ? 1.0 : 0.0 },
        uPolarRatio: { value: polarRatio },
        uGlobeRotY: { value: 0 },
        uToSunTilt: { value: toSunTilt.clone() },
        uHasRings: { value: hasRingShadow },
        uMinnaert: { value: minnaert },
        uIsVenus: { value: isVenus ? 1.0 : 0.0 },
      },
      vertexShader: /* glsl */ `
        uniform float uPolarRatio;
        uniform float uGlobeRotY;
        uniform vec3 uToSunTilt;
        varying vec2 vUv;
        varying vec3 vPosObj;
        varying vec3 vPosTilt;
        varying vec3 vNormalObj;
        varying vec3 vViewDirObj;
        varying vec3 vToSunObj;
        vec3 rotY(vec3 v, float a) {
          float c = cos(a); float s = sin(a);
          return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
        }
        vec3 rotYInv(vec3 v, float a) {
          float c = cos(a); float s = sin(a);
          return vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
        }
        void main() {
          vUv = uv;
          vec3 p = position;
          vPosObj = normalize(p);
          float invP = 1.0 / max(uPolarRatio, 0.2);
          vNormalObj = normalize(vec3(p.x, p.y * invP, p.z));
          vPosTilt = rotY(vec3(p.x, p.y * uPolarRatio, p.z), uGlobeRotY);
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vec3 vw = cameraPosition - wp.xyz;
          vec3 c0 = normalize(modelMatrix[0].xyz);
          vec3 c1 = normalize(modelMatrix[1].xyz);
          vec3 c2 = normalize(modelMatrix[2].xyz);
          vViewDirObj = vec3(dot(c0, vw), dot(c1, vw), dot(c2, vw));
          vToSunObj = rotYInv(uToSunTilt, uGlobeRotY);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform sampler2D uNight;
        uniform float uHasNight;
        uniform sampler2D uSpec;
        uniform float uHasSpec;
        uniform sampler2D uClouds;
        uniform float uHasCloudShadow;
        uniform float uCloudRelRot;
        uniform sampler2D uRingTex;
        uniform float uHasRingTex;
        uniform float uHasRings;
        uniform vec3 uToSunTilt;
        uniform float uMinnaert;
        uniform float uIsVenus;
        varying vec2 vUv;
        varying vec3 vPosObj;
        varying vec3 vPosTilt;
        varying vec3 vNormalObj;
        varying vec3 vViewDirObj;
        varying vec3 vToSunObj;
        ${RING_ZONE_GLSL}
        void main() {
          vec3 N = normalize(vNormalObj);
          vec3 V = normalize(vViewDirObj);
          vec3 L = normalize(vToSunObj);
          vec3 albedo = texture2D(uMap, vUv).rgb;
          if (uIsVenus > 0.5) {
            // Subtle deepening of Venus's lower surface/cloud deck so elevated sulfuric swirls read with depth.
            albedo = mix(albedo, albedo * vec3(0.76, 0.64, 0.46), 0.36);
          }
          float mu0Raw = dot(N, L);
          float mu0 = max(0.0, mu0Raw);
          float mu = max(0.02, dot(N, V));
          float k = clamp(uMinnaert, 0.55, 1.0);
          float shade = mu0 > 1e-5 ? clamp(pow(mu0, k) * pow(mu, k - 1.0), 0.0, 1.35) : 0.0;

          // Subtle micro-contrast relief bump derived from luminance screen gradient
          if (mu0Raw > -0.05 && mu0Raw < 0.85 && uHasNight < 0.5) {
            float lum = dot(albedo, vec3(0.299, 0.587, 0.114));
            float gx = dFdx(lum);
            float gy = dFdy(lum);
            float relief = clamp((gx + gy) * 1.4, -0.18, 0.18) * (1.0 - smoothstep(0.08, 0.65, mu0Raw));
            shade = max(0.0, shade + relief * 0.65);
          }

          // Subtle Earth cloud shadow offset along the solar tangent direction so clouds float above oceans/land.
          if (uHasCloudShadow > 0.5 && mu0Raw > 0.0) {
            vec3 p = normalize(vPosObj);
            float horiz = length(p.xz);
            vec3 tU = horiz > 1e-4 ? vec3(p.z / horiz, 0.0, -p.x / horiz) : vec3(0.0, 0.0, 1.0);
            vec3 tV = cross(p, tU);
            float du = (dot(L, tU) * 0.0085) / max(0.32, horiz);
            float dv = dot(L, tV) * 0.012;
            vec2 shUv = vec2(vUv.x - uCloudRelRot / 6.28318530718 + du, clamp(vUv.y + dv, 0.002, 0.998));
            float shCov = texture2D(uClouds, shUv).r;
            float poleFade = smoothstep(0.06, 0.22, horiz);
            float shMask = smoothstep(0.20, 0.78, shCov) * smoothstep(0.03, 0.30, mu0Raw) * poleFade;
            shade *= (1.0 - 0.24 * shMask);
          }

          // Saturn ring shadow across the cloud deck (modulated by real ring opacity & Cassini division).
          if (uHasRings > 0.5 && abs(uToSunTilt.y) > 1e-4) {
            float tS = -vPosTilt.y / uToSunTilt.y;
            if (tS > 0.0) {
              vec3 pHit = vPosTilt + tS * uToSunTilt;
              float rrS = length(pHit.xz);
              float rOp = 0.0;
              if (uHasRingTex > 0.5) {
                float ru = (rrS - ${f(RING_C_IN)}) / ${f(RING_A_OUT - RING_C_IN)};
                if (ru >= 0.0 && ru <= 1.0) {
                  float a0 = texture2D(uRingTex, vec2(clamp(ru - 0.004, 0.0, 1.0), 0.5)).a;
                  float a1 = texture2D(uRingTex, vec2(ru, 0.5)).a;
                  float a2 = texture2D(uRingTex, vec2(clamp(ru + 0.004, 0.0, 1.0), 0.5)).a;
                  rOp = 0.25 * a0 + 0.5 * a1 + 0.25 * a2;
                }
              } else {
                rOp = ringZone(rrS, 0.015).x;
                float encke = 1.0 - smoothstep(0.002, 0.006, abs(rrS - ${f(133589 / SATURN_EQ_KM)}));
                rOp *= (1.0 - 0.85 * encke);
              }
              shade *= (1.0 - 0.84 * rOp);
            }
          }

          vec3 ambient = vec3(0.045) * vec3(0.88, 0.93, 1.08);
          vec3 col = albedo * (vec3(shade * 1.15) + ambient);

          // Earth specular ocean sun glint
          if (uHasSpec > 0.5 && mu0 > 0.0) {
            float ocean = texture2D(uSpec, vUv).r;
            vec3 H = normalize(L + V);
            float spec = pow(max(0.0, dot(N, H)), 42.0) * ocean * mu0 * 0.62;
            col += vec3(0.96, 0.97, 1.0) * spec;
          }

          // Earth night-side city lights
          if (uHasNight > 0.5) {
            float dark = 1.0 - smoothstep(-0.18, 0.16, mu0Raw);
            col += texture2D(uNight, vUv).rgb * vec3(1.18, 0.88, 0.52) * dark * 0.95;
          }

          gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(1.55)), 1.0);
        }
      `,
      side: THREE.FrontSide,
      depthWrite: true,
    });

    if (cloudTex) {
      const cloudGeom = new THREE.SphereGeometry(isVenus ? 1.018 : 1.016, 64, 48);
      geometries.push(cloudGeom);
      const cloudMat = new THREE.ShaderMaterial({
        uniforms: {
          uClouds: { value: cloudTex },
          uToSunTilt: { value: toSunTilt.clone() },
          uRotY: { value: 0 },
        },
        vertexShader: /* glsl */ `
          uniform float uRotY;
          uniform vec3 uToSunTilt;
          varying vec2 vUv;
          varying vec3 vN;
          varying vec3 vL;
          vec3 rotYInv(vec3 v, float a) {
            float c = cos(a); float s = sin(a);
            return vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
          }
          void main() {
            vUv = uv;
            vN = normalize(normal);
            vL = rotYInv(uToSunTilt, uRotY);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uClouds;
          varying vec2 vUv;
          varying vec3 vN;
          varying vec3 vL;
          void main() {
            float cov = texture2D(uClouds, vUv).r;
            float diff = smoothstep(-0.18, 0.45, dot(normalize(vN), normalize(vL)));
            ${isVenus
              ? `
            // Subtle sunlit-offset cloud deck self-shadowing deepens Venus's sulfuric chevrons.
            float covUp = texture2D(uClouds, vec2(vUv.x + 0.008, clamp(vUv.y + 0.004, 0.002, 0.998))).r;
            float ridge = clamp(cov - covUp, -0.35, 0.35);
            float depthShade = clamp(0.84 + 0.55 * ridge, 0.62, 1.12);
            float a = cov * (0.14 + 0.84 * diff) * 0.90;
            if (a <= 0.008) discard;
            vec3 tint = mix(vec3(0.84, 0.72, 0.48), vec3(1.0, 0.93, 0.76), smoothstep(0.25, 0.82, cov));
            gl_FragColor = vec4(tint * depthShade * (0.14 + 0.96 * diff), a);
            `
              : `
            float a = cov * (0.10 + 0.85 * diff) * 0.68;
            if (a <= 0.008) discard;
            gl_FragColor = vec4(vec3(1.0) * (0.15 + 0.95 * diff), a);
            `}
          }
        `,
        transparent: true,
        depthWrite: false,
      });
      materials.push(cloudMat);
      cloudMesh = new THREE.Mesh(cloudGeom, cloudMat);
      cloudMesh.name = 'body-clouds';
      cloudMesh.scale.set(1, polarRatio, 1);
      cloudMesh.renderOrder = 1;
      tiltGroup.add(cloudMesh);
    }
  } else if (bodyId === 'moon') {
    let moonTex = params.moonTexture || null;
    if (!moonTex) {
      if (!cachedMoonTexture) cachedMoonTexture = bakeMoonTexture();
      moonTex = cachedMoonTexture;
    }
    globeMat = new THREE.ShaderMaterial({
      uniforms: {
        uAlbedo: { value: moonTex },
        uPolarRatio: { value: polarRatio },
        uGlobeRotY: { value: 0 },
        uToSunTilt: { value: toSunTilt.clone() },
      },
      vertexShader: moonVertexShader,
      fragmentShader: moonFragmentShader,
      side: THREE.FrontSide,
      depthWrite: true,
    });
  } else {
    const minnaert = def?.minnaert ?? (isMoon ? 0.7 : 0.85);
    globeMat = new THREE.ShaderMaterial({
      uniforms: {
        uKind: { value: kindIndex },
        uMinnaert: { value: minnaert },
        uPolarRatio: { value: polarRatio },
        uGlobeRotY: { value: 0 },
        uHasRings: { value: hasRings ? 1.0 : 0.0 },
        uRingTex: { value: ringTex },
        uHasRingTex: { value: ringTex ? 1.0 : 0.0 },
        uToSunTilt: { value: toSunTilt.clone() },
        uTime: { value: 0 },
      },
      vertexShader: planetVertexShader,
      fragmentShader: planetFragmentShader,
      side: THREE.FrontSide,
      depthWrite: true,
    });
  }
  materials.push(globeMat);

  const globeMesh = new THREE.Mesh(globeGeom, globeMat);
  globeMesh.name = `body-globe-${bodyId}`;
  globeMesh.scale.set(1, polarRatio, 1);
  tiltGroup.add(globeMesh);

  // ── Saturn's 3D rings ────────────────────────────────────────────────────
  let ringMesh = null;
  if (hasRings) {
    const ringGeom = new THREE.RingGeometry(RING_C_IN, RING_A_OUT, 128, 1);
    ringGeom.rotateX(-Math.PI / 2);
    geometries.push(ringGeom);

    const ringMat = new THREE.ShaderMaterial({
      uniforms: {
        uPolarRatio: { value: polarRatio },
        uToSunTilt: { value: toSunTilt.clone() },
        uRingTex: { value: ringTex },
        uHasRingTex: { value: ringTex ? 1.0 : 0.0 },
      },
      vertexShader: ringVertexShader,
      fragmentShader: ringFragmentShader,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
    });
    materials.push(ringMat);

    ringMesh = new THREE.Mesh(ringGeom, ringMat);
    ringMesh.name = 'body-rings';
    ringMesh.renderOrder = 2;
    tiltGroup.add(ringMesh);
  }

  // ── Atmospheric Fresnel rim shell ────────────────────────────────────────
  const atmoSpec = ATMO_SPECS[bodyId] ?? (
    kindIndex >= 1 && kindIndex <= 7
      ? ATMO_SPECS[PLANET_DEFS[kindIndex]?.id]
      : null
  );
  let atmoMat = null;
  if (atmoSpec && bodyId !== 'moon') {
    const atmoGeom = new THREE.SphereGeometry(atmoSpec.scale, 64, 48);
    geometries.push(atmoGeom);
    atmoMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Vector3(...atmoSpec.color) },
        uIntensity: { value: atmoSpec.intensity },
        uPolarRatio: { value: polarRatio },
        uGlobeRotY: { value: 0 },
        uToSunTilt: { value: toSunTilt.clone() },
      },
      vertexShader: atmoVertexShader,
      fragmentShader: atmoFragmentShader,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    materials.push(atmoMat);

    const atmoMesh = new THREE.Mesh(atmoGeom, atmoMat);
    atmoMesh.name = 'body-atmosphere';
    atmoMesh.scale.set(1, polarRatio, 1);
    atmoMesh.renderOrder = 1;
    tiltGroup.add(atmoMesh);
  }

  // ── Companion moons (e.g. Jupiter's 4 Galilean moons) ────────────────────
  const moonEntries = [];
  if (Array.isArray(params.moons) && params.moons.length > 0) {
    const moonsGroup = new THREE.Group();
    moonsGroup.name = 'body-moons';
    tiltGroup.add(moonsGroup);

    const sharedMoonGeom = new THREE.SphereGeometry(1, 20, 14);
    geometries.push(sharedMoonGeom);

    const orbitMat = new THREE.LineBasicMaterial({
      color: 0xb8c6d8,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    materials.push(orbitMat);

    const orbitSegs = 96;
    for (let i = 0; i < params.moons.length; i++) {
      const m = params.moons[i];
      const orbitR = Math.max(1.25, m.orbitRadius ?? (1.8 + i * 0.55));
      const rRatio = clamp(m.radiusRatio ?? 0.032, 0.015, 0.25);
      const angle = Number.isFinite(m.angleRad) ? m.angleRad : i * 1.57;

      // Subtle hairline equatorial orbit ring.
      const pts = new Float32Array(orbitSegs * 3);
      for (let s = 0; s < orbitSegs; s++) {
        const th = (s / orbitSegs) * Math.PI * 2;
        pts[s * 3] = Math.cos(th) * orbitR;
        pts[s * 3 + 1] = 0;
        pts[s * 3 + 2] = -Math.sin(th) * orbitR;
      }
      const orbitGeom = new THREE.BufferGeometry();
      orbitGeom.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      geometries.push(orbitGeom);
      const orbitLine = new THREE.LineLoop(orbitGeom, orbitMat);
      orbitLine.name = `moon-orbit-${m.id ?? i}`;
      moonsGroup.add(orbitLine);

      const mMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: parseColorVec(m.color) },
          uToSun: { value: toSunVec.clone() },
        },
        vertexShader: companionVertexShader,
        fragmentShader: companionFragmentShader,
      });
      materials.push(mMat);

      const mMesh = new THREE.Mesh(sharedMoonGeom, mMat);
      mMesh.name = `companion-moon-${m.id ?? i}`;
      mMesh.scale.setScalar(rRatio);
      mMesh.position.set(Math.cos(angle) * orbitR, 0, -Math.sin(angle) * orbitR);
      moonsGroup.add(mMesh);

      // Keplerian relative angular speed (inner moons orbit noticeably faster).
      const omega = 0.28 / Math.max(0.5, orbitR ** 1.5);
      moonEntries.push({ mesh: mMesh, orbitR, angle, omega });
    }
  }

  const rotRate = ROT_RATES[bodyId] ?? 0.04;
  let globeRotY = 0;
  let disposed = false;

  return {
    group,
    update(dtSeconds) {
      if (disposed) return;
      const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
      globeRotY += rotRate * dt;
      globeMesh.rotation.y = globeRotY;
      globeMat.uniforms.uGlobeRotY.value = globeRotY;
      if (cloudMesh) {
        const cr = globeRotY * 1.18;
        cloudMesh.rotation.y = cr;
        cloudMesh.material.uniforms.uRotY.value = cr;
        if (globeMat.uniforms.uCloudRelRot) {
          globeMat.uniforms.uCloudRelRot.value = cr - globeRotY;
        }
      }
      if (globeMat.uniforms.uTime) {
        globeMat.uniforms.uTime.value += dt;
      }
      if (atmoMat) {
        atmoMat.uniforms.uGlobeRotY.value = globeRotY;
      }
      for (let i = 0; i < moonEntries.length; i++) {
        const entry = moonEntries[i];
        entry.angle += entry.omega * dt;
        entry.mesh.position.set(
          Math.cos(entry.angle) * entry.orbitR,
          0,
          -Math.sin(entry.angle) * entry.orbitR,
        );
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (let i = 0; i < geometries.length; i++) geometries[i].dispose();
      for (let i = 0; i < materials.length; i++) materials[i].dispose();
      for (let i = 0; i < textures.length; i++) textures[i].dispose();
    },
  };
}
