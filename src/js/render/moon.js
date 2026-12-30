// Resolved Moon disc with baked 1024x512 selenographic albedo map, Lommel-Seeliger shading,
// tinted earthshine, per-fragment curved Earth shadow (lunar eclipses), and fwidth limb AA.
// Drawn additively in eqjGroup (LAYERS.BODIES).
import * as THREE from 'three';
import { HIGHLAND_ALBEDO } from '../data/moon-features.js';
import { EXTINCTION_GLSL } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';
import { ALBEDO_SCALE } from './moon-map.js';

const QUAD_EXTENT = 1.08; // margin past limb for fwidth AA
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

// Matching eclipse.js constants so the visual shadow matches the physical eclipse curve.
const SUN_RADIUS_KM = 695700;
const SHADOW_EARTH_KM = 6459;

const FOV_WIDE = 40.0;
const FOV_NARROW = 5.0;
const LUM_WIDE = 6.0;
const LUM_NARROW = 1.0;

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function mapTexture(data, width, height) {
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

// Even grey and flat, until the map is there.
const plainTexture = () => mapTexture(new Uint8Array([Math.round((HIGHLAND_ALBEDO / ALBEDO_SCALE) * 255), 128, 128, 255]), 1, 1);

function bakeInWorker() {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL('./moon-map.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { worker.terminate(); done(data); };
    worker.onerror = (event) => { worker.terminate(); fail(new Error(event.message || 'The Moon map worker failed')); };
  });
}

const vertexShader = /* glsl */ `
  uniform vec3 uCenter;
  uniform vec3 uEast;
  uniform vec3 uNorth;
  uniform float uTanR;
  varying vec2 vLocal;
  varying vec3 vWorld;

  void main() {
    vLocal = position.xy;
    vec3 eqj = uCenter + (vLocal.x * uEast + vLocal.y * uNorth) * uTanR;
    vWorld = mat3(modelMatrix) * eqj;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(eqj, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  #include <common>
  uniform sampler2D uAlbedo;
  uniform vec3 uCenter;
  uniform vec3 uEast;
  uniform vec3 uNorth;
  uniform vec3 uBodyX;          // columns of bodyToEqj (prime meridian, 90E, north pole)
  uniform vec3 uBodyY;
  uniform vec3 uBodyZ;
  uniform vec3 uToSun;
  uniform float uLuminance;     // full-Moon highland luminance(fov) * phase curve
  uniform float uUmbraScale;    // full-Moon highland luminance(fov) for eclipse umbra glow
  uniform float uEarthshine;    // 0.03 * ((1 - cos alpha) / 2)^1.5
  uniform float uExtinction;    // 0 with atmosphere off
  uniform vec3 uShadowPerpKm;   // Moon centre offset perpendicular to anti-solar axis (km)
  uniform vec3 uAntiSun;        // unit vector from Earth away from Sun
  uniform float uUmbraKm;       // <= 0 when not in shadow geometry
  uniform float uPenumbraKm;
  uniform float uMoonRadiusKm;
  varying vec2 vLocal;
  varying vec3 vWorld;

  ${EXTINCTION_GLSL}

  void main() {
    float r = length(vLocal);
    float aa = max(fwidth(r), 1e-4);
    float alpha = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
    if (alpha <= 0.0) discard;

    float s = sqrt(max(0.0, 1.0 - min(r * r, 1.0)));
    vec3 nEqj = vLocal.x * uEast + vLocal.y * uNorth - s * uCenter;

    // Transform EQJ surface normal into body-fixed selenographic coords.
    vec3 nBody = vec3(dot(uBodyX, nEqj), dot(uBodyY, nEqj), dot(uBodyZ, nEqj));
    float lon = atan(nBody.y, nBody.x);
    float lat = asin(clamp(nBody.z, -1.0, 1.0));
    vec2 uv = vec2(lon / (2.0 * PI) + 0.5, lat / PI + 0.5);
    vec4 tex = texture2D(uAlbedo, uv);
    float albedo = tex.r * ${ALBEDO_SCALE.toFixed(2)};
    float dhEast = (tex.g * 255.0 - 128.0) / 127.0;
    float dhNorth = (tex.b * 255.0 - 128.0) / 127.0;

    // Terminator-weighted tangent-space normal perturbation from baked height slopes.
    // Strong raking relief near the terminator; smooth/subtle near full illumination.
    float muSun = dot(nEqj, uToSun);
    float termWeight = smoothstep(0.0, 0.35, 1.0 - muSun) * smoothstep(-0.02, 0.08, muSun);
    vec3 nLit = nEqj;
    if (termWeight > 0.001) {
      vec3 eBody = vec3(-nBody.y, nBody.x, 0.0);
      float eLen = length(eBody);
      eBody = eLen > 1e-4 ? eBody / eLen : vec3(1.0, 0.0, 0.0);
      vec3 nNorthBody = cross(nBody, eBody);
      vec3 eEqj = eBody.x * uBodyX + eBody.y * uBodyY + eBody.z * uBodyZ;
      vec3 nNorthEqj = nNorthBody.x * uBodyX + nNorthBody.y * uBodyY + nNorthBody.z * uBodyZ;
      float raking = mix(0.12, 1.0, 1.0 - smoothstep(0.06, 0.48, muSun));
      float limbGuard = mix(0.28, 1.0, smoothstep(0.03, 0.22, s));
      float relief = 0.50 * termWeight * raking * limbGuard;
      nLit = normalize(nEqj - relief * (dhEast * eEqj + dhNorth * nNorthEqj));
    }

    // Lommel-Seeliger: flat across the disc at full Moon, sharp bright limb at crescent/quarter.
    float mu = max(s, 0.001);
    float mu0 = max(0.0, dot(nLit, uToSun));
    float lommel = mu0 > 0.0 ? (2.0 * mu0) / (mu0 + mu) : 0.0;

    // Per-fragment curved Earth shadow using CPU-reduced km offsets (safe in float32).
    float direct = 1.0;
    float umbraAxisRatio = 1.0;
    if (uPenumbraKm > 0.0) {
      vec3 pRel = uShadowPerpKm + nEqj * uMoonRadiusKm;
      float axisDist = length(pRel - dot(pRel, uAntiSun) * uAntiSun);
      direct = clamp((axisDist - uUmbraKm) / max(uPenumbraKm - uUmbraKm, 1.0), 0.0, 1.0);
      umbraAxisRatio = clamp(axisDist / max(uUmbraKm, 1.0), 0.0, 1.0);
    }

    vec3 earthshine = uEarthshine * vec3(0.88, 0.97, 1.25) * uUmbraScale;
    vec3 umbraGlow = vec3(1.0, 0.30, 0.10) * mix(0.02, 0.06, umbraAxisRatio) * uUmbraScale;
    vec3 surface = albedo * (
      lommel * uLuminance * direct
      + earthshine
      + umbraGlow * (1.0 - direct)
    );

    // Display extinction concession (0.35) keeps the Moon visible near the horizon.
    vec3 w = normalize(vWorld);
    float altDeg = degrees(asin(clamp(w.y, -1.0, 1.0)));
    float x = mix(1.0, airmass(altDeg), uExtinction);
    vec3 ext = pow(vec3(10.0), -0.4 * K_RGB * (x - 1.0) * 0.35);

    gl_FragColor = vec4(surface * ext * alpha, 1.0);
  }
`;

