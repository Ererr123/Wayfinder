// Zero-texture, zero-network procedural 3D exotic cosmic models:
// - Black holes (event horizon shadow, thin Einstein photon ring, gravitationally lensed disk arch,
//   Doppler-beamed striated accretion disk, optional relativistic polar jets)
// - Quasars (hot blue-white Eddington disk, photon ring, twin shock-knot jets, host galaxy glow)
// - Pulsars & Magnetars (compact ice-blue/violet neutron star, dipolar field loops, sweeping beams)
// - White Dwarfs (dazzling compact degenerate sphere with crisp limb darkening & subtle crystalline sheen)
// Strict GLSL hygiene: zero modelMatrix in fragment shaders, zero pow(neg), zero reversed smoothstep, zero atan.
import * as THREE from 'three';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

function hashSeedInt(seed) {
  if (Number.isFinite(seed)) {
    return seed >= 0 && seed < 1 ? (Math.floor(seed * 4294967296) >>> 0) : (seed | 0) >>> 0;
  }
  return 0x517cc1b7;
}

const NOISE_GLSL = /* glsl */ `
  float eHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float eNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(eHash31(i), eHash31(i + vec3(1.0,0.0,0.0)), u.x),
          mix(eHash31(i + vec3(0.0,1.0,0.0)), eHash31(i + vec3(1.0,1.0,0.0)), u.x), u.y),
      mix(mix(eHash31(i + vec3(0.0,0.0,1.0)), eHash31(i + vec3(1.0,0.0,1.0)), u.x),
          mix(eHash31(i + vec3(0.0,1.0,1.0)), eHash31(i + vec3(1.0,1.0,1.0)), u.x), u.y),
      u.z
    );
  }
  float eFbm3(vec3 p) {
    float v = 0.52 * eNoise3(p);
    p = p * 2.07 + vec3(7.1, 13.3, 5.9);
    v += 0.28 * eNoise3(p);
    p = p * 2.03 + vec3(19.4, 3.2, 11.7);
    v += 0.13 * eNoise3(p);
    p = p * 2.11 + vec3(2.8, 17.6, 8.1);
    v += 0.07 * eNoise3(p);
    return v;
  }
`;

// Thin relativistic polar jet tube (shared by jetted black holes, quasars, and pulsars).
function createPolarJets({ length, baseR, tipR, baseOffset = 0.9, colorA, colorB, intensity, track }) {
  const jetGroup = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColorA: { value: new THREE.Vector3(...colorA) },
      uColorB: { value: new THREE.Vector3(...colorB) },
      uIntensity: { value: intensity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mv.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      ${NOISE_GLSL}
      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(-vViewPos);
        float core = abs(dot(N, V));
        float softEdge = core * core;
        float t = clamp(vUv.y, 0.0, 1.0);
        float lenFade = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.35, 1.0, t));
        float ang = vUv.x * 6.2831853;
        vec3 sp = vec3(cos(ang) * 1.4, t * 7.0 - uTime * 2.4, sin(ang) * 1.4);
        float knot = 0.55 + 0.75 * smoothstep(0.45, 0.82, eFbm3(sp));
        float helical = 0.72 + 0.28 * sin(ang * 2.0 + t * 14.0 - uTime * 3.1);
        float a = softEdge * lenFade * knot * helical * uIntensity;
        if (a <= 0.002) discard;
        vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 0.75, t));
        gl_FragColor = vec4(min(col * a, vec3(1.2)), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const geomN = new THREE.CylinderGeometry(tipR, baseR, length, 24, 1, true);
  geomN.translate(0, length * 0.5 + baseOffset, 0);
  const geomS = new THREE.CylinderGeometry(tipR, baseR, length, 24, 1, true);
  geomS.rotateX(Math.PI);
  geomS.translate(0, -length * 0.5 - baseOffset, 0);

  jetGroup.add(new THREE.Mesh(geomN, mat));
  jetGroup.add(new THREE.Mesh(geomS, mat));
  track(geomN, mat);
  track(geomS, mat);
  return { jetGroup, jetMat: mat };
}

