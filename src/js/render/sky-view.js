// GPU sky-view lookup: the twin of singleScatter() in astro/atmosphere.js, generated from its
// constants. RGB = Rayleigh in-scatter, A = Mie in-scatter (red); no phase functions.
import * as THREE from 'three';
import { ATMOSPHERE as A } from '../astro/atmosphere.js';
import { f, vec3 } from './glsl.js';

const WIDTH = 128; // azimuth from the Sun, 0..180 deg, linear
const HEIGHT = 64; // altitude, sqrt(alt / 90), for resolution at the horizon
const REDRAW_DEG = 0.02;
// Without half floats the lookup is stored as log2, which keeps both the 700s near a low Sun
// and the faint twilight values in 8 bits.
const LOG_LO = -12;
const LOG_HI = 10;

export const SKY_VIEW_CODEC_GLSL = /* glsl */ `
  vec4 encodeLookup(vec4 v) {
  #ifdef LOG_LOOKUP
    return clamp((log2(max(v, vec4(1e-9))) - ${f(LOG_LO)}) / ${f(LOG_HI - LOG_LO)}, 0.0, 1.0);
  #else
    return v;
  #endif
  }
  vec4 decodeLookup(vec4 e) {
  #ifdef LOG_LOOKUP
    return exp2(e * ${f(LOG_HI - LOG_LO)} + ${f(LOG_LO)}) * step(vec4(0.5 / 255.0), e);
  #else
    return e;
  #endif
  }
`;

// Texel centres land exactly on both ends of each axis, so the zenith needs no extrapolation.
export const SKY_VIEW_UV_GLSL = /* glsl */ `
  vec2 skyViewUv(float relAz, float alt) { // radians, alt >= 0
    vec2 t = vec2(relAz / PI, sqrt(alt / (0.5 * PI)));
    return (0.5 + clamp(t, 0.0, 1.0) * vec2(${f(WIDTH - 1)}, ${f(HEIGHT - 1)})) / vec2(${f(WIDTH)}, ${f(HEIGHT)});
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uSunAlt; // radians
  ${SKY_VIEW_CODEC_GLSL}

  const float GROUND = ${f(A.groundRadius)};
  const float TOP = ${f(A.topRadius)};
  const vec3 RAYLEIGH = ${vec3(A.rayleighScattering)};
  const vec3 OZONE = ${vec3(A.ozoneAbsorption)};
  const float MIE_SCATTERING = ${f(A.mieScattering)};
  const float MIE_EXTINCTION = ${f(A.mieScattering)} + ${f(A.mieAbsorption)};

  // Rayleigh, Mie and ozone densities at height h (km).
  vec3 density(float h) {
    return vec3(
      exp(-h / ${f(A.rayleighScaleHeight)}),
      exp(-h / ${f(A.mieScaleHeight)}),
      max(0.0, 1.0 - abs(h - ${f(A.ozoneCentre)}) / ${f(A.ozoneHalfWidth)}));
  }

  // Columns towards the Sun from radius r; returns the fraction the Earth's limb lets through.
  float sunPath(float r, float mu, out vec3 columns) {
    float visible = 1.0;
    if (mu < 0.0) {
      float perigee = r * sqrt(max(0.0, 1.0 - mu * mu)) - GROUND;
      visible = smoothstep(${f(A.shadowPerigee[0])}, ${f(A.shadowPerigee[1])}, perigee);
    }
    columns = vec3(0.0);
    if (visible == 0.0) return 0.0;
    float len = -r * mu + sqrt(r * r * (mu * mu - 1.0) + TOP * TOP);
    float stepLen = len / ${f(A.sunSteps)};
    for (int i = 0; i < ${A.sunSteps}; i++) {
      float t = (float(i) + 0.5) * stepLen;
      float h = max(0.0, sqrt(r * r + t * t + 2.0 * r * t * mu) - GROUND);
      columns += density(h) * stepLen;
    }
    return visible;
  }

  void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5) / vec2(${f(WIDTH - 1)}, ${f(HEIGHT - 1)});
    float relAz = uv.x * 3.141592653589793;
    float alt = uv.y * uv.y * 1.5707963267948966;
    float vx = cos(alt) * cos(relAz);
    float vz = sin(alt);
    float sz = sin(uSunAlt);
    float viewDotSun = vx * cos(uSunAlt) + vz * sz;
    float r0 = GROUND + ${f(A.observerHeight)};
    float tMax = -r0 * vz + sqrt(r0 * r0 * (vz * vz - 1.0) + TOP * TOP);

    vec4 result = vec4(0.0);
    vec3 column = vec3(0.0); // observer to the start of the segment
    for (int i = 0; i < ${A.viewSteps}; i++) {
      float a = float(i) / ${f(A.viewSteps)};
      float b = (float(i) + 1.0) / ${f(A.viewSteps)};
      float m = (float(i) + 0.5) / ${f(A.viewSteps)};
      float start = tMax * a * a;
      float end = tMax * b * b;
      float t = tMax * m * m;
      float r = sqrt(r0 * r0 + t * t + 2.0 * r0 * t * vz);
      vec3 d = density(max(0.0, r - GROUND));
      vec3 sunColumns;
      float visible = sunPath(r, (r0 * sz + t * viewDotSun) / r, sunColumns);
      if (visible > 0.0) {
        vec3 total = column + d * (t - start) + sunColumns;
        vec3 lit = exp(-(total.x * RAYLEIGH + total.y * MIE_EXTINCTION + total.z * OZONE))
          * visible * (end - start) * ${f(A.sunIrradiance)};
        result.rgb += lit * d.x * RAYLEIGH;
        result.a += lit.r * d.y * MIE_SCATTERING;
      }
      column += d * (end - start);
    }
    gl_FragColor = encodeLookup(result);
  }
`;

// One lookup per light source; M5 adds a second instance for the Moon.
export function createSkyView(renderer, fullscreen) {
  const uniforms = { uSunAlt: { value: 0 } };
  const material = fullscreen.material(fragmentShader, uniforms);
  const halfFloat = renderer.extensions.has('EXT_color_buffer_float')
    || renderer.extensions.has('EXT_color_buffer_half_float');
  if (!halfFloat) material.defines = { LOG_LOOKUP: '' };
  const target = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
    type: halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
  });
  let drawnAlt = Infinity;

  return {
    texture: target.texture,
    encoded: !halfFloat,
    invalidate() { drawnAlt = Infinity; },
    // Returns true if it drew. The lookup depends on Sun altitude alone.
    update(sunAltDeg) {
      if (Math.abs(sunAltDeg - drawnAlt) <= REDRAW_DEG) return false;
      drawnAlt = sunAltDeg;
      uniforms.uSunAlt.value = (sunAltDeg * Math.PI) / 180;
      fullscreen.render(material, target);
      return true;
    },
  };
}
