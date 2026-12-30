// Real 3D interstellar spatial helpers built strictly from Wayfinder's HYG v4.2 catalog.
// Computes true heliocentric J2000 (x, y, z) coordinates in parsecs (NO fake/simulated stars).
import { starRgb } from '../astro/star-color.js';
import { pcToLy } from '../astro/units.js';

const DEG = Math.PI / 180;
const PC_MISSING_MAX = 50000;

// Caches decoded 3D Cartesian arrays keyed by loaded tier count so deep-tier load extends automatically.
let cacheKey = '';
let cached = null;

function buildSpatialIndex(catalog) {
  if (!catalog?.tiers?.length) return null;
  const tierCount = catalog.tiers.length;
  const total = catalog.total ?? 0;
  const key = `${tierCount}:${total}`;
  if (cached && cacheKey === key) return cached;

  const xyz = new Float32Array(total * 3);
  const distPc = new Float32Array(total);
  const mag = new Float32Array(total);
  const rgb = new Float32Array(total * 3);
  const valid = new Uint8Array(total);
  const dirs = new Float32Array(total * 3);

  for (let t = 0; t < tierCount; t++) {
    const tier = catalog.tiers[t];
    const off = tier.offset;
    for (let i = 0; i < tier.count; i++) {
      const idx = off + i;
      const px = tier.pos[i * 3];
      const py = tier.pos[i * 3 + 1];
      const pz = tier.pos[i * 3 + 2];
      dirs[idx * 3] = px;
      dirs[idx * 3 + 1] = py;
      dirs[idx * 3 + 2] = pz;
      mag[idx] = tier.mag[i];
      rgb[idx * 3] = tier.rgb[i * 3];
      rgb[idx * 3 + 1] = tier.rgb[i * 3 + 1];
      rgb[idx * 3 + 2] = tier.rgb[i * 3 + 2];

      const star = catalog.getStar(idx);
      const d = star?.distPc;
      if (Number.isFinite(d) && d > 0 && d < PC_MISSING_MAX) {
        valid[idx] = 1;
        distPc[idx] = d;
        xyz[idx * 3] = px * d;
        xyz[idx * 3 + 1] = py * d;
        xyz[idx * 3 + 2] = pz * d;
      } else {
        distPc[idx] = -1;
      }
    }
  }

  // Note: core tier rows 0..coreCount-1 are sorted bright-first / hold all named stars!
  const coreCount = catalog.tiers[0]?.count ?? total;
  cacheKey = key;
  cached = { total, coreCount, xyz, distPc, mag, rgb, valid, dirs };
  return cached;
}

// Fast subset of real bright catalog stars for the 3D inspector sky sphere (replaces fake random dots).
export function getRealBackdropStars(catalog, maxCount = 3200) {
  if (!catalog) return null;
  const idx = buildSpatialIndex(catalog);
  if (!idx) return null;
  const picks = [];
  const cap = Math.min(idx.total, idx.coreCount);
  for (let i = 0; i < cap; i++) {
    if (idx.mag[i] <= 6.2) picks.push(i);
  }
  picks.sort((a, b) => idx.mag[a] - idx.mag[b]);
  const n = Math.min(picks.length, maxCount);
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const mags = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const i = picks[k];
    pos[k * 3] = idx.dirs[i * 3];
    pos[k * 3 + 1] = idx.dirs[i * 3 + 2]; // Three.js Y-up mapping (Z -> Y, Y -> -Z)
    pos[k * 3 + 2] = -idx.dirs[i * 3 + 1];
    col[k * 3] = idx.rgb[i * 3];
    col[k * 3 + 1] = idx.rgb[i * 3 + 1];
    col[k * 3 + 2] = idx.rgb[i * 3 + 2];
    mags[k] = idx.mag[i];
  }
  return { count: n, pos, col, mag: mags };
}

// Map EQJ (x, y, z) pc into a clean right-handed Three.js Y-up frame (x, z, -y).
function eqjToScene(dx, dy, dz) {
  return [dx, dz, -dy];
}