// Highland full-Moon luminance: 6 at fov >= 40, down to 1.0 at fov <= 5, linear in ln(fov).
export function moonBaseLuminance(fovDeg) {
  const t = clamp01((Math.log(Math.max(0.01, fovDeg)) - Math.log(FOV_NARROW))
    / (Math.log(FOV_WIDE) - Math.log(FOV_NARROW)));
  return LUM_NARROW + (LUM_WIDE - LUM_NARROW) * t;
}

function tangentBasis(p, east, north) {
  let ex = -p[1];
  let ey = p[0];
  let ez = 0;
  let len = Math.hypot(ex, ey);
  if (len < 1e-6) {
    ex = 1;
    ey = 0;
    len = 1;
  }
  ex /= len;
  ey /= len;
  east.set(ex, ey, ez);
  north.set(p[1] * ez - p[2] * ey, p[2] * ex - p[0] * ez, p[0] * ey - p[1] * ex);
}

export function createMoon() {
  const albedoTex = plainTexture();
  let mapped = null;
  // The 3D view holds the same texture object, so it is refilled rather than replaced.
  function loadMap() {
    mapped ??= bakeInWorker()
      .then(({ data, width, height }) => {
        albedoTex.dispose(); // its size changes
        albedoTex.image = { data, width, height };
        albedoTex.needsUpdate = true;
      })
      .catch((error) => console.warn(error)); // a plain Moon with the right phase remains
    return mapped;
  }
  const s = QUAD_EXTENT;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -s, -s, 0,  s, -s, 0,  s,  s, 0,
    -s, -s, 0,  s,  s, 0, -s,  s, 0,
  ]), 3));

  const uniforms = {
    uAlbedo: { value: albedoTex },
    uCenter: { value: new THREE.Vector3(1, 0, 0) },
    uEast: { value: new THREE.Vector3(0, 1, 0) },
    uNorth: { value: new THREE.Vector3(0, 0, 1) },
    uTanR: { value: 0.0045 },
    uBodyX: { value: new THREE.Vector3(1, 0, 0) },
    uBodyY: { value: new THREE.Vector3(0, 1, 0) },
    uBodyZ: { value: new THREE.Vector3(0, 0, 1) },
    uToSun: { value: new THREE.Vector3(1, 0, 0) },
    uLuminance: { value: LUM_WIDE },
    uUmbraScale: { value: LUM_WIDE },
    uEarthshine: { value: 0 },
    uExtinction: { value: 1 },
    uShadowPerpKm: { value: new THREE.Vector3() },
    uAntiSun: { value: new THREE.Vector3(1, 0, 0) },
    uUmbraKm: { value: 0 },
    uPenumbraKm: { value: 0 },
    uMoonRadiusKm: { value: 1737.4 },
  };

  const object = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      ...OVERLAY,
      side: THREE.BackSide, // east × north = +pos points away from the observer at the origin
      blending: THREE.AdditiveBlending,
      uniforms,
      vertexShader,
      fragmentShader,
    }),
  );
  object.renderOrder = LAYERS.BODIES;
  object.frustumCulled = false;

  let baseLum = LUM_WIDE;
  let phaseAngleDeg = 0;
  let drawnAngRadius = 0.0045;

  function syncLuminance() {
    const phaseMult = 0.55 + 0.45 * Math.exp(-phaseAngleDeg / 40);
    uniforms.uUmbraScale.value = baseLum;
    uniforms.uLuminance.value = baseLum * phaseMult;
  }

  return {
    object,
    texture: albedoTex,
    loadMap, // resolves when the map is in place, or cannot be had
    get drawnAngRadius() { return drawnAngRadius; },
    setState(moonBody, sunGeoKm, moonGeoKm, enlargeActive, atmosphere, sunAltDeg = -90, obscuration = 0) {
      if (!moonBody || moonBody.distAu <= 0) {
        object.visible = false;
        return;
      }
      object.visible = true;
      const p = moonBody.pos;
      drawnAngRadius = enlargeActive ? moonBody.angRadius * 4 : moonBody.angRadius;
      uniforms.uCenter.value.set(p[0], p[1], p[2]);
      tangentBasis(p, uniforms.uEast.value, uniforms.uNorth.value);
      uniforms.uTanR.value = Math.tan(drawnAngRadius);

      const m = moonBody.bodyToEqj;
      uniforms.uBodyX.value.set(m[0], m[3], m[6]);
      uniforms.uBodyY.value.set(m[1], m[4], m[7]);
      uniforms.uBodyZ.value.set(m[2], m[5], m[8]);

      const ts = moonBody.toSun;
      uniforms.uToSun.value.set(ts[0], ts[1], ts[2]);

      phaseAngleDeg = moonBody.phaseAngleDeg;
      const cosAlpha = Math.cos(phaseAngleDeg * RAD);
      // Fade earthshine to zero in twilight/daytime sky glow and during solar eclipses so the
      // Moon reads as a crisp dark silhouette against the corona rather than a bright grey disc.
      const skyFade = atmosphere ? 1 - smoothstep(-10, -2, sunAltDeg) : 1;
      const eclipseFade = 1 - smoothstep(0.01, 0.2, obscuration);
      uniforms.uEarthshine.value = 0.03 * Math.pow(Math.max(0, (1 - cosAlpha) * 0.5), 1.5) * skyFade * eclipseFade;
      uniforms.uExtinction.value = atmosphere ? 1 : 0;
      uniforms.uMoonRadiusKm.value = moonBody.radiusKm;

      // Reduce Earth's shadow to Moon-local km offsets in Float64 so GLSL never loses precision.
      const sx = -sunGeoKm[0], sy = -sunGeoKm[1], sz = -sunGeoKm[2];
      const sunDist = Math.hypot(sx, sy, sz);
      if (sunDist > 0) {
        const ax = sx / sunDist, ay = sy / sunDist, az = sz / sunDist;
        const proj = ax * moonGeoKm[0] + ay * moonGeoKm[1] + az * moonGeoKm[2];
        const u = proj / sunDist;
        if (u > 0) {
          const px = moonGeoKm[0] - proj * ax;
          const py = moonGeoKm[1] - proj * ay;
          const pz = moonGeoKm[2] - proj * az;
          const umbraKm = SUN_RADIUS_KM - (1 + u) * (SUN_RADIUS_KM - SHADOW_EARTH_KM);
          const penumbraKm = -SUN_RADIUS_KM + (1 + u) * (SUN_RADIUS_KM + SHADOW_EARTH_KM);
          const axisDist = Math.hypot(px, py, pz);
          // Only activate shadow branch when Moon approaches the penumbra.
          if (axisDist - moonBody.radiusKm < penumbraKm + 500) {
            uniforms.uShadowPerpKm.value.set(px, py, pz);
            uniforms.uAntiSun.value.set(ax, ay, az);
            uniforms.uUmbraKm.value = umbraKm;
            uniforms.uPenumbraKm.value = penumbraKm;
          } else {
            uniforms.uPenumbraKm.value = 0;
          }
        } else {
          uniforms.uPenumbraKm.value = 0;
        }
      } else {
        uniforms.uPenumbraKm.value = 0;
      }

      syncLuminance();
    },
    setView(fovDeg) {
      baseLum = moonBaseLuminance(fovDeg);
      syncLuminance();
    },
    // Returns tangent basis used at last update for test hooks.
    getRadiusDeg() {
      return drawnAngRadius * DEG;
    },
  };
}
