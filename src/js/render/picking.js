// Pure screen-space picking across stars, bodies, and later object sources: no three.js, no DOM.
import { extinctionMag } from '../astro/extinction.js';
import { sampleHorizon } from './horizon-profile.js';
import { starVisible } from './star-appearance.js';

const MAG_WEIGHT = 1.2; // px per magnitude, so a bright object beats a slightly closer faint one
const RAD_TO_DEG = 180 / Math.PI;
const DEFAULT_MAG = 6;
const MAX_ANG_RADIUS_RAD = 1.4; // tan() guard
const MAX_OBJECT_RADIUS_PX = 24; // cap so large galaxies (e.g. M31) don't steal taps meant for companions (M32)

// eqjToWorld is row-major 9, rows East, Up, South. An object is pickable only if it can be seen:
// drawn above the visibility threshold after extinction, and above the horizon profile (or alt 0).
export function pick({
  sets, eqjToClip, eqjToWorld, limit, fovLimit = 6.5, extinction, profile, width, height, x, y, radiusPx,
}) {
  const m = eqjToClip; // column-major 4x4
  const r = eqjToWorld;
  // Vertical NDC scale (cot(fov / 2)) is the norm of row 1 of projection * orthonormal rotation.
  const fy = Math.hypot(m[1], m[5], m[9]);
  const maxBodyPx = Math.max(width, height);
  let bestKind = null;
  let bestId = null;
  let bestScore = Infinity;

  for (let s = 0; s < sets.length; s++) {
    const {
      kind = 'star', ids = null, offset = 0, count, pos, mag,
      radius = null, priority = 0, extinction: setExtinction = true,
    } = sets[s];
    const applyExt = Boolean(extinction && setExtinction);

    for (let i = 0; i < count; i++) {
      const m0 = mag && Number.isFinite(mag[i]) ? mag[i] : DEFAULT_MAG;
      if (!starVisible(m0, limit, fovLimit)) continue; // extinction only makes it fainter

      const px = pos[3 * i];
      const py = pos[3 * i + 1];
      const pz = pos[3 * i + 2];

      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      if (w <= 0) continue; // behind the camera
      const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w + 1) * 0.5 * width;
      const sy = (1 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) * 0.5 * height;

      const angR = radius && Number.isFinite(radius[i]) && radius[i] > 0 ? radius[i] : 0;
      const maxR = kind === 'dso' ? MAX_OBJECT_RADIUS_PX : maxBodyPx;
      const bodyPx = angR > 0
        ? Math.min(Math.tan(Math.min(angR, MAX_ANG_RADIUS_RAD)) * 0.5 * height * fy, maxR)
        : 0;
      const d = Math.hypot(sx - x, sy - y);
      const edge = Math.max(0, d - bodyPx);
      if (edge > radiusPx) continue;

      // Altitude only for the few objects near the pointer.
      const up = r[3] * px + r[4] * py + r[5] * pz;
      const alt = Math.asin(Math.max(-1, Math.min(1, up))) * RAD_TO_DEG;
      let floor = 0;
      if (profile) {
        const az = Math.atan2(r[0] * px + r[1] * py + r[2] * pz, -(r[6] * px + r[7] * py + r[8] * pz));
        floor = sampleHorizon(profile, az * RAD_TO_DEG);
      }
      if (alt + angR * RAD_TO_DEG < floor) continue;
      if (applyExt && !starVisible(m0 + extinctionMag(alt), limit, fovLimit)) continue;

      const score = edge + MAG_WEIGHT * m0 + priority;
      if (score < bestScore) {
        bestScore = score;
        bestKind = kind;
        bestId = ids ? ids[i] : offset + i;
      }
    }
  }
  return bestKind === null ? null : { kind: bestKind, id: bestId };
}

// Backwards-compatible wrapper for star-only callers.
export function pickStar({ tiers, ...rest }) {
  const hit = pick({ sets: tiers, ...rest });
  return hit ? hit.id : -1;
}