// Real catalog star members for open clusters / associations (e.g., M45 Pleiades!).
export function getClusterMembers(dsoEntry, catalog, { maxMembers = 180 } = {}) {
  if (!dsoEntry || !catalog) return null;
  const idx = buildSpatialIndex(catalog);
  if (!idx) return null;
  const raRad = (dsoEntry.ra ?? 0) * 15 * DEG;
  const decRad = (dsoEntry.dec ?? 0) * DEG;
  const cx = Math.cos(decRad) * Math.cos(raRad);
  const cy = Math.cos(decRad) * Math.sin(raRad);
  const cz = Math.sin(decRad);

  const isPleiades = dsoEntry.id === 'M45';
  const majDeg = Math.max(0.4, ((dsoEntry.maj ?? 45) / 60) * (isPleiades ? 1.15 : 0.95));
  const cosMax = Math.cos(majDeg * DEG);
  const targetDist = Number.isFinite(dsoEntry.distPc) && dsoEntry.distPc > 0 ? dsoEntry.distPc : null;
  const loDist = targetDist ? targetDist * (isPleiades ? 0.72 : 0.55) : 0;
  const hiDist = targetDist ? targetDist * (isPleiades ? 1.28 : 1.45) : Infinity;

  const hits = [];
  for (let i = 0; i < idx.total; i++) {
    const dot = idx.dirs[i * 3] * cx + idx.dirs[i * 3 + 1] * cy + idx.dirs[i * 3 + 2] * cz;
    if (dot < cosMax) continue;
    const d = idx.valid[i] ? idx.distPc[i] : null;
    if (targetDist !== null) {
      if (d !== null && (d < loDist || d > hiDist)) continue;
      // Keep unmeasured stars only if fairly bright or core member
      if (d === null && idx.mag[i] > 7.0) continue;
    }
    hits.push({ i, dot, d, mag: idx.mag[i] });
  }

  if (hits.length < 3) return null;
  hits.sort((a, b) => a.mag - b.mag);
  const kept = hits.slice(0, maxMembers);

  const meanDist = (() => {
    const ds = kept.filter((h) => h.d !== null).map((h) => h.d);
    if (targetDist) return targetDist;
    if (!ds.length) return 100;
    ds.sort((a, b) => a - b);
    return ds[ds.length >> 1];
  })();

  const centerX = cx * meanDist;
  const centerY = cy * meanDist;
  const centerZ = cz * meanDist;

  // Build tangent plane basis (east, north, radial) for crisp sky-accurate depth-compressed view.
  const members = kept.map((h) => {
    const star = catalog.getStar(h.i);
    const dUse = h.d ?? meanDist;
    const wx = idx.dirs[h.i * 3] * dUse - centerX;
    const wy = idx.dirs[h.i * 3 + 1] * dUse - centerY;
    const wz = idx.dirs[h.i * 3 + 2] * dUse - centerZ;
    // Compress pure line-of-sight Hipparcos parallax scatter gently (0.35x) so M45 keeps its
    // iconic Seven Sisters sky asterism while still showing true 3D depth as you orbit!
    const radDot = wx * cx + wy * cy + wz * cz;
    const adjX = wx - radDot * cx * 0.65;
    const adjY = wy - radDot * cy * 0.65;
    const adjZ = wz - radDot * cz * 0.65;
    const [sx, sy, sz] = eqjToScene(adjX, adjY, adjZ);

    const col = [idx.rgb[h.i * 3], idx.rgb[h.i * 3 + 1], idx.rgb[h.i * 3 + 2]];
    const properName = star?.name || null;
    const label = properName || star?.designation || (h.mag < 6.5 && star?.hip ? `HIP ${star.hip}` : null);
    return {
      starIndex: h.i,
      hip: star?.hip ?? null,
      name: properName,
      label,
      designation: star?.designation ?? null,
      spect: star?.spect ?? null,
      mag: h.mag,
      distPc: dUse,
      distLy: pcToLy(dUse),
      rgb: col,
      posPc: [sx, sy, sz],
    };
  });

  // Compute bounding span so camera frames the cluster cleanly.
  let maxR = 0.5;
  for (const m of members) {
    const r = Math.hypot(m.posPc[0], m.posPc[1], m.posPc[2]);
    if (r > maxR) maxR = r;
  }

  return {
    id: dsoEntry.id,
    name: dsoEntry.name || dsoEntry.id,
    isPleiades,
    centerDistPc: meanDist,
    centerDistLy: pcToLy(meanDist),
    maxSpanPc: maxR,
    members,
    namedCount: members.filter((m) => Boolean(m.name)).length,
  };
}

