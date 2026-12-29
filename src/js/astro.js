// Astronomical algorithms: solar position and stellar precession.
// Formulas from Meeus, "Astronomical Algorithms" 2nd ed.

import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';

const DEG = Math.PI / 180;

export function julianDate(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

// Sun geocentric apparent RA (hours) and Dec (degrees) for a Julian Date.
// Meeus Ch. 25 low-precision: error < 0.01° within ±5 centuries of J2000.
export function solarPosition(jd) {
  const T = (jd - 2451545.0) / 36525;

  const L0 = (280.46646 + 36000.76983 * T + 0.0003032 * T * T) % 360;
  const M  = ((357.52911 + 35999.05029 * T - 0.0001537 * T * T) % 360) * DEG;

  const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M)
          + (0.019993 - 0.000101 * T) * Math.sin(2 * M)
          + 0.000289 * Math.sin(3 * M);

  const Theta = L0 + C;
  const Omega = (125.04 - 1934.136 * T) * DEG;
  const lam   = (Theta - 0.00569 - 0.00478 * Math.sin(Omega)) * DEG;
  const eps   = (23.439291 - 0.013004 * T + 0.00256 * Math.cos(Omega)) * DEG;

  const ra_rad  = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const dec_rad = Math.asin(Math.sin(eps) * Math.sin(lam));

  return {
    ra:  ((ra_rad * 12 / Math.PI) % 24 + 24) % 24,
    dec: dec_rad / DEG,
  };
}

// Sun altitude in radians above the horizon.
export function sunAltRad(lat_deg, lst_hours, sun_ra_h, sun_dec_deg) {
  const lat = lat_deg * DEG;
  const dec = sun_dec_deg * DEG;
  const H   = (lst_hours - sun_ra_h) * (Math.PI / 12);
  return Math.asin(
    Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H)
  );
}

// IAU 1976 precession matrix mapping J2000.0 → equinox-of-date.
// T = (JD − 2451545.0) / 36525 (Julian centuries from J2000.0).
//
// Coordinate convention matches catalog.js radec2xyz:
//   x = cos(dec)·cos(ra),   y = sin(dec),   z = cos(dec)·sin(ra)
// which permutes the standard IAU axes as: x_3j=x_iau, y_3j=z_iau, z_3j=y_iau
export function precessMatrix(T) {
  if (Math.abs(T) < 1e-9) return new THREE.Matrix4(); // identity at J2000

  const zetaA  = (0.6406161 * T + 0.0000839 * T * T + 0.0000050 * T * T * T) * DEG;
  const zA     = (0.6406161 * T + 0.0003041 * T * T + 0.0000051 * T * T * T) * DEG;
  const thetaA = (0.5567530 * T - 0.0001185 * T * T - 0.0000116 * T * T * T) * DEG;

  const cZt = Math.cos(zetaA), sZt = Math.sin(zetaA);
  const cZ  = Math.cos(zA),    sZ  = Math.sin(zA);
  const cT  = Math.cos(thetaA), sT = Math.sin(thetaA);

  // Standard IAU elements (Meeus 21.4): r'_iau = A · r_iau
  const XX =  cZt * cT * cZ - sZt * sZ;
  const XY =  cZt * cT * sZ + sZt * cZ;
  const XZ =  cZt * sT;
  const YX = -sZt * cT * cZ - cZt * sZ;
  const YY = -sZt * cT * sZ + cZt * cZ;
  const YZ = -sZt * sT;
  const ZX = -sT  * cZ;
  const ZY = -sT  * sZ;
  const ZZ =  cT;

  // Permute for Three.js frame (swap IAU y ↔ z): A_3j = M·A_iau·M, M=swap(1,2)
  // Rows:  row0 = IAU row X,  row1 = IAU row Z,  row2 = IAU row Y
  // Cols:  col0 = IAU col X,  col1 = IAU col Z,  col2 = IAU col Y
  return new THREE.Matrix4().set(
    XX,  XZ,  XY,  0,
    ZX,  ZZ,  ZY,  0,
    YX,  YZ,  YY,  0,
    0,   0,   0,   1
  );
}
