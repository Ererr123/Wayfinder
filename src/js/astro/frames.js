// Right-handed frames. Equatorial: x = RA 0h, y = RA 6h, z = north pole.
// World: +X East, +Y Up, +Z South. Matrices are row-major 3x3 acting on columns.

export const DEG = Math.PI / 180;

export function raDecToVec(raHours, decDeg, out) {
  const a = raHours * 15 * DEG, d = decDeg * DEG;
  out[0] = Math.cos(d) * Math.cos(a);
  out[1] = Math.cos(d) * Math.sin(a);
  out[2] = Math.sin(d);
  return out;
}

export function vecToRaDec(v, out) {
  const x = v[0], y = v[1], z = v[2];
  const ra = Math.atan2(y, x) / (15 * DEG);
  out[0] = ((ra % 24) + 24) % 24;
  // atan2 rather than asin: tolerates non-unit input and stays precise at the poles.
  out[1] = Math.atan2(z, Math.hypot(x, y)) / DEG;
  return out;
}

export function azAltToWorld(azDeg, altDeg, out) {
  const a = azDeg * DEG, h = altDeg * DEG;
  out[0] = Math.cos(h) * Math.sin(a);
  out[1] = Math.sin(h);
  out[2] = -Math.cos(h) * Math.cos(a);
  return out;
}

export function worldToAzAlt(v, out) {
  const az = Math.atan2(v[0], -v[2]) / DEG;
  out[0] = ((az % 360) + 360) % 360;
  out[1] = Math.asin(Math.max(-1, Math.min(1, v[1]))) / DEG;
  return out;
}

// Equator-of-date to world. Rows are East, Up, South.
export function eqdToWorld(latDeg, lstHours, out9) {
  const p = latDeg * DEG, t = lstHours * 15 * DEG;
  const sp = Math.sin(p), cp = Math.cos(p), st = Math.sin(t), ct = Math.cos(t);
  out9[0] = -st;     out9[1] = ct;      out9[2] = 0;
  out9[3] = cp * ct; out9[4] = cp * st; out9[5] = sp;
  out9[6] = sp * ct; out9[7] = sp * st; out9[8] = -cp;
  return out9;
}

export function mulMat3(a, b, out9) {
  for (let r = 0; r < 9; r += 3) {
    for (let c = 0; c < 3; c++) {
      out9[r + c] = a[r] * b[c] + a[r + 1] * b[c + 3] + a[r + 2] * b[c + 6];
    }
  }
  return out9;
}

export function applyMat3(m, v, out) {
  const x = v[0], y = v[1], z = v[2];
  out[0] = m[0] * x + m[1] * y + m[2] * z;
  out[1] = m[3] * x + m[4] * y + m[5] * z;
  out[2] = m[6] * x + m[7] * y + m[8] * z;
  return out;
}
