// Resolved Sun disc with limb darkening, solar-filter brightness curve, up to 3 foreground
// occluders (Moon, Mercury, Venus), and a smooth totality corona.
// Drawn additively in eqjGroup (LAYERS.BODIES) on a tangent-plane quad spanning [-4, 4] radii.
import * as THREE from 'three';
import { EXTINCTION_GLSL } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';

const QUAD_EXTENT = 4.0; // covers the corona out to 4 solar radii
const FOV_WIDE = 40.0;
const FOV_NARROW = 3.0;
const LUM_WIDE = 40.0;
const LUM_NARROW = 3.0;
const MAX_OCCLUDERS = 3;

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
  uniform vec3 uColor;          // calibrated disc colour (sunLight) scaled by solar filter
  uniform float uCorona;        // 0..1 corona visibility as obscuration passes 0.995..1
  uniform float uExtinction;    // 0 with atmosphere off
  uniform vec3 uOccluders[${MAX_OCCLUDERS}]; // (dx, dy, r) in solar radii; r <= 0 inactive
  varying vec2 vLocal;
  varying vec3 vWorld;

  ${EXTINCTION_GLSL}

  void main() {
    // Compute screen-space derivatives before any discard so 2x2 quad lanes remain valid.
    float r = length(vLocal);
    float aa = max(fwidth(r), 1e-4);

    // Occluders (Moon, Mercury, Venus) computed on CPU in Float64Array to avoid float32 drift.
    float vis = 1.0;
    for (int i = 0; i < ${MAX_OCCLUDERS}; i++) {
      vec3 occ = uOccluders[i];
      if (occ.z > 0.0) {
        float d = length(vLocal - occ.xy);
        float occAA = max(fwidth(d), 1e-4);
        vis *= smoothstep(occ.z - occAA, occ.z + occAA, d);
      }
    }
    if (r > ${QUAD_EXTENT.toFixed(1)} || vis <= 0.0) discard;

    // Soft fwidth limb AA and Eddington-like limb darkening: 1 - 0.6 * (1 - mu).
    float discMask = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r);
    float mu = sqrt(max(0.0, 1.0 - min(r * r, 1.0)));
    float limb = 1.0 - 0.6 * (1.0 - mu);

    // Disc colour already carries sunTransmittance() + ACES inverse calibration from sun-light.js,
    // so applying full airmass extinction here would double-darken a setting Sun.
    vec3 light = uColor * (limb * discMask);

    // Artistic smooth corona out to 4 R during totality (no invented streamers).
    if (uCorona > 0.0) {
      float outMask = smoothstep(1.0 - aa, 1.0 + aa, r) * smoothstep(${QUAD_EXTENT.toFixed(1)}, 2.5, r);
      if (outMask > 0.0) {
        vec3 w = normalize(vWorld);
        float altDeg = degrees(asin(clamp(w.y, -1.0, 1.0)));
        float x = mix(1.0, airmass(altDeg), uExtinction);
        // Display concession (0.35) keeps a low eclipsed Sun's corona visible.
        vec3 ext = pow(vec3(10.0), -0.4 * K_RGB * (x - 1.0) * 0.35);
        float rc = max(r, 1.0);
        float corona = 0.8 / (rc * rc * rc);
        light += vec3(corona) * (uCorona * outMask) * ext;
      }
    }

    gl_FragColor = vec4(light * vis, 1.0);
  }
