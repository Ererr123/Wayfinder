import * as THREE from 'three';
import { LAYERS, OVERLAY } from './layers.js';

const EQUATOR_SEGMENTS = 256;
// Linear scene luminance added over the sky; both stay far below the stars.
const FIGURE_LIGHT = 0.045;
const EQUATOR_LIGHT = 0.02;

// Guides fade with the stars they annotate; a fully faded one is skipped altogether.
function fader(object) {
  return (f) => {
    object.material.opacity = f;
    object.visible = f > 0;
  };
}

function guideMaterial(light) {
  const material = new THREE.LineBasicMaterial({ ...OVERLAY, blending: THREE.AdditiveBlending });
  material.color.setRGB(light * 0.92, light, light * 1.12);
  return material;
}

export function createConstellationLines(catalog, figures) {
  const ends = []; // global star indices, two per segment
  for (const figure of figures) {
    for (const [hipA, hipB] of figure.lines) {
      const a = catalog.indexOfHip(hipA);
      const b = catalog.indexOfHip(hipB);
      if (a >= 0 && b >= 0) ends.push(a, b);
    }
  }

  const positions = new Float32Array(ends.length * 3);
  const attribute = new THREE.BufferAttribute(positions, 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', attribute);
  const object = new THREE.LineSegments(geometry, guideMaterial(FIGURE_LIGHT));
  object.renderOrder = LAYERS.LINES;
  object.frustumCulled = false;

  const v = [0, 0, 0];
  function moved() {
    for (let i = 0; i < ends.length; i++) {
      catalog.positionOf(ends[i], v);
      attribute.setXYZ(i, v[0], v[1], v[2]);
    }
    attribute.needsUpdate = true;
  }
  moved();

  return { object, moved, setNightFade: fader(object) };
}

// Celestial equator of date: the z = 0 circle of the EQD frame.
export function createEquator() {
  const positions = new Float32Array((EQUATOR_SEGMENTS + 1) * 3);
  for (let i = 0; i <= EQUATOR_SEGMENTS; i++) {
    const a = (i / EQUATOR_SEGMENTS) * Math.PI * 2;
    positions[i * 3] = Math.cos(a);
    positions[i * 3 + 1] = Math.sin(a);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const object = new THREE.Line(geometry, guideMaterial(EQUATOR_LIGHT));
  object.renderOrder = LAYERS.GRID;
  object.frustumCulled = false;
  return { object, setNightFade: fader(object) };
}
