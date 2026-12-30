// The Moon's surface map: albedo in R, height slopes in G and B. Pure arithmetic that takes over a
// second, so it runs in moon-map.worker.js and never on the page's own thread.
import { HIGHLAND_ALBEDO, MARE_ALBEDO, MARIA, SMALL_FEATURES } from '../data/moon-features.js';

const TEX_W = 1024;
const TEX_H = 512;
const RAD = Math.PI / 180;
export const ALBEDO_SCALE = 1.25; // keeps bright craters/rays below texture clipping
const SLOPE_MAX = 0.18; // normalizes per-texel height slopes into signed G/B channels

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
export function bakeMoonMap() {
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

  return { data, width: TEX_W, height: TEX_H };
}
