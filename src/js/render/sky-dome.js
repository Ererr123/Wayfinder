import * as THREE from 'three';
import { LAYERS, OVERLAY } from './layers.js';

const vertexShader = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uSunAlt; // radians
  varying vec3 vWorldPos;

  void main() {
    float cosUp = normalize(vWorldPos).y; // 1 = zenith, -1 = nadir

    vec3 nightZenith  = vec3(0.000, 0.002, 0.025);
    vec3 nightHorizon = vec3(0.003, 0.008, 0.040);
    vec3 dayZenith    = vec3(0.085, 0.260, 0.620);
    vec3 dayHorizon   = vec3(0.420, 0.620, 0.840);
    vec3 dawnHorizon  = vec3(0.750, 0.280, 0.080);
    vec3 duskHorizon  = vec3(0.820, 0.350, 0.050);

    // Sky brightens from about -6 deg (civil twilight) to +10 deg.
    float dayF = smoothstep(-0.105, 0.175, uSunAlt);
    // Warm glow peaks while the Sun is near the horizon.
    float twilF = exp(-uSunAlt * uSunAlt * 40.0) * smoothstep(-0.35, 0.0, uSunAlt);
    float horizProx = pow(max(0.0, 1.0 - abs(cosUp) * 6.0), 2.0);
    float vg = smoothstep(0.0, 0.7, cosUp);

    vec3 sky = mix(mix(nightHorizon, nightZenith, vg), mix(dayHorizon, dayZenith, vg), dayF);
    vec3 glow = mix(dawnHorizon, duskHorizon, smoothstep(-0.2, 0.2, uSunAlt));
    sky = mix(sky, glow, twilF * horizProx * 0.75);
    // Faint airglow lifts the night horizon just enough for the ridge to read against it.
    sky += vec3(0.024, 0.030, 0.036) * exp(-max(cosUp, 0.0) * 9.0) * (1.0 - dayF);

    gl_FragColor = vec4(sky, 1.0);
  }
`;

export function createSkyDome() {
  const uniforms = { uSunAlt: { value: -1 } };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 24),
    new THREE.ShaderMaterial({ ...OVERLAY, side: THREE.BackSide, uniforms, vertexShader, fragmentShader }),
  );
  mesh.renderOrder = LAYERS.SKY;
  mesh.frustumCulled = false;
  return {
    object: mesh,
    setSunAlt(rad) { uniforms.uSunAlt.value = rad; },
  };
}