`;

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// Solar-filter luminance: 40 at fov >= 40, down to 3 at fov <= 3, linear in ln(fov).
export function sunFilterLuminance(fovDeg) {
  const t = clamp01((Math.log(Math.max(0.01, fovDeg)) - Math.log(FOV_NARROW))
    / (Math.log(FOV_WIDE) - Math.log(FOV_NARROW)));
  return LUM_NARROW + (LUM_WIDE - LUM_NARROW) * t;
}

// Builds tangent east/north unit vectors at EQJ direction p (writes into Float64Array or Vector3).
function tangentBasis(p, east, north) {
  // east = normalize(z x p), where z = (0, 0, 1) is the north celestial pole.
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
  // north = p x east.
  const nx = p[1] * ez - p[2] * ey;
  const ny = p[2] * ex - p[0] * ez;
  const nz = p[0] * ey - p[1] * ex;
  east.set(ex, ey, ez);
  north.set(nx, ny, nz);
}

export function createSun() {
  const geometry = new THREE.BufferGeometry();
  const s = QUAD_EXTENT;
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -s, -s, 0,  s, -s, 0,  s,  s, 0,
    -s, -s, 0,  s,  s, 0, -s,  s, 0,
  ]), 3));

  const uniforms = {
    uCenter: { value: new THREE.Vector3(1, 0, 0) },
    uEast: { value: new THREE.Vector3(0, 1, 0) },
    uNorth: { value: new THREE.Vector3(0, 0, 1) },
    uTanR: { value: 0.00465 },
    uColor: { value: new THREE.Vector3() },
    uCorona: { value: 0 },
    uExtinction: { value: 1 },
    uOccluders: {
      value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)],
    },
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

  const baseColor = [0, 0, 0];
  let filterScale = 1;
  let angRadius = 0.00465;
  let tanR = Math.tan(angRadius);

  // Double-precision scratch for tangent projection of foreground occluders.
  const sunPos = new Float64Array(3);
  const east64 = new Float64Array(3);
  const north64 = new Float64Array(3);

  function syncColor() {
    uniforms.uColor.value.set(
      baseColor[0] * filterScale,
      baseColor[1] * filterScale,
      baseColor[2] * filterScale,
    );
  }

  function setOccluder(slot, occBody, occAngRadius, sunDistAu) {
    const out = uniforms.uOccluders.value[slot];
    if (!occBody || occBody.distAu <= 0 || occBody.distAu >= sunDistAu) {
      out.set(0, 0, -1);
      return;
    }
    const p = occBody.pos;
    const denom = p[0] * sunPos[0] + p[1] * sunPos[1] + p[2] * sunPos[2];
    if (denom <= 0.1) {
      out.set(0, 0, -1);
      return;
    }
    const inv = 1 / (denom * tanR);
    const dx = (p[0] * east64[0] + p[1] * east64[1] + p[2] * east64[2]) * inv;
    const dy = (p[0] * north64[0] + p[1] * north64[1] + p[2] * north64[2]) * inv;
    const r = Math.tan(occAngRadius) / tanR;
    // Skip occluders well outside the corona quad to save fragment work.
    if (Math.hypot(dx, dy) > QUAD_EXTENT + r + 0.1) {
      out.set(0, 0, -1);
      return;
    }
    out.set(dx, dy, r);
  }

  return {
    object,
    get angRadius() { return angRadius; },
    // sunBody from ephemeris; occluders are [moon, mercury, venus] with their drawn angular radii.
    setState(sunBody, moonBody, moonDrawnR, mercuryBody, mercuryDrawnR, venusBody, venusDrawnR, obscured) {
      if (!sunBody || sunBody.distAu <= 0) return;
      sunPos[0] = sunBody.pos[0];
      sunPos[1] = sunBody.pos[1];
      sunPos[2] = sunBody.pos[2];
      angRadius = sunBody.angRadius;
      tanR = Math.tan(angRadius);

      uniforms.uCenter.value.set(sunPos[0], sunPos[1], sunPos[2]);
      tangentBasis(sunPos, uniforms.uEast.value, uniforms.uNorth.value);
      east64[0] = uniforms.uEast.value.x;
      east64[1] = uniforms.uEast.value.y;
      east64[2] = uniforms.uEast.value.z;
      north64[0] = uniforms.uNorth.value.x;
      north64[1] = uniforms.uNorth.value.y;
      north64[2] = uniforms.uNorth.value.z;
      uniforms.uTanR.value = tanR;

      setOccluder(0, moonBody, moonDrawnR, sunBody.distAu);
      setOccluder(1, mercuryBody, mercuryDrawnR, sunBody.distAu);
      setOccluder(2, venusBody, venusDrawnR, sunBody.distAu);

      uniforms.uCorona.value = smoothstep(0.995, 1.0, obscured);
      object.visible = baseColor[0] + baseColor[1] + baseColor[2] > 0 || uniforms.uCorona.value > 0;
    },
    setColor(rgb, atmosphere = true) {
      baseColor[0] = rgb[0];
      baseColor[1] = rgb[1];
      baseColor[2] = rgb[2];
      uniforms.uExtinction.value = atmosphere ? 1 : 0;
      syncColor();
      object.visible = rgb[0] + rgb[1] + rgb[2] > 0 || uniforms.uCorona.value > 0;
    },
    setView(fovDeg) {
      filterScale = sunFilterLuminance(fovDeg) / LUM_WIDE;
      syncColor();
    },
  };
}
