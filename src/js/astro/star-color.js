// Spectral-class tint. M2 replaces this with B-V based colour.
const CLASS_RGB = {
  O: [0.72, 0.82, 1.0],
  B: [0.82, 0.91, 1.0],
  A: [1.0, 1.0, 1.0],
  F: [1.0, 0.98, 0.88],
  G: [1.0, 0.94, 0.65],
  K: [1.0, 0.78, 0.44],
  M: [1.0, 0.56, 0.36],
};
const UNKNOWN_RGB = [1, 1, 1];

export function spectralRgb(spect, out) {
  const rgb = CLASS_RGB[spect?.charAt(0).toUpperCase()] ?? UNKNOWN_RGB;
  out[0] = rgb[0];
  out[1] = rgb[1];
  out[2] = rgb[2];
  return out;
}
