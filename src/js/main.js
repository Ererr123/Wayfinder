import * as THREE from 'https://unpkg.com/three@0.160.0/build/three.module.js';
import { loadStarCatalog, radec2xyz, spectralColor, magToSize, CONSTELLATIONS } from './catalog.js';
import { calcLST } from './sidereal.js';
import { solarPosition, sunAltRad, precessMatrix } from './astro.js';
import { initLocationPanel } from './location-ui.js';
import { createGroundMap } from './ground-map.js';
import { createGrassField } from './grass.js';
import { createTreeLine }  from './trees.js';

const DEFAULT_LAT = 40;

// Rotation matrix: celestial equinox-of-date frame → observer local frame (+X=east, +Y=up, +Z=north).
function computeSkyMatrix(lat_deg, lst_hours) {
  const lat  = lat_deg   * Math.PI / 180;
  const lst  = lst_hours * Math.PI / 12;
  const sLat = Math.sin(lat), cLat = Math.cos(lat);
  const sLST = Math.sin(lst), cLST = Math.cos(lst);

  return new THREE.Matrix4().set(
    -sLST,         0,      cLST,        0,
     cLat * cLST,  sLat,   cLat * sLST, 0,
    -sLat * cLST,  cLat,  -sLat * sLST, 0,
     0,            0,      0,           1
  );
}

// Apply a THREE.Matrix4 (upper-left 3×3) to a flat Float32Array of xyz triples in-place.
function applyMat4ToF32(arr, mat) {
  const e = mat.elements; // column-major in Three.js
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], y = arr[i+1], z = arr[i+2];
    arr[i]   = e[0]*x + e[4]*y + e[8]*z;
    arr[i+1] = e[1]*x + e[5]*y + e[9]*z;
    arr[i+2] = e[2]*x + e[6]*y + e[10]*z;
  }
}

