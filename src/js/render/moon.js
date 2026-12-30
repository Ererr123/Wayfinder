// Resolved Moon disc with baked 1024x512 selenographic albedo map, Lommel-Seeliger shading,
// tinted earthshine, per-fragment curved Earth shadow (lunar eclipses), and fwidth limb AA.
// Drawn additively in eqjGroup (LAYERS.BODIES).
import * as THREE from 'three';
import { HIGHLAND_ALBEDO, MARE_ALBEDO, MARIA, SMALL_FEATURES } from '../data/moon-features.js';
import { EXTINCTION_GLSL } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';

const TEX_W = 1024;
const TEX_H = 512;
const QUAD_EXTENT = 1.08; // margin past limb for fwidth AA
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const ALBEDO_SCALE = 1.25; // keeps bright craters/rays below texture clipping
const SLOPE_MAX = 0.18; // normalizes per-texel height slopes into signed G/B channels

// Matching eclipse.js constants so the visual shadow matches the physical eclipse curve.
const SUN_RADIUS_KM = 695700;
const SHADOW_EARTH_KM = 6459;

const FOV_WIDE = 40.0;
const FOV_NARROW = 5.0;
const LUM_WIDE = 6.0;
const LUM_NARROW = 1.0;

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

// Deterministic integer hash for seamless 3D noise on the sphere (returns -1..1).
function hash3(ix, iy, iz) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 2147483647.5 - 1.0;
}

function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const n000 = hash3(ix, iy, iz), n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz), n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1), n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1), n111 = hash3(ix + 1, iy + 1, iz + 1);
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

// 4-octave seamless 3D fBM for irregular lunar mare shorelines and terrain mottling.
function fbm4(x, y, z) {
  return 0.50 * noise3(x, y, z)
    + 0.25 * noise3(x * 2.03 + 11.3, y * 2.03 + 5.7, z * 2.03 + 19.1)
    + 0.15 * noise3(x * 4.07 + 3.1, y * 4.07 + 23.9, z * 4.07 + 7.3)
    + 0.10 * noise3(x * 8.13 + 17.7, y * 8.13 + 2.9, z * 8.13 + 13.5);
}

