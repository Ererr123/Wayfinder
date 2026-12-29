import * as THREE from 'three';
import { EXTINCTION_GLSL, f } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';
import { STAR, STAR_GLSL, STAR_PROFILE_GLSL } from './star-appearance.js';

const WHITEN = 0.25; // mix towards white: eyes see star colours as tints, not paint

const vertexShader = /* glsl */ `
  attribute float aMag;
  attribute vec3 aColor;
  #ifdef STEADY
  attribute float aFade;     // planet point weight (1 - w) during cross-fade to disc
  #endif
  uniform float uLimit;      // faintest magnitude drawn now
  uniform float uFovLimit;   // faintest the field of view allows, which sets exposure
  uniform float uPixelRatio;
  uniform float uMaxPoint;
  uniform float uExtinction; // 0 with the atmosphere off
  uniform float uTwinkle;
  uniform float uTime;
  uniform vec3 uMoonDir;     // EQJ unit vector
  uniform float uMoonChord;  // 2 * sin(r / 2); <= 0 disables occultation
  varying vec3 vColor;
  varying vec3 vHalo;
  varying float vPeak;
  varying float vSpike;
  varying float vRadius; // CSS px
  varying float vSize;   // CSS px

  ${EXTINCTION_GLSL}
  ${STAR_GLSL}

  void main() {
    // Chord comparison avoids float32 dot-product collapse at quarter-degree radii.
    if (uMoonChord > 0.0 && length(position - uMoonDir) < uMoonChord) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }

    float fade = 1.0;
    #ifdef STEADY
    fade = aFade;
    if (fade <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
    #endif

    vec3 world = mat3(modelMatrix) * position;
    float altDeg = degrees(asin(clamp(world.y, -1.0, 1.0)));
    float x = mix(1.0, airmass(altDeg), uExtinction);
    float extinction = K_RGB.g * (x - 1.0);
    float effective = aMag + extinction;
    float shown = starShown(effective, uLimit);
    if (shown <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // outside clip space
      gl_PointSize = 0.0;
      return;
    }

    float peak = starPeak(effective);
    // Magnitudes are V-band, so colour is normalised to unit luminance and carries no flux.
    vec3 color = mix(aColor, vec3(1.0), ${f(WHITEN)});
    color /= dot(color, vec3(0.2126, 0.7152, 0.0722));
    vec3 halo = pow(mix(aColor, vec3(1.0), ${f(WHITEN)}), vec3(${f(STAR.haloSaturation)}));
    halo /= dot(halo, vec3(0.2126, 0.7152, 0.0722));
    vec3 reddening = pow(vec3(10.0), -0.4 * (K_RGB - K_RGB.g) * (x - 1.0));
    color *= reddening;
    halo *= reddening;

    #ifndef STEADY
    // Scintillation grows with the path through the air. Whole-mHz rates wrap cleanly with uTime.
    float depth = uTwinkle * min(0.5, 0.04 * pow(x, 1.5));
    vec3 phase = 6.2831853 * fract(position.xyz * vec3(127.1, 311.7, 74.7));
    float n = dot(sin(6.2831853 * vec3(3.1, 5.3, 8.7) * uTime + phase), vec3(1.0 / 3.0));
    peak *= 1.0 + depth * n;
    #endif

    vRadius = starRadius(peak);
    gl_PointSize = min(2.0 * vRadius * uPixelRatio, uMaxPoint);
    vSize = gl_PointSize / uPixelRatio;
    vColor = color;
    vHalo = halo;
    vPeak = peak * shown * fade;
    #ifdef STEADY
    vSpike = 0.0;
    #else
    // Spikes follow catalogue magnitude, so only the few brightest ever have them.
    vSpike = vPeak * ${f(STAR.spikeShare)}
      * (1.0 - smoothstep(${f(STAR.spikeFull)}, ${f(STAR.spikeFadeStart)}, aMag));
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vHalo;
  varying float vPeak;
  varying float vSpike;
  varying float vRadius;
  varying float vSize;

  ${STAR_PROFILE_GLSL}

  void main() {
    vec2 p = (gl_PointCoord - 0.5) * vSize;
    float r = length(p);
    float window = starWindow(r, vRadius);
    vec3 light = vColor * (vPeak * starCore(r)) + vHalo * (vPeak * starWing(r, window));
    if (vSpike > 0.0) light += vColor * (vSpike * starSpike(p, r, window));
    gl_FragColor = vec4(light, 1.0);
  }
`;

// Shared by stars and planet/moon points (with steady: true for no scintillation or spikes).
export function createStarShaderMaterial({ steady = false, uniforms }) {
  return new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader,
    fragmentShader,
    defines: steady ? { STEADY: '' } : {},
  });
}

// One Points object (one draw call) per catalog tier, all sharing a material.
export function createStarLayer(tiers, maxPointSize) {
  const uniforms = {
    uLimit: { value: 6.5 },
    uFovLimit: { value: 6.5 },
    uPixelRatio: { value: 1 },
    uMaxPoint: { value: maxPointSize },
    uExtinction: { value: 1 },
    uTwinkle: { value: 0 },
    uTime: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(1, 0, 0) },
    uMoonChord: { value: -1 },
  };
  const material = createStarShaderMaterial({ steady: false, uniforms });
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
    setLimits(limit, fovLimit) {
      uniforms.uLimit.value = limit;
      uniforms.uFovLimit.value = fovLimit;
    },
    setAir(extinction, twinkle) {
      uniforms.uExtinction.value = extinction ? 1 : 0;
      uniforms.uTwinkle.value = twinkle ? 1 : 0;
    },
    setMoon(dir, chord) {
      uniforms.uMoonDir.value.set(dir[0], dir[1], dir[2]);
      uniforms.uMoonChord.value = chord;
    },
    setTime(seconds) { uniforms.uTime.value = seconds; },
    setVisible(v) { material.visible = v; },
    setPixelRatio(r) { uniforms.uPixelRatio.value = r; },
    moved() {
      for (let i = 0; i < objects.length; i++) objects[i].geometry.attributes.position.needsUpdate = true;
    },
  };
}
