// Standalone procedural 3D star model builder (zero textures, zero network).
// Photosphere: animated seamless 3D convective granulation, umbral/penumbral starspots,
// quadratic limb darkening, and restrained chromospheric rim glow.
// Corona: BackSide additive radial falloff shell with subtle animated plumes.
import * as THREE from 'three';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

const photosphereVertexShader = /* glsl */ `
  varying vec3 vPosObj;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;

  void main() {
    vPosObj = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const photosphereFragmentShader = /* glsl */ `
  uniform vec3 uRgb;
  uniform float uTempK;
  uniform float uCellScale;
  uniform float uCellContrast;
  uniform float uSpotStrength;
  uniform float uLimbDarkening;
  uniform float uSeed;
  uniform float uTime;

  varying vec3 vPosObj;
  varying vec3 vNormalWorld;
  varying vec3 vWorldPos;

  // Sin-free deterministic 3D lattice hash -> [0, 1).
  float hash31(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  // Smooth trilinear 3D value noise -> [0, 1].
  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z
    );
  }

  // Normalized 4-octave seamless 3D fBM -> [0, 1].
  float fbm3(vec3 p) {
    float v = 0.50 * noise3(p);
    p = p * 2.07 + vec3(11.3, 5.7, 19.1);
    v += 0.27 * noise3(p);
    p = p * 2.03 + vec3(3.1, 23.9, 7.3);
    v += 0.15 * noise3(p);
    p = p * 2.11 + vec3(17.7, 2.9, 13.5);
    v += 0.08 * noise3(p);
    return v;
  }

  // Convective cell profile: bright buoyant centers separated by narrow dark lanes.
  float cellField(vec3 p) {
    float n = noise3(p);
    float ridge = abs(2.0 * n - 1.0);
    return clamp(1.0 - ridge * ridge, 0.0, 1.0);
  }

  void main() {
    float pLen = length(vPosObj);
    vec3 u = pLen > 1e-5 ? vPosObj / pLen : vec3(0.0, 1.0, 0.0);

    float nLen = length(vNormalWorld);
    vec3 nW = nLen > 1e-5 ? vNormalWorld / nLen : vec3(0.0, 1.0, 0.0);
    vec3 vVec = cameraPosition - vWorldPos;
    float vLen = length(vVec);
    vec3 vW = vLen > 1e-5 ? vVec / vLen : nW;
    float mu = clamp(dot(nW, vW), 0.0, 1.0);

    // Temperature factor: 0 = cool M/red supergiant (~3000K), 0.35 = G (~5800K), 1 = hot O/B (>18000K).
    float tempNorm = clamp((uTempK - 3000.0) / 16000.0, 0.0, 1.0);
    float coolStar = 1.0 - smoothstep(0.0, 0.45, tempNorm);

    // Boiling timescale: sluggish giant convection on cool stars, livelier plasma shimmer on hot stars.
    float boilRate = mix(0.06, 0.18, tempNorm);
    float t = uTime * boilRate;
    vec3 seedOff = vec3(uSeed * 13.7, uSeed * 7.3, uSeed * 21.1);

    float freq = clamp(uCellScale, 0.5, 42.0);
    vec3 baseP = u * freq + seedOff;

    // Two-stage domain-warped 3D convective granulation (seamless on sphere, zero pole pinching).
    vec3 driftA = vec3(0.42, -0.29, 0.35) * t;
    vec3 warp = vec3(
      fbm3(baseP * 0.65 + driftA + vec3(1.7, 9.2, 4.3)),
      fbm3(baseP * 0.65 - driftA * 0.8 + vec3(8.3, 2.8, 6.1)),
      fbm3(baseP * 0.65 + driftA * 0.6 + vec3(4.1, 5.5, 11.4))
    ) - 0.5;

    float superCell = fbm3(baseP * 0.55 + warp * 1.15 + driftA * 0.35);
    float macroGran = fbm3(baseP * 1.18 + warp * 1.45 - driftA * 0.55);
    float lanes = cellField(baseP * 1.85 + warp * 1.2 + driftA * 0.7);
    float fineGran = fbm3(baseP * 3.1 + warp * 0.9 + vec3(t * 0.5, -t * 0.35, t * 0.25));

    // Blend macro convective plumes (dramatic on cool supergiants) with crisp fine granules.
    float granSignal = mix(
      0.42 * superCell + 0.30 * macroGran + 0.18 * lanes + 0.10 * fineGran,
      0.22 * superCell + 0.36 * macroGran + 0.28 * lanes + 0.14 * fineGran,
      smoothstep(0.05, 0.55, tempNorm)
    );
    float granCentered = (granSignal - 0.5) * 2.0;

    // Cool stars exhibit wider thermal brightness swings; hot O/B stars stay smoother.
    float contrast = clamp(uCellContrast, 0.0, 1.2);
    float granMod = clamp(1.0 + granCentered * contrast * mix(0.85, 0.50, tempNorm), 0.32, 1.55);

    // Thermal color shift across granules: hot cores lift toward bright cream/white, cool lanes redden.
    vec3 coolTint = mix(vec3(0.62, 0.30, 0.14), vec3(0.80, 0.86, 1.02), tempNorm);
    vec3 hotTint = mix(vec3(1.12, 0.98, 0.82), vec3(1.06, 1.08, 1.14), tempNorm);
    vec3 thermalShift = mix(
      coolTint,
      hotTint,
      smoothstep(-0.65, 0.75, granCentered)
    );
    vec3 plasmaTint = mix(vec3(1.0), thermalShift, clamp(contrast * 0.55, 0.0, 0.58));

    // Dark starspot clusters (umbral core + warm penumbral apron) concentrated toward mid-latitudes.
    float spotAmp = clamp(uSpotStrength, 0.0, 1.0);
    float spotMask = 0.0;
    float penumbra = 0.0;
    float faculae = 0.0;
    if (spotAmp > 0.005) {
      float latBand = 1.0 - smoothstep(0.32, 0.86, abs(u.y));
      vec3 spotP = u * mix(2.2, 4.2, tempNorm) + seedOff * 0.61 + vec3(t * 0.06, 0.0, -t * 0.05);
      float cluster = fbm3(spotP + warp * 0.55);
      float detail = fbm3(spotP * 2.4 + vec3(5.2, 11.7, 3.4));
      float spotField = cluster * 0.72 + detail * 0.28;
      float thresh = mix(0.62, 0.74, tempNorm) - spotAmp * 0.14;
      float rawPen = smoothstep(thresh, thresh + 0.09, spotField) * latBand;
      float rawUmb = smoothstep(thresh + 0.075, thresh + 0.15, spotField) * latBand;
      penumbra = rawPen * spotAmp;
      spotMask = rawUmb * spotAmp;
      // Subtle bright magnetic faculae ringing active spot groups, stronger near the limb.
      float ring = smoothstep(thresh - 0.07, thresh - 0.005, spotField) * (1.0 - rawPen) * latBand;
      faculae = ring * spotAmp * mix(0.20, 0.85, 1.0 - mu);
    }

    float spotDark = (1.0 - 0.42 * penumbra) * (1.0 - 0.58 * spotMask);
    vec3 spotColor = mix(vec3(1.0), mix(vec3(0.58, 0.26, 0.12), vec3(0.70, 0.74, 0.86), tempNorm), clamp(penumbra * 0.8 + spotMask * 0.5, 0.0, 0.85));

    // Physical quadratic limb darkening: I(mu) = 1 - u1*(1 - mu) - u2*(1 - mu)^2.
    float ld = clamp(uLimbDarkening, 0.0, 1.0);
    float om = 1.0 - mu;
    float u1 = 0.62 * ld;
    float u2 = 0.24 * ld;
    float limbDark = clamp(1.0 - u1 * om - u2 * om * om, 0.14, 1.0);

    // Subtle chromospheric rim flare glow along the grazing limb (restrained, never neon).
    float rimBase = om * om * om;
    float rimWave = fbm3(u * 5.8 + seedOff * 1.3 + vec3(uTime * 0.18, -uTime * 0.14, uTime * 0.11));
    float rimFlare = rimBase * (0.28 + 0.72 * smoothstep(0.32, 0.82, rimWave));
    vec3 chromoTint = mix(
      vec3(1.18, 0.56, 0.28),
      vec3(0.92, 1.06, 1.24),
      smoothstep(0.15, 0.80, tempNorm)
    );
    vec3 chromoGlow = mix(uRgb, uRgb * chromoTint, mix(0.55, 0.30, coolStar)) * (rimFlare * mix(0.38, 0.28, tempNorm));

    // Calibrated linear radiance (~0.9 - 1.9 peak) for photographic ACES tone mapping.
    float baseLum = mix(1.22, 1.52, tempNorm);
    vec3 baseCol = max(uRgb, vec3(0.02));
    vec3 photosphere = baseCol * plasmaTint * spotColor * (baseLum * (granMod + 0.22 * faculae) * spotDark * limbDark);

    vec3 outCol = clamp(photosphere + chromoGlow, vec3(0.0), vec3(1.9));
    gl_FragColor = vec4(outCol, 1.0);
  }
