// Interactive 3D Star System / Solar System orrery / Planet-Moons model.
// 200% real catalog data only (zero simulated/fake planets or companions).
// Supports raycast click-to-focus on any orbiting planet, moon, or binary companion.
import * as THREE from 'three';
import { createBodyModel } from './body-model.js';

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const TAU = Math.PI * 2;

function planetColorFor(p) {
  if (p.color !== undefined) return new THREE.Color(p.color);
  // Physical qualitative tint from real catalog equilibrium temperature (K) or mass.
  const t = p.eqTempK;
  if (Number.isFinite(t)) {
    if (t >= 1300) return new THREE.Color(0xd9623b); // hot lava / ultra-hot Jupiter
    if (t >= 700) return new THREE.Color(0xd8a165);  // warm amber / hot Neptune
    if (t >= 340) return new THREE.Color(0xcab68b);  // warm desert / Venus-like
    if (t >= 200) return new THREE.Color(0x5d96c8);  // temperate zone candidate
    return new THREE.Color(0x8faec9);                // cold ice giant / snowball
  }
  if (Number.isFinite(p.radEarth) && p.radEarth >= 6) return new THREE.Color(0xd2bc96); // gas giant
  if (Number.isFinite(p.radEarth) && p.radEarth >= 2.2) return new THREE.Color(0x6b9fd0); // sub-Neptune
  return new THREE.Color(0xb6aa98); // rocky / unknown temp
}

