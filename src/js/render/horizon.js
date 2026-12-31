import * as THREE from 'three';
import { twilightZenith } from '../astro/atmosphere.js';
import { azAltToWorld } from '../astro/frames.js';
import { nightColor, nightLuminance } from '../astro/night-sky.js';
import { horizonProfile } from './horizon-profile.js';
import { LAYERS, OVERLAY } from './layers.js';

const SKIRT_ALT = -30; // deg; below this a fan closes to the nadir

const vertexShader = /* glsl */ `
  attribute float aBelowDeg;
  varying vec3 vWorld;
  varying float vBelowDeg;
  void main() {
    vWorld = position;
    vBelowDeg = aBelowDeg;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Understated, sky-reactive ground shader: one draw call, no textures, zero distracting noise.
// Keeps the sky and stars as the clear hero while grounding the observer with subtle atmospheric
// perspective, backlit twilight/sunset scatter, moonlight sheen, and seamless distant ridges.
const fragmentShader = /* glsl */ `
  uniform float uAtmosphere;
  uniform float uLandscape;
  uniform vec3 uAmbient;     // linear sky-driven ground bounce color
  uniform vec3 uHorizonMist; // linear atmospheric haze tint along the skyline
  uniform vec3 uSunDir;      // world unit direction toward Sun
  uniform vec3 uSunGlow;     // linear warm sunset/daylight rim color (0 at night)
  uniform vec3 uMoonDir;     // world unit direction toward Moon
  uniform float uMoonGlow;   // scalar moonlight sheen strength (0 when Moon is down/day)
  uniform float uDaylight;   // 0 at astronomical night .. 1 in full daylight
  varying vec3 vWorld;
  varying float vBelowDeg;

  // Seamless periodic ridge height offset (strictly negative, always below the true silhouette).
  float ridgeWave(float az, float freq, float phase, float amp) {
    return amp * (0.5 + 0.5 * sin(az * freq + phase));
  }

  void main() {
    vec3 dir = normalize(vWorld);
    float altDeg = degrees(asin(clamp(dir.y, -1.0, 1.0)));

    if (uAtmosphere < 0.5) {
      // Airless world: dark limb blocks sky below with zero atmospheric bounce.
      gl_FragColor = vec4(vec3(0.001), 1.0);
      return;
    }

    float az = atan(dir.x, -dir.z); // radians, wraps seamlessly at +-PI
    float below = max(0.0, vBelowDeg);

    // Gentle altitude falloff anchors the foreground slightly darker than the distant skyline.
    float depthFade = mix(1.0, 0.48, smoothstep(-0.5, -22.0, altDeg));
    vec3 col = uAmbient * depthFade;

    // Directional solar scattering across the ground & subtle warm backlight on the skyline.
    float sunHorizLen = length(uSunDir.xz);
    float viewHorizLen = length(dir.xz);
    float cosRelSun = (sunHorizLen > 1e-4 && viewHorizLen > 1e-4)
      ? dot(dir.xz, uSunDir.xz) / (sunHorizLen * viewHorizLen)
      : 0.0;
    float sunSide = pow(0.5 + 0.5 * cosRelSun, 2.0);

    // Subtle backlit mist hugging only the crest (tight enough to preserve landscape=0 parity at -1 deg).
    float crestMist = exp(-below / 0.22);
    vec3 mistColor = uHorizonMist + uSunGlow * (0.35 + 0.65 * sunSide);
    col += mistColor * crestMist * mix(0.32, 0.58, uDaylight);

    // Soft broad scatter toward the Sun/twilight arc across the upper ground.
    float upperGround = exp(-max(0.0, -altDeg) / 6.0);
    col += uSunGlow * sunSide * upperGround * mix(0.24, 0.14, uDaylight);

    // Faint silver-blue moonlight sheen toward a bright Moon on dark nights.
    if (uMoonGlow > 0.0) {
      float moonHorizLen = length(uMoonDir.xz);
      float cosRelMoon = (moonHorizLen > 1e-4 && viewHorizLen > 1e-4)
        ? dot(dir.xz, uMoonDir.xz) / (moonHorizLen * viewHorizLen)
        : 0.0;
      float moonSide = pow(0.5 + 0.5 * cosRelMoon, 2.2);
      col += vec3(0.76, 0.86, 1.0) * uMoonGlow * (0.35 + 0.65 * moonSide) * (0.45 * upperGround + 0.55 * crestMist);
    }

    if (uLandscape > 0.5) {
      // Two subtle distant terrain layers tucked below alt = -1.5 for quiet spatial depth
      // while preserving exact parity with landscape=0 just below the horizon line.
      float midAlt = -2.6
        + ridgeWave(az, 3.0, 0.7, 0.50)
        + ridgeWave(az, 7.0, 2.1, 0.25)
        + ridgeWave(az, 15.0, 4.3, 0.10);
      float nearAlt = -5.2
        + ridgeWave(az, 2.0, 1.9, 0.75)
        + ridgeWave(az, 5.0, 0.4, 0.35)
        + ridgeWave(az, 11.0, 3.5, 0.16);

      float midMask = smoothstep(midAlt + 0.22, midAlt - 0.18, altDeg);
      float nearMask = smoothstep(nearAlt + 0.35, nearAlt - 0.24, altDeg);

      // Far treeline sits slightly hazier than the mid ridge, which sits hazier than foreground.
      col = mix(col, col * 0.74 + uAmbient * 0.16, midMask * 0.70);
      col = mix(col, col * 0.62, nearMask * 0.76);

      // Quiet atmospheric rim along the mid ridge crest during twilight/day/bright city sky.
      float midRim = exp(-abs(altDeg - midAlt) / 0.28) * mix(0.24, 0.46, uDaylight);
      col += (uHorizonMist * 0.55 + uSunGlow * sunSide * 0.55) * midRim;
    } else {
      // Landscape off: crisp hairline cue along alt = 0 so the true mathematical horizon reads cleanly.
      float zeroLine = exp(-abs(altDeg) / 0.09);
      col += (uHorizonMist * 0.45 + vec3(0.010)) * zeroLine;
    }

    // Never blow out or trigger bloom even under bright noon conditions.
    gl_FragColor = vec4(max(col, vec3(0.001)), 1.0);
  }
