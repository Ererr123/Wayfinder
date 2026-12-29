import * as THREE from 'three';
import { LAYERS, OVERLAY } from './layers.js';
import { SUN_DIAMETER_DEG } from './sun-light.js';

const MIN_PX = 6;

const vertexShader = /* glsl */ `
  uniform float uSize;
  void main() {
    gl_PointSize = uSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uSize;
  uniform vec3 uColor;
  void main() {
    // Soft one-and-a-half pixel limb.
    float edge = 0.5 * uSize - 1.0 - length(gl_PointCoord - 0.5) * uSize;
    float a = smoothstep(-0.75, 0.75, edge);
    if (a <= 0.0) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

export function createSun() {
  const uniforms = { uSize: { value: MIN_PX }, uColor: { value: new THREE.Vector3() } };
  const attribute = new THREE.BufferAttribute(new Float32Array([1, 0, 0]), 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', attribute);
  // Alpha blended, not additive: adding to the aureole would wash a low Sun out to white.
  const object = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      ...OVERLAY, uniforms, vertexShader, fragmentShader,
    }),
  );
  object.renderOrder = LAYERS.BODIES;
  object.frustumCulled = false;

  return {
    object,
    setPosition(v) {
      attribute.setXYZ(0, v[0], v[1], v[2]);
      attribute.needsUpdate = true;
    },
    // All zero once the Earth hides the Sun; an alpha-blended black disc must not be drawn.
    setColor(rgb) {
      uniforms.uColor.value.set(rgb[0], rgb[1], rgb[2]);
      object.visible = rgb[0] + rgb[1] + rgb[2] > 0;
    },
    // Keeps the true angular size, with a floor so it never shrinks to a speck.
    setView(fovDeg, heightPx, pixelRatio) {
      const rad = Math.PI / 180;
      const px = (Math.tan((SUN_DIAMETER_DEG / 2) * rad) / Math.tan((fovDeg / 2) * rad)) * heightPx;
      uniforms.uSize.value = Math.max(MIN_PX, px) * pixelRatio + 2;
    },
  };
}
