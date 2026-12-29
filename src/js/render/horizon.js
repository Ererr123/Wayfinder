import * as THREE from 'three';
import { azAltToWorld } from '../astro/frames.js';
import { horizonProfile } from './horizon-profile.js';
import { LAYERS, OVERLAY } from './layers.js';

const SKIRT_ALT = -30; // deg; below this a fan closes to the nadir

// The whole ground is one static mesh: ridge ring, skirt ring, nadir.
export function createHorizon() {
  const profile = horizonProfile();
  const n = profile.length;
  const positions = new Float32Array((2 * n + 1) * 3);
  const index = new Uint16Array(n * 9);
  const nadir = 2 * n;
  const v = [0, 0, 0];

  for (let i = 0; i < n; i++) {
    const az = (360 * i) / n;
    positions.set(azAltToWorld(az, profile[i], v), i * 3);
    positions.set(azAltToWorld(az, SKIRT_ALT, v), (n + i) * 3);
    const j = (i + 1) % n; // last column reuses the first vertices, so az 0 has no seam
    index.set([i, n + i, j, j, n + i, n + j, n + i, nadir, n + j], i * 9);
  }
  positions.set([0, -1, 0], nadir * 3);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));

  const night = new THREE.Color(0x050608);
  const day = new THREE.Color(0x14171a);
  const material = new THREE.MeshBasicMaterial({
    ...OVERLAY,
    color: night.clone(),
    side: THREE.DoubleSide,
    forceSinglePass: true, // otherwise a transparent double-sided mesh costs two draw calls
  });
  const object = new THREE.Mesh(geometry, material);
  object.renderOrder = LAYERS.HORIZON;
  object.frustumCulled = false;

  return {
    object,
    profile,
    setSunAlt(deg) {
      material.color.lerpColors(night, day, THREE.MathUtils.smoothstep(deg, -6, 10));
    },
  };
}
