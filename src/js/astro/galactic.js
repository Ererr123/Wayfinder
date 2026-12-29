import { DEG, applyMat3, raDecToVec, vecToRaDec } from './frames.js';

// Row-major J2000 equatorial (EQJ) to galactic transformation acting on column vectors.
export const EQJ_TO_GAL = Object.freeze([
  -0.0548755604, -0.8734370902, -0.4838350155,
   0.4941094279, -0.4448296300,  0.7469822445,
  -0.8676661490, -0.1980763734,  0.4559837762,
]);

// Transpose equals inverse because EQJ_TO_GAL is a proper rotation.
const GAL_TO_EQJ = Object.freeze([
  EQJ_TO_GAL[0], EQJ_TO_GAL[3], EQJ_TO_GAL[6],
  EQJ_TO_GAL[1], EQJ_TO_GAL[4], EQJ_TO_GAL[7],
  EQJ_TO_GAL[2], EQJ_TO_GAL[5], EQJ_TO_GAL[8],
]);

const _v = [0, 0, 0];
const _w = [0, 0, 0];

export function galToRaDec(lDeg, bDeg, out) {
  const l = lDeg * DEG;
  const b = bDeg * DEG;
  const cb = Math.cos(b);
  _v[0] = cb * Math.cos(l);
  _v[1] = cb * Math.sin(l);
  _v[2] = Math.sin(b);
  applyMat3(GAL_TO_EQJ, _v, _w);
  return vecToRaDec(_w, out);
}

export function raDecToGal(raHours, decDeg, out) {
  raDecToVec(raHours, decDeg, _v);
  applyMat3(EQJ_TO_GAL, _v, _w);
  const l = Math.atan2(_w[1], _w[0]) / DEG;
  out[0] = ((l % 360) + 360) % 360;
  // atan2 stays precise at the galactic poles.
  out[1] = Math.atan2(_w[2], Math.hypot(_w[0], _w[1])) / DEG;
  return out;
}
