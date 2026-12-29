// Pure screen-space star picking: no three.js, no DOM.
import { sampleHorizon } from './horizon-profile.js';

const MAG_WEIGHT = 1.2; // px per magnitude, so a bright star beats a slightly closer faint one
const RAD_TO_DEG = 180 / Math.PI;

// up, east, south are the rows of eqjToWorld. With a horizon profile (deg by azimuth), stars
// behind the silhouette are skipped; without one, only stars below altitude 0.
export function pickStar({
  tiers, eqjToClip, up, east, south, horizon, width, height, x, y, radiusPx, magLimit,
}) {
  const m = eqjToClip; // column-major 4x4
  let best = -1;
  let bestScore = Infinity;

  for (let t = 0; t < tiers.length; t++) {
    const { pos, mag, count, offset } = tiers[t];
    for (let i = 0; i < count; i++) {
      if (mag[i] > magLimit) continue;
      const px = pos[3 * i];
      const py = pos[3 * i + 1];
      const pz = pos[3 * i + 2];
      const h = up[0] * px + up[1] * py + up[2] * pz; // sine of altitude
      if (h < 0) continue; // below the horizon

      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      if (w <= 0) continue; // behind the camera
      const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w + 1) * 0.5 * width;
      const sy = (1 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) * 0.5 * height;

      const d = Math.hypot(sx - x, sy - y);
      if (d > radiusPx) continue;
      if (horizon) { // only for the few stars near the pointer
        const az = Math.atan2(
          east[0] * px + east[1] * py + east[2] * pz,
          -(south[0] * px + south[1] * py + south[2] * pz),
        );
        if (Math.asin(Math.min(1, h)) * RAD_TO_DEG < sampleHorizon(horizon, az * RAD_TO_DEG)) continue;
      }
      const score = d + MAG_WEIGHT * mag[i];
      if (score < bestScore) {
        bestScore = score;
        best = offset + i;
      }
    }
  }
  return best;
}