// ── Black Hole / Quasar builder ──────────────────────────────────────────────
function buildAccretingHole({ isQuasar, hasJets, seed, track }) {
  const root = new THREE.Group();
  const sFloat = (hashSeedInt(seed) % 10000) / 10000;

  // Pitch-black event horizon shadow sphere.
  const bhGeom = new THREE.SphereGeometry(1.0, 64, 48);
  const bhMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const bhMesh = new THREE.Mesh(bhGeom, bhMat);
  bhMesh.name = 'event-horizon';
  root.add(bhMesh);
  track(bhGeom, bhMat);

  // Gravitational-lensing Einstein photon ring + warped upper/lower disk arch (ray-bent shell).
  const lensGeom = new THREE.SphereGeometry(2.65, 64, 48);
  const lensMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: sFloat },
      uInnerCol: { value: new THREE.Vector3(...(isQuasar ? [0.92, 0.97, 1.35] : [1.38, 1.06, 0.62])) },
      uOuterCol: { value: new THREE.Vector3(...(isQuasar ? [0.35, 0.62, 1.18] : [0.98, 0.34, 0.08])) },
      uRingGain: { value: isQuasar ? 1.25 : 1.05 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vCenterW;
      varying float vScale;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vCenterW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vScale = max(length((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz), 1e-5);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform vec3 uInnerCol;
      uniform vec3 uOuterCol;
      uniform float uRingGain;
      varying vec3 vWorldPos;
      varying vec3 vCenterW;
      varying float vScale;
      ${NOISE_GLSL}
      void main() {
        vec3 ray = vWorldPos - cameraPosition;
        float rLen = length(ray);
        vec3 rd = rLen > 1e-5 ? ray / rLen : vec3(0.0, 0.0, -1.0);
        vec3 toC = vCenterW - cameraPosition;
        // Impact parameter b in event-horizon radii (1.0 = shadow limb).
        vec3 perp = cross(toC, rd);
        float b = length(perp) / vScale;
        if (b < 0.99 || b > 2.60) discard;

        // Razor-sharp inner Einstein photon ring right outside shadow b = 1.03.
        float photonRing = exp(-((b - 1.035) * (b - 1.035)) / 0.0014);
        // Broader soft lensed halo arching cleanly over the top & bottom of the black shadow.
        float archBand = exp(-((b - 1.20) * (b - 1.20)) / 0.048);
        vec3 viewRight = normalize(cross(vec3(0.0, 1.0, 0.0), rd));
        vec3 viewUp = cross(rd, viewRight);
        vec3 offset = (vWorldPos - vCenterW);
        vec3 proj = offset - rd * dot(offset, rd);
        float pl = length(proj);
        vec3 pDir = pl > 1e-5 ? proj / pl : viewUp;

        float vertArch = abs(dot(pDir, viewUp)); // peaks over poles (lensed back disk!)
        float doppler = 0.72 + 0.42 * dot(pDir, viewRight); // brighter approaching limb!

        float swirl = eFbm3(vec3(pDir * 5.2 + vec3(uTime * 0.16, 0.0, -uTime * 0.12) + uSeed * 11.0));
        float archMask = (0.35 + 0.65 * vertArch) * (0.68 + 0.55 * swirl);

        float lum = (photonRing * 1.15 + archBand * archMask * 0.34) * doppler * uRingGain;
        float tCol = clamp((b - 1.02) / 0.52, 0.0, 1.0);
        vec3 col = mix(uInnerCol, uOuterCol, tCol) * lum;
        gl_FragColor = vec4(min(col, vec3(1.55)), 1.0);
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const lensMesh = new THREE.Mesh(lensGeom, lensMat);
  lensMesh.name = 'photon-ring';
  root.add(lensMesh);
  track(lensGeom, lensMat);

  // Tilted equatorial Doppler-beamed accretion disk.
  const diskOuter = isQuasar ? 4.4 : 3.95;
  const diskGeom = new THREE.RingGeometry(1.18, diskOuter, 128, 12);
  diskGeom.rotateX(-Math.PI * 0.5);
  const diskMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: sFloat },
      uOuterR: { value: diskOuter },
      uHotCol: { value: new THREE.Vector3(...(isQuasar ? [0.95, 1.02, 1.42] : [1.45, 1.12, 0.68])) },
      uCoolCol: { value: new THREE.Vector3(...(isQuasar ? [0.28, 0.52, 1.15] : [0.92, 0.24, 0.05])) },
      uGain: { value: isQuasar ? 1.20 : 1.02 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      varying vec3 vWorldPos;
      void main() {
        vLocal = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uOuterR;
      uniform vec3 uHotCol;
      uniform vec3 uCoolCol;
      uniform float uGain;
      varying vec3 vLocal;
      varying vec3 vWorldPos;
      ${NOISE_GLSL}
      void main() {
        float r = length(vLocal.xz);
        float t = clamp((r - 1.18) / (uOuterR - 1.18), 0.0, 1.0);
        float inFade = smoothstep(0.0, 0.06, t);
        float outFade = 1.0 - smoothstep(0.45, 1.0, t);

        // Differential Keplerian shear spiral streaks (zero atan, pure unit-vector twist).
        vec2 dir = vLocal.xz / max(r, 1e-4);
        float twist = -uTime * (0.85 / (0.35 + t)) + r * 3.8 + uSeed * 6.2831;
        float cs = cos(twist);
        float sn = sin(twist);
        vec2 rot = vec2(dir.x * cs - dir.y * sn, dir.x * sn + dir.y * cs);
        float streakA = eFbm3(vec3(rot * 2.8, r * 1.4));
        float streakB = eFbm3(vec3(rot * 6.2 + vec2(3.1, 7.4), r * 2.8));
        float rings = 0.72 + 0.28 * sin(r * 19.0 + streakA * 4.5);
        float density = (0.32 + 0.92 * smoothstep(0.24, 0.85, streakA * 0.62 + streakB * 0.38)) * rings;

        // Relativistic Doppler beaming: approaching side brighter & shifted hotter!
        vec3 tang = vec3(-dir.y, 0.0, dir.x);
        vec3 toCam = normalize(cameraPosition - vWorldPos);
        float approach = dot(tang, toCam);
        float doppler = clamp(1.0 + 0.58 * approach, 0.42, 1.65);

        float lum = inFade * outFade * density * doppler * (1.28 - 0.72 * t) * uGain;
        if (lum <= 0.002) discard;

        float colT = clamp(t * 1.15 - approach * 0.18, 0.0, 1.0);
        vec3 col = mix(uHotCol, uCoolCol, colT) * lum;
        gl_FragColor = vec4(min(col, vec3(1.55)), 1.0);
      }
    `,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  const diskMesh = new THREE.Mesh(diskGeom, diskMat);
  diskMesh.name = 'accretion-disk';
  root.add(diskMesh);
  track(diskGeom, diskMat);

  let jetMat = null;
  if (hasJets || isQuasar) {
    const jets = createPolarJets({
      length: isQuasar ? 7.6 : 5.2,
      baseR: isQuasar ? 0.14 : 0.08,
      tipR: isQuasar ? 0.62 : 0.34,
      colorA: isQuasar ? [0.90, 0.98, 1.45] : [0.58, 0.82, 1.32],
      colorB: isQuasar ? [0.32, 0.45, 1.05] : [0.22, 0.38, 0.92],
      intensity: isQuasar ? 0.62 : 0.40,
      track,
    });
    root.add(jets.jetGroup);
    jetMat = jets.jetMat;
  }

  // Soft host-galaxy glow wrapping quasars.
  if (isQuasar) {
    const hostGeom = new THREE.SphereGeometry(5.6, 32, 24);
    hostGeom.scale(1.0, 0.24, 1.0);
    const hostMat = new THREE.ShaderMaterial({
      uniforms: {},
      vertexShader: /* glsl */ `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = mv.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          float nv = abs(dot(normalize(vNormalView), normalize(-vViewPos)));
          float a = nv * nv * 0.11;
          gl_FragColor = vec4(vec3(0.62, 0.56, 0.46) * a, 1.0);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    root.add(new THREE.Mesh(hostGeom, hostMat));
    track(hostGeom, hostMat);
  }

  return {
    root,
    update(dt, elapsed) {
      lensMat.uniforms.uTime.value = elapsed;
      diskMat.uniforms.uTime.value = elapsed;
      if (jetMat) jetMat.uniforms.uTime.value = elapsed;
      if (dt > 0) root.rotation.y += 0.015 * dt;
    },
  };
}

// ── Pulsar & Magnetar builder ────────────────────────────────────────────────
function buildPulsar({ isMagnetar, periodMs, track }) {
  const root = new THREE.Group();
  const spinTilt = new THREE.Group();
  spinTilt.rotation.z = 0.48; // ~28° magnetic dipole inclination
  root.add(spinTilt);

  // Hyper-dense neutron star sphere.
  const nsGeom = new THREE.SphereGeometry(0.36, 48, 32);
  const nsMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBase: { value: new THREE.Vector3(...(isMagnetar ? [0.78, 0.62, 1.38] : [0.74, 0.96, 1.42])) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vObj;
      varying vec3 vNW;
      varying vec3 vWP;
      void main() {
        vObj = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vNW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBase;
      varying vec3 vObj;
      varying vec3 vNW;
      varying vec3 vWP;
      ${NOISE_GLSL}
      void main() {
        vec3 V = normalize(cameraPosition - vWP);
        float mu = clamp(dot(normalize(vNW), V), 0.0, 1.0);
        float pole = smoothstep(0.65, 0.98, abs(vObj.y));
        float crust = 0.72 + 0.35 * eFbm3(vObj * 10.0 + vec3(uTime * 0.4));
        vec3 col = mix(uBase * (0.45 + 0.55 * mu), vec3(1.45, 1.48, 1.65), pole * 0.85) * crust;
        gl_FragColor = vec4(min(col, vec3(1.65)), 1.0);
      }
    `,
  });
  spinTilt.add(new THREE.Mesh(nsGeom, nsMat));
  track(nsGeom, nsMat);

  // Dipolar magnetic field-line loops (8 symmetric azimuths).
  const loopMat = new THREE.LineBasicMaterial({
    color: isMagnetar ? 0xaa88ff : 0x62b8ff,
    transparent: true,
    opacity: isMagnetar ? 0.50 : 0.38,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  for (let i = 0; i < 8; i++) {
    const phi = (i / 8) * Math.PI * 2;
    const cp = Math.cos(phi);
    const sp = Math.sin(phi);
    const pts = [];
    const maxR = isMagnetar ? 2.55 : 2.15;
    for (let k = 1; k <= 46; k++) {
      const theta = (k / 47) * Math.PI;
      const st = Math.sin(theta);
      const r = 0.35 + maxR * st * st;
      pts.push(new THREE.Vector3(r * st * cp, r * Math.cos(theta), r * st * sp));
    }
    const lineGeom = new THREE.BufferGeometry().setFromPoints(pts);
    spinTilt.add(new THREE.Line(lineGeom, loopMat));
    track(lineGeom, loopMat);
  }

  // Twin relativistic radiation beams sweeping directly from inclined magnetic poles.
  const beams = createPolarJets({
    length: isMagnetar ? 4.8 : 5.8,
    baseR: 0.07,
    tipR: 0.72,
    baseOffset: 0.28,
    colorA: isMagnetar ? [0.95, 0.72, 1.48] : [0.76, 1.12, 1.55],
    colorB: isMagnetar ? [0.45, 0.25, 1.05] : [0.22, 0.55, 1.15],
    intensity: isMagnetar ? 0.58 : 0.76,
    track,
  });
  spinTilt.add(beams.jetGroup);

  // Readable spin speed scaled qualitatively from real spin period.
  const safeP = Number.isFinite(periodMs) && periodMs > 0 ? periodMs : 200;
  const omega = clamp(1.8 / Math.pow(safeP / 50, 0.28), 0.35, 2.8);

  return {
    root,
    update(dt, elapsed) {
      nsMat.uniforms.uTime.value = elapsed;
      beams.jetMat.uniforms.uTime.value = elapsed;
      if (dt > 0) root.rotation.y += omega * dt;
    },
  };
}

// ── White Dwarf builder ──────────────────────────────────────────────────────
function buildWhiteDwarf({ tempK, track }) {
  const root = new THREE.Group();
  const safeT = clamp(tempK ?? 16000, 4500, 45000);
  const hot = clamp((safeT - 5000) / 22000, 0, 1);
  const coreCol = new THREE.Vector3(
    0.92 + 0.12 * (1 - hot),
    0.95 + 0.05 * hot,
    0.92 + 0.45 * hot,
  );

  const wdGeom = new THREE.SphereGeometry(0.62, 64, 48);
  const wdMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uCol: { value: coreCol } },
    vertexShader: /* glsl */ `
      varying vec3 vObj;
      varying vec3 vNW;
      varying vec3 vWP;
      void main() {
        vObj = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vNW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCol;
      varying vec3 vObj;
      varying vec3 vNW;
      varying vec3 vWP;
      ${NOISE_GLSL}
      void main() {
        vec3 V = normalize(cameraPosition - vWP);
        float mu = clamp(dot(normalize(vNW), V), 0.0, 1.0);
        float om = 1.0 - mu;
        vec3 warp = vec3(
          eFbm3(vObj * 5.2 + vec3(uTime * 0.14)),
          eFbm3(vObj * 5.2 + vec3(4.1, 8.3, 2.7)),
          eFbm3(vObj * 5.2 + vec3(9.4, 1.2, 6.5))
        ) - 0.5;
        float plasma = eFbm3(vObj * 11.0 + warp * 1.6 + vec3(uTime * 0.18));
        float crystal = 0.78 + 0.28 * eFbm3(vObj * 24.0 + warp * 2.2);
        float limb = clamp(1.0 - 0.52 * om - 0.26 * om * om, 0.24, 1.0);
        float rimGlow = pow(om, 3.0) * 0.75;
        vec3 deep = uCol * vec3(0.45, 0.68, 1.05);
        vec3 hotCol = mix(uCol * 1.18, vec3(1.28, 1.38, 1.55), 0.35);
        vec3 col = mix(deep, hotCol, smoothstep(0.28, 0.80, plasma)) * (crystal * limb)
          + vec3(0.48, 0.78, 1.38) * rimGlow;
        gl_FragColor = vec4(min(col, vec3(1.55)), 1.0);
      }
    `,
  });
  root.add(new THREE.Mesh(wdGeom, wdMat));
  track(wdGeom, wdMat);

  const haloGeom = new THREE.SphereGeometry(1.18, 40, 32);
  const haloMat = new THREE.ShaderMaterial({
    uniforms: { uCol: { value: coreCol.clone() } },
    vertexShader: /* glsl */ `
      varying vec3 vCenterW;
      varying vec3 vWP;
      varying float vScale;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vCenterW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vScale = max(length((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz), 1e-5);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol;
      varying vec3 vCenterW;
      varying vec3 vWP;
      varying float vScale;
      void main() {
        vec3 rd = normalize(vWP - cameraPosition);
        float b = length(cross(vCenterW - cameraPosition, rd)) / vScale;
        float t = clamp((b - 0.62) / 0.56, 0.0, 1.0);
        float a = exp(-t * 5.2) * (1.0 - t) * 0.42;
        gl_FragColor = vec4(uCol * a, 1.0);
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
  root.add(new THREE.Mesh(haloGeom, haloMat));
  track(haloGeom, haloMat);

  return {
    root,
    update(dt, elapsed) {
      wdMat.uniforms.uTime.value = elapsed;
    },
  };
}

export function createExoticModel(params = {}) {
  const { exoticType = 'blackhole', hasJets = false, tempK = 16000, periodMs = 100, seed = 0.42 } = params;
  const geometries = new Set();
  const materials = new Set();
  const track = (g, m) => { geometries.add(g); materials.add(m); };

  const group = new THREE.Group();
  group.name = `exotic:${params.id ?? exoticType}`;

  let built;
  if (exoticType === 'blackhole' || exoticType === 'quasar') {
    built = buildAccretingHole({ isQuasar: exoticType === 'quasar', hasJets, seed, track });
  } else if (exoticType === 'pulsar' || exoticType === 'magnetar') {
    built = buildPulsar({ isMagnetar: exoticType === 'magnetar', periodMs, track });
  } else {
    built = buildWhiteDwarf({ tempK, track });
  }
  group.add(built.root);

  let elapsed = 0;
  return {
    group,
    update(dtSeconds) {
      const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
      elapsed += dt;
      built.update(dt, elapsed);
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
