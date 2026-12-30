// NASA/SDO-style procedural 3D star model: crisp multi-scale Worley/Voronoi granulation,
// rich true color under ACES, striated sunspot umbra/penumbra + active-region plage,
// 3D arched magnetic prominence loops, and sharp fibrous coronal streamers.
// Zero textures, zero network assets, zero modelMatrix in fragment shaders, full dispose().
import * as THREE from 'three';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function seededRand(seed) {
  let s = (Math.floor((Number.isFinite(seed) ? seed : 0.37) * 4294967296) >>> 0) || 0x85ebca6b;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const photosphereVertexShader = /* glsl */ `
  varying vec3 vPosObj;
  varying vec3 vWorldPos;
  varying vec3 vNormalWorld;

  void main() {
    vPosObj = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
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
  varying vec3 vWorldPos;
  varying vec3 vNormalWorld;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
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

  float fbm4(vec3 p) {
    float v = 0.50 * noise3(p);
    p = p * 2.07 + vec3(11.3, 5.7, 19.1);
    v += 0.27 * noise3(p);
    p = p * 2.03 + vec3(3.1, 23.9, 7.3);
    v += 0.14 * noise3(p);
    p = p * 2.11 + vec3(17.7, 2.9, 13.5);
    v += 0.09 * noise3(p);
    return v;
  }

  // Seamless 3D Worley/Voronoi returning vec2(F1, F2 - F1) for razor-sharp convective cell lanes.
  vec2 worley(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    float d1 = 8.0;
    float d2 = 8.0;
    for (int z = -1; z <= 1; z++) {
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec3 g = vec3(float(x), float(y), float(z));
          vec3 o = hash33(i + g);
          vec3 r = g + (0.15 + 0.70 * o) - f;
          float d = dot(r, r);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
    }
    float f1 = sqrt(max(0.0, d1));
    float f2 = sqrt(max(0.0, d2));
    return vec2(f1, f2 - f1);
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
    float om = 1.0 - mu;

    // 0 = cool M supergiant (~3200K), ~0.3 = solar G (~5800K), 1 = hot O/B (>18000K).
    float tempNorm = clamp((uTempK - 3200.0) / 15000.0, 0.0, 1.0);
    float coolStar = 1.0 - smoothstep(0.0, 0.40, tempNorm);
    float t = uTime * mix(0.055, 0.14, tempNorm);
    vec3 seedOff = vec3(uSeed * 17.3, uSeed * 9.7, uSeed * 29.1);

    // High-frequency NASA/SDO boiling magnetic plasma (turbulent warped fBM + delicate rice-grain cells).
    float macroFreq = mix(5.5, 11.5, clamp(uCellScale / 9.0, 0.0, 1.0));
    vec3 drift = vec3(0.26, -0.18, 0.22) * t;
    vec3 warpA = vec3(
      fbm4(u * 4.2 + seedOff + drift * 0.4),
      fbm4(u * 4.2 + seedOff + vec3(5.3, 1.9, 8.7) - drift * 0.3),
      fbm4(u * 4.2 + seedOff + vec3(11.1, 7.2, 3.4) + drift * 0.25)
    ) - 0.5;
    vec3 warpB = vec3(
      fbm4(u * 9.5 + warpA * 1.4 - seedOff * 0.6 + drift * 0.6),
      fbm4(u * 9.5 + warpA * 1.4 + vec3(2.8, 12.1, 6.4) + drift * 0.35),
      fbm4(u * 9.5 + warpA * 1.4 + vec3(14.3, 3.7, 9.2) - drift * 0.5)
    ) - 0.5;

    // Multi-scale turbulent boiling plasma reminiscent of SDO 171Å / 304Å imagery.
    float boilMacro = fbm4(u * (macroFreq * 0.85) + seedOff + warpA * 2.1 + drift * 0.3);
    float boilMid = fbm4(u * (macroFreq * 1.9) + warpB * 1.8 - seedOff * 0.5 - drift * 0.45);
    float boilFine = fbm4(u * (macroFreq * 4.2) + warpA * 1.3 + warpB * 0.9 + drift * 0.55);

    // Subtle high-frequency solar granulation (no turtle-shell polygon cracks!).
    vec2 wFine = worley(u * (macroFreq * 2.8) + seedOff * 0.4 + warpA * 0.9);
    float granDot = 1.0 - smoothstep(0.05, 0.72, wFine.x);
    float softLane = smoothstep(0.0, 0.26, wFine.y);
    float granMod = mix(0.84, 1.08, granDot * (0.45 + 0.55 * softLane));

    // Ridged bright plasma arcs & magnetic fibrils across active zones.
    float ridge = 1.0 - abs(2.0 * fbm4(u * (macroFreq * 1.65) + warpA * 2.4 - drift * 0.35) - 1.0);
    float filament = smoothstep(0.55, 0.94, ridge);

    // Combine into rich boiling convective field in [0..1].
    float rawGran = clamp(
      (0.46 * boilMacro + 0.34 * boilMid + 0.20 * boilFine) * granMod + 0.14 * filament,
      0.0, 1.0
    );

    // Dramatic thermal swing on cool M supergiants; crisp finer SDO plasma on G/F/K; hot blue on O/B.
    float contrast = clamp(uCellContrast, 0.15, 1.0);
    float granLum = clamp(mix(0.86, 0.42 + rawGran * 1.12, mix(0.95, 0.62, tempNorm) * (0.62 + 0.55 * contrast)), 0.22, 1.48);

    // Active-region plage ribbons & magnetic flare knots in mid-latitudes.
    float latBand = 1.0 - smoothstep(0.14, 0.72, abs(u.y));
    float plageNoise = fbm4(u * 5.2 + seedOff * 0.8 + warpA * 1.5 + vec3(t * 0.08, 0.0, -t * 0.06));
    float plage = smoothstep(0.58, 0.82, plageNoise) * smoothstep(0.35, 0.88, ridge) * latBand;

    // Realistic sunspots: dark umbral core + radially striated penumbra.
    float spotAmp = clamp(uSpotStrength, 0.0, 1.0);
    float umbra = 0.0;
    float penumbra = 0.0;
    if (spotAmp > 0.005) {
      vec3 sp = u * mix(2.8, 5.2, tempNorm) + seedOff * 0.53 + vec3(t * 0.04, 0.0, -t * 0.03);
      float sField = fbm4(sp + warpA * 0.5) * 0.74 + fbm4(sp * 2.6 + vec3(3.1, 8.4, 2.2)) * 0.26;
      float sThresh = mix(0.56, 0.68, tempNorm) - spotAmp * 0.11;
      float stria = 0.72 + 0.28 * fbm4(u * 34.0 + warpB * 1.8);
      penumbra = smoothstep(sThresh, sThresh + 0.075, sField) * latBand * spotAmp * stria;
      umbra = smoothstep(sThresh + 0.065, sThresh + 0.125, sField) * latBand * spotAmp;
    }
    float spotMult = (1.0 - 0.56 * penumbra) * (1.0 - 0.84 * umbra);

    // True 3-anchor blackbody palette: M/K fiery crimson-orange -> G golden amber -> B/O sapphire-white!
    // Never linearly blend crimson into blue (that creates dusty pink/mauve!).
    float coolToSolar = smoothstep(3400.0, 6200.0, uTempK);
    float solarToHot = smoothstep(6200.0, 12500.0, uTempK);

    vec3 darkM = vec3(0.42, 0.035, 0.005);
    vec3 midM  = vec3(1.12, 0.30, 0.03);
    vec3 hotM  = vec3(1.30, 0.84, 0.26);

    vec3 darkG = vec3(0.56, 0.20, 0.015);
    vec3 midG  = vec3(1.16, 0.74, 0.16);
    vec3 hotG  = vec3(1.32, 1.12, 0.62);

    vec3 darkB = vec3(0.16, 0.42, 0.96);
    vec3 midB  = vec3(0.56, 0.82, 1.24);
    vec3 hotB  = vec3(1.02, 1.16, 1.38);

    vec3 cDark = mix(mix(darkM, darkG, coolToSolar), darkB, solarToHot);
    vec3 cMid  = mix(mix(midM,  midG,  coolToSolar), midB,  solarToHot);
    vec3 cHot  = mix(mix(hotM,  hotG,  coolToSolar), hotB,  solarToHot);

    vec3 color = mix(cDark, cMid, smoothstep(0.18, 0.56, rawGran));
    color = mix(color, cHot, smoothstep(0.54, 0.92, rawGran));

    // Bright active plage & flare ribbons
    vec3 plageTint = mix(mix(vec3(1.35, 0.90, 0.36), vec3(1.40, 1.22, 0.72), coolToSolar), vec3(1.12, 1.24, 1.45), solarToHot);
    color = mix(color, plageTint, clamp(plage * 0.72, 0.0, 0.72));

    // Quadratic limb darkening calibrated for crisp solar sphere contrast.
    float ld = clamp(uLimbDarkening, 0.20, 1.0);
    float u1 = 0.68 * ld;
    float u2 = 0.20 * ld;
    float limb = clamp(1.0 - u1 * om - u2 * om * om, 0.14, 1.0);

    // Thin chromospheric spicule rim separating photosphere cleanly from coronal glow.
    float spiculeEdge = smoothstep(0.76, 0.99, om) * (0.45 + 0.55 * fbm4(u * 28.0 + seedOff + vec3(uTime * 0.25)));
    vec3 chromoTint = mix(mix(vec3(1.28, 0.26, 0.04), vec3(1.32, 0.68, 0.14), coolToSolar), vec3(0.45, 0.84, 1.38), solarToHot);
    vec3 chromo = chromoTint * (spiculeEdge * 0.62);

    // Controlled pre-ACES exposure keeps vibrant saturation instead of washing to cream.
    float exposure = mix(0.84, 0.98, solarToHot);
    vec3 outCol = color * (exposure * granLum * spotMult * limb) + chromo;
    gl_FragColor = vec4(clamp(outCol, vec3(0.0), vec3(1.55)), 1.0);
  }
`;

// Crisp fibrous radial corona streamers (no muddy uniform fog ball!).
const coronaVertexShader = /* glsl */ `
  varying vec3 vPosObj;
  varying vec3 vWorldPos;
  varying vec3 vCenterW;
  varying float vWorldScale;

  void main() {
    vPosObj = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vCenterW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    vWorldScale = max(length((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz), 1e-5);
    gl_Position = projectionMatrix * viewMatrix * wp;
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

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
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
    p = p * 2.09 + vec3(7.3, 13.1, 4.7);
    v += 0.29 * noise3(p);
    p = p * 2.05 + vec3(19.2, 3.8, 9.4);
    v += 0.17 * noise3(p);
    return v;
  }

  void main() {
    vec3 ray = vWorldPos - cameraPosition;
    float rayLen = length(ray);
    vec3 rdW = rayLen > 1e-5 ? ray / rayLen : vec3(0.0, 0.0, -1.0);
    vec3 toCenter = vCenterW - cameraPosition;
    float bNorm = length(cross(toCenter, rdW)) / vWorldScale;

    float t = clamp((bNorm - 1.0) / 0.65, 0.0, 1.0);
    float outerFade = (1.0 - t) * (1.0 - t) * (1.0 - t);
    float tightBase = exp(-t * 6.8);

    // Direction purely perpendicular to radial line → crisp radial streamer rays!
    float pLen = length(vPosObj);
    vec3 u = pLen > 1e-5 ? vPosObj / pLen : vec3(0.0, 1.0, 0.0);
    float tempNorm = clamp((uTempK - 3200.0) / 15000.0, 0.0, 1.0);
    float anim = uTime * mix(0.05, 0.11, tempNorm);
    vec3 sOff = vec3(uSeed * 9.1, uSeed * 15.3, uSeed * 4.7);

    // High-frequency radial brush rays modulated gently along radius.
    float rayA = fbm3(u * 14.0 + sOff + vec3(anim * 0.25));
    float rayB = fbm3(u * 28.0 - sOff * 0.6 - vec3(anim * 0.4));
    float rays = pow(clamp(rayA * 0.62 + rayB * 0.38, 0.0, 1.0), 1.8) * 1.45;
    float eqWeight = 0.72 + 0.42 * (1.0 - u.y * u.y);

    float strength = clamp(uCoronaStrength, 0.0, 1.5);
    float lum = (tightBase * 0.65 + outerFade * rays * 0.85) * eqWeight * strength * 0.36;

    vec3 coolCor = vec3(1.18, 0.34, 0.06);
    vec3 solarCor = vec3(1.22, 0.78, 0.20);
    vec3 hotCor = vec3(0.45, 0.80, 1.32);
    vec3 tint = mix(mix(coolCor, solarCor, smoothstep(3400.0, 6200.0, uTempK)), hotCor, smoothstep(6200.0, 12500.0, uTempK));
    vec3 col = min(tint * lum, vec3(0.48));
    gl_FragColor = vec4(col, outerFade);
  }
`;

// Animated plasma prominence loops arching off active regions on the limb.
function createProminences({ tempK, seed, count = 4 }) {
  const rand = seededRand(seed + 0.17);
  const group = new THREE.Group();
  const geometries = [];
  const materials = [];
  const coolToSolar = clamp((tempK - 3400) / 2800, 0, 1);
  const solarToHot = clamp((tempK - 6200) / 6300, 0, 1);
  const baseCol = solarToHot > 0.35
    ? new THREE.Vector3(0.48, 0.86, 1.38)
    : (coolToSolar > 0.5 ? new THREE.Vector3(1.38, 0.72, 0.16) : new THREE.Vector3(1.35, 0.30, 0.06));

  for (let i = 0; i < count; i++) {
    const lat = (rand() * 2 - 1) * 0.58; // mid-latitudes
    const lon = rand() * Math.PI * 2;
    const span = 0.20 + rand() * 0.24;
    const height = 0.11 + rand() * 0.18;
    const tilt = (rand() * 2 - 1) * 0.5;

    const dirAt = (a, b, r) => new THREE.Vector3(
      Math.cos(b) * Math.cos(a) * r,
      Math.sin(b) * r,
      Math.cos(b) * Math.sin(a) * r,
    );
    const pts = [];
    for (let k = 0; k <= 8; k++) {
      const f = k / 8;
      const arch = Math.sin(f * Math.PI);
      pts.push(dirAt(
        lon + (f - 0.5) * span,
        lat + (f - 0.5) * span * tilt,
        0.955 + arch * height,
      ));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geom = new THREE.TubeGeometry(curve, 24, 0.012 + rand() * 0.010, 6, false);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: baseCol.clone() },
        uTime: { value: 0 },
        uPhase: { value: rand() * 10 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uTime;
        uniform float uPhase;
        varying vec2 vUv;
        void main() {
          float endFade = sin(vUv.x * 3.14159265);
          float crossFade = sin(vUv.y * 3.14159265);
          float flow = 0.55 + 0.45 * sin(vUv.x * 18.0 - uTime * 2.1 + uPhase);
          float alpha = endFade * endFade * crossFade * flow * 0.62;
          if (alpha <= 0.01) discard;
          gl_FragColor = vec4(uColor * alpha, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geom, mat);
    group.add(mesh);
    geometries.push(geom);
    materials.push(mat);
  }
  return { group, geometries, materials };
}

export function createStarModel(params = {}) {
  const rgb = params.rgb ?? [1.0, 0.94, 0.82];
  const tempK = clamp(params.tempK ?? 5778, 1800, 50000);
  const cellScale = clamp(params.cellScale ?? 6.0, 0.5, 42.0);
  const cellContrast = clamp(params.cellContrast ?? 0.50, 0.0, 1.2);
  const spotStrength = clamp(params.spotStrength ?? 0.42, 0.0, 1.0);
  const coronaStrength = clamp(params.coronaStrength ?? 0.72, 0.0, 1.5);
  const limbDarkening = clamp(params.limbDarkening ?? 0.72, 0.0, 1.0);
  const seed = Number.isFinite(params.seed) ? params.seed : 0.31;

  const group = new THREE.Group();
  group.name = 'star-model';

  const colorVec = new THREE.Vector3(
    clamp(rgb[0] ?? 1.0, 0.0, 2.0),
    clamp(rgb[1] ?? 0.94, 0.0, 2.0),
    clamp(rgb[2] ?? 0.82, 0.0, 2.0),
  );

  // Photosphere
  const photoGeom = new THREE.SphereGeometry(1, 72, 56);
  const photoMat = new THREE.ShaderMaterial({
    uniforms: {
      uRgb: { value: colorVec },
      uTempK: { value: tempK },
      uCellScale: { value: cellScale },
      uCellContrast: { value: cellContrast },
      uSpotStrength: { value: spotStrength },
      uLimbDarkening: { value: limbDarkening },
      uSeed: { value: seed },
      uTime: { value: 0 },
    },
    vertexShader: photosphereVertexShader,
    fragmentShader: photosphereFragmentShader,
  });
  const photosphere = new THREE.Mesh(photoGeom, photoMat);
  photosphere.name = 'photosphere';
  group.add(photosphere);

  // Magnetic prominence loops
  const loopCount = tempK > 12000 ? 2 : 5;
  const prominences = createProminences({ tempK, seed, count: loopCount });
  group.add(prominences.group);

  // Fibrous corona shell
  const coronaGeom = new THREE.SphereGeometry(1.65, 56, 40);
  const coronaMat = new THREE.ShaderMaterial({
    uniforms: {
      uRgb: { value: colorVec.clone() },
      uCoronaStrength: { value: coronaStrength },
      uTempK: { value: tempK },
      uSeed: { value: seed },
      uTime: { value: 0 },
    },
    vertexShader: coronaVertexShader,
    fragmentShader: coronaFragmentShader,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const corona = new THREE.Mesh(coronaGeom, coronaMat);
  corona.name = 'corona';
  group.add(corona);

  let elapsed = 0;

  return {
    group,
    update(dtSeconds) {
      const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
      elapsed += dt;
      photoMat.uniforms.uTime.value = elapsed;
      coronaMat.uniforms.uTime.value = elapsed;
      for (let i = 0; i < prominences.materials.length; i++) {
        prominences.materials[i].uniforms.uTime.value = elapsed;
      }
      if (dt > 0) {
        const spin = 0.025 * dt;
        photosphere.rotation.y += spin;
        prominences.group.rotation.y += spin;
      }
    },
    dispose() {
      photoGeom.dispose();
      photoMat.dispose();
      coronaGeom.dispose();
      coronaMat.dispose();
      for (const g of prominences.geometries) g.dispose();
      for (const m of prominences.materials) m.dispose();
    },
  };
}