// Single-cell 3D micro-crater albedo stippling (seamless on the sphere, zero neighbor lookups).
function microCrater(px, py, pz, freq, amp, seed) {
  const x = px * freq + seed;
  const y = py * freq + seed * 1.37;
  const z = pz * freq + seed * 0.73;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  if (hash3(ix + 13, iy + 29, iz + 47) < 0.22) return 0;
  // Radius <= 0.28, early-out 1.35, and jitter <= 0.12 keep rims strictly inside each cell (0.12 + 0.378 < 0.50).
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

// Seamless 3D crater bowl + raised rim elevation matching microCrater geometry.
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

// Seeded PRNG (mulberry32) used ONLY for artistic crater ray streaks.
function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Bakes the selenographic albedo map once. u = (lon + 180) / 360 (east positive),
// v = (lat + 90) / 180 (north positive).
function bakeMoonAlbedo() {
  const maria = MARIA.map((m) => ({
    ...m,
    cosLat: Math.cos(m.lat * RAD),
    boundA: m.a + 8.5,
    boundB: m.b + 8.5,
    warpScale: Math.min(1.25, Math.max(0.45, Math.min(m.a, m.b) / 7.5)),
  }));

  // Precompute seeded ray directions for rayed craters.
  // ARTISTIC / UNCONFIRMED: these ray azimuths and lengths are seeded, NOT real ray patterns.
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

      // Domain-warped 4-octave shoreline displacement so basins read as irregular lunar maria,
      // not smooth ellipses. Overlapping maria take max(mareWeight) == min(albedo).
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
        // Signed distance in surface degrees from the ellipse boundary.
        const signedDeg = q > 1e-6 ? rDeg - rDeg / q : -Math.min(m.a, m.b);
        const edgeWarp = 5.4 * m.warpScale * warpNorm;
        const t = smoothstep(-edgeHalf, edgeHalf, signedDeg + edgeWarp);
        const mw = 1.0 - t;
        if (mw > mareWeight) mareWeight = mw;
      }

      // Base mare/highland blend from exact Gazetteer positions, preserving Crisium/Imbrium contrast.
      let albedo = HIGHLAND_ALBEDO + (MARE_ALBEDO - HIGHLAND_ALBEDO) * mareWeight;

      // Multi-scale internal basalt mottling (maria) and mottled terrain/dust plains (highlands).
      // Values are calibrated against ACES compression so texture reads photographically, not flat.
      const mareMottle = 0.20 * fbm4(px * 10.5 + 31.4, py * 10.5 + 7.2, pz * 10.5 + 19.8)
        + 0.095 * fbm3(px * 27.0 + 8.3, py * 27.0 + 15.6, pz * 27.0 + 2.7);
      const highlandMottle = 0.11 * fbm4(px * 5.8 + 42.1, py * 5.8 + 11.9, pz * 5.8 + 27.3)
        + 0.085 * fbm4(px * 17.5 + 14.5, py * 17.5 + 33.1, pz * 17.5 + 6.4)
        + 0.042 * noise3(px * 48.0 + 3.7, py * 48.0 + 21.4, pz * 48.0 + 12.8);
      albedo *= 1.0 + highlandMottle + (mareMottle - highlandMottle) * mareWeight;

      // Subtle micro-crater albedo stippling: richer across highlands, sparser on flooded maria.
      const craterScale = 1.0 - 0.50 * mareWeight;
      albedo += (
        microCrater(px, py, pz, 18.0, 0.088, 5.1)
        + microCrater(px, py, pz, 36.0, 0.052, 17.3)
      ) * craterScale;

      // Deterministic scalar elevation for terminator slope relief:
      // elevated rugged highlands, smooth flooded maria basins, subtle basin scarp rims, and craters.
      const roughScale = 1.0 - 0.76 * mareWeight;
      const rimWall = 0.08 * Math.exp(-((mareWeight - 0.25) * (mareWeight - 0.25)) / 0.042);
      const mareRidge = 0.05 * mareWeight * (1.0 - Math.abs(fbm3(px * 14.0 + 2.1, py * 14.0 + 18.4, pz * 14.0 + 7.7)));
      let elev = 0.30 * (1.0 - mareWeight) + rimWall + mareRidge
        + (0.36 * fbm4(px * 7.2 + 4.3, py * 7.2 + 12.1, pz * 7.2 + 23.5)
          + 0.18 * fbm3(px * 21.0 + 9.4, py * 21.0 + 3.2, pz * 21.0 + 16.7)) * roughScale
        + (microCraterHeight(px, py, pz, 9.5, 0.42, 2.7)
          + microCraterHeight(px, py, pz, 18.0, 0.34, 5.1)
          + microCraterHeight(px, py, pz, 36.0, 0.20, 17.3)) * (1.0 - 0.62 * mareWeight);

      // Small Gazetteer craters (no invented craters beyond SMALL_FEATURES).
      for (let i = 0; i < spots.length; i++) {
        const sp = spots[i];
        const dy = lat - sp.lat;
        const pad = Math.max(sp.radius * 2.5, 2.0);
        if (Math.abs(dy) > pad) continue;
        const dx = wrap180(lon - sp.lon) * sp.cosLat;
        if (Math.abs(dx) > pad) continue;
        const d = Math.hypot(dx, dy);
        // Subtle topographic bowl and raised rim at exact Gazetteer crater positions.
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
          albedo = albedo + (dark - albedo) * rim;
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

      // Artistic ray streaks raising albedo by at most 15%, softened by surface noise.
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

      const byte = Math.round(clamp01(albedo / ALBEDO_SCALE) * 255);
      const idx = y * TEX_W + x;
      const off = idx * 4;
      data[off] = byte;
      data[off + 3] = 255;
      height[idx] = elev;
    }
  }

  // Pack finite-difference tangent-space slopes (dh/deast, dh/dnorth) into G and B (128 = flat).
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
      data[off + 1] = 128 + Math.round(Math.max(-1, Math.min(1, gx / SLOPE_MAX)) * 127);
      data[off + 2] = 128 + Math.round(Math.max(-1, Math.min(1, gy / SLOPE_MAX)) * 127);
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