function buildNeighborhoodFromPoint({ cx, cy, cz, centerIdx = -1, centerInfo, isSun = false }, idx, catalog, { maxNeighbors = 220, maxNamed = 28 } = {}) {
  // Gather candidate real stars sorted by true 3D Euclidean distance in parsecs.
  // Keep named landmarks separately so iconic constellation neighbors (e.g. Orion stars near Rigel)
  // are surfaced alongside the physically closest neighbors!
  const nearby = [];
  const namedFar = [];
  const nearLimitPc = isSun ? 28 : 42;
  const namedLimitPc = isSun ? 45 : 130;

  for (let i = 0; i < idx.total; i++) {
    if (i === centerIdx || !idx.valid[i]) continue;
    const dx = idx.xyz[i * 3] - cx;
    const dy = idx.xyz[i * 3 + 1] - cy;
    const dz = idx.xyz[i * 3 + 2] - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 <= nearLimitPc * nearLimitPc) {
      nearby.push({ i, d: Math.sqrt(d2), dx, dy, dz, mag: idx.mag[i] });
    } else if (i < idx.coreCount && idx.mag[i] < 3.6 && d2 <= namedLimitPc * namedLimitPc) {
      namedFar.push({ i, d: Math.sqrt(d2), dx, dy, dz, mag: idx.mag[i] });
    }
  }

  nearby.sort((a, b) => a.d - b.d);
  // Balance true nearest neighbors + brighter named landmarks
  const picked = new Map();
  for (let k = 0; k < Math.min(nearby.length, maxNeighbors); k++) {
    picked.set(nearby[k].i, nearby[k]);
  }
  // Ensure bright named stars nearby are always kept
  let namedAdded = 0;
  for (const n of namedFar.sort((a, b) => a.d - b.d)) {
    const s = catalog.getStar(n.i);
    if (s?.name && !picked.has(n.i)) {
      picked.set(n.i, n);
      if (++namedAdded >= maxNamed) break;
    }
  }

  const list = Array.from(picked.values());
  if (!list.length) return null;

  let maxD = 1;
  for (const item of list) if (item.d > maxD) maxD = item.d;
  // Choose clean scene scale where maxD maps comfortably to ~11 scene units
  const visualMax = 11.5;
  const pcToScene = (dPc) => {
    // Gentle power compression so both 2 ly and 80 ly neighbors sit clearly in view
    return visualMax * Math.pow(Math.min(1, dPc / maxD), 0.72);
  };

  const neighbors = list.map((item) => {
    const star = catalog.getStar(item.i);
    const inv = item.d > 1e-6 ? 1 / item.d : 0;
    const rScene = pcToScene(item.d);
    const [sx, sy, sz] = eqjToScene(item.dx * inv * rScene, item.dy * inv * rScene, item.dz * inv * rScene);
    const rgb = [idx.rgb[item.i * 3], idx.rgb[item.i * 3 + 1], idx.rgb[item.i * 3 + 2]];
    return {
      starIndex: item.i,
      hip: star?.hip ?? null,
      name: star?.name || null,
      designation: star?.designation || null,
      spect: star?.spect || null,
      mag: item.mag,
      distFromCenterPc: item.d,
      distFromCenterLy: pcToLy(item.d),
      rgb,
      scenePos: [sx, sy, sz],
      isLandmark: Boolean(star?.name && item.mag < 3.6),
    };
  });

  // Sort landmarks first for label prioritization
  neighbors.sort((a, b) => {
    if (a.name && !b.name) return -1;
    if (!a.name && b.name) return 1;
    return a.mag - b.mag;
  });

  // Reference ring radii in light-years
  const maxLy = pcToLy(maxD);
  const ringCandidates = [5, 10, 20, 50, 100, 200, 400, 800, 1500];
  const rings = ringCandidates
    .filter((ly) => ly < maxLy * 0.92 && ly > maxLy * 0.14)
    .slice(0, 3)
    .map((ly) => ({ ly, radius: pcToScene(ly / 3.26156) }));

  return {
    center: centerInfo,
    neighbors,
    maxDistLy: maxLy,
    rings,
    maxRadius: visualMax + 0.8,
  };
}

