import * as THREE from 'three';
import { LAYERS, OVERLAY } from './layers.js';

export function magToSize(mag) {
  return Math.max(1.4, 9.5 - mag * 1.9);
}

const vertexShader = /* glsl */ `
  attribute float size;
  attribute vec3 aColor;
  uniform float uPixelRatio;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    gl_PointSize = size * uPixelRatio; // size is in CSS px, so stars match across displays
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uNightFade;
  varying vec3 vColor;
  void main() {
    float dist = length(gl_PointCoord - 0.5);
    if (dist > 0.5) discard;
    float core = 1.0 - smoothstep(0.0, 0.15, dist);
    float halo = 1.0 - smoothstep(0.12, 0.50, dist);
    float a = clamp(core + halo * 0.55, 0.0, 1.0) * uNightFade;
    gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.45), a);
  }
`;

// One Points object (one draw call) per catalog tier, all sharing a material.
export function createStarLayer(tiers) {
  const uniforms = { uNightFade: { value: 1 }, uPixelRatio: { value: 1 } };
  const material = new THREE.ShaderMaterial({ ...OVERLAY, uniforms, vertexShader, fragmentShader });

  const objects = tiers.map((tier) => {
    const sizes = new Float32Array(tier.count);
    for (let i = 0; i < tier.count; i++) sizes[i] = magToSize(tier.mag[i]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(tier.pos, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(tier.rgb, 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1));
    const points = new THREE.Points(geometry, material);
    points.renderOrder = LAYERS.STARS;
    points.frustumCulled = false;
    return points;
  });

  return {
    objects,
    setNightFade(f) { uniforms.uNightFade.value = f; },
    setPixelRatio(r) { uniforms.uPixelRatio.value = r; },
    moved() {
      for (let i = 0; i < objects.length; i++) objects[i].geometry.attributes.position.needsUpdate = true;
    },
  };
}
