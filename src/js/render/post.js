// The scene renders into one linear half-float target; a final pass turns it into a picture.
import * as THREE from 'three';
import { TONE_GLSL } from './tone-map.js';

const vertexShader = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uScene;
  uniform float uNightVision;
  ${TONE_GLSL}

  // PCG hash: integer arithmetic, so the dither is identical on every GPU.
  float noise(uint seed) {
    uint s = seed * 747796405u + 2891336453u;
    uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return float(((w >> 22u) ^ w) >> 8u) / 16777216.0;
  }

  void main() {
    vec3 c = aces(texelFetch(uScene, ivec2(gl_FragCoord.xy), 0).rgb);
    if (uNightVision > 0.5) c = nightRed(c);
    c = encodeSrgb(c);

    // Triangular dither of one 8-bit step hides banding in the smooth sky. Constant in time.
    uvec2 p = uvec2(gl_FragCoord.xy);
    uint seed = p.x + p.y * 8192u;
    float d = (noise(seed) - noise(seed + 67108864u)) / 255.0;
    c += uNightVision > 0.5 ? vec3(d, 0.0, 0.0) : vec3(d);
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
  const uniforms = { uScene: { value: null }, uNightVision: { value: 0 } };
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
    present() { fullscreen.render(final, null); },
  };
}
