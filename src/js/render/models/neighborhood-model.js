// Real 3D interstellar neighborhood & named open-cluster model (HYG v4.2 catalog data only).
// Replaces generic random dots with true 3D positions, real B-V colors, projected star labels,
// wispy reflection nebulosity for M45 Pleiades, and click-to-fly star navigation.
import * as THREE from 'three';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const TAU = Math.PI * 2;

function createGlowSpriteTex() {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const half = size * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.hypot(dx, dy);
      const core = Math.exp(-r * r * 36.0);
      const halo = Math.exp(-r * r * 7.5) * 0.45;
      const edge = r >= 1 ? 0 : (1 - r) ** 2;
      // Subtle 4-point diffraction glint on bright cores
      const sx = Math.exp(-Math.abs(dy) * 28.0) * Math.exp(-Math.abs(dx) * 3.8) * 0.28;
      const sy = Math.exp(-Math.abs(dx) * 28.0) * Math.exp(-Math.abs(dy) * 3.8) * 0.28;
      const v = clamp((core + halo + sx + sy) * (r < 0.99 ? 0.5 + 0.5 * edge : 0), 0, 1);
      const off = (y * size + x) * 4;
      data[off] = 255;
      data[off + 1] = 255;
      data[off + 2] = 255;
      data[off + 3] = Math.round(v * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

let cachedSpriteTex = null;
function getGlowTex() {
  if (!cachedSpriteTex) cachedSpriteTex = createGlowSpriteTex();
  return cachedSpriteTex;
}

// Wispy Merope/Maia blue reflection nebulosity for M45 Pleiades.
function createPleiadesNebula(members, scaleFactor, track) {
  const grp = new THREE.Group();
  grp.name = 'm45-reflection-nebula';
  const nebMat = new THREE.ShaderMaterial({
    uniforms: {
      uColorA: { value: new THREE.Vector3(0.24, 0.52, 1.05) },
      uColorB: { value: new THREE.Vector3(0.62, 0.80, 1.25) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;
      float nh(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float nn(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(nh(i), nh(i + vec2(1,0)), f.x), mix(nh(i + vec2(0,1)), nh(i + vec2(1,1)), f.x), f.y);
      }
      float nfbm(vec2 p) {
        float v = 0.5 * nn(p);
        v += 0.28 * nn(p * 2.13 + vec2(3.7, 7.1));
        v += 0.14 * nn(p * 4.21 + vec2(11.3, 2.9));
        v += 0.08 * nn(p * 8.43 + vec2(5.2, 13.7));
        return v;
      }
      void main() {
        vec2 c = vUv * 2.0 - 1.0;
        float r = length(c);
        if (r >= 1.0) discard;
        // Fine parallel cirrus filaments characteristic of Hubble/HST Merope reflection nebula!
        float streak = nfbm(vec2(c.x * 3.8 + c.y * 1.4, c.y * 11.5));
        float cloud = nfbm(c * 2.8 + vec2(2.1, 4.7));
        float env = pow(max(0.0, 1.0 - r * r), 2.2);
        float a = env * (0.34 * cloud + 0.66 * streak * smoothstep(0.28, 0.85, cloud)) * 0.44;
        if (a <= 0.002) discard;
        vec3 col = mix(uColorA, uColorB, smoothstep(0.2, 0.9, 1.0 - r));
        gl_FragColor = vec4(col * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const nebGeom = new THREE.PlaneGeometry(1, 1);
  track(nebGeom, nebMat);

  const targets = new Set(['Alcyone', 'Merope', 'Maia', 'Electra', 'Taygeta']);
  for (const m of members) {
    if (!targets.has(m.name)) continue;
    const size = m.name === 'Merope' ? 4.8 : m.name === 'Alcyone' ? 4.2 : 3.2;
    for (let layer = 0; layer < 2; layer++) {
      const mesh = new THREE.Mesh(nebGeom, nebMat);
      mesh.position.set(
        m.posPc[0] * scaleFactor,
        m.posPc[1] * scaleFactor,
        m.posPc[2] * scaleFactor + (layer - 0.5) * 0.18,
      );
      mesh.scale.set(size * (layer === 0 ? 1 : 0.8), size * (layer === 0 ? 0.72 : 1.05), 1);
      mesh.rotation.set(layer * 0.55, layer * 0.8, (m.hip ?? 1) * 0.37 + layer * 1.1);
      grp.add(mesh);
    }
  }
  return grp;
}

export function createNeighborhoodModel(params = {}) {
  const isCluster = params.mode === 'cluster';
  const group = new THREE.Group();
  group.name = isCluster ? `cluster:${params.id}` : `space:${params.id}`;

  const geometries = new Set();
  const materials = new Set();
  const track = (g, m) => { geometries.add(g); materials.add(m); };

  const pickTargets = [];
  const labelEntries = [];
  const glowTex = getGlowTex();

  if (isCluster) {
    const members = params.members ?? [];
    const maxSpan = Math.max(0.8, params.maxSpanPc ?? 4);
    const scaleFactor = 7.2 / maxSpan;

    // Reflection nebulosity specifically around the famous Seven Sisters for M45 Pleiades
    if (params.isPleiades) {
      group.add(createPleiadesNebula(members, scaleFactor, track));
    }

    const hitGeom = new THREE.SphereGeometry(0.32, 12, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    track(hitGeom, hitMat);

    for (const m of members) {
      const x = m.posPc[0] * scaleFactor;
      const y = m.posPc[1] * scaleFactor;
      const z = m.posPc[2] * scaleFactor;
      const bright = clamp(1.0 - (m.mag - 2.5) / 6.5, 0.14, 1.0);
      const col = new THREE.Color(m.rgb[0], m.rgb[1], m.rgb[2]);
      const spriteMat = new THREE.SpriteMaterial({
        map: glowTex,
        color: col,
        transparent: true,
        opacity: 0.45 + 0.55 * bright,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      materials.add(spriteMat);
      const sp = new THREE.Sprite(spriteMat);
      const s = 0.24 + 1.15 * bright ** 1.4;
      sp.position.set(x, y, z);
      sp.scale.set(s, s, 1);
      group.add(sp);

      // Invisible generous raycast sphere for easy clicking
      const hitMesh = new THREE.Mesh(hitGeom, hitMat);
      hitMesh.position.set(x, y, z);
      hitMesh.scale.setScalar(Math.max(0.6, s * 0.65));
      group.add(hitMesh);

      const title = m.name || m.designation || (m.hip ? `HIP ${m.hip}` : `Star ${m.starIndex}`);
      const info = {
        kind: 'neighbor-star',
        starIndex: m.starIndex,
        name: title,
        subtitle: `${m.spect || 'Star'} · ${m.distLy.toFixed(0)} ly`,
        facts: [
          { label: 'Spectral type', value: m.spect || '—' },
          { label: 'Magnitude', value: m.mag.toFixed(2) },
          { label: 'Distance', value: `${m.distLy.toFixed(1)} ly` },
          ...(m.hip ? [{ label: 'HIP', value: String(m.hip) }] : []),
        ],
        canOpenStar: true,
      };
      pickTargets.push({ mesh: hitMesh, info, pos: new THREE.Vector3(x, y, z) });

      if (m.name || m.mag < 5.6) {
        labelEntries.push({
          text: m.name || m.designation || (m.hip ? `HIP ${m.hip}` : ''),
          pos: new THREE.Vector3(x, y, z),
          priority: m.name ? (100 - m.mag * 5) : (40 - m.mag * 4),
          isNamed: Boolean(m.name),
          starIndex: m.starIndex,
        });
      }
    }

    return {
      group,
      maxRadius: 9.2,
      pickTargets,
      labelEntries,
      highlightTarget() {},
      update() {},
      dispose() {
        for (const g of geometries) g.dispose();
        for (const m of materials) m.dispose();
      },
    };
  }

  // ── Real 3D interstellar neighborhood around a star (e.g., Rigel, Sun, Betelgeuse) ──
  const center = params.center;
  const neighbors = params.neighbors ?? [];
  const rings = params.rings ?? [];
  const maxRadius = params.maxRadius ?? 12.2;

  // Faint equatorial reference rings (in real light-years!)
  const ringMat = new THREE.LineBasicMaterial({
    color: 0x6f849c,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  });
  materials.add(ringMat);
  for (const r of rings) {
    const pts = new Float32Array(96 * 3);
    for (let i = 0; i < 96; i++) {
      const th = (i / 96) * TAU;
      pts[i * 3] = Math.cos(th) * r.radius;
      pts[i * 3 + 1] = 0;
      pts[i * 3 + 2] = Math.sin(th) * r.radius;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    geometries.add(g);
    group.add(new THREE.LineLoop(g, ringMat));
    labelEntries.push({
      text: `${r.ly} ly`,
      pos: new THREE.Vector3(r.radius, 0, 0),
      priority: 10,
      isRing: true,
    });
  }

  // Subtle vertical drop-lines from landmark stars to equatorial plane for instant 3D parallax cues
  const dropVerts = [];
  for (const n of neighbors) {
    if (!n.isLandmark && !n.name) continue;
    dropVerts.push(n.scenePos[0], n.scenePos[1], n.scenePos[2], n.scenePos[0], 0, n.scenePos[2]);
  }
  if (dropVerts.length) {
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(dropVerts, 3));
    const dm = new THREE.LineBasicMaterial({
      color: 0x7c92ac,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    track(dg, dm);
    group.add(new THREE.LineSegments(dg, dm));
  }

  // Central host star sprite
  const cCol = new THREE.Color(center.rgb[0], center.rgb[1], center.rgb[2]);
  const cMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: cCol,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  materials.add(cMat);
  const cSp = new THREE.Sprite(cMat);
  cSp.scale.set(2.4, 2.4, 1);
  group.add(cSp);
  labelEntries.push({
    text: center.name,
    pos: new THREE.Vector3(0, 0, 0),
    priority: 120,
    isNamed: true,
    isCenter: true,
  });

  const hitGeom = new THREE.SphereGeometry(0.32, 10, 8);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  track(hitGeom, hitMat);

  for (const n of neighbors) {
    const [x, y, z] = n.scenePos;
    const bright = clamp(1.0 - (n.mag - 0.5) / 8.0, 0.16, 1.0);
    const col = new THREE.Color(n.rgb[0], n.rgb[1], n.rgb[2]);
    const spMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: col,
      transparent: true,
      opacity: n.name ? (0.65 + 0.35 * bright) : (0.30 + 0.45 * bright),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    materials.add(spMat);
    const sp = new THREE.Sprite(spMat);
    const s = n.name ? (0.45 + 0.85 * bright) : (0.20 + 0.42 * bright);
    sp.position.set(x, y, z);
    sp.scale.set(s, s, 1);
    group.add(sp);

    const hitMesh = new THREE.Mesh(hitGeom, hitMat);
    hitMesh.position.set(x, y, z);
    hitMesh.scale.setScalar(Math.max(0.55, s * 0.65));
    group.add(hitMesh);

    const label = n.name || n.designation || (n.hip ? `HIP ${n.hip}` : `Star ${n.starIndex}`);
    pickTargets.push({
      mesh: hitMesh,
      pos: new THREE.Vector3(x, y, z),
      info: {
        kind: 'neighbor-star',
        starIndex: n.starIndex,
        name: label,
        subtitle: `${n.spect || 'Star'} · ${n.distFromCenterLy.toFixed(1)} ly from ${center.name}`,
        facts: [
          { label: 'Spectral type', value: n.spect || '—' },
          { label: 'Magnitude', value: n.mag.toFixed(2) },
          { label: `From ${center.name}`, value: `${n.distFromCenterLy.toFixed(1)} ly` },
          ...(n.hip ? [{ label: 'HIP', value: String(n.hip) }] : []),
        ],
        canOpenStar: true,
      },
    });

    if (n.name) {
      labelEntries.push({
        text: n.name,
        pos: new THREE.Vector3(x, y, z),
        priority: (n.isLandmark ? 95 : 70) - n.mag * 3,
        isNamed: true,
        starIndex: n.starIndex,
      });
    }
  }

  return {
    group,
    maxRadius,
    pickTargets,
    labelEntries,
    highlightTarget() {},
    update() {},
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