// Real 3D interstellar neighborhood around ANY star (or Sun when starId === 'sun').
export function getStarNeighborhood(starId, catalog, opts = {}) {
  if (!catalog) return null;
  const idx = buildSpatialIndex(catalog);
  if (!idx) return null;
  const isSun = starId === 'sun';

  let cx = 0;
  let cy = 0;
  let cz = 0;
  let centerStar = null;
  let centerIdx = -1;

  if (isSun) {
    centerStar = { name: 'Sun', designation: 'Sol', spect: 'G2V', mag: -26.74, distPc: 0 };
  } else {
    centerIdx = Number.isInteger(starId) ? starId : -1;
    if (centerIdx < 0 || centerIdx >= idx.total || !idx.valid[centerIdx]) return null;
    cx = idx.xyz[centerIdx * 3];
    cy = idx.xyz[centerIdx * 3 + 1];
    cz = idx.xyz[centerIdx * 3 + 2];
    centerStar = catalog.getStar(centerIdx);
  }

  const centerRgb = isSun
    ? [1.0, 0.92, 0.72]
    : starRgb(centerStar?.ci ?? null, centerStar?.spect ?? null, [1, 1, 1]);

  return buildNeighborhoodFromPoint({
    cx,
    cy,
    cz,
    centerIdx,
    isSun,
    centerInfo: {
      id: starId,
      name: centerStar?.name || centerStar?.designation || `Star ${starId}`,
      spect: centerStar?.spect || null,
      distLy: isSun ? 0 : pcToLy(centerStar?.distPc ?? 0),
      rgb: centerRgb,
    },
  }, idx, catalog, opts);
}

// Real 3D interstellar neighborhood around arbitrary J2000 coordinates (e.g., all 4,877 NASA
// exoplanet hosts including TRAPPIST-1, Kepler-186, and GJ 581 that are fainter than HYG v4.2).
export function getStarNeighborhoodAtCoords({ name, raDeg, decDeg, distPc, teff = null, rgb = null }, catalog, opts = {}) {
  if (!catalog) return null;
  if (!Number.isFinite(raDeg) || !Number.isFinite(decDeg) || !Number.isFinite(distPc) || distPc <= 0 || distPc >= PC_MISSING_MAX) {
    return null;
  }
  const idx = buildSpatialIndex(catalog);
  if (!idx) return null;

  const raRad = raDeg * DEG;
  const decRad = decDeg * DEG;
  const cosDec = Math.cos(decRad);
  const cx = cosDec * Math.cos(raRad) * distPc;
  const cy = cosDec * Math.sin(raRad) * distPc;
  const cz = Math.sin(decRad) * distPc;

  const centerRgb = rgb ?? (Number.isFinite(teff)
    ? starRgb(Math.max(-0.3, Math.min(2.0, 4600 / Math.max(2000, teff) - 0.1)), null, [1, 0.9, 0.78])
    : [1.0, 0.9, 0.78]);

  return buildNeighborhoodFromPoint({
    cx,
    cy,
    cz,
    centerIdx: -1,
    isSun: false,
    centerInfo: {
      id: `exo:${name}`,
      name: name || 'Host star',
      spect: null,
      distLy: pcToLy(distPc),
      rgb: centerRgb,
    },
  }, idx, catalog, opts);
}
