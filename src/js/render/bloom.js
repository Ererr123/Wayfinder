// Selective bloom: only what is far brighter than any sky (the brightest stars, the Sun and the
// glare at its limb) spreads. A short chain of small targets, 9 passes.
import * as THREE from 'three';
import { f, vec3 } from './glsl.js';

export const BLOOM = Object.freeze({
  // Scene luminance. Luminance, not the largest channel: the sky beside a setting Sun has a red
  // of 6 and a luminance near 2, and must not glow.
  threshold: 3.0,
  knee: 0.5,
  ceiling: 64, // keeps a single texel from flashing as it crosses the sample grid
  weights: Object.freeze([0.25, 0.30, 0.20, 0.15, 0.10]), // fine to coarse
  strength: 0.6,
});

// Size of each level for a scene of the given device pixels. Dense screens start at a quarter.
export function bloomSizes(width, height, pixelRatio) {
  const first = pixelRatio < 1.5 ? 2 : 4;
  return BLOOM.weights.map((_, i) => [
    Math.max(1, Math.round(width / (first * 2 ** i))),
    Math.max(1, Math.round(height / (first * 2 ** i))),
  ]);
}

// Four bilinear taps one source texel out, so a 4x4 block is averaged.
const gather = /* glsl */ `
  uniform sampler2D uSource;
  uniform vec2 uTexel; // one source texel
  uniform vec2 uSize;  // target size
  vec3 tap(vec2 uv) { return texture2D(uSource, uv).rgb; }
`;

const prefilterShader = /* glsl */ `
  ${gather}
  vec3 capped(vec2 uv) { return min(tap(uv), vec3(${f(BLOOM.ceiling)})); }
  void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    vec3 c = 0.25 * (capped(uv + uTexel) + capped(uv - uTexel)
      + capped(uv + vec2(uTexel.x, -uTexel.y)) + capped(uv + vec2(-uTexel.x, uTexel.y)));
    float l = dot(c, ${vec3([0.2126, 0.7152, 0.0722])});
    float soft = clamp(l - ${f(BLOOM.threshold - BLOOM.knee)}, 0.0, ${f(2 * BLOOM.knee)});
    float excess = max(soft * soft / ${f(4 * BLOOM.knee)}, l - ${f(BLOOM.threshold)});
    gl_FragColor = vec4(c * (excess / max(l, 1e-4)), 1.0);
  }
`;

const downShader = /* glsl */ `
  ${gather}
  void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    gl_FragColor = vec4(0.25 * (tap(uv + uTexel) + tap(uv - uTexel)
      + tap(uv + vec2(uTexel.x, -uTexel.y)) + tap(uv + vec2(-uTexel.x, uTexel.y))), 1.0);
  }
`;

// 3x3 tent of the coarser level, added onto the finer one by blending.
const upShader = /* glsl */ `
  ${gather}
  uniform float uScale;
  void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    vec3 c = 4.0 * tap(uv)
      + 2.0 * (tap(uv + vec2(uTexel.x, 0.0)) + tap(uv - vec2(uTexel.x, 0.0))
        + tap(uv + vec2(0.0, uTexel.y)) + tap(uv - vec2(0.0, uTexel.y)))
      + tap(uv + uTexel) + tap(uv - uTexel)
      + tap(uv + vec2(uTexel.x, -uTexel.y)) + tap(uv + vec2(-uTexel.x, uTexel.y));
    gl_FragColor = vec4(c * (uScale / 16.0), 1.0);
  }
`;

export function createBloom(renderer, fullscreen) {
  const uniforms = () => ({
    uSource: { value: null }, uTexel: { value: new THREE.Vector2() }, uSize: { value: new THREE.Vector2() },
  });
  const prefilter = fullscreen.material(prefilterShader, uniforms());
  const down = fullscreen.material(downShader, uniforms());
  // The level underneath is kept, scaled by its weight, through the blend constant.
  const ups = BLOOM.weights.slice(0, -1).map((weight, i) => {
    const u = uniforms();
    u.uScale = { value: i === BLOOM.weights.length - 2 ? BLOOM.weights[i + 1] : 1 };
    const material = fullscreen.material(upShader, u);
    Object.assign(material, {
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.ConstantAlphaFactor,
      blendAlpha: weight,
    });
    return material;
  });
  const levels = BLOOM.weights.map(() => new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false,
  }));

  function pass(material, source, sourceWidth, sourceHeight, target) {
    const u = material.uniforms;
    u.uSource.value = source;
    u.uTexel.value.set(1 / sourceWidth, 1 / sourceHeight);
    u.uSize.value.set(target.width, target.height);
    fullscreen.render(material, target);
  }

  return {
    texture: levels[0].texture,
    resize(width, height, pixelRatio) {
      bloomSizes(width, height, pixelRatio).forEach(([w, h], i) => levels[i].setSize(w, h));
    },
    // `scene` is the linear render target. Returns the number of passes drawn.
    render(scene) {
      pass(prefilter, scene.texture, scene.width, scene.height, levels[0]);
      for (let i = 1; i < levels.length; i++) {
        const from = levels[i - 1];
        pass(down, from.texture, from.width, from.height, levels[i]);
      }
      const autoClear = renderer.autoClear;
      renderer.autoClear = false; // the upsamples add to what is there
      for (let i = levels.length - 2; i >= 0; i--) {
        const from = levels[i + 1];
        pass(ups[i], from.texture, from.width, from.height, levels[i]);
      }
      renderer.autoClear = autoClear;
      return 2 * levels.length - 1;
    },
  };
}