const vertexShader = /* glsl */ `
  uniform vec3 uCenter;
  uniform vec3 uEast;
  uniform vec3 uNorth;
  uniform float uTanR;
  varying vec2 vLocal;
  varying vec3 vWorld;

  void main() {
    vLocal = position.xy;
    vec3 eqj = uCenter + (vLocal.x * uEast + vLocal.y * uNorth) * uTanR;
    vWorld = mat3(modelMatrix) * eqj;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(eqj, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  #include <common>
  uniform sampler2D uAlbedo;
  uniform vec3 uCenter;
  uniform vec3 uEast;
  uniform vec3 uNorth;
  uniform vec3 uBodyX;          // columns of bodyToEqj (prime meridian, 90E, north pole)
  uniform vec3 uBodyY;
  uniform vec3 uBodyZ;
  uniform vec3 uToSun;
  uniform float uLuminance;     // full-Moon highland luminance(fov) * phase curve
  uniform float uUmbraScale;    // full-Moon highland luminance(fov) for eclipse umbra glow
  uniform float uEarthshine;    // 0.03 * ((1 - cos alpha) / 2)^1.5
  uniform float uExtinction;    // 0 with atmosphere off
  uniform vec3 uShadowPerpKm;   // Moon centre offset perpendicular to anti-solar axis (km)
  uniform vec3 uAntiSun;        // unit vector from Earth away from Sun
  uniform float uUmbraKm;       // <= 0 when not in shadow geometry
  uniform float uPenumbraKm;
  uniform float uMoonRadiusKm;
  varying vec2 vLocal;
  varying vec3 vWorld;

  ${EXTINCTION_GLSL}

  void main() {
    float r = length(vLocal);
    float aa = max(fwidth(r), 1e-4);
    float alpha = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
    if (alpha <= 0.0) discard;

    float s = sqrt(max(0.0, 1.0 - min(r * r, 1.0)));
    vec3 nEqj = vLocal.x * uEast + vLocal.y * uNorth - s * uCenter;

    // Transform EQJ surface normal into body-fixed selenographic coords.
    vec3 nBody = vec3(dot(uBodyX, nEqj), dot(uBodyY, nEqj), dot(uBodyZ, nEqj));
    float lon = atan(nBody.y, nBody.x);
    float lat = asin(clamp(nBody.z, -1.0, 1.0));
    vec2 uv = vec2(lon / (2.0 * PI) + 0.5, lat / PI + 0.5);
    vec4 tex = texture2D(uAlbedo, uv);
    float albedo = tex.r * ${ALBEDO_SCALE.toFixed(2)};
    float dhEast = (tex.g * 255.0 - 128.0) / 127.0;
    float dhNorth = (tex.b * 255.0 - 128.0) / 127.0;

    // Terminator-weighted tangent-space normal perturbation from baked height slopes.
    // Strong raking relief near the terminator; smooth/subtle near full illumination.
    float muSun = dot(nEqj, uToSun);
    float termWeight = smoothstep(0.0, 0.35, 1.0 - muSun) * smoothstep(-0.02, 0.08, muSun);
    vec3 nLit = nEqj;
    if (termWeight > 0.001) {
      vec3 eBody = vec3(-nBody.y, nBody.x, 0.0);
      float eLen = length(eBody);
      eBody = eLen > 1e-4 ? eBody / eLen : vec3(1.0, 0.0, 0.0);
      vec3 nNorthBody = cross(nBody, eBody);
      vec3 eEqj = eBody.x * uBodyX + eBody.y * uBodyY + eBody.z * uBodyZ;
      vec3 nNorthEqj = nNorthBody.x * uBodyX + nNorthBody.y * uBodyY + nNorthBody.z * uBodyZ;
      float raking = mix(0.12, 1.0, 1.0 - smoothstep(0.06, 0.48, muSun));
      float limbGuard = mix(0.28, 1.0, smoothstep(0.03, 0.22, s));
      float relief = 0.50 * termWeight * raking * limbGuard;
      nLit = normalize(nEqj - relief * (dhEast * eEqj + dhNorth * nNorthEqj));
    }

    // Lommel-Seeliger: flat across the disc at full Moon, sharp bright limb at crescent/quarter.
    float mu = max(s, 0.001);
    float mu0 = max(0.0, dot(nLit, uToSun));
    float lommel = mu0 > 0.0 ? (2.0 * mu0) / (mu0 + mu) : 0.0;

    // Per-fragment curved Earth shadow using CPU-reduced km offsets (safe in float32).
    float direct = 1.0;
    float umbraAxisRatio = 1.0;
    if (uPenumbraKm > 0.0) {
      vec3 pRel = uShadowPerpKm + nEqj * uMoonRadiusKm;
      float axisDist = length(pRel - dot(pRel, uAntiSun) * uAntiSun);
      direct = clamp((axisDist - uUmbraKm) / max(uPenumbraKm - uUmbraKm, 1.0), 0.0, 1.0);
      umbraAxisRatio = clamp(axisDist / max(uUmbraKm, 1.0), 0.0, 1.0);
    }

    vec3 earthshine = uEarthshine * vec3(0.88, 0.97, 1.25) * uUmbraScale;
    vec3 umbraGlow = vec3(1.0, 0.30, 0.10) * mix(0.02, 0.06, umbraAxisRatio) * uUmbraScale;
    vec3 surface = albedo * (
      lommel * uLuminance * direct
      + earthshine
      + umbraGlow * (1.0 - direct)
    );

    // Display extinction concession (0.35) keeps the Moon visible near the horizon.
    vec3 w = normalize(vWorld);
    float altDeg = degrees(asin(clamp(w.y, -1.0, 1.0)));
    float x = mix(1.0, airmass(altDeg), uExtinction);
    vec3 ext = pow(vec3(10.0), -0.4 * K_RGB * (x - 1.0) * 0.35);

    gl_FragColor = vec4(surface * ext * alpha, 1.0);
  }
`;

