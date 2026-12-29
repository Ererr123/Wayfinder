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
    gl_FragColor = vec4(vec3(0.89, 0.90, 0.93), a); // linear, luminance 0.9
  }
`;

// positionOf(selection, out) -> EQJ unit vector, or null when the object has no place in the sky.
export function createSelectionMarker(positionOf) {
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
  let selection = null;
  function moved() {
    object.visible = selection !== null && positionOf(selection, v) !== null;
    if (!object.visible) return;
    attribute.setXYZ(0, v[0], v[1], v[2]);
    attribute.needsUpdate = true;
  }

  return {
    object,
    moved,
    set(next) {
      selection = next;
      moved();
    },
    setPixelRatio(r) {
      uniforms.uPixelRatio.value = r;
      uniforms.uSize.value = RING_PX * r;
    },
  };
}
