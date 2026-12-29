import * as THREE from 'three';
import { LAYERS, OVERLAY } from './layers.js';

const RING_PX = 22; // CSS px

const vertexShader = /* glsl */ `
  uniform float uSize;
  void main() {
    gl_PointSize = uSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Ring drawn in device pixels so its stroke stays a hairline at any pixel ratio.
const fragmentShader = /* glsl */ `
  uniform float uSize;
  uniform float uPixelRatio;
  void main() {
    float r = length(gl_PointCoord - 0.5) * uSize;
    float edge = abs(r - (0.5 * uSize - 1.5 * uPixelRatio));
    float a = 1.0 - smoothstep(0.4 * uPixelRatio, 0.4 * uPixelRatio + 1.0, edge);
    if (a <= 0.0) discard;
    gl_FragColor = vec4(vec3(0.80, 0.81, 0.83), a * 0.85);
  }
`;

export function createSelectionMarker(catalog) {
  const uniforms = { uSize: { value: RING_PX }, uPixelRatio: { value: 1 } };
  const attribute = new THREE.BufferAttribute(new Float32Array(3), 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', attribute);
  const object = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({ ...OVERLAY, uniforms, vertexShader, fragmentShader }),
  );
  object.renderOrder = LAYERS.MARKER;
  object.frustumCulled = false;
  object.visible = false;

  const v = [0, 0, 0];
  let index = -1;
  function moved() {
    if (index < 0) return;
    catalog.positionOf(index, v);
    attribute.setXYZ(0, v[0], v[1], v[2]);
    attribute.needsUpdate = true;
  }

  return {
    object,
    moved,
    set(selection) {
      index = selection && selection.kind === 'star' ? selection.index : -1;
      object.visible = index >= 0;
      moved();
    },
    setPixelRatio(r) {
      uniforms.uPixelRatio.value = r;
      uniforms.uSize.value = RING_PX * r;
    },
  };
}
