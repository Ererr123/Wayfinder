// The scene renders into one linear half-float target; a final pass turns it into a picture.
import * as THREE from 'three';
import { BLOOM, createBloom } from './bloom.js';
import { f } from './glsl.js';
import { TONE_GLSL } from './tone-map.js';

const vertexShader = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uScene;
  uniform sampler2D uBloom;
  uniform vec2 uSize; // canvas, device px
  uniform float uNightVision;
  ${TONE_GLSL}

  // Interleaved gradient noise (Jimenez): high-frequency blue-noise-like dither hides 8-bit
  // banding in smooth skies without the clumpy "static filter" texture of white noise.
  float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  void main() {
    vec3 linear = texelFetch(uScene, ivec2(gl_FragCoord.xy), 0).rgb
      + ${f(BLOOM.strength)} * texture2D(uBloom, gl_FragCoord.xy / uSize).rgb;
    vec3 c = aces(linear);
    if (uNightVision > 0.5) c = nightRed(c);
    c = encodeSrgb(c);

    // Half-LSB dither masked out of near-black pixels so dark ground and night skies stay clean.
    float peak = max(c.r, max(c.g, c.b));
    float d = (ign(gl_FragCoord.xy) - 0.5) / 255.0 * smoothstep(0.0, 0.04, peak);
    c = max(vec3(0.0), c + (uNightVision > 0.5 ? vec3(d, 0.0, 0.0) : vec3(d)));
    gl_FragColor = vec4(c, 1.0);
  }
`;

// One oversized triangle and camera shared by every full-screen pass.
export function createFullscreen(renderer) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geometry);
  mesh.frustumCulled = false;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  return {
    material(shader, uniforms) {
      return new THREE.ShaderMaterial({
        uniforms, vertexShader, fragmentShader: shader,
        depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      });
    },
    // Resolves when the shader is linked, without stalling the page where the browser can
    // compile in parallel.
    compile(material, target) {
      const probe = new THREE.Mesh(geometry, material);
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target); // the program depends on what it draws into
      const ready = renderer.compileAsync(probe, camera);
      renderer.setRenderTarget(previous);
      return ready;
    },
    render(material, target) {
      mesh.material = material;
      renderer.setRenderTarget(target);
      renderer.render(mesh, camera);
    },
  };
}

export function createPost(renderer, fullscreen) {
  // Without a renderable half-float format the scene clips at 1 before tone mapping: highlights
  // are dull, a low Sun melts into a greenish patch and dark tones band. The sky lookup is log-encoded.
  const halfFloat = renderer.extensions.has('EXT_color_buffer_float')
    || renderer.extensions.has('EXT_color_buffer_half_float');
  const type = halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const black = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  black.needsUpdate = true;
  const uniforms = {
    uScene: { value: null }, uBloom: { value: black }, uSize: { value: new THREE.Vector2(1, 1) },
    uNightVision: { value: 0 },
  };
  // Clipped 8-bit values never reach the threshold, so bloom needs the half-float path.
  const bloom = halfFloat ? createBloom(renderer, fullscreen) : null;
  let glow = false;
  const final = fullscreen.material(fragmentShader, uniforms);
  let target = null;
  let wanted = -1;

  function allocate(width, height, samples) {
    target?.dispose();
    target = new THREE.WebGLRenderTarget(width, height, {
      type, samples, depthBuffer: false, stencilBuffer: false,
    });
    uniforms.uScene.value = target.texture;
  }

  return {
    // Device pixels. High-density screens hide aliasing on their own, so they skip MSAA.
    resize(width, height, pixelRatio) {
      uniforms.uSize.value.set(width, height);
      bloom?.resize(width, height, pixelRatio);
      const samples = pixelRatio < 1.5 ? 4 : 0;
      if (samples === wanted) {
        target.setSize(width, height);
        return;
      }
      wanted = samples;
      allocate(width, height, samples);
      if (samples === 0) return;
      const gl = renderer.getContext();
      renderer.setRenderTarget(target);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) allocate(width, height, 0);
      renderer.setRenderTarget(null);
    },
    get target() { return target; },
    setNightVision(on) { uniforms.uNightVision.value = on ? 1 : 0; },
    setBloom(on) {
      glow = on && bloom !== null;
      uniforms.uBloom.value = glow ? bloom.texture : black;
    },
    // Returns the number of passes drawn.
    present() {
      const passes = glow ? bloom.render(target) : 0;
      fullscreen.render(final, null);
      return passes + 1;
    },
  };
}
