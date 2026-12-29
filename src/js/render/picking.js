// Pure screen-space star picking: no three.js, no DOM.

const MAG_WEIGHT = 1.2; // px per magnitude, so a bright star beats a slightly closer faint one

export function pickStar({ tiers, eqjToClip, up, width, height, x, y, radiusPx, magLimit }) {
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
      if (up[0] * px + up[1] * py + up[2] * pz < 0) continue; // below the horizon

      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      if (w <= 0) continue; // behind the camera
      const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w + 1) * 0.5 * width;
      const sy = (1 - (m[1] * px + m[5] * py + m[9] * pz + m[13]) / w) * 0.5 * height;

      const d = Math.hypot(sx - x, sy - y);
      if (d > radiusPx) continue;
      const score = d + MAG_WEIGHT * mag[i];
      if (score < bestScore) {
        bestScore = score;
        best = offset + i;
      }
    }
  }
  return best;
}