// Highland full-Moon luminance: 6 at fov >= 40, down to 1.0 at fov <= 5, linear in ln(fov).
export function moonBaseLuminance(fovDeg) {
  const t = clamp01((Math.log(Math.max(0.01, fovDeg)) - Math.log(FOV_NARROW))
    / (Math.log(FOV_WIDE) - Math.log(FOV_NARROW)));
  return LUM_NARROW + (LUM_WIDE - LUM_NARROW) * t;
}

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
  east.set(ex, ey, ez);
  north.set(p[1] * ez - p[2] * ey, p[2] * ex - p[0] * ez, p[0] * ey - p[1] * ex);
}

export function createMoon() {
  const albedoTex = bakeMoonAlbedo();
  const s = QUAD_EXTENT;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -s, -s, 0,  s, -s, 0,  s,  s, 0,
    -s, -s, 0,  s,  s, 0, -s,  s, 0,
  ]), 3));

  const uniforms = {
    uAlbedo: { value: albedoTex },
    uCenter: { value: new THREE.Vector3(1, 0, 0) },
    uEast: { value: new THREE.Vector3(0, 1, 0) },
    uNorth: { value: new THREE.Vector3(0, 0, 1) },
    uTanR: { value: 0.0045 },
    uBodyX: { value: new THREE.Vector3(1, 0, 0) },
    uBodyY: { value: new THREE.Vector3(0, 1, 0) },
    uBodyZ: { value: new THREE.Vector3(0, 0, 1) },
    uToSun: { value: new THREE.Vector3(1, 0, 0) },
    uLuminance: { value: LUM_WIDE },
    uUmbraScale: { value: LUM_WIDE },
    uEarthshine: { value: 0 },
    uExtinction: { value: 1 },
    uShadowPerpKm: { value: new THREE.Vector3() },
    uAntiSun: { value: new THREE.Vector3(1, 0, 0) },
    uUmbraKm: { value: 0 },
    uPenumbraKm: { value: 0 },
    uMoonRadiusKm: { value: 1737.4 },
  };

  const object = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      ...OVERLAY,
      side: THREE.BackSide, // east × north = +pos points away from the observer at the origin
      blending: THREE.AdditiveBlending,
      uniforms,
      vertexShader,
      fragmentShader,
    }),
  );
  object.renderOrder = LAYERS.BODIES;
  object.frustumCulled = false;

  let baseLum = LUM_WIDE;
  let phaseAngleDeg = 0;
  let drawnAngRadius = 0.0045;

  function syncLuminance() {
    const phaseMult = 0.55 + 0.45 * Math.exp(-phaseAngleDeg / 40);
    uniforms.uUmbraScale.value = baseLum;
    uniforms.uLuminance.value = baseLum * phaseMult;
  }

  return {
    object,
    texture: albedoTex,
    get drawnAngRadius() { return drawnAngRadius; },
    setState(moonBody, sunGeoKm, moonGeoKm, enlargeActive, atmosphere, sunAltDeg = -90, obscuration = 0) {
      if (!moonBody || moonBody.distAu <= 0) {
        object.visible = false;
        return;
      }
      object.visible = true;
      const p = moonBody.pos;
      drawnAngRadius = enlargeActive ? moonBody.angRadius * 4 : moonBody.angRadius;
      uniforms.uCenter.value.set(p[0], p[1], p[2]);
      tangentBasis(p, uniforms.uEast.value, uniforms.uNorth.value);
      uniforms.uTanR.value = Math.tan(drawnAngRadius);

      const m = moonBody.bodyToEqj;
      uniforms.uBodyX.value.set(m[0], m[3], m[6]);
      uniforms.uBodyY.value.set(m[1], m[4], m[7]);
      uniforms.uBodyZ.value.set(m[2], m[5], m[8]);

      const ts = moonBody.toSun;
      uniforms.uToSun.value.set(ts[0], ts[1], ts[2]);

      phaseAngleDeg = moonBody.phaseAngleDeg;
      const cosAlpha = Math.cos(phaseAngleDeg * RAD);
      // Fade earthshine to zero in twilight/daytime sky glow and during solar eclipses so the
      // Moon reads as a crisp dark silhouette against the corona rather than a bright grey disc.
      const skyFade = atmosphere ? 1 - smoothstep(-10, -2, sunAltDeg) : 1;
      const eclipseFade = 1 - smoothstep(0.01, 0.2, obscuration);
      uniforms.uEarthshine.value = 0.03 * Math.pow(Math.max(0, (1 - cosAlpha) * 0.5), 1.5) * skyFade * eclipseFade;
      uniforms.uExtinction.value = atmosphere ? 1 : 0;
      uniforms.uMoonRadiusKm.value = moonBody.radiusKm;

      // Reduce Earth's shadow to Moon-local km offsets in Float64 so GLSL never loses precision.
      const sx = -sunGeoKm[0], sy = -sunGeoKm[1], sz = -sunGeoKm[2];
      const sunDist = Math.hypot(sx, sy, sz);
      if (sunDist > 0) {
        const ax = sx / sunDist, ay = sy / sunDist, az = sz / sunDist;
        const proj = ax * moonGeoKm[0] + ay * moonGeoKm[1] + az * moonGeoKm[2];
        const u = proj / sunDist;
        if (u > 0) {
          const px = moonGeoKm[0] - proj * ax;
          const py = moonGeoKm[1] - proj * ay;
          const pz = moonGeoKm[2] - proj * az;
          const umbraKm = SUN_RADIUS_KM - (1 + u) * (SUN_RADIUS_KM - SHADOW_EARTH_KM);
          const penumbraKm = -SUN_RADIUS_KM + (1 + u) * (SUN_RADIUS_KM + SHADOW_EARTH_KM);
          const axisDist = Math.hypot(px, py, pz);
          // Only activate shadow branch when Moon approaches the penumbra.
          if (axisDist - moonBody.radiusKm < penumbraKm + 500) {
            uniforms.uShadowPerpKm.value.set(px, py, pz);
            uniforms.uAntiSun.value.set(ax, ay, az);
            uniforms.uUmbraKm.value = umbraKm;
            uniforms.uPenumbraKm.value = penumbraKm;
          } else {
            uniforms.uPenumbraKm.value = 0;
          }
        } else {
          uniforms.uPenumbraKm.value = 0;
        }
      } else {
        uniforms.uPenumbraKm.value = 0;
      }

      syncLuminance();
    },
    setView(fovDeg) {
      baseLum = moonBaseLuminance(fovDeg);
      syncLuminance();
    },
    // Returns tangent basis used at last update for test hooks.
    getRadiusDeg() {
      return drawnAngRadius * DEG;
    },
  };
}
