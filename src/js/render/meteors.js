// Instanced meteor streak layer: one draw call for all live streaks, hidden when empty.
// Input buffer matches astro/meteors.js STREAK_STRIDE = 8 in world frame (+X East, +Y Up, +Z South).
import * as THREE from 'three';
import { STREAK_STRIDE } from '../astro/meteors.js';
import { f, vec3 } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';
import { STAR_GLSL } from './star-appearance.js';

const CLIP_W = 0.01; // matches the sky camera's near plane

// Optical calibration in linear scene units (single HDR target, ACES + selective bloom at 3.0).
// Moving streaks spread energy over their trail, so peak is damped below stationary starPeak()
// and soft-rolled so rare bolides kiss bloom gently without turning into thick laser bars.
const METEOR = Object.freeze({
  peakScale: 0.45,
  maxPeak: 5.0,
  baseSigmaPx: 0.46,       // CSS px cross-section sigma for faint/typical streaks
  brightSigmaPx: 0.24,     // modest growth for bright fireballs only
  minSigmaDevicePx: 0.65,  // prevents 1-px aliasing/dropout on low-DPR screens
  quadSigmaPad: 4.0,       // Gaussian falls below 0.0004 before reaching quad edge
  trailPower: 1.9,         // smooth concave fade from bright head to zero at tail
  haloShare: 0.06,         // restrained optical aureole on bright fireballs only
  haloSigmaMult: 2.8,
});

// Unit-luminance Rec. 709 neutral warm-white head cooling slightly to off-white along the wake.
const HEAD_COLOR = [1.037, 0.996, 0.933];
const TAIL_COLOR = [1.009, 0.999, 0.988];

const vertexShader = /* glsl */ `
  attribute vec3 aHead; // world direction, unit
  attribute vec3 aTail; // world direction, unit
  attribute vec2 aMeta; // x = visual magnitude, y = fraction of life elapsed [0..1]

  uniform vec2 uViewport;   // CSS px
  uniform float uPixelRatio;
  uniform float uFovLimit;  // required by STAR_GLSL's starPeak()

  varying float vAlongPx;
  varying float vSegLen;
  varying float vU0;
  varying float vU1;
  varying float vAcrossPx;
  varying float vSigma;
  varying float vPeak;

  ${STAR_GLSL}

  void main() {
    vec4 clipTail = projectionMatrix * modelViewMatrix * vec4(aTail, 1.0);
    vec4 clipHead = projectionMatrix * modelViewMatrix * vec4(aHead, 1.0);

    if (clipTail.w < ${f(CLIP_W)} && clipHead.w < ${f(CLIP_W)}) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    // Track original [0=tail..1=head] parameters across near-plane clipping so brightness
    // gradient stays anchored to the true head rather than sliding onto the clip plane.
    float u0 = 0.0;
    float u1 = 1.0;
    if (clipTail.w < ${f(CLIP_W)}) {
      float t = (${f(CLIP_W)} - clipTail.w) / (clipHead.w - clipTail.w);
      clipTail = mix(clipTail, clipHead, t);
      u0 = t;
    } else if (clipHead.w < ${f(CLIP_W)}) {
      float t = (${f(CLIP_W)} - clipHead.w) / (clipTail.w - clipHead.w);
      clipHead = mix(clipHead, clipTail, t);
      u1 = 1.0 - t;
    }

    // Rapid ignition fade-in and smoother ablation fade-out prevent popping at birth/death.
    float life = clamp(aMeta.y, 0.0, 1.0);
    float env = smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.72, 1.0, life));
    float rawPeak = starPeak(aMeta.x) * ${f(METEOR.peakScale)};
    float peak = ${f(METEOR.maxPeak)} * rawPeak / (rawPeak + ${f(METEOR.maxPeak)}) * env;

    if (peak <= 0.0005) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec2 pxTail = (clipTail.xy / clipTail.w) * 0.5 * uViewport;
    vec2 pxHead = (clipHead.xy / clipHead.w) * 0.5 * uViewport;
    vec2 delta = pxHead - pxTail;
    float segLen = length(delta);
    // Safe tangent when a meteor travels nearly head-on from the radiant or just spawned.
    vec2 tangent = segLen > 1e-4 ? delta / segLen : vec2(1.0, 0.0);
    vec2 normal = vec2(-tangent.y, tangent.x);

    float bright = clamp(log2(1.0 + peak) * 0.35, 0.0, 1.0);
    float sigmaCss = ${f(METEOR.baseSigmaPx)} + ${f(METEOR.brightSigmaPx)} * bright;
    float sigma = max(sigmaCss, ${f(METEOR.minSigmaDevicePx)} / max(uPixelRatio, 0.5));
    float halfWidth = sigma * ${f(METEOR.quadSigmaPad)};

    // Pad past the unclipped head to draw a rounded leading point; pad behind the tail only
    // when the streak is sub-2px so head-on meteors stay circular rather than half-cut.
    float headPad = u1 < 0.999 ? 0.0 : halfWidth;
    float tailPad = u0 > 0.001 ? 0.0 : halfWidth * (1.0 - smoothstep(0.0, 2.0, segLen));

    float alongPx = position.x < 0.5 ? -tailPad : segLen + headPad;
    vec2 pointPx = pxTail + tangent * alongPx + normal * (position.y * halfWidth);
    float tSeg = segLen > 1e-4 ? clamp(alongPx / segLen, 0.0, 1.0) : 1.0;
    float ndcZ = mix(clipTail.z / clipTail.w, clipHead.z / clipHead.w, tSeg);

    gl_Position = vec4(pointPx * 2.0 / uViewport, ndcZ, 1.0);

    vAlongPx = alongPx;
    vSegLen = segLen;
    vU0 = u0;
    vU1 = u1;
    vAcrossPx = position.y * halfWidth;
    vSigma = sigma;
    vPeak = peak;
  }
`;