`;

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smoothstep = (lo, hi, x) => {
  const t = clamp01((x - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
};

// The whole ground is one dynamic mesh: ridge ring, skirt ring, nadir.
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
    const belowDeg = new Float32Array(2 * n + 1);
    const v = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const az = (360 * i) / n;
      const ridgeAlt = altitudeAt(i);
      positions.set(azAltToWorld(az, ridgeAlt, v), i * 3);
      belowDeg[i] = 0;
      positions.set(azAltToWorld(az, SKIRT_ALT, v), (n + i) * 3);
      belowDeg[n + i] = ridgeAlt - SKIRT_ALT;
    }
    positions.set([0, -1, 0], nadir * 3);
    belowDeg[nadir] = 90;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aBelowDeg', new THREE.BufferAttribute(belowDeg, 1));
    geometry.setIndex(indexAttribute);
    return geometry;
  }
  const wooded = ground((i) => profile[i]);
  const flat = ground(() => 0); // landscape off: the ground stays, so nothing below shows

  const uniforms = {
    uAtmosphere: { value: 1 },
    uLandscape: { value: 1 },
    uAmbient: { value: new THREE.Vector3(0.004, 0.004, 0.005) },
    uHorizonMist: { value: new THREE.Vector3(0.006, 0.007, 0.009) },
    uSunDir: { value: new THREE.Vector3(0, -1, 0) },
    uSunGlow: { value: new THREE.Vector3(0, 0, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uMoonGlow: { value: 0 },
    uDaylight: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    ...OVERLAY,
    side: THREE.DoubleSide,
    forceSinglePass: true, // otherwise a transparent double-sided mesh costs two draw calls
    uniforms,
    vertexShader,
    fragmentShader,
  });
  const object = new THREE.Mesh(wooded, material);
  object.renderOrder = LAYERS.HORIZON;
  object.frustumCulled = false;

  const nightTint = [1, 1, 1];
  let landscape = true;
  let customProfile = null;
  let customGeom = null;

  function activeGeometry() {
    if (customGeom) return customGeom;
    return landscape ? wooded : flat;
  }

  return {
    object,
    get profile() { return customProfile ?? (landscape ? profile : null); },
    setLandscape(on) {
      landscape = Boolean(on);
      object.geometry = activeGeometry();
      uniforms.uLandscape.value = customProfile ? 0 : (landscape ? 1 : 0);
    },
    setCustomProfile(nextProfile) {
      if (customGeom) {
        customGeom.dispose();
        customGeom = null;
      }
      if (nextProfile && (Array.isArray(nextProfile) || ArrayBuffer.isView(nextProfile)) && nextProfile.length >= 4) {
        customProfile = Array.from(nextProfile, (v) => Math.max(-10, Math.min(89, Number(v) || 0)));
        customGeom = ground((i) => {
          const az = (360 * i) / n;
          const pos = (az / 360) * customProfile.length;
          const i0 = Math.floor(pos) % customProfile.length;
          const i1 = (i0 + 1) % customProfile.length;
          const t = pos - Math.floor(pos);
          return customProfile[i0] * (1 - t) + customProfile[i1] * t;
        });
      } else {
        customProfile = null;
      }
      object.geometry = activeGeometry();
      uniforms.uLandscape.value = customProfile ? 0 : (landscape ? 1 : 0);
    },
    // Follows the live sky: daylight bounce, sunset warmth, Bortle glow, and moonlight sheen.
    setLight(sunAltDeg, bortle, atmosphere, moonZenith = 0, options = null) {
      uniforms.uAtmosphere.value = atmosphere ? 1 : 0;
      if (!atmosphere) {
        uniforms.uAmbient.value.set(0.0025, 0.0025, 0.0025);
        uniforms.uHorizonMist.value.set(0, 0, 0);
        uniforms.uSunGlow.value.set(0, 0, 0);
        uniforms.uMoonGlow.value = 0;
        uniforms.uDaylight.value = 0;
        return;
      }

      const day = smoothstep(-4, 12, sunAltDeg);
      const twilight = smoothstep(-14, -2, sunAltDeg);
      const lowSun = smoothstep(-14, -1, sunAltDeg) * (1 - smoothstep(4, 24, sunAltDeg));
      uniforms.uDaylight.value = day;

      const nightZ = nightLuminance(90, bortle);
      const nightH = nightLuminance(0, bortle);
      nightColor(bortle, nightTint);

      const tw = twilightZenith(sunAltDeg);
      const baseNight = 0.42 * Math.max(0, nightZ - 0.010) + 0.0005;
      const baseTw = 0.095 * tw;
      const baseMoon = 0.22 * moonZenith;

      // Ambient tint shifts from Bortle-colored dark slate -> cool twilight indigo -> earthy slate-blue by day.
      const r = baseNight * nightTint[0] + baseTw * 0.60 + day * 0.010 + baseMoon * 0.72;
      const g = baseNight * nightTint[1] + baseTw * 0.76 + day * 0.014 + baseMoon * 0.84;
      const b = baseNight * nightTint[2] + baseTw * 1.15 + day * 0.020 + baseMoon * 1.05;
      uniforms.uAmbient.value.set(Math.max(0.0012, r), Math.max(0.0012, g), Math.max(0.0015, b));

      // Subtle atmospheric horizon mist echoing the sky just above the ridge.
      const mistNight = 0.16 * nightH;
      const mistTw = 0.22 * tw;
      uniforms.uHorizonMist.value.set(
        mistNight * nightTint[0] + mistTw * 0.65 + day * 0.036,
        mistNight * nightTint[1] + mistTw * 0.84 + day * 0.048,
        mistNight * nightTint[2] + mistTw * 1.25 + day * 0.068,
      );

      if (options?.sunDir) {
        uniforms.uSunDir.value.set(options.sunDir[0], options.sunDir[1], options.sunDir[2]);
      }
      if (options?.moonDir) {
        uniforms.uMoonDir.value.set(options.moonDir[0], options.moonDir[1], options.moonDir[2]);
      }

      // Warm backlit glow derived from the real transmitted solar color during twilight/sunrise/sunset.
      const sc = options?.sunColor;
      const sr = sc ? Math.min(1.6, sc[0]) : 1.0;
      const sg = sc ? Math.min(1.2, sc[1]) : 0.65;
      const sb = sc ? Math.min(1.0, sc[2]) : 0.40;
      const maxC = Math.max(sr, sg, sb, 1e-4);
      const glowGain = 0.135 * lowSun + 0.040 * day + 0.024 * twilight;
      uniforms.uSunGlow.value.set((sr / maxC) * glowGain, (sg / maxC) * glowGain, (sb / maxC) * glowGain);

      uniforms.uMoonGlow.value = moonZenith > 0 ? Math.min(0.035, 0.36 * moonZenith) : 0;
    },
  };
}
