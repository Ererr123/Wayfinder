// Angle and direction between two places on the sky, as unit vectors in one frame. Pure.
// In EQJ, planets include aberration and stars do not, so a planet to star value can be off by up
// to 20 arcsec. That is below what is shown above 1 degree.

const DEG = Math.PI / 180;

const crossLength = (a, b) => Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// atan2 keeps its precision near 0 and 180 degrees, where acos of the dot product does not.
export const separationDeg = (a, b) => Math.atan2(crossLength(a, b), dot(a, b)) / DEG;

// Position angle of b seen from a, 0 to 360 from north through east. North is the frame's z axis.
// Null where there is no direction: a at a pole, or b at a or opposite it.
export function positionAngleDeg(a, b) {
  const h = Math.hypot(a[0], a[1]);
  if (h < 1e-12 || crossLength(a, b) < 1e-12) return null;
  const east = (b[1] * a[0] - b[0] * a[1]) / h;
  const north = b[2] * h - (a[2] * (a[0] * b[0] + a[1] * b[1])) / h;
  return (Math.atan2(east, north) / DEG + 360) % 360;
}

export function formatSeparation(deg) {
  const tenths = Math.round(deg * 600);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)}'`;
  const minutes = Math.round(deg * 60);
  return `${Math.floor(minutes / 60)}° ${String(minutes % 60).padStart(2, '0')}'`;
}
