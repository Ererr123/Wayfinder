// Pure screen-space star picking: no three.js, no DOM.
import { extinctionMag } from '../astro/extinction.js';
import { sampleHorizon } from './horizon-profile.js';
import { starVisible } from './star-appearance.js';

const MAG_WEIGHT = 1.2; // px per magnitude, so a bright star beats a slightly closer faint one
const RAD_TO_DEG = 180 / Math.PI;

// eqjToWorld is row-major 9, rows East, Up, South. A star is pickable only if it can be seen:
// drawn above the visibility threshold after extinction, and above the horizon profile (or altitude 0 without one).
export function pickStar({
  tiers, eqjToClip, eqjToWorld, limit, fovLimit = 6.5, extinction, profile, width, height, x, y, radiusPx,
}) {
  const m = eqjToClip; // column-major 4x4
  const r = eqjToWorld;
  let best = -1;
  let bestScore = Infinity;

  for (let t = 0; t < tiers.length; t++) {
    const { pos, mag, count, offset } = tiers[t];
    for (let i = 0; i < count; i++) {
      if (!starVisible(mag[i], limit, fovLimit)) continue; // extinction only makes it fainter
      const px = pos[3 * i];
      const py = pos[3 * i + 1];
      const pz = pos[3 * i + 2];

      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      if (w <= 0) continue; // behind the camera
      const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w + 1) * 0.5 * width;
      const sy = (1 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) * 0.5 * height;

      const d = Math.hypot(sx - x, sy - y);
      if (d > radiusPx) continue;

      // Altitude only for the few stars near the pointer.
      const up = r[3] * px + r[4] * py + r[5] * pz;
      const alt = Math.asin(Math.max(-1, Math.min(1, up))) * RAD_TO_DEG;
      let floor = 0;
      if (profile) {
        const az = Math.atan2(r[0] * px + r[1] * py + r[2] * pz, -(r[6] * px + r[7] * py + r[8] * pz));
        floor = sampleHorizon(profile, az * RAD_TO_DEG);
      }
      if (alt < floor) continue;
      if (extinction && !starVisible(mag[i] + extinctionMag(alt), limit, fovLimit)) continue;

      const score = d + MAG_WEIGHT * mag[i];
      if (score < bestScore) {
        bestScore = score;
        best = offset + i;
      }
    }
  }
  return best;
}
