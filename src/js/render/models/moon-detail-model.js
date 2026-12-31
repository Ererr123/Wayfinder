// Full hero 3D procedural globe builder for ANY planetary moon or exoplanet clicked inside a system.
// Renders distinct scientific surface morphologies (or real spacecraft maps when listed in texture-cache.js):
//   - Titan (dense golden-amber methane haze + multi-scale Rayleigh/detached limb atmosphere)
//   - Enceladus / Europa / Triton (bright icy crust + blue/red fissure lineae)
//   - Mimas (huge Herschel impact crater basin!)
//   - Iapetus (iconic two-tone dark walnut leading / bright icy trailing hemispheres!)
//   - Charon (Mordor Macula reddish north polar cap!)
//   - Hyperion / Phobos / Deimos / Pan / Phoebe (cratered irregular sponge/silicate shapes!)
//   - Exoplanets (lava worlds, banded hot/cool gas giants, ocean/cloud temperate worlds, icy/desert worlds!)
import * as THREE from 'three';
import { BODY_TEXTURE_FILES, resolveBodyMapFile, tryGetTexture } from '../texture-cache.js';

const NOISE_GLSL = /* glsl */ `
  float mdHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float mdNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(mdHash31(i), mdHash31(i + vec3(1,0,0)), u.x),
          mix(mdHash31(i + vec3(0,1,0)), mdHash31(i + vec3(1,1,0)), u.x), u.y),
      mix(mix(mdHash31(i + vec3(0,0,1)), mdHash31(i + vec3(1,0,1)), u.x),
          mix(mdHash31(i + vec3(0,1,1)), mdHash31(i + vec3(1,1,1)), u.x), u.y),
      u.z
    );
  }
  float mdFbm3(vec3 p) {
    float v = 0.50 * mdNoise3(p);
    p = p * 2.07 + vec3(7.1, 13.3, 5.9);
    v += 0.27 * mdNoise3(p);
    p = p * 2.03 + vec3(19.4, 3.2, 11.7);
    v += 0.14 * mdNoise3(p);
    p = p * 2.11 + vec3(2.8, 17.6, 8.1);
    v += 0.09 * mdNoise3(p);
    return v;
  }
`;