`;

const coronaVertexShader = /* glsl */ `
  varying vec3 vPosObj;
  varying vec3 vWorldPos;
  varying vec3 vCenterW;
  varying float vWorldScale;

  void main() {
    vPosObj = position;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vCenterW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vWorldScale = max(length((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz), 1e-5);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const coronaFragmentShader = /* glsl */ `
  uniform vec3 uRgb;
  uniform float uCoronaStrength;
  uniform float uTempK;
  uniform float uSeed;
  uniform float uTime;

  varying vec3 vPosObj;
  varying vec3 vWorldPos;
  varying vec3 vCenterW;
  varying float vWorldScale;

  float hash31(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.54 * noise3(p);
    p = p * 2.05 + vec3(7.3, 13.1, 4.7);
    v += 0.29 * noise3(p);
    p = p * 2.08 + vec3(19.2, 3.8, 9.4);
    v += 0.17 * noise3(p);
    return v;
  }

  void main() {
    vec3 ray = vWorldPos - cameraPosition;
    float rayLen = length(ray);
    vec3 rdW = rayLen > 1e-5 ? ray / rayLen : vec3(0.0, 0.0, -1.0);

    // Closest approach of the view ray to the star center in star-radius units.
    vec3 toCenter = vCenterW - cameraPosition;
    float bNorm = length(cross(toCenter, rdW)) / vWorldScale;

    // Smooth radial fade reaching exactly 0.0 at the outer shell boundary (r = 1.55).
    float t = clamp((bNorm - 1.0) / 0.55, 0.0, 1.0);
    float outerFade = (1.0 - t) * (1.0 - t);
    float coreFalloff = outerFade / (0.36 + 3.2 * t * t);

    // Subtle animated coronal streamers / plumes (using unit direction on the shell).
    float pLen = length(vPosObj);
    vec3 u = pLen > 1e-5 ? vPosObj / pLen : vec3(0.0, 1.0, 0.0);
    float tempNorm = clamp((uTempK - 3000.0) / 16000.0, 0.0, 1.0);
    float anim = uTime * mix(0.07, 0.15, tempNorm);
    vec3 seedOff = vec3(uSeed * 9.1, uSeed * 15.3, uSeed * 4.7);

    float plumeA = fbm3(vec3(u.x * 3.8, u.y * 2.2, u.z * 3.8) + seedOff + vec3(anim, -anim * 0.4, anim * 0.7));
    float plumeB = fbm3(u * 6.5 - seedOff * 0.6 + vec3(-anim * 0.6, anim * 0.5, -anim * 0.3));
    float streamer = 0.68 + 0.52 * smoothstep(0.28, 0.85, plumeA * 0.68 + plumeB * 0.32);

    // Gentle equatorial emphasis mimics solar dipole streamer belts.
    float eqWeight = 0.82 + 0.28 * (1.0 - u.y * u.y);

    float strength = clamp(uCoronaStrength, 0.0, 1.5);
    float lum = coreFalloff * streamer * eqWeight * strength * 0.46;

    // Slight warm/cool coronal tint shift, strictly bounded <= 0.60 linear radiance.
    vec3 tint = mix(vec3(1.04, 0.84, 0.68), vec3(0.88, 0.96, 1.08), tempNorm);
    vec3 col = min(max(uRgb, vec3(0.02)) * tint * lum, vec3(0.60));

    gl_FragColor = vec4(col, outerFade);
  }
`;

export function createStarModel(params = {}) {
  const rgb = params.rgb ?? [1.0, 0.96, 0.90];
  const tempK = clamp(params.tempK ?? 5778, 1800, 50000);
  const cellScale = clamp(params.cellScale ?? 6.5, 0.5, 42.0);
  const cellContrast = clamp(params.cellContrast ?? 0.38, 0.0, 1.2);
  const spotStrength = clamp(params.spotStrength ?? 0.32, 0.0, 1.0);
  const coronaStrength = clamp(params.coronaStrength ?? 0.65, 0.0, 1.5);
  const limbDarkening = clamp(params.limbDarkening ?? 0.68, 0.0, 1.0);
  const seed = Number.isFinite(params.seed) ? params.seed : 0.0;

  const group = new THREE.Group();
  group.name = 'star-model';

  const colorVec = new THREE.Vector3(
    clamp(rgb[0] ?? 1.0, 0.0, 2.0),
    clamp(rgb[1] ?? 0.96, 0.0, 2.0),
    clamp(rgb[2] ?? 0.90, 0.0, 2.0),
  );

  // ── Photosphere ──────────────────────────────────────────────────────────
  const photosphereGeom = new THREE.SphereGeometry(1, 64, 48);
  const photosphereUniforms = {
    uRgb: { value: colorVec },
    uTempK: { value: tempK },
    uCellScale: { value: cellScale },
    uCellContrast: { value: cellContrast },
    uSpotStrength: { value: spotStrength },
    uLimbDarkening: { value: limbDarkening },
    uSeed: { value: seed },
    uTime: { value: 0 },
  };
  const photosphereMat = new THREE.ShaderMaterial({
    uniforms: photosphereUniforms,
    vertexShader: photosphereVertexShader,
    fragmentShader: photosphereFragmentShader,
    side: THREE.FrontSide,
    depthWrite: true,
    transparent: false,
  });
  const photosphere = new THREE.Mesh(photosphereGeom, photosphereMat);
  photosphere.name = 'star-photosphere';
  group.add(photosphere);

  // ── Corona shell ─────────────────────────────────────────────────────────
  const coronaGeom = new THREE.SphereGeometry(1.55, 48, 32);
  const coronaUniforms = {
    uRgb: { value: colorVec.clone() },
    uCoronaStrength: { value: coronaStrength },
    uTempK: { value: tempK },
    uSeed: { value: seed },
    uTime: { value: 0 },
  };
  const coronaMat = new THREE.ShaderMaterial({
    uniforms: coronaUniforms,
    vertexShader: coronaVertexShader,
    fragmentShader: coronaFragmentShader,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  const corona = new THREE.Mesh(coronaGeom, coronaMat);
  corona.name = 'star-corona';
  corona.renderOrder = 1;
  group.add(corona);

  const rotSpeed = 0.018 + 0.022 * clamp((tempK - 3000) / 16000, 0, 1);
  let disposed = false;

  return {
    group,
    update(dtSeconds) {
      if (disposed) return;
      const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
      photosphereUniforms.uTime.value += dt;
      coronaUniforms.uTime.value += dt;
      photosphere.rotation.y += rotSpeed * dt;
      corona.rotation.y += rotSpeed * 0.45 * dt;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      photosphereGeom.dispose();
      photosphereMat.dispose();
      coronaGeom.dispose();
      coronaMat.dispose();
    },
  };
}
