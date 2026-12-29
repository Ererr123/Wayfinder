import { DEG } from './frames.js';

// Extinction coefficients (mag per airmass) in linear sRGB bands; V = 0.20.
export const K_RGB = Object.freeze([0.13, 0.20, 0.30]);

// Kasten & Young (1989) airmass; clamped at the horizon so negative altitudes stay finite.
export function airmass(altDeg) {
  const h = Math.max(0, altDeg);
  return 1 / (Math.sin(h * DEG) + 0.50572 * Math.pow(h + 6.07995, -1.6364));
}

// Subtract 1 because naked-eye limits are quoted for the zenith, which already includes one airmass.
export function extinctionMag(altDeg) {
  return K_RGB[1] * (airmass(altDeg) - 1);
}