export function createDetailWorldModel(params = {}) {
  const id = String(params.id ?? '').toLowerCase();
  const base = new THREE.Color(params.color ?? 0xc8c0b4);
  const isExo = params.kind === 'exoplanet';
  const eqTempK = params.eqTempK ?? 280;
  const radEarth = params.radEarth ?? 1.5;

  let mode = 0; // 0=cratered moon, 1=Titan haze, 2=icy fissures, 3=Mimas Herschel, 4=Iapetus two-tone, 5=Charon cap, 6=exo lava, 7=exo hot gas, 8=exo cool gas, 9=exo temperate
  if (isExo) {
    const isGas = radEarth >= 3.8;
    if (eqTempK >= 1050 && !isGas) mode = 6;
    else if (eqTempK >= 850 && isGas) mode = 7;
    else if (isGas) mode = 8;
    else if (eqTempK >= 200 && eqTempK <= 360) mode = 9;
    else mode = 0;
  } else {
    if (id === 'titan') mode = 1;
    else if (id === 'enceladus' || id === 'europa' || id === 'triton' || id === 'tethys' || id === 'dione' || id === 'ariel' || id === 'miranda') mode = 2;
    else if (id === 'mimas') mode = 3;
    else if (id === 'iapetus') mode = 4;
    else if (id === 'charon') mode = 5;
  }

  const isIrregular = ['phobos', 'deimos', 'hyperion', 'pan', 'phoebe', 'proteus', 'larissa', 'nereid', 'puck', 'amalthea', 'metis', 'himalia', 'styx', 'nix', 'kerberos', 'hydra'].includes(id);

  const mapFile = !isExo ? (resolveBodyMapFile(id) ?? BODY_TEXTURE_FILES[id]?.map ?? null) : null;
  const mapTex = mapFile ? tryGetTexture(mapFile, { srgb: true, repeat: true }) : null;

  const g = isIrregular ? new THREE.IcosahedronGeometry(1.0, 5) : new THREE.SphereGeometry(1.0, 72, 54);
  if (isIrregular) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const n = Math.sin(vx * 3.1 + 0.5) * Math.cos(vy * 2.7) * 0.08 + Math.sin(vz * 5.2 + vx * 2.3) * 0.04;
      p.setXYZ(i, vx * (1.16 + n), vy * (0.86 + n * 0.8), vz * (0.78 + n));
    }
    g.computeVertexNormals();
  }

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Vector3(base.r, base.g, base.b) },
      uMode: { value: mode },
      uSeed: { value: ((id.charCodeAt(0) || 5) * 2.17 + id.length * 1.3) % 19 },
      uTime: { value: 0 },
      uMap: { value: mapTex },
      uHasMap: { value: mapTex ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vObj;
      varying vec3 vNW;
      varying vec3 vWP;
      void main() {
        vUv = uv;
        vObj = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vNW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBase;
      uniform float uMode;
      uniform float uSeed;
      uniform float uTime;
      uniform sampler2D uMap;
      uniform float uHasMap;
      varying vec2 vUv;
      varying vec3 vObj;
      varying vec3 vNW;
      varying vec3 vWP;
      ${NOISE_GLSL}
      void main() {
        vec3 N = normalize(vNW);
        vec3 L = normalize(vec3(0.65, 0.25, 0.72));
        vec3 V = normalize(cameraPosition - vWP);
        float ndl = dot(N, L);
        float diff = max(0.0, ndl);
        float om = 1.0 - clamp(dot(N, V), 0.0, 1.0);
        float f1 = mdFbm3(vObj * 4.6 + vec3(uSeed));
        float f2 = mdFbm3(vObj * 12.0 + vec3(3.7, 8.2, 1.9));
        float f3 = mdFbm3(vObj * 26.0 + vec3(9.2, 2.4, 11.7));
        vec3 alb = uBase * (0.68 + 0.56 * f1) * (0.86 + 0.28 * f2) * (0.92 + 0.16 * f3);
        vec3 emis = vec3(0.0);
        vec3 rim = vec3(0.0);
        float shade = 0.10 + 1.12 * diff;

        if (uHasMap > 0.5) {
          alb = texture2D(uMap, vUv).rgb;
          if (uMode > 0.5 && uMode < 1.5) {
            // Preserve Titan's rich multi-scale limb atmospheric scattering over spacecraft imagery.
            float sunWrap = smoothstep(-0.28, 0.55, ndl);
            float termBand = smoothstep(-0.32, 0.08, ndl) * (1.0 - smoothstep(0.18, 0.72, ndl));
            float innerScatter = pow(max(0.0, om), 2.1);
            float outerHaze = pow(max(0.0, om), 4.8);
            vec3 amber = vec3(1.0, 0.70, 0.28) * innerScatter * (0.48 * sunWrap + 0.18 * termBand);
            vec3 highBlue = vec3(0.42, 0.62, 0.96) * outerHaze * smoothstep(-0.22, 0.45, ndl) * 0.34;
            rim = amber + highBlue;
            shade = 0.08 + 1.08 * smoothstep(-0.16, 1.0, ndl);
          } else if (uMode > 1.5 && uMode < 2.5) {
            rim = vec3(0.72, 0.88, 1.0) * pow(max(0.0, om), 3.4) * smoothstep(-0.1, 0.6, ndl) * 0.16;
          }
        } else if (uMode > 0.5 && uMode < 1.5) {
          // Titan thick golden-amber nitrogen/methane haze with subtle polar hood & banded shear.
          float drift = uTime * 0.014;
          float swirl = mdFbm3(vObj * vec3(2.8, 6.2, 2.8) + vec3(drift, uSeed * 0.4, -drift * 0.6));
          float band = 0.5 + 0.5 * sin(vObj.y * 8.5 + swirl * 2.8);
          float polarHood = smoothstep(0.56, 0.92, vObj.y + (f1 - 0.5) * 0.16);
          vec3 lowOchre = vec3(0.68, 0.41, 0.14);
          vec3 midGold = vec3(0.95, 0.74, 0.39);
          alb = mix(lowOchre, midGold, band * 0.62 + f2 * 0.24 + swirl * 0.14);
          alb = mix(alb, vec3(0.56, 0.46, 0.34), polarHood * 0.28);
          // Multi-scale Rayleigh / methane limb haze wrapping smoothly across the sunlit terminator.
          float sunWrap = smoothstep(-0.30, 0.58, ndl);
          float termBand = smoothstep(-0.34, 0.06, ndl) * (1.0 - smoothstep(0.16, 0.70, ndl));
          float forwardWrap = pow(max(0.0, dot(V, -L)), 2.5);
          float innerScatter = pow(max(0.0, om), 2.0);
          float midScatter = pow(max(0.0, om), 3.4);
          float outerHaze = pow(max(0.0, om), 5.2);
          vec3 lowerAmber = vec3(0.98, 0.66, 0.24) * innerScatter * (0.44 * sunWrap + 0.20 * termBand);
          vec3 upperGold = vec3(1.0, 0.80, 0.42) * midScatter * (0.34 + 0.26 * forwardWrap) * smoothstep(-0.28, 0.48, ndl);
          vec3 detachedBlue = vec3(0.42, 0.62, 0.96) * outerHaze * smoothstep(-0.24, 0.42, ndl) * 0.32;
          rim = lowerAmber + upperGold + detachedBlue;
          // Soft atmospheric twilight extension past geometric terminator.
          shade = 0.08 + 1.10 * smoothstep(-0.14, 1.0, ndl);
        } else if (uMode > 1.5 && uMode < 2.5) {
          // Icy moon with deep tectonic fissures / tiger stripes
          float lineae = 1.0 - smoothstep(0.0, 0.075, abs(f2 - 0.5));
          float micro = 1.0 - smoothstep(0.0, 0.055, abs(f3 - 0.5));
          alb = mix(uBase * 1.12, vec3(0.46, 0.62, 0.84), lineae * 0.62 + micro * 0.25);
          rim = vec3(0.72, 0.88, 1.0) * pow(max(0.0, om), 3.2) * smoothstep(-0.1, 0.6, ndl) * 0.24;
        } else if (uMode > 2.5 && uMode < 3.5) {
          // Mimas with iconic Herschel crater on leading hemisphere
          float dH = distance(vObj, normalize(vec3(0.65, 0.18, 0.74)));
          float bowl = 1.0 - smoothstep(0.0, 0.36, dH);
          float hRim = exp(-((dH - 0.36) * (dH - 0.36)) / 0.0025);
          alb *= (1.0 - 0.32 * bowl + 0.28 * hRim);
        } else if (uMode > 3.5 && uMode < 4.5) {
          // Iapetus dark walnut leading vs bright icy trailing hemisphere
          float hemi = smoothstep(-0.18, 0.25, vObj.x + (f1 - 0.5) * 0.32);
          alb = mix(vec3(0.24, 0.16, 0.12), vec3(0.92, 0.90, 0.86), hemi) * (0.85 + 0.3 * f2);
        } else if (uMode > 4.5 && uMode < 5.5) {
          // Charon Mordor Macula dark reddish polar cap
          float cap = smoothstep(0.55, 0.82, vObj.y + (f1 - 0.5) * 0.22);
          alb = mix(alb, vec3(0.48, 0.26, 0.20), cap * 0.85);
        } else if (uMode > 5.5 && uMode < 6.5) {
          // Exoplanet lava world
          float cracks = 1.0 - smoothstep(0.0, 0.12, abs(f2 - 0.5));
          alb = mix(vec3(0.14, 0.11, 0.10), vec3(0.32, 0.24, 0.19), f1);
          emis = vec3(1.38, 0.38, 0.06) * cracks * (0.35 + 0.85 * smoothstep(-0.2, 0.7, ndl));
          rim = vec3(1.0, 0.45, 0.15) * pow(max(0.0, om), 3.0) * 0.32;
        } else if (uMode > 6.5 && uMode < 7.5) {
          // Exoplanet hot Jupiter
          float band = 0.5 + 0.5 * sin(vObj.y * 14.0 + f1 * 5.0 + uTime * 0.15);
          alb = mix(vec3(0.32, 0.14, 0.12), vec3(0.94, 0.58, 0.32), band * 0.7 + f2 * 0.3);
          rim = vec3(1.0, 0.62, 0.34) * pow(max(0.0, om), 3.0) * smoothstep(-0.2, 0.6, ndl) * 0.38;
        } else if (uMode > 7.5 && uMode < 8.5) {
          // Exoplanet gas giant / sub-Neptune
          float band = 0.5 + 0.5 * sin(vObj.y * 11.5 + f1 * 3.8);
          alb = mix(vec3(0.28, 0.52, 0.80), vec3(0.86, 0.90, 0.96), band * 0.68 + f2 * 0.32);
          rim = vec3(0.50, 0.78, 1.0) * pow(max(0.0, om), 3.2) * smoothstep(-0.2, 0.6, ndl) * 0.35;
        } else if (uMode > 8.5) {
          // Exoplanet temperate ocean/continental candidate
          float land = smoothstep(0.50, 0.62, f1 * 0.75 + f2 * 0.25);
          float ice = smoothstep(0.66, 0.84, abs(vObj.y) + (f2 - 0.5) * 0.25);
          float clouds = smoothstep(0.56, 0.82, mdFbm3(vObj * 4.5 + vec3(uSeed + uTime * 0.03, 2.3, 6.1)));
          vec3 ocean = mix(vec3(0.08, 0.24, 0.52), vec3(0.14, 0.42, 0.68), f2);
          vec3 terrain = mix(vec3(0.24, 0.36, 0.22), vec3(0.56, 0.48, 0.36), f2);
          alb = mix(ocean, terrain, land);
          alb = mix(alb, vec3(0.88, 0.92, 0.96), ice);
          alb = mix(alb, vec3(0.95, 0.96, 0.98), clouds * 0.58);
          rim = vec3(0.42, 0.74, 1.0) * pow(max(0.0, om), 3.2) * smoothstep(-0.2, 0.6, ndl) * 0.44;
        }

        vec3 col = alb * shade + emis + rim;
        gl_FragColor = vec4(clamp(col, vec3(0.0), vec3(1.5)), 1.0);
      }
    `,
  });

  const group = new THREE.Group();
  const mesh = new THREE.Mesh(g, mat);
  group.add(mesh);

  // Subtle detached outer Rayleigh/tholin atmospheric limb shell for Titan only (+1 draw call).
  let hazeGeom = null;
  let hazeMat = null;
  if (mode === 1) {
    hazeGeom = new THREE.SphereGeometry(1.068, 64, 48);
    hazeMat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec3 vNW;
        varying vec3 vWP;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWP = wp.xyz;
          vNW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vNW;
        varying vec3 vWP;
        void main() {
          vec3 N = normalize(vNW);
          vec3 L = normalize(vec3(0.65, 0.25, 0.72));
          vec3 V = normalize(cameraPosition - vWP);
          float rim = clamp(dot(-N, V), 0.0, 1.0);
          float edgeFade = smoothstep(0.0, 0.35, rim);
          float falloff = edgeFade * edgeFade;
          float ndl = dot(N, L);
          float sunWrap = smoothstep(-0.34, 0.62, ndl);
          vec3 col = mix(vec3(0.42, 0.62, 0.96), vec3(1.0, 0.72, 0.30), smoothstep(0.08, 0.34, rim));
          float alpha = falloff * sunWrap * 0.38;
          if (alpha <= 0.002) discard;
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const hazeMesh = new THREE.Mesh(hazeGeom, hazeMat);
    hazeMesh.name = 'titan-limb-haze';
    group.add(hazeMesh);
  }

  return {
    group,
    update(dt) {
      if (dt > 0) {
        mesh.rotation.y += 0.06 * dt;
        mat.uniforms.uTime.value += dt;
      }
    },
    dispose() {
      g.dispose();
      mat.dispose();
      if (hazeGeom) hazeGeom.dispose();
      if (hazeMat) hazeMat.dispose();
    },
  };
}
