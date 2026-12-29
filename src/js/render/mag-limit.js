// Faintest magnitude drawn at a given vertical field of view (pure).

export const DEEP_TIER_FOV_DEG = 45; // above the 40 deg ramp start, so deep stars arrive in time

const WIDE_FOV = 40;
const WIDE_LIMIT = 6.5;
const NARROW_FOV = 12;
const NARROW_LIMIT = 8.5;

// Linear in ln(fov), so each zoom step reveals about the same depth.
export function magLimit(fovDeg) {
  const t = Math.log(WIDE_FOV / fovDeg) / Math.log(WIDE_FOV / NARROW_FOV);
  return WIDE_LIMIT + (NARROW_LIMIT - WIDE_LIMIT) * Math.min(1, Math.max(0, t));
}
