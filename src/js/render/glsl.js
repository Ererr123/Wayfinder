// Helpers that print JS constants into GLSL, so each number is typed in one place only.
import { K_RGB, KASTEN_YOUNG } from '../astro/extinction.js';

export function f(x) {
  const s = String(x);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

export const vec3 = (a) => `vec3(${a.map(f).join(', ')})`;

// Twin of airmass() in astro/extinction.js, built from the same constants.
export const EXTINCTION_GLSL = /* glsl */ `
  const vec3 K_RGB = ${vec3(K_RGB)};
  float airmass(float altDeg) {
    float h = max(0.0, altDeg);
    return 1.0 / (sin(radians(h)) + ${f(KASTEN_YOUNG.a)} * pow(h + ${f(KASTEN_YOUNG.b)}, -${f(KASTEN_YOUNG.c)}));
  }
`;