function buildOrbitEllipse(a, ecc, segs = 128) {
  const e = clamp(Number.isFinite(ecc) ? ecc : 0, 0, 0.85);
  const b = a * Math.sqrt(Math.max(0.05, 1 - e * e));
  const c = a * e; // star sits at one focus
  const pts = new Float32Array(segs * 3);
  for (let i = 0; i < segs; i++) {
    const th = (i / segs) * TAU;
    pts[i * 3] = Math.cos(th) * a - c;
    pts[i * 3 + 1] = 0;
    pts[i * 3 + 2] = Math.sin(th) * b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  return g;
}

function createStarSphere(rgb, radius, track) {
  const g = new THREE.SphereGeometry(radius, 40, 32);
  const col = new THREE.Vector3(rgb[0] ?? 1, rgb[1] ?? 0.92, rgb[2] ?? 0.78);
  const m = new THREE.ShaderMaterial({
    uniforms: { uCol: { value: col } },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float mu = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
        vec3 c = uCol * (0.72 + 0.62 * mu);
        gl_FragColor = vec4(min(c, vec3(1.5)), 1.0);
      }
    `,
  });
  track(g, m);
  const mesh = new THREE.Mesh(g, m);

  const hg = new THREE.SphereGeometry(radius * 2.15, 32, 24);
  const hm = new THREE.ShaderMaterial({
    uniforms: {
      uCol: { value: col.clone() },
      uStarR: { value: radius },
      uHaloR: { value: radius * 2.15 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vCenter;
      varying vec3 vWP;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol;
      uniform float uStarR;
      uniform float uHaloR;
      varying vec3 vCenter;
      varying vec3 vWP;
      void main() {
        vec3 rd = normalize(vWP - cameraPosition);
        float b = length(cross(vCenter - cameraPosition, rd));
        float t = clamp((b - uStarR) / max(uHaloR - uStarR, 1e-4), 0.0, 1.0);
        float a = exp(-t * 4.2) * (1.0 - t) * (1.0 - t) * 0.56;
        gl_FragColor = vec4(uCol * a, 1.0);
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  track(hg, hm);
  const halo = new THREE.Mesh(hg, hm);
  const grp = new THREE.Group();
  grp.add(mesh, halo);
  return { group: grp, mesh };
}

function createLitPlanetMesh(color, radius, track) {
  const g = new THREE.SphereGeometry(radius, 28, 20);
  const m = new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Vector3(color.r, color.g, color.b) } },
    vertexShader: /* glsl */ `
      varying vec3 vWP;
      varying vec3 vNW;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWP = wp.xyz;
        vNW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCol;
      varying vec3 vWP;
      varying vec3 vNW;
      void main() {
        // Illuminated from central star at origin.
        vec3 toStar = normalize(-vWP);
        float diff = max(0.0, dot(normalize(vNW), toStar));
        vec3 c = uCol * (0.14 + 1.08 * diff);
        gl_FragColor = vec4(clamp(c, vec3(0.0), vec3(1.4)), 1.0);
      }
    `,
  });
  track(g, m);
  return new THREE.Mesh(g, m);
}

// Monotone log-spaced visual orbit radii preserving strict real catalog ordering.
function mapOrbitRadii(items) {
  if (!items.length) return [];
  const raw = items.map((it, idx) => {
    if (Number.isFinite(it.smaAu) && it.smaAu > 0) return Math.log10(it.smaAu);
    if (Number.isFinite(it.periodDays) && it.periodDays > 0) return Math.log10((it.periodDays / 365.25) ** (2 / 3));
    return -1 + idx * 0.35;
  });
  const lo = Math.min(...raw);
  const hi = Math.max(...raw);
  const span = Math.max(0.5, hi - lo);
  const out = raw.map((v) => 2.25 + ((v - lo) / span) * 7.8);
  // Enforce comfortable spacing so tight multi-planet systems (TRAPPIST-1) stay cleanly separable.
  const order = items.map((_, i) => i).sort((a, b) => out[a] - out[b]);
  for (let k = 1; k < order.length; k++) {
    const prev = order[k - 1];
    const cur = order[k];
    if (out[cur] < out[prev] + 0.85) out[cur] = out[prev] + 0.85;
  }
  return out;
}

function buildStarSystem(params, track) {
  const group = new THREE.Group();
  group.name = `system:${params.id ?? 'star'}`;
  const pickTargets = [];
  const orbiters = [];

  const starRgb = params.starRgb ?? [1.0, 0.92, 0.76];
  const hostRadius = 0.82;
  const host = createStarSphere(starRgb, hostRadius, track);
  group.add(host.group);
  pickTargets.push({
    mesh: host.mesh,
    info: {
      kind: 'host',
      name: params.hostName ?? params.title ?? 'Host star',
      subtitle: params.hostSubtitle ?? 'Host star',
      facts: params.hostFacts ?? [],
    },
  });

  // Combine real exoplanets / solar system planets + real binary companions.
  const bodies = [];
  for (const p of params.planets ?? []) {
    bodies.push({ role: 'planet', ...p });
  }
  for (const c of params.companions ?? []) {
    bodies.push({ role: 'companion', ...c });
  }
  const radii = mapOrbitRadii(bodies);
  const maxOrbit = radii.length ? Math.max(...radii) : 4.5;

  // Conservative habitable-zone translucent green annulus when host luminosity is known.
  const lumSolar = params.lumSolar;
  if (Number.isFinite(lumSolar) && lumSolar > 0 && bodies.length > 0 && bodies.some((b) => Number.isFinite(b.smaAu))) {
    const hzInAu = Math.sqrt(lumSolar / 1.1);
    const hzOutAu = Math.sqrt(lumSolar / 0.53);
    const auSamples = bodies.filter((b) => Number.isFinite(b.smaAu) && b.smaAu > 0);
    if (auSamples.length >= 1) {
      const logVals = auSamples.map((b) => Math.log10(b.smaAu));
      const lo = Math.min(...logVals);
      const hi = Math.max(...logVals);
      const span = Math.max(0.5, hi - lo);
      const mapAu = (au) => 2.25 + ((Math.log10(au) - lo) / span) * 7.8;
      const rIn = mapAu(hzInAu);
      const rOut = mapAu(hzOutAu);
      if (rOut > 1.25 && rIn < maxOrbit + 1.5) {
        const safeIn = clamp(rIn, 1.35, maxOrbit + 1.0);
        const safeOut = clamp(rOut, safeIn + 0.35, maxOrbit + 1.8);
        const hzg = new THREE.RingGeometry(safeIn, safeOut, 96, 1);
        hzg.rotateX(-Math.PI * 0.5);
        const hzm = new THREE.MeshBasicMaterial({
          color: 0x3b8f62,
          transparent: true,
          opacity: 0.14,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
        });
        track(hzg, hzm);
        const hzMesh = new THREE.Mesh(hzg, hzm);
        hzMesh.name = 'habitable-zone';
        group.add(hzMesh);
      }
    }
  }

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const a = radii[i];
    const ecc = clamp(b.ecc ?? 0, 0, 0.72);
    const isComp = b.role === 'companion';

    // Hairline orbital ellipse
    const og = buildOrbitEllipse(a, ecc, 128);
    const om = new THREE.LineBasicMaterial({
      color: isComp ? 0xe0c898 : 0x8ea4be,
      transparent: true,
      opacity: isComp ? 0.34 : 0.24,
      depthWrite: false,
    });
    track(og, om);
    const line = new THREE.LineLoop(og, om);
    group.add(line);

    let mesh;
    let holder;
    if (isComp) {
      const compR = b.type === 'whitedwarf' ? 0.20 : clamp(0.28 + 0.22 * (b.radSolar ?? 0.6), 0.24, 0.58);
      const st = createStarSphere(b.rgb ?? [0.85, 0.90, 1.0], compR, track);
      holder = st.group;
      mesh = st.mesh;
    } else {
      const rad = Number.isFinite(b.radEarth) && b.radEarth > 0
        ? clamp(0.11 + 0.085 * Math.log2(1 + b.radEarth), 0.12, 0.42)
        : 0.18;
      holder = createLitPlanetMesh(planetColorFor(b), rad, track);
      mesh = holder;
      if (b.hasRings) {
        const rg = new THREE.RingGeometry(rad * 1.4, rad * 2.35, 64);
        rg.rotateX(-Math.PI * 0.5);
        const rm = new THREE.MeshBasicMaterial({
          color: 0xdccaa2,
          transparent: true,
          opacity: 0.65,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        track(rg, rm);
        const rmMesh = new THREE.Mesh(rg, rm);
        rmMesh.rotation.z = 0.42;
        holder.add(rmMesh);
      }
    }

    const phase0 = bodies.length === 1 && isComp
      ? 2.35 // start single-companion eccentric binaries well separated near apoapsis
      : ((i * 2.399963 + 0.7) % TAU); // golden-angle stagger for immediate readability
    const semiMinor = a * Math.sqrt(Math.max(0.05, 1 - ecc * ecc));
    const focusOff = a * ecc;
    const pDays = Number.isFinite(b.periodDays) && b.periodDays > 0 ? b.periodDays : 365 * (a / 3) ** 1.5;
    const omega = clamp(1.1 / Math.pow(pDays / 30, 0.36), 0.04, 1.4);

    holder.position.set(Math.cos(phase0) * a - focusOff, 0, Math.sin(phase0) * semiMinor);
    group.add(holder);

    const facts = [];
    if (isComp) {
      if (b.spect) facts.push({ label: 'Spectral type', value: b.spect });
      if (Number.isFinite(b.tempK)) facts.push({ label: 'Temperature', value: `${Math.round(b.tempK).toLocaleString('en-US')} K` });
      if (Number.isFinite(b.massSolar)) facts.push({ label: 'Mass', value: `${b.massSolar.toFixed(2)} M☉` });
      if (Number.isFinite(b.smaAu)) facts.push({ label: 'Separation', value: `${b.smaAu >= 100 ? Math.round(b.smaAu).toLocaleString('en-US') : b.smaAu.toFixed(1)} AU` });
      if (b.wideNote) facts.push({ label: 'Note', value: b.wideNote });
    } else {
      if (Number.isFinite(b.smaAu)) facts.push({ label: 'Semi-major axis', value: `${b.smaAu >= 1 ? b.smaAu.toFixed(3) : b.smaAu.toFixed(4)} AU` });
      if (Number.isFinite(b.periodDays)) facts.push({ label: 'Orbital period', value: b.periodDays >= 600 ? `${(b.periodDays / 365.25).toFixed(2)} yr` : `${b.periodDays.toFixed(2)} d` });
      if (Number.isFinite(b.ecc) && b.ecc > 0) facts.push({ label: 'Eccentricity', value: b.ecc.toFixed(3) });
      if (Number.isFinite(b.radEarth)) facts.push({ label: 'Radius', value: `${b.radEarth.toFixed(2)} R⊕` });
      if (Number.isFinite(b.massEarth)) facts.push({ label: 'Mass', value: `${b.massEarth >= 100 ? Math.round(b.massEarth).toLocaleString('en-US') : b.massEarth.toFixed(2)} M⊕` });
      if (Number.isFinite(b.eqTempK)) facts.push({ label: 'Eq. temp.', value: `~${Math.round(b.eqTempK).toLocaleString('en-US')} K` });
      if (b.method) facts.push({ label: 'Discovery', value: `${b.method}${b.discYear ? ` (${b.discYear})` : ''}` });
    }

    pickTargets.push({
      mesh,
      orbitLine: line,
      baseOpacity: om.opacity,
      info: {
        kind: isComp ? 'companion' : 'exoplanet',
        name: b.name,
        subtitle: isComp ? (b.type === 'whitedwarf' ? 'White dwarf companion' : 'Binary companion star') : (params.isSolarSystem ? 'Planet' : 'Confirmed exoplanet'),
        facts,
      },
    });
    orbiters.push({ holder, a, b: semiMinor, c: focusOff, angle: phase0, omega });
  }

  return {
    group,
    maxRadius: maxOrbit + 1.2,
    pickTargets,
    update(dt) {
      for (const o of orbiters) {
        o.angle += o.omega * dt;
        o.holder.position.set(Math.cos(o.angle) * o.a - o.c, 0, Math.sin(o.angle) * o.b);
      }
    },
    disposeExtra() {},
  };
}

function buildPlanetMoons(params, track) {
  const group = new THREE.Group();
  group.name = `moons:${params.bodyId}`;
  const hostBody = createBodyModel({
    ...(params.bodyModel ?? {}),
    moons: [], // moons are rendered here with extended catalog + raycast picking
  });
  group.add(hostBody.group);

  const rawSun = params.bodyModel?.toSun ?? [1, 0.25, 0.6];
  const toSun = new THREE.Vector3(rawSun[0], rawSun[1], rawSun[2]).normalize();
  const hostEqKm = params.bodyModel?.eqKm ?? 60000;

  const moonList = params.moons ?? [];
  const pickTargets = [];
  const orbiters = [];
  let maxOrbit = params.bodyModel?.hasRings ? 3.2 : 2.5;

  const moonVert = /* glsl */ `
    varying vec3 vNW;
    void main() {
      vNW = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  const moonFrag = /* glsl */ `
    uniform vec3 uCol;
    uniform vec3 uSun;
    varying vec3 vNW;
    void main() {
      float diff = max(0.0, dot(normalize(vNW), normalize(uSun)));
      gl_FragColor = vec4(uCol * (0.12 + 1.05 * diff), 1.0);
    }
  `;

  for (let i = 0; i < moonList.length; i++) {
    const m = moonList[i];
    const r = m.orbitRadiiHost ?? (2.0 + i * 0.75);
    if (r > maxOrbit) maxOrbit = r;
    const moonR = clamp(0.04 + 0.065 * Math.sqrt((m.radiusKm ?? 1000) / Math.max(hostEqKm, 1000)), 0.055, 0.19);

    const og = buildOrbitEllipse(r, 0, 96);
    const om = new THREE.LineBasicMaterial({
      color: 0xa8bcd2,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    track(og, om);
    const line = new THREE.LineLoop(og, om);
    group.add(line);

    const c = new THREE.Color(m.color ?? 0xc8c0b4);
    const mg = new THREE.SphereGeometry(moonR, 24, 18);
    const mm = new THREE.ShaderMaterial({
      uniforms: {
        uCol: { value: new THREE.Vector3(c.r, c.g, c.b) },
        uSun: { value: toSun.clone() },
      },
      vertexShader: moonVert,
      fragmentShader: moonFrag,
    });
    track(mg, mm);
    const mesh = new THREE.Mesh(mg, mm);
    const ang = Number.isFinite(m.angleRad) ? m.angleRad : (i * 1.9);
    mesh.position.set(Math.cos(ang) * r, 0, Math.sin(ang) * r);
    group.add(mesh);

    const pDays = m.periodDays ?? 5;
    const sign = pDays < 0 ? -1 : 1; // Triton retrograde!
    const omega = sign * clamp(0.55 / Math.pow(Math.abs(pDays), 0.42), 0.05, 0.9);
    orbiters.push({ mesh, r, angle: ang, omega });

    pickTargets.push({
      mesh,
      orbitLine: line,
      baseOpacity: om.opacity,
      info: {
        kind: 'moon',
        name: m.name,
        subtitle: `Natural satellite of ${params.hostName ?? params.bodyId}`,
        facts: [
          { label: 'Diameter', value: `${Math.round((m.radiusKm ?? 0) * 2).toLocaleString('en-US')} km` },
          { label: 'Orbital period', value: `${Math.abs(pDays).toFixed(2)} d${pDays < 0 ? ' (retrograde)' : ''}` },
        ],
      },
    });
  }

  return {
    group,
    maxRadius: maxOrbit + 0.8,
    pickTargets,
    update(dt) {
      hostBody.update(dt);
      for (const o of orbiters) {
        o.angle += o.omega * dt;
        o.mesh.position.set(Math.cos(o.angle) * o.r, 0, Math.sin(o.angle) * o.r);
      }
    },
    disposeExtra() {
      hostBody.dispose();
    },
  };
}

export function createSystemModel(params = {}) {
  const geometries = new Set();
  const materials = new Set();
  const track = (g, m) => { geometries.add(g); materials.add(m); };

  const built = params.mode === 'planet-moons'
    ? buildPlanetMoons(params, track)
    : buildStarSystem(params, track);

  let selectedTarget = null;
  function highlightTarget(infoOrNull) {
    if (selectedTarget?.orbitLine) {
      selectedTarget.orbitLine.material.opacity = selectedTarget.baseOpacity;
    }
    selectedTarget = infoOrNull;
    if (selectedTarget?.orbitLine) {
      selectedTarget.orbitLine.material.opacity = 0.82;
    }
  }

  return {
    group: built.group,
    maxRadius: built.maxRadius,
    pickTargets: built.pickTargets,
    highlightTarget,
    update(dtSeconds) {
      const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
      built.update(dt);
    },
    dispose() {
      built.disposeExtra();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
