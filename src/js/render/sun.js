import * as THREE from 'three';
import { LAYERS, OVERLAY } from './layers.js';

const vertexShader = /* glsl */ `
  uniform float uPixelRatio;
  void main() {
    gl_PointSize = 38.0 * uPixelRatio;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float disc = 1.0 - smoothstep(0.0, 0.22, d);
    float halo = 1.0 - smoothstep(0.18, 0.50, d);
    float a = clamp(disc + halo * 0.45, 0.0, 1.0);
    vec3 col = mix(vec3(1.00, 0.90, 0.55), vec3(1.00, 0.98, 0.85), disc);
    gl_FragColor = vec4(col, a);
  }
`;

export function createSun() {
  const uniforms = { uPixelRatio: { value: 1 } };
  const attribute = new THREE.BufferAttribute(new Float32Array([1, 0, 0]), 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', attribute);
  const object = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({ ...OVERLAY, uniforms, vertexShader, fragmentShader }),
  );
  object.renderOrder = LAYERS.BODIES;
  object.frustumCulled = false;
  return {
    object,
    setPosition(v) {
      attribute.setXYZ(0, v[0], v[1], v[2]);
      attribute.needsUpdate = true;
    },
    setPixelRatio(r) { uniforms.uPixelRatio.value = r; },
  };
}
