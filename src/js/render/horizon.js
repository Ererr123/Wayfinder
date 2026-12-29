import * as THREE from 'three';
import { twilightZenith } from '../astro/atmosphere.js';
import { azAltToWorld } from '../astro/frames.js';
import { nightLuminance } from '../astro/night-sky.js';
import { horizonProfile } from './horizon-profile.js';
import { LAYERS, OVERLAY } from './layers.js';

const SKIRT_ALT = -30; // deg; below this a fan closes to the nadir

// The whole ground is one static mesh: ridge ring, skirt ring, nadir.
export function createHorizon() {
  const profile = horizonProfile();
  const n = profile.length;
  const index = new Uint16Array(n * 9);
  const nadir = 2 * n;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n; // last column reuses the first vertices, so az 0 has no seam
    index.set([i, n + i, j, j, n + i, n + j, n + i, nadir, n + j], i * 9);
  }
  const indexAttribute = new THREE.BufferAttribute(index, 1);

  function ground(altitudeAt) {
    const positions = new Float32Array((2 * n + 1) * 3);
    const v = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const az = (360 * i) / n;
      positions.set(azAltToWorld(az, altitudeAt(i), v), i * 3);
      positions.set(azAltToWorld(az, SKIRT_ALT, v), (n + i) * 3);
    }
    positions.set([0, -1, 0], nadir * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(indexAttribute);
    return geometry;
  }
  const wooded = ground((i) => profile[i]);
  const flat = ground(() => 0); // landscape off: the ground stays, so nothing below shows

  const material = new THREE.MeshBasicMaterial({
    ...OVERLAY,
    side: THREE.DoubleSide,
    forceSinglePass: true, // otherwise a transparent double-sided mesh costs two draw calls
  });
  const object = new THREE.Mesh(wooded, material);
  object.renderOrder = LAYERS.HORIZON;
  object.frustumCulled = false;

  let landscape = true;
  return {
    object,
    get profile() { return landscape ? profile : null; },
    setLandscape(on) {
      landscape = on;
      object.geometry = on ? wooded : flat;
    },
    // Follows the light of the sky as a dim share of it; with no air there is no skylight.
    setLight(sunAltDeg, bortle, atmosphere, moonZenith = 0) {
      const l = atmosphere
        ? Math.max(0.006, 0.25 * nightLuminance(90, bortle) + 0.12 * twilightZenith(sunAltDeg) + 0.12 * moonZenith)
        : 0.006;
      material.color.setRGB(l, l, l);
    },
  };
}