async function init() {
  const catalog = await loadStarCatalog();
  const canvas  = document.getElementById('c');
  let W = window.innerWidth, H = window.innerHeight;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(W, H);
  renderer.setClearColor(0x000000, 0);

  const scene  = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, W / H, 0.1, 5000);
  camera.position.set(0, 0, 0);

  // ── Sky dome ───────────────────────────────────────────────────────────────
  // Large inverted sphere; fragment shader blends night/twilight/day gradient.
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(2000, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uSunAlt:  { value: -1.0 },   // sun altitude in radians
        uSunDir:  { value: new THREE.Vector3(0, -1, 0) }, // sun world-space direction
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uSunAlt;
        uniform vec3  uSunDir;
        varying vec3  vWorldPos;

        void main() {
          vec3 dir = normalize(vWorldPos);
          float cosUp = dir.y; // 1 = zenith, -1 = nadir

          // Discard below-horizon pixels; let ground mesh + Mapbox show through.
          if (cosUp < -0.04) discard;

          // --- colour stops ---
          vec3 nightZenith   = vec3(0.000, 0.002, 0.025);
          vec3 nightHorizon  = vec3(0.003, 0.008, 0.040);
          vec3 dayZenith     = vec3(0.085, 0.260, 0.620);
          vec3 dayHorizon    = vec3(0.420, 0.620, 0.840);
          vec3 dawnZenith    = vec3(0.050, 0.060, 0.180);
          vec3 dawnHorizon   = vec3(0.750, 0.280, 0.080);
          vec3 duskHorizon   = vec3(0.820, 0.350, 0.050);

          // Day factor: 0 = night, 1 = full day
          // Sunrise begins at ~ -6° (civil twilight), full day at ~ +10°
          float dayF = smoothstep(-0.105, 0.175, uSunAlt); // radians

          // Twilight factor: peaks when sun is near the horizon
          float twilF = exp(-uSunAlt * uSunAlt * 40.0) * smoothstep(-0.35, 0.0, uSunAlt);

          // Horizon proximity (for sunset/dawn glow spread)
          float horizProx = pow(max(0.0, 1.0 - abs(cosUp) * 6.0), 2.0);

          // Vertical gradient (0 = horizon, 1 = zenith)
          float vg = smoothstep(0.0, 0.7, cosUp);

          // Night sky gradient
          vec3 nightSky = mix(nightHorizon, nightZenith, vg);

          // Day sky gradient
          vec3 daySky = mix(dayHorizon, dayZenith, vg);

          // Blend night → dawn/dusk horizon glow → day
          vec3 sky = mix(nightSky, daySky, dayF);

          // Add warm dawn/dusk glow near horizon when sun is near the horizon
          vec3 glowColor = mix(dawnHorizon, duskHorizon, smoothstep(-0.2, 0.2, uSunAlt));
          sky = mix(sky, glowColor, twilF * horizProx * 0.75);

          // Soft fade at the very horizon edge (blend with thin haze)
          float edgeFade = smoothstep(-0.04, 0.05, cosUp);
          sky *= edgeFade;

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    })
  );
  skyDome.renderOrder = -1;
  scene.add(skyDome);

  // ── Sky pivot (stars rotate with sidereal time) ───────────────────────────
  const skyPivot = new THREE.Object3D();
  skyPivot.matrixAutoUpdate = false;
  scene.add(skyPivot);

  // ── Build J2000.0 star positions (base arrays, kept for precession) ────────
  const starJ2000   = new Float32Array(catalog.length * 3);
  const starColors  = new Float32Array(catalog.length * 3);
  const starSizes   = new Float32Array(catalog.length);
  catalog.forEach((s, i) => {
    const p = radec2xyz(s[1], s[2]);
    starJ2000[i*3]   = p.x;
    starJ2000[i*3+1] = p.y;
    starJ2000[i*3+2] = p.z;
    const c = spectralColor(s[5]);
    starColors[i*3]   = c.r;
    starColors[i*3+1] = c.g;
    starColors[i*3+2] = c.b;
    starSizes[i] = magToSize(s[3]);
  });

  // Working copy that gets overwritten by precession
  const starPositions = starJ2000.slice();

  const starGeom = new THREE.BufferGeometry();
  starGeom.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
  starGeom.setAttribute('color',    new THREE.Float32BufferAttribute(starColors, 3));
  starGeom.setAttribute('size',     new THREE.Float32BufferAttribute(starSizes, 1));

  const starMat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    uniforms: {
      selectedIdx: { value: -1.0 },
      uNightFade:  { value: 1.0 },  // 0 = stars invisible (full day), 1 = fully visible
    },
    vertexShader: `
      attribute float size;
      varying vec3  vColor;
      varying float vSel;
      uniform float selectedIdx;
      void main() {
        vColor = color;
        float isSel = step(abs(float(gl_VertexID) - selectedIdx), 0.5);
        vSel = isSel;
        gl_PointSize = size * (1.0 + isSel * 2.2);
        gl_Position  = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3  vColor;
      varying float vSel;
      uniform float uNightFade;
      void main() {
        vec2  uv   = gl_PointCoord - 0.5;
        float dist = length(uv);
        if (dist > 0.5) discard;
        float core = 1.0 - smoothstep(0.0,  0.15, dist);
        float halo = 1.0 - smoothstep(0.12, 0.50, dist);
        float a    = clamp(core + halo * 0.55, 0.0, 1.0) * uNightFade;
        vec3 col = mix(vColor, vec3(1.0), core * 0.45);
        if (vSel > 0.5) {
          col = mix(vec3(1.0, 0.88, 0.28), vec3(1.0), core * 0.5);
          a  *= 1.2;
        }
        gl_FragColor = vec4(col, a);
      }
    `,
  });

  const starPoints = new THREE.Points(starGeom, starMat);
  skyPivot.add(starPoints);

  // ── Celestial equator ──────────────────────────────────────────────────────
  const eqPts = [];
  for (let i = 0; i <= 128; i++) {
    const a = (i / 128) * Math.PI * 2;
    eqPts.push(496 * Math.cos(a), 0, 496 * Math.sin(a));
  }
  const eqGeom = new THREE.BufferGeometry();
  eqGeom.setAttribute('position', new THREE.Float32BufferAttribute(eqPts, 3));
  skyPivot.add(new THREE.Line(eqGeom, new THREE.LineBasicMaterial({
    color: 0x1133aa, opacity: 0.12, transparent: true,
  })));

  // ── Constellation lines ────────────────────────────────────────────────────
  const nameToIdx = {};
  catalog.forEach((s, i) => { nameToIdx[s[0]] = i; });

  // Build J2000 base array for constellation lines
  const conPairs = [];
  Object.values(CONSTELLATIONS).flat().forEach(([a, b]) => {
    const ia = nameToIdx[a], ib = nameToIdx[b];
    if (ia == null || ib == null) return;
    conPairs.push(ia, ib);
  });

  const lineJ2000 = new Float32Array(conPairs.length * 3);
  conPairs.forEach((idx, vi) => {
    lineJ2000[vi*3]   = starJ2000[idx*3];
    lineJ2000[vi*3+1] = starJ2000[idx*3+1];
    lineJ2000[vi*3+2] = starJ2000[idx*3+2];
  });

  const linePositions = lineJ2000.slice();
  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
  skyPivot.add(new THREE.LineSegments(lineGeom, new THREE.LineBasicMaterial({
    color: 0x2255bb, opacity: 0.32, transparent: true,
  })));

  // ── Sun ───────────────────────────────────────────────────────────────────
  const sunGeom = new THREE.BufferGeometry();
  sunGeom.setAttribute('position', new THREE.Float32BufferAttribute([0, 490, 0], 3));

  const sunMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      void main() {
        gl_PointSize = 38.0;
        gl_Position  = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      void main() {
        vec2  uv   = gl_PointCoord - 0.5;
        float d    = length(uv);
        if (d > 0.5) discard;
        float disc = 1.0 - smoothstep(0.0, 0.22, d);
        float halo = 1.0 - smoothstep(0.18, 0.50, d);
        float a    = clamp(disc + halo * 0.45, 0.0, 1.0);
        vec3 col   = mix(vec3(1.00, 0.90, 0.55), vec3(1.00, 0.98, 0.85), disc);
        gl_FragColor = vec4(col, a);
      }
    `,
  });

  const sunPoint = new THREE.Points(sunGeom, sunMat);
  skyPivot.add(sunPoint);

  // ── Ground ─────────────────────────────────────────────────────────────────
  const grassCanvas = document.createElement('canvas');
  grassCanvas.width = grassCanvas.height = 512;
  const gCtx = grassCanvas.getContext('2d');
  const px = gCtx.getImageData(0, 0, 512, 512);
  const d  = px.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 10;
    d[i]   = Math.max(0, Math.min(255,  3 + n * 0.4));
    d[i+1] = Math.max(0, Math.min(255,  8 + n * 0.8));
    d[i+2] = Math.max(0, Math.min(255,  2 + n * 0.3));
    d[i+3] = 255;
  }
  gCtx.putImageData(px, 0, 0);
  const grassTex = new THREE.CanvasTexture(grassCanvas);
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping;
  grassTex.repeat.set(40, 40);
  const groundMesh = new THREE.Mesh(
    new THREE.CircleGeometry(140, 80),
    new THREE.MeshBasicMaterial({ map: grassTex })
  );
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.y = -0.5;
  scene.add(groundMesh);

  const grassMat = createGrassField(scene);
  createTreeLine(scene);

  // ── Cardinal labels ────────────────────────────────────────────────────────
  const _CARDINALS = [
    { label: 'N', dir: new THREE.Vector3(0, 0,  1) },
    { label: 'S', dir: new THREE.Vector3(0, 0, -1) },
    { label: 'E', dir: new THREE.Vector3(1, 0,  0) },
    { label: 'W', dir: new THREE.Vector3(-1, 0, 0) },
  ];
  const _cardinalEls = _CARDINALS.map(({ label }) => {
    const el = document.createElement('div');
    el.className = 'cardinal';
    el.textContent = label;
    document.body.appendChild(el);
    return el;
  });
  const _cFwd = new THREE.Vector3();
  const _cPos = new THREE.Vector3();

  // ── Sky matrix ─────────────────────────────────────────────────────────────
  function setSkyMatrix(m) {
    skyPivot.matrix.copy(m);
    skyPivot.matrixWorldNeedsUpdate = true;
  }

  let autoSpin    = true;
  let autoSpinLST = 0;
  setSkyMatrix(computeSkyMatrix(DEFAULT_LAT, 0));

  // ── Camera / view state ────────────────────────────────────────────────────
  let azimuth  = Math.PI;
  let altitude = 0.1;
  let fov      = 70;

  const _lookTarget = new THREE.Vector3();
  const _lookMat    = new THREE.Matrix4();
  const _worldUp    = new THREE.Vector3(0, 1, 0);
  const _camOrigin  = new THREE.Vector3(0, 0, 0);

  const groundMap = createGroundMap('map-view');
  const horizonEl = document.getElementById('horizon-line');
  let locationSet = false;

  function horizonY() {
    const fovRad = fov * Math.PI / 180;
    return H / 2 + H / 2 * Math.tan(altitude) / Math.tan(fovRad / 2);
  }

  function updateView() {
    _lookTarget.set(
      Math.sin(azimuth) * Math.cos(altitude),
      Math.sin(altitude),
      Math.cos(azimuth) * Math.cos(altitude)
    );
    _lookMat.lookAt(_camOrigin, _lookTarget, _worldUp);
    camera.quaternion.setFromRotationMatrix(_lookMat);

    if (locationSet) {
      const hY = horizonY();
      horizonEl.style.top    = `${hY}px`;
      horizonEl.style.opacity = (hY > 0 && hY < H) ? '1' : '0';
      groundMap.update(azimuth * 180 / Math.PI, altitude, hY, H);
    }
  }
  updateView();

  // ── Controls ───────────────────────────────────────────────────────────────
  let isDragging = false;
  let prevX = 0, prevY = 0, downX = 0, downY = 0;

  canvas.addEventListener('mousedown', e => {
    isDragging = true;
    prevX = downX = e.clientX;
    prevY = downY = e.clientY;
    canvas.classList.add('dragging');
  });

  window.addEventListener('mousemove', e => {
    if (!isDragging) return;
    azimuth  += (e.clientX - prevX) * 0.003;
    altitude -= (e.clientY - prevY) * 0.003;
    altitude  = Math.max(-0.15, Math.min(Math.PI / 2 * 0.97, altitude));
    prevX = e.clientX; prevY = e.clientY;
    updateView();
  });

  window.addEventListener('mouseup', () => {
    isDragging = false;
    canvas.classList.remove('dragging');
  });

  canvas.addEventListener('touchstart', e => {
    isDragging = true;
    prevX = downX = e.touches[0].clientX;
    prevY = downY = e.touches[0].clientY;
  }, { passive: true });

  canvas.addEventListener('touchmove', e => {
    if (!isDragging) return;
    e.preventDefault();
    azimuth  += (e.touches[0].clientX - prevX) * 0.003;
    altitude -= (e.touches[0].clientY - prevY) * 0.003;
    altitude  = Math.max(-0.15, Math.min(Math.PI / 2 * 0.97, altitude));
    prevX = e.touches[0].clientX; prevY = e.touches[0].clientY;
    updateView();
  }, { passive: false });

  canvas.addEventListener('touchend', () => { isDragging = false; });

  window.addEventListener('wheel', e => {
    fov = Math.max(10, Math.min(90, fov + e.deltaY * 0.04));
    camera.fov = fov;
    camera.updateProjectionMatrix();
    if (locationSet) updateView();
  }, { passive: true });

  // ── Star selection ─────────────────────────────────────────────────────────
  const raycaster = new THREE.Raycaster();
  const mouse     = new THREE.Vector2();

  function starWorldPos(idx) {
    const a = starGeom.attributes.position.array;
    return new THREE.Vector3(a[idx*3], a[idx*3+1], a[idx*3+2])
      .normalize()
      .applyMatrix4(skyPivot.matrix);
  }

  function isStarVisible(idx) {
    if (!locationSet) return true;
    return starWorldPos(idx).y > 0;
  }

  function selectStar(idx) {
    starMat.uniforms.selectedIdx.value = idx;
    const s = catalog[idx];
    document.getElementById('star-name').textContent = s[0].toUpperCase();
    document.getElementById('i-mag').textContent  = Number(s[3]).toFixed(2);
    document.getElementById('i-ra').textContent   = `${Number(s[1]).toFixed(4)} h`;
    document.getElementById('i-dec').textContent  = `${Number(s[2]).toFixed(2)}°`;
    document.getElementById('i-dist').textContent = `${s[4]} ly`;
    document.getElementById('i-spec').textContent = s[5] || '-';
    document.getElementById('i-not-visible').style.display = isStarVisible(idx) ? 'none' : 'block';
    document.getElementById('info-panel').style.display = 'block';
  }

  function pointCameraAtStar(idx) {
    if (!isStarVisible(idx)) return;
    const wp = starWorldPos(idx);
    altitude = Math.asin(Math.max(-1, Math.min(1, wp.y)));
    azimuth  = Math.atan2(wp.x, wp.z);
    if (azimuth < 0) azimuth += 2 * Math.PI;
    altitude = Math.max(-0.15, Math.min(Math.PI / 2 * 0.97, altitude));
    updateView();
  }

  canvas.addEventListener('click', e => {
    const dx = e.clientX - downX, dy = e.clientY - downY;
    if (dx * dx + dy * dy > 30) return;
    mouse.x =  (e.clientX / W) * 2 - 1;
    mouse.y = -(e.clientY / H) * 2 + 1;
    raycaster.params.Points.threshold = 3.5 * (fov / 70);
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObject(starPoints);
    if (hits.length) selectStar(hits[0].index);
  });

  document.getElementById('info-close').addEventListener('click', () => {
    document.getElementById('info-panel').style.display = 'none';
    starMat.uniforms.selectedIdx.value = -1;
  });

  // ── Search ─────────────────────────────────────────────────────────────────
  const searchInput   = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');
  const searchDivider = document.getElementById('search-divider');

  const clearSearch = () => {
    searchResults.innerHTML = '';
    searchDivider.style.display = 'none';
  };

  searchInput.addEventListener('input', () => {
    const q = searchInput.value.toLowerCase().trim();
    if (q.length < 1) { clearSearch(); return; }
    const hits = catalog
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s[0].toLowerCase().includes(q))
      .slice(0, 8);
    if (!hits.length) { clearSearch(); return; }
    searchDivider.style.display = 'block';
    searchResults.innerHTML = hits.map(({ s, i }) =>
      `<div class="result-item" data-idx="${i}">
         <span>${s[0]}</span>
         <span class="result-mag">mag ${Number(s[3]).toFixed(2)}</span>
       </div>`
    ).join('');
    searchResults.querySelectorAll('.result-item').forEach(el => {
      el.addEventListener('click', () => {
        const idx = parseInt(el.dataset.idx);
        selectStar(idx);
        pointCameraAtStar(idx);
        searchInput.value = catalog[idx][0];
        clearSearch();
      });
    });
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('#search-wrap')) clearSearch();
  });

  // ── Location → sky orientation ─────────────────────────────────────────────
  // Apply precession to star and constellation-line geometry for Julian Date jd.
  let _lastPrecT = NaN;

  function applyPrecession(jd) {
    const T = (jd - 2451545.0) / 36525;

    // Only recompute if T changed significantly (> ~0.01 century = ~1 year)
    if (Math.abs(T - _lastPrecT) < 0.001) return;
    _lastPrecT = T;

    const P = precessMatrix(T);

    // Precess star positions (starPositions === starGeom.attributes.position.array)
    starPositions.set(starJ2000);
    applyMat4ToF32(starPositions, P);
    starGeom.attributes.position.needsUpdate = true;

    // Precess constellation line endpoints (linePositions === lineGeom.attributes.position.array)
    linePositions.set(lineJ2000);
    applyMat4ToF32(linePositions, P);
    lineGeom.attributes.position.needsUpdate = true;
  }

  function orientToLocation(lat_deg, lon_deg, lst_hours, jd, snap = true) {
    // Precession: update star and constellation-line positions for this epoch
    applyPrecession(jd);

    // Sun: compute position in equinox-of-date frame and place in sky pivot
    const sun = solarPosition(jd);
    const sunPos = radec2xyz(sun.ra, sun.dec, 490);
    sunPoint.geometry.attributes.position.setXYZ(0, sunPos.x, sunPos.y, sunPos.z);
    sunPoint.geometry.attributes.position.needsUpdate = true;

    // Sky matrix: rotate equinox-of-date frame → observer horizon frame
    setSkyMatrix(computeSkyMatrix(lat_deg, lst_hours));

    // Update sky dome gradient based on sun altitude
    const alt = sunAltRad(lat_deg, lst_hours, sun.ra, sun.dec);
    skyDome.material.uniforms.uSunAlt.value = alt;

    // Fade stars out during the day (visible during twilight and below)
    const nightFade = 1.0 - Math.max(0, Math.min(1, (alt + 0.07) / 0.22));
    starMat.uniforms.uNightFade.value = nightFade;

    // Hide sun sprite when below horizon (ground mesh handles visual cutoff
    // but this avoids a bright dot poking through the ground edge)
    sunPoint.visible = true;

    autoSpin   = false;
    locationSet = true;
    if (snap) {
      azimuth  = Math.PI;
      altitude = 0.1;
      if (groundMap.isReady) groundMap.setLocation(lat_deg, lon_deg);
      horizonEl.style.display = 'block';
      updateView();
    }
  }

  initLocationPanel(orientToLocation);

  // ── Render loop ─────────────────────────────────────────────────────────────
  document.getElementById('counter').textContent = `${catalog.length} named stars`;

  function animate() {
    requestAnimationFrame(animate);
    grassMat.uniforms.uTime.value = performance.now() * 0.001;
    if (autoSpin) {
      autoSpinLST = (autoSpinLST + 0.001) % 24;
      setSkyMatrix(computeSkyMatrix(DEFAULT_LAT, autoSpinLST));
    }

    camera.getWorldDirection(_cFwd);
    _CARDINALS.forEach(({ dir }, i) => {
      const el = _cardinalEls[i];
      if (dir.dot(_cFwd) <= 0) { el.style.display = 'none'; return; }
      _cPos.copy(dir).project(camera);
      el.style.display = '';
      el.style.left = ((_cPos.x + 1) * 0.5 * W) + 'px';
      el.style.top  = ((1 - _cPos.y) * 0.5 * H) + 'px';
    });

    renderer.render(scene, camera);
  }
  animate();

  window.addEventListener('resize', () => {
    W = window.innerWidth; H = window.innerHeight;
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    renderer.setSize(W, H);
    if (locationSet) updateView();
  });
}

init();
