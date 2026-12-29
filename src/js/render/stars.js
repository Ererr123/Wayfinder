import * as THREE from 'three';
import { LAYERS, OVERLAY } from './layers.js';

const STAR_SATURATION = 0.9;

const vertexShader = /* glsl */ `
  attribute float aMag;
  attribute vec3 aColor;
  uniform float uMagLimit;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlow;
  varying float vDisc;   // core diameter, device px
  varying float vSprite; // point size, device px

  void main() {
    float d = uMagLimit - aMag; // magnitudes above the faintest drawn
    if (d < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // outside clip space
      gl_PointSize = 0.0;
      return;
    }
    vColor = mix(vec3(1.0), aColor, ${STAR_SATURATION.toFixed(2)});
    // Faint stars differ by opacity, bright ones by size, so every magnitude reads differently.
    vAlpha = clamp(0.06 + 0.27 * d, 0.0, 1.0);
    vGlow = smoothstep(3.0, 7.0, d);
    float excess = max(d - 2.5, 0.0);
    vDisc = (1.5 + 0.6 * excess + 0.08 * excess * excess) * uPixelRatio;
    // Padding for the antialiased edge; only bright stars need room for a halo.
    vSprite = vDisc * (1.0 + 2.0 * vGlow) + 2.0;
    gl_PointSize = vSprite;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uNightFade;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vGlow;
  varying float vDisc;
  varying float vSprite;

  void main() {
    float r = length(gl_PointCoord - 0.5) * vSprite;
    // A one-pixel soft edge keeps tiny stars steady as they drift across the pixel grid.
    float core = 1.0 - smoothstep(0.5 * vDisc - 0.6, 0.5 * vDisc + 0.6, r);
    float x = r / vDisc;
    float halo = 0.38 * vGlow * exp(-2.5 * x * x) * (1.0 - smoothstep(0.35 * vSprite, 0.5 * vSprite, r));
    float a = min(core + halo, 1.0) * vAlpha * uNightFade;
    if (a <= 0.0) discard;
    gl_FragColor = vec4(vColor, a);
    #include <colorspace_fragment>
  }
`;

// One Points object (one draw call) per catalog tier, all sharing a material.
export function createStarLayer(tiers) {
  const uniforms = {
    uMagLimit: { value: 6.5 },
    uNightFade: { value: 1 },
    uPixelRatio: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader,
    fragmentShader,
  });
  const objects = [];

  function addTier(tier) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(tier.pos, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(tier.rgb, 3));
    geometry.setAttribute('aMag', new THREE.BufferAttribute(tier.mag, 1));
    const points = new THREE.Points(geometry, material);
    points.renderOrder = LAYERS.STARS;
    points.frustumCulled = false;
    objects.push(points);
    return points;
  }
  tiers.forEach(addTier);

  return {
    objects,
    addTier,
    setMagLimit(m) { uniforms.uMagLimit.value = m; },
    setVisible(v) { material.visible = v; },
    setNightFade(f) { uniforms.uNightFade.value = f; },
    setPixelRatio(r) { uniforms.uPixelRatio.value = r; },
    moved() {
      for (let i = 0; i < objects.length; i++) objects[i].geometry.attributes.position.needsUpdate = true;
    },
  };
}
