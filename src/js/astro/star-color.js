// Ballesteros (2012) B-V bounds where the formula stays well-behaved.
const BV_MIN = -0.4;
const BV_MAX = 2.0;

// Kim et al. (2002) cubic Planckian-locus validity range (K).
const K_MIN = 1667;
const K_MAX = 25000;

// Main-sequence B-V anchored at half-class steps: O5, B0, B5, ..., M0, M5.
const SPECT_CLASSES = 'OBAFGKM';
const SPECT_BV = [
  -0.33, -0.30, -0.17, -0.02, 0.15, 0.30, 0.44, 0.58, 0.68, 0.81, 1.15, 1.40, 1.64,
];
// Case-sensitive prefix avoids matching white-dwarf classes like DA/DB.
const SPECT_RE = /^(?:esd|usd|sd|[dgc])?([OBAFGKM])([0-9])?/;

export function bvToKelvin(bv) {
  const c = Math.max(BV_MIN, Math.min(BV_MAX, bv));
  return 4600 * (1 / (0.92 * c + 1.7) + 1 / (0.92 * c + 0.62));
}

export function kelvinToLinearRgb(k, out = [0, 0, 0]) {
  const t = Math.max(K_MIN, Math.min(K_MAX, k));
  const u = 1000 / t;
  const x =
    t <= 4000
      ? -0.2661239 * u * u * u - 0.2343589 * u * u + 0.8776956 * u + 0.179910
      : -3.0258469 * u * u * u + 2.1070379 * u * u + 0.2226347 * u + 0.240390;
  let y;
  if (t <= 2222) {
    y = -1.1063814 * x * x * x - 1.34811020 * x * x + 2.18555832 * x - 0.20219683;
  } else if (t <= 4000) {
    y = -0.9549476 * x * x * x - 1.37418593 * x * x + 2.09137015 * x - 0.16748867;
  } else {
    y = 3.0817580 * x * x * x - 5.87338670 * x * x + 3.75112997 * x - 0.37001483;
  }

  // xyY (Y = 1) -> CIE XYZ -> linear sRGB (D65).
  const X = x / y;
  const Z = (1 - x - y) / y;
  const r = Math.max(0, 3.2404542 * X - 1.5371385 - 0.4985314 * Z);
  const g = Math.max(0, -0.9692660 * X + 1.8760108 + 0.0415560 * Z);
  const b = Math.max(0, 0.0556434 * X - 0.2040259 + 1.0572252 * Z);
  const peak = Math.max(r, g, b) || 1;
  out[0] = r / peak;
  out[1] = g / peak;
  out[2] = b / peak;
  return out;
}

export function spectralToBv(spect) {
  if (typeof spect !== 'string') return null;
  const m = SPECT_RE.exec(spect.trim());
  if (!m) return null;
  const cls = SPECT_CLASSES.indexOf(m[1]);
  const sub = m[2] === undefined ? 5 : Number(m[2]);
  // Anchor scale maps O5..M5 to indices 0..12 in half-class steps.
  const s = Math.max(0, Math.min(SPECT_BV.length - 1, (cls + sub / 10 - 0.5) * 2));
  const i = Math.min(SPECT_BV.length - 2, Math.floor(s));
  const frac = s - i;
  return SPECT_BV[i] + frac * (SPECT_BV[i + 1] - SPECT_BV[i]);
}

export function starRgb(ci, spect, out = [0, 0, 0]) {
  const bv = Number.isFinite(ci) ? ci : spectralToBv(spect);
  if (bv === null) {
    out[0] = 1;
    out[1] = 1;
    out[2] = 1;
    return out;
  }
  return kelvinToLinearRgb(bvToKelvin(bv), out);
}
