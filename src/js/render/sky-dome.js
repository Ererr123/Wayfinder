import * as THREE from 'three';
import { ATMOSPHERE as A } from '../astro/atmosphere.js';
import { nightColor, nightLift, nightLuminance } from '../astro/night-sky.js';
import { f, vec3 } from './glsl.js';
import { LAYERS, OVERLAY } from './layers.js';
import { SKY_VIEW_CODEC_GLSL, SKY_VIEW_UV_GLSL } from './sky-view.js';
import { SUN_DIAMETER_DEG, SUN_GLSL } from './sun-light.js';

const NUM_LIGHTS = 2; // 0 = Sun, 1 = Moon

const vertexShader = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Zenith and horizon night luminance are recovered from two evaluations of nightLuminance(),
// whose exp(-alt / 12) falloff is repeated here.
const fragmentShader = /* glsl */ `
  #include <common>
  struct Light { vec3 dir; float gain; float fill; };
  uniform Light uLights[${NUM_LIGHTS}];
  uniform sampler2D uLookups[${NUM_LIGHTS}];
  uniform float uMieScale;   // Sun Mie scaling: solar-filter curve * (1 - obscuration)
  uniform vec2 uNight;       // zenith and horizon luminance
  uniform vec3 uNightColor;
  uniform float uAtmosphere;
  uniform vec3 uGlare;       // colour and strength of the Sun's glare
  uniform vec3 uDisc;        // the Sun's disc, which the low-Sun glow runs into
  uniform vec3 uHue;         // colour of direct sunlight
  uniform vec2 uGlow;        // weights of the low-Sun glow and of the aureole dimming
  varying vec3 vWorldPos;

  ${SKY_VIEW_UV_GLSL}
  ${SKY_VIEW_CODEC_GLSL}

  vec3 scattered(vec3 dir, float alt, Light light, sampler2D lookup, float mieScale) {
    float viewLen = length(dir.xz);
    float sunLen = length(light.dir.xz);
    // Azimuth is undefined at the zenith, where the lookup does not depend on it anyway.
    float cosRel = viewLen * sunLen > 1e-6 ? dot(dir.xz, light.dir.xz) / (viewLen * sunLen) : 1.0;
    float relAz = acos(clamp(cosRel, -1.0, 1.0));
    vec4 s = decodeLookup(texture2D(lookup, skyViewUv(relAz, alt)));

    float mu = cos(alt) * cosRel * sunLen + sin(alt) * light.dir.y;
    float g = ${f(A.mieG)};
    float rayleighPhase = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
    float miePhase = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
    vec3 mie = s.a * s.rgb / max(s.r, 1e-6)
      * (${f(A.rayleighScattering[0])} / ${vec3(A.rayleighScattering)});
    vec3 single = s.rgb * rayleighPhase + mie * (miePhase * mieScale);

    float low = 1.0 - sin(alt);
    float shape = 1.0 + low * low
      * (${f(A.fillHorizonBase)} + ${f(A.fillHorizonSun)} * (0.5 + 0.5 * cosRel));
    return light.gain * single + light.fill * shape * ${vec3(A.fillColor)};
  }

  ${SUN_GLSL}

  void main() {
    vec3 dir = normalize(vWorldPos);
    float alt = max(0.0, asin(clamp(dir.y, -1.0, 1.0)));
    vec3 sky = scattered(dir, alt, uLights[0], uLookups[0], uMieScale);
    if (uLights[1].gain > 0.0 || uLights[1].fill > 0.0) {
      vec3 moonSky = scattered(dir, alt, uLights[1], uLookups[1], 1.0);
      // Night vision sees little colour, so mix scattered moonlight 50% towards grey.
      float luma = dot(moonSky, vec3(0.2126, 0.7152, 0.0722));
      sky += mix(moonSky, vec3(luma), 0.5);
    }
    float night = uNight.x + (uNight.y - uNight.x) * exp(-degrees(alt) / 12.0);
    float angle = degrees(2.0 * asin(min(1.0, 0.5 * length(dir - uLights[0].dir))));
    vec3 lit = sunSky(sky + night * uNightColor, max(0.0, angle - ${f(SUN_DIAMETER_DEG / 2)}), uDisc, uGlare, uHue, uGlow);
    gl_FragColor = vec4(lit * uAtmosphere, 1.0);
  }
`;

export function createSkyDome(sunLookup, sunEncoded, moonLookup, moonEncoded) {
  const sunLight = { dir: new THREE.Vector3(0, -1, 0), gain: 0, fill: 0 };
  const moonLight = { dir: new THREE.Vector3(0, -1, 0), gain: 0, fill: 0 };
  const uniforms = {
    uLights: { value: [sunLight, moonLight] },
    uLookups: { value: [sunLookup, moonLookup ?? sunLookup] },
    uMieScale: { value: 1 },
    uNight: { value: new THREE.Vector2() },
    uNightColor: { value: new THREE.Vector3(1, 1, 1) },
    uAtmosphere: { value: 1 },
    uGlare: { value: new THREE.Vector3() },
    uDisc: { value: new THREE.Vector3() },
    uHue: { value: new THREE.Vector3() },
    uGlow: { value: new THREE.Vector2() },
  };
  const encoded = Boolean(sunEncoded || moonEncoded);
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({
      ...OVERLAY, side: THREE.BackSide, uniforms, vertexShader, fragmentShader,
      defines: encoded ? { LOG_LOOKUP: '' } : {},
    }),
  );
  mesh.renderOrder = LAYERS.SKY;
  mesh.frustumCulled = false;
  const color = [0, 0, 0];

  return {
    object: mesh,
    setSun(dir, gain, fill) {
      sunLight.dir.set(dir[0], dir[1], dir[2]);
      sunLight.gain = gain;
      sunLight.fill = fill;
    },
    setMoon(dir, gain, fill) {
      moonLight.dir.set(dir[0], dir[1], dir[2]);
      moonLight.gain = gain;
      moonLight.fill = fill;
    },
    setMieScale(scale) {
      uniforms.uMieScale.value = scale;
    },
    setSunLight(disc, glare, halo) {
      uniforms.uDisc.value.fromArray(disc);
      uniforms.uGlare.value.fromArray(glare);
      uniforms.uHue.value.fromArray(halo.hue);
      uniforms.uGlow.value.set(halo.glow, halo.dim);
    },
    setNight(bortle, atmosphere, sunAltDeg) {
      const horizon = nightLuminance(0, bortle);
      // nightLuminance(alt) = Z + (H - Z) exp(-alt / 12): solve for Z from the value at 90 deg.
      const k = Math.exp(-90 / 12);
      const zenith = (nightLuminance(90, bortle) - horizon * k) / (1 - k);
      const lift = nightLift(sunAltDeg, bortle);
      uniforms.uNight.value.set(zenith * lift, horizon * lift);
      uniforms.uNightColor.value.fromArray(nightColor(bortle, color));
      uniforms.uAtmosphere.value = atmosphere ? 1 : 0;
    },
  };
}