const fragmentShader = /* glsl */ `
  varying float vAlongPx;
  varying float vSegLen;
  varying float vU0;
  varying float vU1;
  varying float vAcrossPx;
  varying float vSigma;
  varying float vPeak;

  const vec3 HEAD_COLOR = ${vec3(HEAD_COLOR)};
  const vec3 TAIL_COLOR = ${vec3(TAIL_COLOR)};

  void main() {
    float distPastHead = max(0.0, vAlongPx - vSegLen);
    float distPastTail = max(0.0, -vAlongPx);
    float invCore = 1.0 / (vSigma * vSigma);

    float coreCross = exp(-0.5 * vAcrossPx * vAcrossPx * invCore);
    float headCap = exp(-0.5 * distPastHead * distPastHead * invCore);
    float tailCap = exp(-0.5 * distPastTail * distPastTail * invCore);

    float frac = vSegLen > 1e-4 ? clamp(vAlongPx / vSegLen, 0.0, 1.0) : 1.0;
    float u = mix(vU0, vU1, frac);
    // Blend continuously toward a circular point profile for ultra-short streaks near birth.
    // Guard pow() away from 0.0 because GLSL leaves pow(0.0, y) undefined on some GPUs.
    float pointMix = 1.0 - smoothstep(0.0, 2.0, vSegLen);
    float trail = u > 0.0 ? pow(u, ${f(METEOR.trailPower)}) : 0.0;
    float body = mix(trail, 1.0, pointMix);

    float intensity = vPeak * coreCross * headCap * tailCap * body;

    float haloShare = ${f(METEOR.haloShare)} * smoothstep(0.6, 2.5, vPeak);
    if (haloShare > 0.0) {
      float haloSigma = vSigma * ${f(METEOR.haloSigmaMult)};
      float invHalo = 1.0 / (haloSigma * haloSigma);
      float haloCross = exp(-0.5 * vAcrossPx * vAcrossPx * invHalo);
      float haloHeadCap = exp(-0.5 * distPastHead * distPastHead * invHalo);
      float haloTailCap = exp(-0.5 * distPastTail * distPastTail * invHalo);
      intensity += vPeak * haloShare * haloCross * haloHeadCap * haloTailCap * body;
    }

    if (intensity <= 0.0002) discard;

    vec3 color = mix(TAIL_COLOR, HEAD_COLOR, smoothstep(0.15, 1.0, u));
    gl_FragColor = vec4(color * intensity, 1.0);
  }
`;

export function createMeteors(capacity = 12) {
  const cap = Math.max(0, Math.floor(capacity));

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0, -1, 0,
    1, -1, 0,
    1,  1, 0,
    0,  1, 0,
  ]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  // Share the exact STREAK_STRIDE = 8 layout from astro/meteors.js with one interleaved upload.
  const buffer = new Float32Array(cap * STREAK_STRIDE);
  const interleaved = new THREE.InstancedInterleavedBuffer(buffer, STREAK_STRIDE, 1);
  interleaved.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aHead', new THREE.InterleavedBufferAttribute(interleaved, 3, 0));
  geometry.setAttribute('aTail', new THREE.InterleavedBufferAttribute(interleaved, 3, 3));
  geometry.setAttribute('aMeta', new THREE.InterleavedBufferAttribute(interleaved, 2, 6));
  geometry.instanceCount = 0;

  const uniforms = {
    uViewport: { value: new THREE.Vector2(1, 1) },
    uPixelRatio: { value: 1 },
    uFovLimit: { value: 6.5 },
  };
  const material = new THREE.ShaderMaterial({
    ...OVERLAY,
    blending: THREE.AdditiveBlending,
    uniforms,
    vertexShader,
    fragmentShader,
  });

  const object = new THREE.Mesh(geometry, material);
  object.name = 'meteors';
  // Above stars and planets (BODIES: 60), below the horizon occluder (HORIZON: 100).
  object.renderOrder = LAYERS.BODIES + 10;
  object.frustumCulled = false;
  object.visible = false;

  function setPixelRatio(ratio) {
    if (ratio > 0) uniforms.uPixelRatio.value = ratio;
  }

  function update(streaks, count, view) {
    if (view) {
      if (view.width > 0 && view.height > 0) {
        uniforms.uViewport.value.set(view.width, view.height);
      }
      if (view.pixelRatio > 0) {
        uniforms.uPixelRatio.value = view.pixelRatio;
      }
      if (Number.isFinite(view.fovLimit)) {
        uniforms.uFovLimit.value = view.fovLimit;
      }
    }

    const available = streaks ? Math.floor(streaks.length / STREAK_STRIDE) : 0;
    const active = Math.max(0, Math.min(cap, available, count | 0));
    geometry.instanceCount = active;
    object.visible = active > 0;
    if (active === 0) return;

    // Scalar copy avoids subarray() view allocations on the per-frame path.
    const n = active * STREAK_STRIDE;
    for (let i = 0; i < n; i++) buffer[i] = streaks[i];
    interleaved.needsUpdate = true;
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { object, update, setPixelRatio, dispose };
}
