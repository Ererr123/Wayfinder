// Display transform: ACES (Stephen Hill's fit), optional night-vision red, sRGB. Pure.
import { f, vec3 } from './glsl.js';

export const ACES_IN = [
  [0.59719, 0.35458, 0.04823],
  [0.07600, 0.90834, 0.01566],
  [0.02840, 0.13383, 0.83777],
];
export const ACES_OUT = [
  [1.60475, -0.53108, -0.07367],
  [-0.10208, 1.10813, -0.00605],
  [-0.00327, -0.07276, 1.07602],
];
const RRT = [0.0245786, 0.000090537, 0.983729, 0.4329510, 0.238081];
export const NIGHT_VISION_GAIN = 0.8;
const LUMA = [0.2126, 0.7152, 0.0722];

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const fit = (v) => (v * (v + RRT[0]) - RRT[1]) / (v * (RRT[2] * v + RRT[3]) + RRT[4]);
const encode = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

// CPU twin of TONE_GLSL (without dither): linear scene values to encoded display values 0..1.
export function toDisplay(rgb, out, nightVision = false) {
  const v = ACES_IN.map((row) => fit(dot(row, rgb)));
  const c = ACES_OUT.map((row) => Math.min(1, Math.max(0, dot(row, v))));
  const shown = nightVision ? [NIGHT_VISION_GAIN * dot(c, LUMA), 0, 0] : c;
  for (let i = 0; i < 3; i++) out[i] = encode(shown[i]);
  return out;
}

const invert = ([[a, b, c], [d, e, f_], [g, h, i]]) => {
  const x = e * i - f_ * h, y = f_ * g - d * i, z = d * h - e * g;
  const det = a * x + b * y + c * z;
  return [
    [x, c * h - b * i, b * f_ - c * e],
    [y, a * i - c * g, c * d - a * f_],
    [z, b * g - a * h, a * e - b * d],
  ].map((row) => row.map((v) => v / det));
};
const ACES_IN_INV = invert(ACES_IN);
const ACES_OUT_INV = invert(ACES_OUT);
const decode = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const unfit = (y) => {
  const a = RRT[2] * y - 1, b = RRT[3] * y - RRT[0], c = RRT[4] * y + RRT[1];
  return (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a);
};
const CLIPPED = 1.03; // a full channel aims past white, so that it survives rounding

// Inverse of toDisplay: the scene colour that shows as `rgb` (0..255). Not for pure white,
// which has no finite answer.
export function fromDisplay(rgb, out) {
  const target = rgb.map((v) => (v >= 255 ? CLIPPED : decode(v / 255)));
  const v = ACES_OUT_INV.map((row) => unfit(dot(row, target)));
  for (let i = 0; i < 3; i++) out[i] = dot(ACES_IN_INV[i], v);
  return out;
}

const matrixGlsl = (name, rows) => `vec3 ${name}(vec3 c) {
    return vec3(${rows.map((r) => `dot(${vec3(r)}, c)`).join(', ')});
  }`;

export const TONE_GLSL = /* glsl */ `
  ${matrixGlsl('acesIn', ACES_IN)}
  ${matrixGlsl('acesOut', ACES_OUT)}

  vec3 aces(vec3 c) {
    vec3 v = acesIn(c);
    v = (v * (v + ${f(RRT[0])}) - ${f(RRT[1])}) / (v * (${f(RRT[2])} * v + ${f(RRT[3])}) + ${f(RRT[4])});
    return clamp(acesOut(v), 0.0, 1.0);
  }

  vec3 nightRed(vec3 c) {
    return vec3(${f(NIGHT_VISION_GAIN)} * dot(c, ${vec3(LUMA)}), 0.0, 0.0);
  }

  vec3 encodeSrgb(vec3 c) {
    return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, 12.92 * c, step(c, vec3(0.0031308)));
  }
`;
