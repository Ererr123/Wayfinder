import * as THREE from 'three';
import { buildTwilightCurve, sunTransmittance, twilightZenith } from '../astro/atmosphere.js';
import { earthShadow, eclipseFactor, equivalentSunAlt, obscuration } from '../astro/eclipse.js';
import { eclipticPole, monthLongitudes } from '../astro/ecliptic.js';
import { extinctionMag } from '../astro/extinction.js';
import { b1875ToJ2000 } from '../astro/b1875.js';
import { applyMat3, azAltToWorld, worldToAzAlt } from '../astro/frames.js';
import { STREAK_STRIDE, createMeteorField } from '../astro/meteors.js';
import { milkyWayFactor, moonLoss, moonSkyBrightness, moonZenithLuminance } from '../astro/moonlight.js';
import { drawnMagLimit, milkyWayGain, nakedEyeLimit, nightLuminance, twilightLimitOffset } from '../astro/night-sky.js';
import { skyNanolamberts, visibility as dsoVisibility } from '../astro/surface-brightness.js';
import { DEFAULT_SETTINGS } from '../state/settings.js';
import { createCameraController } from './camera-controller.js';
import { collectSkyLabels, composite, toPng } from './capture.js';
import { createCardinals } from './cardinals.js';
import { createDeepSky } from './deep-sky.js';
import { createExotics } from './exotics.js';
import { lmtFields } from '../astro/time.js';
import { createGrid } from './grid.js';
import { createHorizon } from './horizon.js';
import { ANCHORS } from './label-layout.js';
import { createLabelLayer } from './labels.js';
import { createBoundaries, createFigures } from './lines.js';
import { magLimit } from './mag-limit.js';
import { createMeteors } from './meteors.js';
import { createMilkyWay, milkyWayStrength } from './milky-way.js';
import { createMoon } from './moon.js';
import { pick as pickObjects } from './picking.js';
import { createPlanets } from './planets.js';
import { createFullscreen, createPost } from './post.js';
import { createRuler } from './ruler.js';
import { createSatellitesRenderer } from './satellites.js';
import { createSelectionMarker } from './selection-marker.js';
import { formatSeparation } from '../astro/separation.js';
import { createSkyDome } from './sky-dome.js';
import { createSkyView } from './sky-view.js';
import { createSmallBodiesRenderer } from './small-bodies.js';
import { createStarLayer } from './stars.js';
import { sunLight } from './sun-light.js';
import { createSun } from './sun.js';

const PICK_RADIUS_MOUSE = 14;
const PICK_RADIUS_TOUCH = 24;
const RAD_TO_DEG = 180 / Math.PI;
const ENLARGE_SEP_DEG = 5;
const MIE_FOV_WIDE = 40;
const MIE_FOV_NARROW = 3;
const MIE_NARROW_SCALE = 0.25;
const LABEL_RATE_LIMIT = 1000;
const LABEL_INTERVAL_MS = 100;
const LABEL_FADE_MS = 150;
const HORIZON_LABEL_MARGIN_DEG = 1;

function smoothstep01(lo, hi, x) {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

function constellationFovFade(fovDeg) {
  if (fovDeg >= 25) return 1;
  if (fovDeg <= 12) return 0;
  return (fovDeg - 12) / (25 - 12);
}

// Builds label entries for all constellation figures (Serpens has two parts) with sizeRank 0..9.
function buildConstellationLabels(catalog, figureData, conSource) {
  const entries = [];
  const vA = [0, 0, 0];
  const vB = [0, 0, 0];
  const list = figureData.figures;
  for (let i = 0; i < list.length; i++) {
    const fig = list[i];
    const partNames = conSource ? conSource.partNames(fig.con) : [];
    const parts = fig.parts ?? [{ name: partNames[0] ?? fig.con, chains: fig.chains.map((_, ci) => ci) }];
    for (let p = 0; p < parts.length; p++) {
      let arcLen = 0;
      const chainIndices = parts[p].chains;
      for (let c = 0; c < chainIndices.length; c++) {
        const stars = fig.chains[chainIndices[c]].stars;
        for (let s = 0; s < stars.length - 1; s++) {
          const ia = catalog.indexOfHip(stars[s]);
          const ib = catalog.indexOfHip(stars[s + 1]);
          if (ia < 0 || ib < 0) continue;
          catalog.positionOf(ia, vA);
          catalog.positionOf(ib, vB);
          arcLen += angleBetween(vA, vB);
        }
      }
      entries.push({
        con: fig.con,
        part: p,
        text: partNames[p] ?? parts[p].name,
        arcLen,
        sizeRank: 0,
      });
    }
  }
  const ranked = entries.slice().sort((a, b) => b.arcLen - a.arcLen);
  const denom = Math.max(1, ranked.length - 1);
  for (let i = 0; i < ranked.length; i++) {
    ranked[i].sizeRank = (i / denom) * 9;
  }
  return entries;
}

// Solar-filter Mie dimming: 1 at fov >= 40, down to 0.25 at fov <= 3, linear in ln(fov).
function solarFilterMie(fovDeg) {
  const t = Math.max(0, Math.min(1,
    (Math.log(Math.max(0.01, fovDeg)) - Math.log(MIE_FOV_NARROW))
    / (Math.log(MIE_FOV_WIDE) - Math.log(MIE_FOV_NARROW))));
  return MIE_NARROW_SCALE + (1 - MIE_NARROW_SCALE) * t;
}

function angleBetween(a, b) {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

// Matrices from astro/ are row-major, which is also Matrix4.set's argument order.
function setRotation(object, m) {
  object.matrix.set(
    m[0], m[1], m[2], 0,
    m[3], m[4], m[5], 0,
    m[6], m[7], m[8], 0,
    0, 0, 0, 1,
  );
  object.matrixWorldNeedsUpdate = true;
}

const COMPILE_TIMEOUT_MS = 8000; // a lost context must not leave the sky black for good

export function createSkyRenderer({
  canvas, catalog, positionOf, ephemeris = null, objects = null, figures: figureData, labelRoot, motion, onTap,
}) {
  // The canvas only receives the final full-screen pass; the scene target does the MSAA.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
  renderer.setClearColor(0x000000, 1);
  renderer.info.autoReset = false; // reset per frame so every pass adds up

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 10);

  const fullscreen = createFullscreen(renderer);
  const post = createPost(renderer, fullscreen);
  const skyView = createSkyView(renderer, fullscreen);
  const moonSkyView = createSkyView(renderer, fullscreen);
  const curve = buildTwilightCurve();
  const milkyWay = createMilkyWay(renderer, fullscreen);
  canvas.addEventListener('webglcontextrestored', () => {
    skyView.invalidate();
    moonSkyView.invalidate();
    milkyWay.invalidate();
  });

  const gl = renderer.getContext();
  const maxPointSize = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
  const dome = createSkyDome(skyView.texture, skyView.encoded, moonSkyView.texture, moonSkyView.encoded);
  const stars = createStarLayer(catalog.tiers, maxPointSize);
  const figures = createFigures(catalog, figureData);
  const grid = createGrid();
  const eclPoleTmp = new Float64Array(3);
  const monthLonTmp = new Float64Array(12);
  let lastMonthYear = NaN;
  let lastMonthLonOff = NaN;
  const eqdToWorld = new Float64Array(9);
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const camRightArr = [1, 0, 0];
  const camUpArr = [0, 1, 0];
  const camFwdArr = [0, 0, -1];
  let selectedSelection = null;
  let boundaries = null;
  let deepSky = null;
  let smallBodyView = null;
  let smallBodyData = null;
  let dsoObjById = null;
  let selectedDsoId = null;
  const sun = createSun();
  const moon = createMoon();
  const exotics = createExotics();
  const satellites = createSatellitesRenderer();
  const planets = createPlanets(maxPointSize);
  const horizon = createHorizon();
  const METEOR_CAPACITY = 12;
  const meteors = createMeteors(METEOR_CAPACITY);
  const meteorField = createMeteorField({ seed: 1, capacity: METEOR_CAPACITY });
  const meteorStreaks = new Float32Array(METEOR_CAPACITY * STREAK_STRIDE);
  const meteorViewTmp = { width: 1, height: 1, pixelRatio: 1, fovLimit: 6.5 };
  let meteorRates = [];
  let meteorTotalRate = 0;
  let meteorCount = 0;
  let meteorKeyUtc = -Infinity;
  let meteorKeySun = NaN;
  let meteorKeyBortle = -1;
  let meteorKeyLat = NaN;
  let meteorKeyLon = NaN;
  let lastSky = null;
  const meteorEnvTmp = { utcMs: 0, latDeg: 0, lonDeg: 0, sky: null, bortle: 3 };

  function refreshMeteorRates() {
    if (!showerSource?.rates || !lastSky) return;
    const moved = Math.abs(lastSky.utcMs - meteorKeyUtc) >= 60000
      || Math.abs(lastSky.sunAltDeg - meteorKeySun) >= 0.5
      || settings.bortle !== meteorKeyBortle
      || lastSky.latDeg !== meteorKeyLat
      || lastSky.lonDeg !== meteorKeyLon;
    if (!moved) return;
    meteorKeyUtc = lastSky.utcMs;
    meteorKeySun = lastSky.sunAltDeg;
    meteorKeyBortle = settings.bortle;
    meteorKeyLat = lastSky.latDeg;
    meteorKeyLon = lastSky.lonDeg;
    meteorEnvTmp.utcMs = lastSky.utcMs;
    meteorEnvTmp.latDeg = lastSky.latDeg;
    meteorEnvTmp.lonDeg = lastSky.lonDeg;
    meteorEnvTmp.sky = lastSky;
    meteorEnvTmp.bortle = settings.bortle;
    meteorRates = showerSource.rates(meteorEnvTmp);
    let sum = 0;
    for (let i = 0; i < meteorRates.length; i++) sum += meteorRates[i].perHour;
    meteorTotalRate = sum;
  }
  let enlargeActive = false;
  function markerPositionOf(selection, out) {
    // Follow enlarged Galilean moon offsets when enlargeBodies is active.
    if (selection.kind === 'body' && enlargeActive && planets.drawnPosition(selection.id, out)) {
      return out;
    }
    return positionOf(selection, out);
  }
  const marker = createSelectionMarker(markerPositionOf);
  const ruler = createRuler();
  let rulerText = '';
  let rulerVer = 0;
  let rulerActiveInfo = null;
  const labelLayer = createLabelLayer(labelRoot);
  labelLayer.addSet(createCardinals());
  const conSource = objects?.get('constellation') ?? null;
  const dsoSource = objects?.get('dso') ?? null;
  const exoticSource = objects?.get('exotic') ?? null;
  const satelliteSource = objects?.get('satellite') ?? null;
  const smallBodySource = objects?.get('smallbody') ?? null;
  const showerSource = objects?.get('shower') ?? null;
  let satLabelVer = 0;
  const conLabels = buildConstellationLabels(catalog, figureData, conSource);

  // J2000 data (including all Solar System bodies) rides eqjGroup; of-date data rides eqdGroup.
  const eqjGroup = new THREE.Object3D();
  const eqdGroup = new THREE.Object3D();
  eqjGroup.matrixAutoUpdate = false;
  eqdGroup.matrixAutoUpdate = false;
  eqjGroup.add(milkyWay.object, ...stars.objects, figures.object, exotics.object, sun.object, moon.object, planets.points, ...satellites.objects, ruler.object, marker.object);
  scene.add(dome.object, eqjGroup, eqdGroup, grid.object, meteors.object, horizon.object);

  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let labelVersion = -1;
  let pointerType = 'mouse';
  let highlightedCon = null;
  let nightFade = 1;
  let timeRate = 1;
  let labelDirty = true;
  let lastLabelUpdateMs = -Infinity;
  let labelFadeMs = 0;
  let lastFrameMs = null;

  const controller = createCameraController({
    canvas,
    camera,
    motion,
    onTap(x, y, type, shiftKey) {
      pointerType = type;
      onTap?.(x, y, Boolean(shiftKey));
    },
  });
  let inspector3d = null;
  let inspectorLoadPromise = null;
  let pendingInspectParams = null;
  let inspectFocusCb = null;
  let inspectLabelsCb = null;
  let inspectDrillCb = null;

  function preloadInspect3d() {
    if (inspector3d) return Promise.resolve(inspector3d);
    inspectorLoadPromise ??= import('./inspector-3d.js')
      .then(({ createInspector3d }) => {
        inspector3d = createInspector3d({ motion, moonTexture: moon.texture, catalog });
        inspector3d.resize(width, height, pixelRatio);
        if (inspectFocusCb) inspector3d.setFocusCallback(inspectFocusCb);
        if (inspectLabelsCb) inspector3d.setLabelsCallback(inspectLabelsCb);
        if (inspectDrillCb) inspector3d.setDrillCallback(inspectDrillCb);
        if (pendingInspectParams) {
          const p = pendingInspectParams;
          pendingInspectParams = null;
          if (inspector3d.open(p)) {
            controller.setEnabled(false);
            inspector3d.resize(width, height, pixelRatio);
            inspector3d.attachEvents(canvas);
          }
        }
        return inspector3d;
      })
      .catch((err) => {
        inspectorLoadPromise = null;
        throw err;
      });
    return inspectorLoadPromise;
  }

  const scratch = new THREE.Vector3();
  const eqjToClip = new THREE.Matrix4();
  const eqjToWorldView = new THREE.Matrix4();
  const eqjToWorld = new Float64Array(9);
  const world = [0, 0, 0];
  const labelWorld = new Float64Array(3);
  const labelAzAlt = new Float64Array(2);
  const figRawScratch = [];

  function projectWorld(v, out) {
    scratch.set(v[0], v[1], v[2]).applyMatrix4(camera.matrixWorldInverse);
    const inFront = scratch.z < 0;
    scratch.applyMatrix4(camera.projectionMatrix);
    out.x = (scratch.x + 1) * 0.5 * width;
    out.y = (1 - scratch.y) * 0.5 * height;
    out.onScreen = inFront && Math.abs(scratch.x) <= 1 && Math.abs(scratch.y) <= 1;
    return out;
  }

  function projectEqj(v, out) {
    scratch.set(v[0], v[1], v[2]).applyMatrix4(eqjToWorldView);
    const inFront = scratch.z < 0;
    scratch.applyMatrix4(camera.projectionMatrix);
    out.x = (scratch.x + 1) * 0.5 * width;
    out.y = (1 - scratch.y) * 0.5 * height;
    out.onScreen = inFront && Math.abs(scratch.x) <= 1 && Math.abs(scratch.y) <= 1;
    return out;
  }

  const labelProjector = { world: projectWorld, eqj: projectEqj, eqjToWorld };
  const labelView = { width: 1, height: 1, pixelRatio: 1, fov: 70, profile: null, reducedMotion: false };

  // Wrapped star pick sets (reused without allocation per tap).
  const starPickSets = catalog.tiers.map((t) => ({
    kind: 'star', offset: t.offset, count: t.count, pos: t.pos, mag: t.mag,
    radius: null, priority: 0, extinction: true,
  }));
  const bodyPickClone = {
    kind: 'body', ids: null, offset: 0, count: 0,
    pos: new Float32Array(0), mag: new Float32Array(0), radius: new Float32Array(0),
    priority: -6, extinction: true,
  };
  // Wrap deep-sky pick set to stamp kind: 'dso' without modifying deep-sky-source.js or allocating per tap.
  const dsoPickWrap = {
    kind: 'dso', ids: null, offset: 0, count: 0,
    pos: null, mag: null, radius: null,
    priority: 6, extinction: true,
  };
  const smallBodyPickWrap = {
    kind: 'smallbody', ids: null, offset: 0, count: 0,
    pos: null, mag: null, radius: null,
    priority: -5, extinction: true,
  };
  const exoticPickWrap = {
    kind: 'exotic', ids: null, offset: 0, count: 0,
    pos: null, mag: null, radius: null,
    priority: 4, extinction: false,
  };
  const satellitePickWrap = {
    kind: 'satellite', ids: null, offset: 0, count: 0,
    pos: null, mag: null, radius: null,
    priority: -4, extinction: true,
  };
  const activePickSets = [];
  // Double-buffered env objects: flipping reference only on meaningful light/observer changes
  // triggers deep-sky-source's reference-keyed cache with zero heap allocations.
  const dsoEnvMoons = [
    { altDeg: -90, phaseAngleDeg: 180 },
    { altDeg: -90, phaseAngleDeg: 180 },
  ];
  const dsoEnvs = [
    { sky: { eqjToWorld, sunAltDeg: -90 }, bortle: 3, moon: null },
    { sky: { eqjToWorld, sunAltDeg: -90 }, bortle: 3, moon: null },
  ];
  let dsoEnvIdx = 0;
  let dsoEnvKeyBortle = -1;
  let dsoEnvKeySun = NaN;
  let dsoEnvKeyMoonLit = false;
  let dsoEnvKeyMoonAlt = NaN;
  let dsoEnvKeyMoonPhase = NaN;
  let dsoEnvKeyMoonFactor = 1;
  let dsoSkyNl = skyNanolamberts(nightLuminance(90, DEFAULT_SETTINGS.bortle), 0);
  let dsoTwilight = 1;
  let dsoNelm = nakedEyeLimit(DEFAULT_SETTINGS.bortle);
  let dsoMoonDrop = 0;
  let dsoSunAlt = -90;
  let dsoMoonDir = [1, 0, 0];
  let dsoMoonChord = -1;
  const dsoPosTmp = [0, 0, 0];
  const dsoWorldTmp = [0, 0, 0];
  const dsoAzAltTmp = [0, 0];
  const dsoProjTmp = { x: 0, y: 0, onScreen: false };
  const dsoMeasureTmp = { majorPx: 0, minorPx: 0, paScreenDeg: null, meanLuminance: 0, pointWeight: 0 };
  const dsoVisEnvTmp = { altDeg: 0, extinction: 0, skyNl: dsoSkyNl, nelm: dsoNelm, moonDrop: 0, sunAltDeg: -90 };

  let settings = DEFAULT_SETTINGS;
  let passes = 0;
  let showAnnotations = true;
  let dirty = true; // star limits and disc sizes need recomputing
  let sunAlt = -90;
  let eqSunAlt = -90;
  let moonAltDeg = -90;
  let moonActive = false;
  let mwMoonFactor = 1;
  let limit = 6.5;

  const sunWorld = [0, -1, 0];
  const moonWorld = [0, -1, 0];
  const transmitted = [1, 1, 1];
  const horizonLightOpts = { sunDir: sunWorld, sunColor: transmitted, moonDir: moonWorld };
  const discColor = [0, 0, 0];
  const glareColor = [0, 0, 0];
  const halo = { hue: [0, 0, 0], glow: 0, dim: 0 };
  const limitInput = { fovLimit: 6.5, bortle: 3, sunAltDeg: -90, cap: null, atmosphere: true, moonDrop: 0 };
  const lightInfo = {
    moonZenith: 0, moonDrop: 0, obscuration: 0, equivalentSunAlt: -90,
    skyNl: dsoSkyNl, moonNl: 0, nelm: dsoNelm, moonAltDeg: -90, moonPhaseAngleDeg: 180, moonLit: false,
  };
  const shadowTmp = { axisDistKm: 0, umbraKm: 0, penumbraKm: 0 };
  const noMoonDir = [1, 0, 0];
  const discInfoTmp = { radiusPx: 0, pointWeight: 0, pos: null, angRadius: 0 };

  function resize() {
    width = window.innerWidth || 1;
    height = window.innerHeight || 1;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    pixelRatio = ratio;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height);
    post.resize(renderer.domElement.width, renderer.domElement.height, ratio);
    stars.setPixelRatio(ratio);
    planets.setPixelRatio(ratio);
    deepSky?.setPixelRatio(ratio);
    exotics.setPixelRatio(ratio);
    satellites.setPixelRatio(ratio);
    smallBodyView?.setPixelRatio(ratio);
    meteors.setPixelRatio(ratio);
    marker.setPixelRatio(ratio);
    ruler.setPixelRatio(ratio);
    figures.setView(width, height, ratio);
    boundaries?.setView(width, height, ratio);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    inspector3d?.resize(width, height, ratio);
    labelVersion = -1;
    labelDirty = true;
    dirty = true;
  }
  resize();

  if (conSource && conLabels.length > 0) {
    labelLayer.addSet({
      kind: 'constellation',
      frame: 'eqj',
      anchors: ANCHORS.CENTRE,
      className: 'sky-label label-constellation',
      count: conLabels.length,
      text: (i) => conLabels[i].text,
      priority: (i) => (conLabels[i].con === highlightedCon ? 60 : 40 - conLabels[i].sizeRank),
      position(i, out) {
        const entry = conLabels[i];
        const pos = conSource.labelPoint(entry.con, entry.part, out);
        if (!pos) return null;
        // labels.js skips the horizon check when landscape is off (profile is null).
        if (!labelView.profile) {
          applyMat3(eqjToWorld, pos, labelWorld);
          worldToAzAlt(labelWorld, labelAzAlt);
          if (labelAzAlt[1] < HORIZON_LABEL_MARGIN_DEG) return null;
        }
        return pos;
      },
      weight(i, view) {
        if (!showAnnotations || nightFade <= 0 || Math.abs(timeRate) > LABEL_RATE_LIMIT) return 0;
        if (conLabels[i].con === highlightedCon) {
          return settings.lines ? nightFade : 0;
        }
        if (!settings.constellationNames) return 0;
        return 0.7 * constellationFovFade(view.fov) * nightFade;
      },
    });
  }

  // material.visible carries the user's choice; object.visible stays with the twilight fade.
  // Object names label set: selected object (priority 90) + visible bodies (priority 70).
  const bodyList = ephemeris?.bodies ?? [];
  let objSelTitle = '';
  let objSelVer = 0;
  if (objects) {
    labelLayer.addSet({
      kind: 'ruler',
      frame: 'eqj',
      anchors: ANCHORS.CENTRE,
      className: 'sky-label label-ruler',
      count: 1,
      text: () => rulerText,
      version: () => rulerVer,
      priority: 95,
      position: (i, out) => ruler.midpoint(out),
      weight: () => (showAnnotations && rulerActiveInfo ? 1 : 0),
    });
    labelLayer.addSet({
      kind: 'selected',
      frame: 'eqj',
      anchors: ANCHORS.BESIDE,
      className: 'sky-label label-object',
      count: 1,
      text: () => objSelTitle,
      version: () => objSelVer,
      priority: 90,
      position(i, out) {
        if (!selectedSelection || selectedSelection.kind === 'constellation') return null;
        return markerPositionOf(selectedSelection, out);
      },
      weight() {
        return showAnnotations && selectedSelection && selectedSelection.kind !== 'constellation' && objSelTitle ? 1 : 0;
      },
    });
  }
  if (bodyList.length > 0) {
    labelLayer.addSet({
      kind: 'body',
      frame: 'eqj',
      anchors: ANCHORS.BESIDE,
      className: 'sky-label label-object',
      count: bodyList.length,
      text: (i) => bodyList[i].name,
      priority: 70,
      position(i, out) {
        const b = bodyList[i];
        if (b.distAu <= 0 || b.hidden || b.eclipsed) return null;
        if (enlargeActive && planets.drawnPosition(b.id, out)) return out;
        out[0] = b.pos[0];
        out[1] = b.pos[1];
        out[2] = b.pos[2];
        return out;
      },
      weight(i, view) {
        if (!showAnnotations || !settings.objectNames) return 0;
        const b = bodyList[i];
        if (b.distAu <= 0 || b.hidden || b.eclipsed) return 0;
        if (selectedSelection?.kind === 'body' && selectedSelection.id === b.id) return 0;
        if (b.parent === 'jupiter' && view.fov >= 1) return 0;
        if (b.id !== 'sun' && b.id !== 'moon' && b.mag > limit) return 0;
        return 1;
      },
    });
  }
  const exoticList = exoticSource?.all?.() ?? [];
  if (exoticList.length > 0) {
    labelLayer.addSet({
      kind: 'exotic',
      frame: 'eqj',
      anchors: ANCHORS.BESIDE,
      className: 'sky-label label-object',
      count: exoticList.length,
      text: (i) => exoticList[i].name,
      priority: 64,
      position(i, out) {
        const v = exoticList[i].vec;
        out[0] = v[0];
        out[1] = v[1];
        out[2] = v[2];
        return out;
      },
      weight(i) {
        if (!showAnnotations || !settings.compactObjects) return 0;
        if (selectedSelection?.kind === 'exotic' && selectedSelection.id === exoticList[i].id) return 0;
        return 0.92;
      },
    });
  }

  if (satelliteSource) {
    labelLayer.addSet({
      kind: 'satellite',
      frame: 'eqj',
      anchors: ANCHORS.BESIDE,
      className: 'sky-label label-object',
      get count() { return satelliteSource.satellites.length; },
      text(i) {
        const sat = satelliteSource.satellites[i];
        return sat ? sat.name : '';
      },
      version: () => satLabelVer,
      priority: 78,
      position(i, out) {
        const sat = satelliteSource.satellites[i];
        if (!sat) return null;
        const st = satelliteSource.stateOf(sat.id);
        if (!st || st.altDeg <= 0) return null;
        out[0] = st.posEqj[0];
        out[1] = st.posEqj[1];
        out[2] = st.posEqj[2];
        return out;
      },
      weight(i) {
        if (!showAnnotations || settings.satellites === false || !settings.objectNames) return 0;
        const sat = satelliteSource.satellites[i];
        if (!sat) return 0;
        if (selectedSelection?.kind === 'satellite' && selectedSelection.id === sat.id) return 0;
        const st = satelliteSource.stateOf(sat.id);
        if (!st || st.altDeg <= 0) return 0;
        return 1;
      },
    });
  }

  function updateVisibility() {
    const guides = settings.lines && showAnnotations;
    figures.object.material.visible = guides;
    grid.setLines(settings);
    grid.setVisible(showAnnotations);
    if (boundaries) boundaries.object.material.visible = settings.boundaries && showAnnotations;
    marker.object.material.visible = showAnnotations;
    ruler.setVisible(showAnnotations);
    labelRoot.style.visibility = showAnnotations ? '' : 'hidden';
    stars.setVisible(settings.stars);
    milkyWay.setVisible(settings.milkyWay);
    deepSky?.setSettings({
      glow: settings.deepSky,
      outlines: settings.deepSkyOutlines && showAnnotations,
    });
    exotics.setVisible(settings.compactObjects && showAnnotations);
    satellites.setVisible(settings.satellites !== false && showAnnotations);
    labelDirty = true;
  }
  satellites.setVisible(settings.satellites !== false && showAnnotations);

  function syncBodyVisuals() {
    if (!ephemeris) return;
    const sunBody = ephemeris.byId('sun');
    const moonBody = ephemeris.byId('moon');
    const air = settings.atmosphere;

    if (moonBody && moonBody.distAu > 0) {
      applyMat3(eqjToWorld, moonBody.pos, moonWorld);
      moonAltDeg = Math.asin(Math.max(-1, Math.min(1, moonWorld[1]))) * RAD_TO_DEG;
    } else {
      moonWorld[0] = 0; moonWorld[1] = -1; moonWorld[2] = 0;
      moonAltDeg = -90;
    }

    const sepRad = sunBody && moonBody && sunBody.distAu > 0 && moonBody.distAu > 0
      ? angleBetween(sunBody.pos, moonBody.pos)
      : Math.PI;
    enlargeActive = Boolean(settings.enlargeBodies && sepRad * RAD_TO_DEG >= ENLARGE_SEP_DEG);

    if (moonBody && moonBody.distAu > 0) {
      moon.setState(moonBody, ephemeris.sunGeoKm, ephemeris.moonGeoKm, enlargeActive, air, sunAlt, lightInfo.obscuration);
      const chord = 2 * Math.sin(moon.drawnAngRadius * 0.5);
      dsoMoonDir = moonBody.pos;
      dsoMoonChord = chord;
      stars.setMoon(moonBody.pos, chord);
      milkyWay.setMoon(moonBody.pos, chord);
      planets.setMoon(moonBody.pos, chord);
      deepSky?.setMoon(moonBody.pos, chord);
      smallBodyView?.setMoon(moonBody.pos, chord);
    } else {
      moon.setState(null, ephemeris.sunGeoKm, ephemeris.moonGeoKm, false, air, sunAlt, lightInfo.obscuration);
      dsoMoonDir = noMoonDir;
      dsoMoonChord = -1;
      stars.setMoon(noMoonDir, -1);
      milkyWay.setMoon(noMoonDir, -1);
      planets.setMoon(noMoonDir, -1);
      deepSky?.setMoon(noMoonDir, -1);
      smallBodyView?.setMoon(noMoonDir, -1);
    }

    planets.update(
      ephemeris,
      moonBody,
      moon.drawnAngRadius,
      enlargeActive,
      camera.fov,
      height,
      limit,
      limitInput.fovLimit,
      air,
    );
    marker.moved();

    if (sunBody && sunBody.distAu > 0) {
      const merc = ephemeris.byId('mercury');
      const ven = ephemeris.byId('venus');
      // Transit silhouettes always use true un-enlarged angular radii.
      sun.setState(
        sunBody,
        moonBody, moon.drawnAngRadius,
        merc, merc ? merc.angRadius : 0,
        ven, ven ? ven.angRadius : 0,
        lightInfo.obscuration,
      );
    }
  }

  // Everything that follows from the Sun/Moon altitudes, eclipses, and settings.
  function updateLight() {
    const air = settings.atmosphere;
    const sunBody = ephemeris?.byId('sun');
    const moonBody = ephemeris?.byId('moon');

    if (moonBody && moonBody.distAu > 0) {
      applyMat3(eqjToWorld, moonBody.pos, moonWorld);
      moonAltDeg = Math.asin(Math.max(-1, Math.min(1, moonWorld[1]))) * RAD_TO_DEG;
    } else {
      moonWorld[0] = 0; moonWorld[1] = -1; moonWorld[2] = 0;
      moonAltDeg = -90;
    }

    // Solar eclipse geometry (always uses true un-enlarged angular radii).
    let obscured = 0;
    if (sunBody && moonBody && sunBody.distAu > 0 && moonBody.distAu > 0) {
      const sepRad = angleBetween(sunBody.pos, moonBody.pos);
      obscured = obscuration(sepRad, sunBody.angRadius, moonBody.angRadius);
      enlargeActive = Boolean(settings.enlargeBodies && sepRad * RAD_TO_DEG >= ENLARGE_SEP_DEG);
    } else {
      enlargeActive = Boolean(settings.enlargeBodies);
    }
    eqSunAlt = equivalentSunAlt(sunAlt, obscured);

    // Lunar eclipse & moonlight (Krisciunas and Schaefer 1991).
    let lunarFactor = 1;
    if (ephemeris && moonBody && moonBody.distAu > 0) {
      lunarFactor = eclipseFactor(earthShadow(ephemeris.sunGeoKm, ephemeris.moonGeoKm, shadowTmp), moonBody.radiusKm);
    }
    // Gate moonlight on sunAlt <= -4 and Moon above horizon so bright moons don't hide Venus/stars in twilight or day.
    const moonLit = Boolean(air && sunAlt <= -4 && moonAltDeg > 0 && moonBody && moonBody.distAu > 0);
    const moonNl = moonLit
      ? moonSkyBrightness(moonAltDeg, moonBody.phaseAngleDeg, lunarFactor)
      : 0;
    const nightZenith = nightLuminance(90, settings.bortle);
    const moonZenith = moonLit ? moonZenithLuminance(nightZenith, moonNl) : 0;
    const drop = moonLit ? moonLoss(nakedEyeLimit(settings.bortle), nightZenith, moonNl) : 0;
    mwMoonFactor = moonLit ? milkyWayFactor(nightZenith, moonNl) : 1;

    // Match milkyWayStrength's twilight fade and surface-brightness.js skyNl convention.
    const dsoNightZenith = air ? nightZenith : nightLuminance(90, 1);
    dsoSkyNl = skyNanolamberts(dsoNightZenith, moonNl);
    dsoTwilight = air ? 1 - smoothstep01(-18, -10, eqSunAlt) : 1;
    dsoNelm = nakedEyeLimit(air ? settings.bortle : 1);
    dsoMoonDrop = air ? drop : 0;
    dsoSunAlt = air ? eqSunAlt : -90;
    const moonPhase = moonBody && moonBody.distAu > 0 ? moonBody.phaseAngleDeg : 180;

    lightInfo.moonZenith = moonZenith;
    lightInfo.moonDrop = drop;
    lightInfo.obscuration = obscured;
    lightInfo.equivalentSunAlt = eqSunAlt;
    lightInfo.skyNl = dsoSkyNl;
    lightInfo.moonNl = moonNl;
    lightInfo.nelm = dsoNelm;
    lightInfo.moonAltDeg = moonAltDeg;
    lightInfo.moonPhaseAngleDeg = moonPhase;
    lightInfo.moonLit = moonLit;

    const dsoBortle = air ? settings.bortle : 1;
    if (
      dsoBortle !== dsoEnvKeyBortle
      || Math.abs(dsoSunAlt - dsoEnvKeySun) > 0.1
      || moonLit !== dsoEnvKeyMoonLit
      || (moonLit && (Math.abs(moonAltDeg - dsoEnvKeyMoonAlt) > 0.2 || Math.abs(moonPhase - dsoEnvKeyMoonPhase) > 0.5))
      || (moonLit && Math.abs(Math.log(lunarFactor / dsoEnvKeyMoonFactor)) > 0.1)
    ) {
      dsoEnvKeyBortle = dsoBortle;
      dsoEnvKeySun = dsoSunAlt;
      dsoEnvKeyMoonLit = moonLit;
      dsoEnvKeyMoonAlt = moonAltDeg;
      dsoEnvKeyMoonPhase = moonPhase;
      dsoEnvKeyMoonFactor = lunarFactor;
      dsoEnvIdx ^= 1;
      const nextEnv = dsoEnvs[dsoEnvIdx];
      nextEnv.sky.sunAltDeg = dsoSunAlt;
      nextEnv.bortle = dsoBortle;
      if (moonLit) {
        const mObj = dsoEnvMoons[dsoEnvIdx];
        mObj.altDeg = moonAltDeg;
        mObj.phaseAngleDeg = moonPhase;
        mObj.eclipseFactor = lunarFactor;
        nextEnv.moon = mObj;
      } else {
        nextEnv.moon = null;
      }
    }

    deepSky?.setSky({
      skyNl: dsoSkyNl,
      twilight: dsoTwilight,
      air,
      limit,
      nelm: dsoNelm,
      moonDrop: dsoMoonDrop,
      sunAltDeg: dsoSunAlt,
    });
    smallBodyView?.setSky({ skyNl: dsoSkyNl, twilight: dsoTwilight, air });

    // Solar-eclipse scaling on dome A (gain) and M (fill): S(hEq) / S(h).
    const sTrue = twilightZenith(sunAlt);
    const sEq = twilightZenith(eqSunAlt);
    const sRatio = sTrue > 0 ? sEq / sTrue : 1;
    dome.setSun(sunWorld, curve.gain(sunAlt) * sRatio, curve.fill(sunAlt) * sRatio);
    dome.setMieScale(solarFilterMie(camera.fov) * (1 - obscured));

    // Skip Moon dome/horizon contribution when the Sun is above -4 deg or Moon is below horizon.
    moonActive = Boolean(air && sunAlt <= -4 && moonAltDeg > 0 && moonZenith > 0);
    if (moonActive) {
      const sMoon = twilightZenith(moonAltDeg);
      const mScale = sMoon > 0 ? moonZenith / sMoon : 0;
      dome.setMoon(moonWorld, curve.gain(moonAltDeg) * mScale, curve.fill(moonAltDeg) * mScale);
    } else {
      dome.setMoon(moonWorld, 0, 0);
    }

    dome.setNight(settings.bortle, air, eqSunAlt);
    milkyWay.setStrength(milkyWayStrength(milkyWayGain(settings.bortle), eqSunAlt, air, mwMoonFactor), air);

    if (air) sunTransmittance(sunAlt, transmitted);
    else transmitted[0] = transmitted[1] = transmitted[2] = 1;
    // Without air the Sun is a plain white disc wherever it stands.
    sunLight(transmitted, air ? sunAlt : 90, discColor, glareColor, halo);
    // Fade glare & low-Sun halo smoothly to zero as the Moon covers the Sun.
    const glareVis = 1 - obscured;
    glareColor[0] *= glareVis;
    glareColor[1] *= glareVis;
    glareColor[2] *= glareVis;
    halo.glow *= glareVis;
    sun.setColor(discColor, air);
    dome.setSunLight(discColor, glareColor, halo);
    horizon.setLight(eqSunAlt, settings.bortle, air, moonActive ? moonZenith : 0, horizonLightOpts);

    const fade = air ? THREE.MathUtils.clamp(1 + twilightLimitOffset(eqSunAlt) / 5, 0, 1) : 1;
    if (fade !== nightFade) {
      nightFade = fade;
      labelDirty = true;
    }
    figures.setNightFade(fade);
    boundaries?.setNightFade(fade);
    grid.setDaylight(air ? smoothstep01(-12, 0, eqSunAlt) : 0);
    dirty = true;
  }

  function updateLabels(nowMs, dtMs, viewChanged) {
    const still = Boolean(motion?.reduced || motion?.frozen);
    const timeDue = timeRate !== 0 && nowMs - lastLabelUpdateMs >= LABEL_INTERVAL_MS;
    const fading = !still && labelFadeMs > 0;
    if (!viewChanged && !labelDirty && !timeDue && !fading) return;

    const triggered = viewChanged || labelDirty || timeDue;
    if (triggered && !still) labelFadeMs = LABEL_FADE_MS;
    else if (fading) labelFadeMs = Math.max(0, labelFadeMs - dtMs);

    labelDirty = false;
    lastLabelUpdateMs = nowMs;

    camera.updateMatrixWorld();
    eqjToWorldView.multiplyMatrices(camera.matrixWorldInverse, eqjGroup.matrix);
    labelView.width = width;
    labelView.height = height;
    labelView.pixelRatio = pixelRatio;
    labelView.fov = camera.fov;
    labelView.profile = horizon.profile;
    labelView.reducedMotion = still;
    // Continue on next frame if MAX_NEW_PER_FRAME deferred any visible labels (even when paused/frozen).
    if (labelLayer.update(labelProjector, labelView, dtMs)) {
      labelDirty = true;
    }
  }

  // Labels and disc sizes follow the view; star limits also follow the light, which changes
  // every frame while time runs, so labels are kept out of that path.
  function refresh(nowMs, dtMs) {
    const viewChanged = labelVersion !== controller.version;
    if (viewChanged || dirty) {
      dirty = false;
      labelVersion = controller.version;
      sun.setView(camera.fov);
      moon.setView(camera.fov);
      dome.setMieScale(solarFilterMie(camera.fov) * (1 - lightInfo.obscuration));
      milkyWay.setFov(camera.fov);
      limitInput.fovLimit = magLimit(camera.fov);
      limitInput.bortle = settings.bortle;
      limitInput.sunAltDeg = eqSunAlt;
      limitInput.cap = settings.magnitudeLimit;
      limitInput.atmosphere = settings.atmosphere;
      limitInput.moonDrop = settings.atmosphere ? lightInfo.moonDrop : 0;
      limit = drawnMagLimit(limitInput);
      stars.setLimits(limit, limitInput.fovLimit);
      deepSky?.setView(camera.fov, height, limitInput.fovLimit, limit);
      smallBodyView?.setLimits(limit, limitInput.fovLimit);
      camera.updateMatrixWorld();
      camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
      camRightArr[0] = camRight.x; camRightArr[1] = camRight.y; camRightArr[2] = camRight.z;
      camUpArr[0] = camUp.x; camUpArr[1] = camUp.y; camUpArr[2] = camUp.z;
      // Camera looks along -Z in Three.js, so forward = -camFwd.
      camFwdArr[0] = -camFwd.x; camFwdArr[1] = -camFwd.y; camFwdArr[2] = -camFwd.z;
      const tanY = Math.tan((camera.fov * 0.5) * (Math.PI / 180));
      const tanX = tanY * (width / Math.max(1, height));
      grid.setView(camRightArr, camUpArr, camFwdArr, tanX, tanY, width * pixelRatio, height * pixelRatio, camera.fov, pixelRatio);
      syncBodyVisuals();
    }
    updateLabels(nowMs, dtMs, viewChanged);
  }

  function draw(target) {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    passes++;
  }

  let frames = 0;
  let milkyAt = null;

  // Shaders link in the background, where the browser can, so a first visit never freezes.
  let linked = false;
  let linking = false;
  function withTarget(compile) {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(post.target); // the program depends on what it draws into
    const ready = compile();
    renderer.setRenderTarget(previous);
    return ready;
  }
  function linkScene() {
    if (linking) return;
    linking = true;
    const done = () => { linked = true; };
    setTimeout(done, COMPILE_TIMEOUT_MS);
    withTarget(() => renderer.compileAsync(scene, camera)).then(done, done);
  }
  // Adds objects that arrive later, once their shaders are ready.
  function addLinked(objects, onAdded) {
    const add = () => {
      eqjGroup.add(...objects);
      onAdded?.();
    };
    if (motion?.frozen) {
      add();
      return;
    }
    const group = new THREE.Group();
    group.children = objects; // compile() only traverses, so the objects keep their parent
    withTarget(() => renderer.compileAsync(group, camera, scene)).then(add, add);
  }

  // The planets' shader takes seconds on a first visit: the sky does not wait for it.
  let discsAsked = false;
  function askDiscs() {
    if (discsAsked) return;
    discsAsked = true;
    // Asks for a frame: with the clock paused, none would come by itself.
    addLinked([planets.discs], () => {
      planets.showDiscs();
      dirty = true;
    });
  }

  function render(timestampMs) {
    askDiscs();
    if (!linked && !motion?.frozen) {
      linkScene();
      return;
    }
    const nowMs = timestampMs ?? lastFrameMs ?? 0;
    const dtMs = lastFrameMs === null ? 0 : Math.min(200, Math.max(0, nowMs - lastFrameMs));
    lastFrameMs = nowMs;
    if (inspector3d?.isOpen) {
      renderer.info.reset();
      passes = 0;
      inspector3d.render(dtMs, renderer, post.target);
      passes = 1 + post.present();
      return;
    }
    if (timestampMs !== undefined) {
      controller.update(timestampMs);
      stars.setTime((timestampMs / 1000) % 1000);
    }
    renderer.info.reset();
    passes = 0;
    refresh(nowMs, dtMs);
    const still = motion?.reduced || motion?.frozen;
    stars.setAir(settings.atmosphere, settings.atmosphere && settings.twinkle && !still);
    const meteorsAllowed = Boolean(
      settings.meteors && !still && timeRate !== 0 && Math.abs(timeRate) <= 1 && eqSunAlt < -6 && meteorRates.length > 0,
    );
    if (meteorsAllowed && dtMs > 0) {
      meteorCount = meteorField.step(dtMs, meteorRates, meteorStreaks);
      meteorViewTmp.width = width;
      meteorViewTmp.height = height;
      meteorViewTmp.pixelRatio = pixelRatio;
      meteorViewTmp.fovLimit = limitInput.fovLimit;
      meteors.update(meteorStreaks, meteorCount, meteorViewTmp);
    } else if (meteorCount > 0 || meteors.object.visible) {
      meteorCount = 0;
      meteors.update(meteorStreaks, 0, meteorViewTmp);
    }
    if (settings.atmosphere && skyView.update(sunAlt)) passes++;
    if (moonActive && moonSkyView.update(moonAltDeg)) passes++;
    // Tests need the finished picture at once. Otherwise the first frame goes out without the
    // Milky Way, which follows when its shader is ready.
    const immediate = Boolean(motion?.frozen);
    if (immediate || frames > 0) {
      const now = timestampMs ?? milkyAt;
      const dt = milkyAt === null || now === null ? 0 : Math.min(0.05, Math.max(0, (now - milkyAt) / 1000));
      milkyAt = now;
      if (milkyWay.update(motion?.reduced ? 1 : dt, immediate)) passes++; // reduced: no fade
    }
    frames++;
    draw(post.target);
    passes += post.present();
  }

  return {
    camera: controller,
    resize,
    render,

    applySky(sky) {
      setRotation(eqjGroup, sky.eqjToWorld);
      setRotation(eqdGroup, sky.eqdToWorld);
      eqjToWorld.set(sky.eqjToWorld);
      eqdToWorld.set(sky.eqdToWorld);
      const lmtYear = lmtFields(sky.utcMs, sky.lonDeg).year;
      const lonOff = Math.round(sky.lonDeg * 4);
      if (lmtYear !== lastMonthYear || lonOff !== lastMonthLonOff) {
        lastMonthYear = lmtYear;
        lastMonthLonOff = lonOff;
        monthLongitudes(lmtYear, sky.lonDeg, monthLonTmp);
      }
      eclipticPole(sky.utcMs, eclPoleTmp);
      grid.setSky(eqdToWorld, eqjToWorld, eclPoleTmp, monthLonTmp);
      sunWorld[0] = sky.sunWorld[0];
      sunWorld[1] = sky.sunWorld[1];
      sunWorld[2] = sky.sunWorld[2];
      sunAlt = sky.sunAltDeg;
      lastSky = sky;
      refreshMeteorRates();
      labelDirty = true;
      updateLight();
    },

    bodiesMoved() {
      marker.moved();
      updateLight();
    },

    satellitesMoved(utcMs, latDeg, lonDeg) {
      if (!satelliteSource) return;
      const selId = selectedSelection?.kind === 'satellite' ? selectedSelection.id : null;
      satellites.update(satelliteSource, utcMs, latDeg, lonDeg, eqjToWorld, selId);
      satLabelVer++;
      marker.moved();
      labelDirty = true;
    },

    smallBodiesMoved() {
      if (!smallBodyView) return;
      smallBodyView.update();
      deepSky?.setComas(smallBodyView.comas, smallBodyView.comaCount);
      marker.moved();
    },

    addSmallBodies(smallBodies) {
      if (smallBodyView || !smallBodies) return;
      smallBodyData = smallBodies;
      smallBodyView = createSmallBodiesRenderer(smallBodies, { maxPointSize });
      addLinked(smallBodyView.objects);
      smallBodyView.setPixelRatio(pixelRatio);
      smallBodyView.setLimits(limit, limitInput.fovLimit);
      smallBodyView.setSky({ skyNl: dsoSkyNl, twilight: dsoTwilight, air: settings.atmosphere });
      smallBodyView.setMoon(dsoMoonDir, dsoMoonChord);
      smallBodyView.update();
      deepSky?.setComas(smallBodyView.comas, smallBodyView.comaCount);
    },

    replaceSmallBodies(smallBodies) {
      if (!smallBodies) return;
      if (smallBodyView) {
        for (const obj of smallBodyView.objects) {
          eqjGroup.remove(obj);
          obj.geometry?.dispose?.();
          obj.material?.dispose?.();
        }
        smallBodyView.dispose?.();
        smallBodyView = null;
      }
      smallBodyData = smallBodies;
      smallBodyView = createSmallBodiesRenderer(smallBodies, { maxPointSize });
      addLinked(smallBodyView.objects);
      smallBodyView.setPixelRatio(pixelRatio);
      smallBodyView.setLimits(limit, limitInput.fovLimit);
      smallBodyView.setSky({ skyNl: dsoSkyNl, twilight: dsoTwilight, air: settings.atmosphere });
      smallBodyView.setMoon(dsoMoonDir, dsoMoonChord);
      smallBodyView.update();
      deepSky?.setComas(smallBodyView.comas, smallBodyView.comaCount);
      marker.moved();
      labelDirty = true;
    },

    // Kept for backwards compatibility with older callers.
    setMoonlight(gain) {
      mwMoonFactor = gain;
      updateLight();
    },

    starsMoved() {
      stars.moved();
      figures.moved();
      marker.moved();
      labelDirty = true;
    },

    addBoundaries(edges) {
      if (boundaries) return;
      boundaries = createBoundaries(edges, b1875ToJ2000());
      boundaries.setView(width, height, pixelRatio);
      boundaries.setNightFade(nightFade);
      boundaries.object.material.visible = settings.boundaries && showAnnotations;
      addLinked([boundaries.object]);
    },

    addDeepSky(objectsList) {
      if (deepSky || !Array.isArray(objectsList)) return;
      dsoObjById = new Map(objectsList.map((o) => [o.id, o]));
      deepSky = createDeepSky(objectsList, { maxPointSize });
      addLinked(deepSky.objects);
      deepSky.setPixelRatio(pixelRatio);
      deepSky.setSky({
        skyNl: dsoSkyNl,
        twilight: dsoTwilight,
        air: settings.atmosphere,
        limit,
        nelm: dsoNelm,
        moonDrop: dsoMoonDrop,
        sunAltDeg: dsoSunAlt,
      });
      deepSky.setView(camera.fov, height, limitInput.fovLimit, limit);
      deepSky.setSettings({
        glow: settings.deepSky,
        outlines: settings.deepSkyOutlines && showAnnotations,
      });
      deepSky.setMoon(dsoMoonDir, dsoMoonChord);
      deepSky.setSelected(selectedDsoId);
      if (smallBodyView) deepSky.setComas(smallBodyView.comas, smallBodyView.comaCount);
    },

    setTimeRate(rate) {
      const wasHidden = Math.abs(timeRate) > LABEL_RATE_LIMIT;
      const nowHidden = Math.abs(rate) > LABEL_RATE_LIMIT;
      if (wasHidden !== nowHidden || (timeRate === 0) !== (rate === 0)) {
        labelDirty = true;
      }
      timeRate = rate;
    },

    loadMoonMap: () => moon.loadMap(),

    addTier(tier) {
      eqjGroup.add(stars.addTier(tier));
      starPickSets.push({
        kind: 'star', offset: tier.offset, count: tier.count, pos: tier.pos, mag: tier.mag,
        radius: null, priority: 0, extinction: true,
      });
    },

    applySettings(next) {
      settings = next;
      horizon.setLandscape(next.landscape);
      post.setNightVision(next.nightVision);
      post.setBloom(next.bloom);
      refreshMeteorRates();
      updateVisibility();
      updateLight();
    },

    // Lines, equator, marker and cardinals: everything that is not sky or ground.
    setAnnotations(visible) {
      showAnnotations = visible;
      updateVisibility();
    },

    setSelection(selection) {
      const prevSatSel = selectedSelection?.kind === 'satellite' ? selectedSelection.id : null;
      selectedSelection = selection;
      const nextSatSel = selectedSelection?.kind === 'satellite' ? selectedSelection.id : null;
      const source = selection ? objects?.get(selection.kind) : null;
      const nextTitle = source?.title?.(selection.id)?.name ?? '';
      if (nextTitle !== objSelTitle) {
        objSelTitle = nextTitle;
        objSelVer++;
      }
      marker.set(source?.marker === false ? null : selection);
      const nextHighlight = source?.highlight === true ? selection.id : null;
      if (nextHighlight !== highlightedCon) {
        highlightedCon = nextHighlight;
        figures.highlight(highlightedCon);
      }
      if (satelliteSource && lastSky && prevSatSel !== nextSatSel) {
        satellites.update(satelliteSource, lastSky.utcMs, lastSky.latDeg, lastSky.lonDeg, eqjToWorld, nextSatSel);
      }
      labelDirty = true;
      selectedDsoId = selection?.kind === 'dso' ? selection.id : null;
      deepSky?.setSelected(selectedDsoId);
    },

    setRuler(aEqj, bEqj) {
      const info = ruler.setEndpoints(aEqj, bEqj);
      if (!info) {
        if (rulerActiveInfo) {
          rulerActiveInfo = null;
          rulerText = '';
          rulerVer++;
          labelDirty = true;
        }
        return null;
      }
      rulerActiveInfo = info;
      const sep = formatSeparation(info.sepDeg);
      const next = info.paDeg !== null ? `${sep} · PA ${Math.round(info.paDeg)}°` : sep;
      if (next !== rulerText) {
        rulerText = next;
        rulerVer++;
        labelDirty = true;
      }
      return info;
    },

    clearRuler() {
      ruler.clear();
      if (rulerActiveInfo) {
        rulerActiveInfo = null;
        rulerText = '';
        rulerVer++;
        labelDirty = true;
      }
    },

    rulerInfo: () => rulerActiveInfo,

    preloadInspect3d,
    openInspect3d(params) {
      if (!inspector3d) {
        pendingInspectParams = params;
        preloadInspect3d().catch((err) => console.warn(err));
        return true;
      }
      if (!inspector3d.open(params)) return false;
      controller.setEnabled(false);
      inspector3d.resize(width, height, pixelRatio);
      inspector3d.attachEvents(canvas);
      return true;
    },
    closeInspect3d() {
      pendingInspectParams = null;
      inspector3d?.close();
      controller.setEnabled(true);
      labelDirty = true;
    },
    switchInspect3dModel: (model) => inspector3d?.switchModel(model) ?? false,
    setInspect3dFocusCallback: (fn) => { inspectFocusCb = fn; inspector3d?.setFocusCallback(fn); },
    setInspect3dLabelsCallback: (fn) => { inspectLabelsCb = fn; inspector3d?.setLabelsCallback(fn); },
    setInspect3dDrillCallback: (fn) => { inspectDrillCb = fn; inspector3d?.setDrillCallback(fn); },
    clearInspect3dFocus: () => inspector3d?.clearFocus(),
    getInspect3dTargets: () => inspector3d?.getPickTargets() ?? [],
    focusInspect3dTarget: (idx) => inspector3d?.focusTargetByIndex(idx) ?? null,
    focusInspect3dTargetByName: (name) => inspector3d?.focusTargetByName(name) ?? null,
    setInspect3dMoonFilter: (mode, query) => inspector3d?.setMoonFilter(mode, query) ?? null,
    setInspect3dSmallBodyOrbits: (on) => inspector3d?.setSmallBodyOrbitsVisible?.(on),
    getInspect3dSmallBodyOrbitCount: () => inspector3d?.getSmallBodyOrbitCount?.() ?? 0,
    setCustomHorizon: (profile) => {
      horizon.setCustomProfile?.(profile);
      labelDirty = true;
    },
    capture(withLabels = true, { decorate } = {}) {
      render();
      const canvasEl = renderer.domElement;
      const scale = canvasEl.width / Math.max(1, width);
      const labels = withLabels && showAnnotations ? collectSkyLabels(labelRoot) : [];
      const shot = composite(canvasEl, labels, {
        width: canvasEl.width,
        height: canvasEl.height,
        scale,
        red: Boolean(settings.nightVision),
        decorate,
      });
      return toPng(shot);
    },
    resetInspect3d: () => inspector3d?.reset(),
    setInspect3dRotate: (on) => inspector3d?.setAutoRotate(on),
    isInspect3dOpen: () => Boolean(inspector3d?.isOpen),
    isInspect3dRotating: () => inspector3d?.isAutoRotating() ?? true,
    orbitInspect3d: (dYaw, dPitch) => inspector3d?.orbitBy(dYaw, dPitch),
    panInspect3d: (dx, dy) => inspector3d?.panBy(dx, dy),
    getInspect3dState: () => (inspector3d?.isOpen ? inspector3d.getCameraState() : null),

    labels() {
      return labelLayer.boxes();
    },

    figure(con) {
      camera.updateMatrixWorld();
      eqjToClip
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(eqjGroup.matrix);
      const raw = figures.segmentsOf(con, figRawScratch);
      const m = eqjToClip.elements;
      const out = [];
      for (let i = 0; i < raw.length; i++) {
        const s = raw[i];
        let ax = m[0] * s.ax + m[4] * s.ay + m[8] * s.az + m[12];
        let ay = m[1] * s.ax + m[5] * s.ay + m[9] * s.az + m[13];
        let aw = m[3] * s.ax + m[7] * s.ay + m[11] * s.az + m[15];
        let bx = m[0] * s.bx + m[4] * s.by + m[8] * s.bz + m[12];
        let by = m[1] * s.bx + m[5] * s.by + m[9] * s.bz + m[13];
        let bw = m[3] * s.bx + m[7] * s.by + m[11] * s.bz + m[15];

        const behindA = aw < 0.01;
        const behindB = bw < 0.01;
        if (behindA && behindB) continue;

        let gA = s.gapA;
        let gB = s.gapB;
        if (behindA) {
          const t = (0.01 - aw) / (bw - aw);
          ax += (bx - ax) * t;
          ay += (by - ay) * t;
          aw = 0.01;
          gA = 0;
        } else if (behindB) {
          const t = (0.01 - bw) / (aw - bw);
          bx += (ax - bx) * t;
          by += (ay - by) * t;
          bw = 0.01;
          gB = 0;
        }

        const pAx = ((ax / aw) * 0.5 + 0.5) * width;
        const pAy = (0.5 - (ay / aw) * 0.5) * height;
        const pBx = ((bx / bw) * 0.5 + 0.5) * width;
        const pBy = (0.5 - (by / bw) * 0.5) * height;
        const dx = pBx - pAx;
        const dy = pBy - pAy;
        const segLen = Math.hypot(dx, dy);
        if (segLen < 1e-4) continue;
        const maxGap = 0.3 * segLen;
        gA = Math.min(gA, maxGap);
        gB = Math.min(gB, maxGap);
        if (segLen - gA - gB <= 0) continue;
        const ux = dx / segLen;
        const uy = dy / segLen;
        out.push({
          x1: pAx + ux * gA,
          y1: pAy + uy * gA,
          x2: pBx - ux * gB,
          y2: pBy - uy * gB,
          gapA: gA,
          gapB: gB,
          secondary: s.secondary,
          starA: s.starA,
          starB: s.starB,
        });
      }
      return out;
    },

    // The selection ({ kind, id }) under a point, or null.
    pick(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      eqjToClip
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(eqjGroup.matrix);
      refresh(lastFrameMs ?? 0, 0); // a tap can follow a zoom before the next frame has updated the limit

      activePickSets.length = 0;
      if (settings.stars) {
        for (let i = 0; i < starPickSets.length; i++) activePickSets.push(starPickSets[i]);
      }
      const bodySource = objects?.get('body');
      if (bodySource?.pickables) {
        const sets = bodySource.pickables();
        for (let s = 0; s < sets.length; s++) {
          const src = sets[s];
          if (bodyPickClone.pos.length !== src.pos.length) {
            bodyPickClone.pos = new Float32Array(src.pos.length);
            bodyPickClone.mag = new Float32Array(src.mag.length);
            bodyPickClone.radius = new Float32Array(src.radius.length);
          }
          bodyPickClone.ids = src.ids;
          bodyPickClone.offset = src.offset;
          bodyPickClone.count = src.count;
          bodyPickClone.priority = src.priority;
          bodyPickClone.extinction = src.extinction;
          bodyPickClone.pos.set(src.pos);
          bodyPickClone.mag.set(src.mag);
          bodyPickClone.radius.set(src.radius);
          // Match drawn positions/radii when Moon/planets are enlarged 4x.
          if (src.ids) {
            for (let i = 0; i < src.count; i++) {
              const id = src.ids[i];
              if (id === 'moon') {
                bodyPickClone.radius[i] = moon.drawnAngRadius;
              } else if (planets.getInfo(id, discInfoTmp) && discInfoTmp.angRadius > 0) {
                bodyPickClone.pos[i * 3] = discInfoTmp.pos[0];
                bodyPickClone.pos[i * 3 + 1] = discInfoTmp.pos[1];
                bodyPickClone.pos[i * 3 + 2] = discInfoTmp.pos[2];
                bodyPickClone.radius[i] = discInfoTmp.angRadius;
              }
            }
          }
          activePickSets.push(bodyPickClone);
        }
      }
      if (settings.deepSky && dsoSource?.pickables) {
        const sets = dsoSource.pickables(dsoEnvs[dsoEnvIdx], settings.deepSkyOutlines && showAnnotations);
        if (sets.length > 0) {
          const src = sets[0];
          dsoPickWrap.ids = src.ids;
          dsoPickWrap.offset = src.offset;
          dsoPickWrap.count = src.count;
          dsoPickWrap.pos = src.pos;
          dsoPickWrap.mag = src.mag;
          dsoPickWrap.radius = src.radius;
          dsoPickWrap.priority = src.priority;
          dsoPickWrap.extinction = src.extinction;
          activePickSets.push(dsoPickWrap);
        }
      }
      if (smallBodySource?.pickables) {
        const sets = smallBodySource.pickables();
        if (sets.length > 0) {
          const src = sets[0];
          smallBodyPickWrap.ids = src.ids;
          smallBodyPickWrap.offset = src.offset;
          smallBodyPickWrap.count = src.count;
          smallBodyPickWrap.pos = src.pos;
          smallBodyPickWrap.mag = src.mag;
          smallBodyPickWrap.radius = src.radius;
          smallBodyPickWrap.priority = src.priority;
          smallBodyPickWrap.extinction = src.extinction;
          activePickSets.push(smallBodyPickWrap);
        }
      }
      if (settings.compactObjects && exoticSource?.pickables) {
        const sets = exoticSource.pickables();
        if (sets.length > 0) {
          const src = sets[0];
          exoticPickWrap.ids = src.ids;
          exoticPickWrap.offset = src.offset;
          exoticPickWrap.count = src.count;
          exoticPickWrap.pos = src.pos;
          exoticPickWrap.mag = src.mag;
          exoticPickWrap.radius = src.radius;
          exoticPickWrap.priority = src.priority;
          exoticPickWrap.extinction = src.extinction;
          activePickSets.push(exoticPickWrap);
        }
      }
      if (settings.satellites !== false && satelliteSource?.pickables) {
        const sets = satelliteSource.pickables();
        if (sets.length > 0) {
          const src = sets[0];
          satellitePickWrap.ids = src.ids;
          satellitePickWrap.offset = src.offset;
          satellitePickWrap.count = src.count;
          satellitePickWrap.pos = src.pos;
          satellitePickWrap.mag = src.mag;
          satellitePickWrap.radius = src.radius;
          satellitePickWrap.priority = src.priority ?? -4;
          satellitePickWrap.extinction = src.extinction ?? true;
          activePickSets.push(satellitePickWrap);
        }
      }
      if (activePickSets.length === 0) return null;

      return pickObjects({
        sets: activePickSets,
        eqjToClip: eqjToClip.elements,
        eqjToWorld,
        limit,
        fovLimit: limitInput.fovLimit,
        extinction: settings.atmosphere,
        profile: horizon.profile,
        width,
        height,
        x: clientX - rect.left,
        y: clientY - rect.top,
        radiusPx: pointerType === 'touch' ? PICK_RADIUS_TOUCH : PICK_RADIUS_MOUSE,
      });
    },

    project(azDeg, altDeg, out) {
      return projectWorld(azAltToWorld(azDeg, altDeg, world), out);
    },

    lightState() {
      return lightInfo;
    },

    meteors() {
      return { rate: meteorTotalRate, count: meteorCount };
    },

    smallBody(id) {
      const b = smallBodyData?.byId(id);
      if (!b || !(b.distAu > 0) || b.validity === 'none') return null;
      applyMat3(eqjToWorld, b.pos, dsoWorldTmp);
      projectWorld(dsoWorldTmp, dsoProjTmp);
      const pa = smallBodyView?.tailInfo(id);
      return {
        x: dsoProjTmp.x,
        y: dsoProjTmp.y,
        mag: b.mag,
        distAu: b.distAu,
        ionPaDeg: pa ? pa.ionPaDeg : null,
        dustPaDeg: pa ? pa.dustPaDeg : null,
        sunPaDeg: pa ? pa.sunPaDeg : null,
      };
    },

    dso(id) {
      if (!dsoSource || !dsoSource.has(id)) return null;
      const pos = dsoSource.position(id, dsoPosTmp);
      if (!pos) return null;
      refresh(lastFrameMs ?? 0, 0);
      camera.updateMatrixWorld();
      eqjToClip
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(eqjGroup.matrix);
      applyMat3(eqjToWorld, pos, dsoWorldTmp);
      worldToAzAlt(dsoWorldTmp, dsoAzAltTmp);
      projectWorld(dsoWorldTmp, dsoProjTmp);

      const m = deepSky?.measure(id, dsoMeasureTmp, eqjToClip.elements, width) ?? null;
      const obj = dsoObjById?.get(id) ?? null;
      let vis = null;
      if (obj) {
        dsoVisEnvTmp.altDeg = dsoAzAltTmp[1];
        dsoVisEnvTmp.extinction = settings.atmosphere ? extinctionMag(Math.max(0, dsoAzAltTmp[1])) : 0;
        dsoVisEnvTmp.skyNl = dsoSkyNl;
        dsoVisEnvTmp.nelm = dsoNelm;
        dsoVisEnvTmp.moonDrop = dsoMoonDrop;
        dsoVisEnvTmp.sunAltDeg = dsoSunAlt;
        vis = dsoVisibility(obj, dsoVisEnvTmp);
      }

      return {
        x: dsoProjTmp.x,
        y: dsoProjTmp.y,
        az: dsoAzAltTmp[0],
        alt: dsoAzAltTmp[1],
        majorPx: m ? m.majorPx : 0,
        minorPx: m ? m.minorPx : 0,
        paScreenDeg: m ? m.paScreenDeg : null,
        meanLuminance: m ? m.meanLuminance : 0,
        pointWeight: m ? m.pointWeight : 0,
        effMag: vis ? vis.effMag : null,
        visibility: vis ? vis.verdict : null,
      };
    },

    bodyInfo(id, out) {
      const halfHeightTan = (height * 0.5) / Math.tan((camera.fov * 0.5) * (Math.PI / 180));
      if (id === 'sun') {
        const b = ephemeris?.byId('sun');
        if (!b || b.distAu <= 0) return false;
        out.radiusPx = Math.tan(sun.angRadius) * halfHeightTan;
        out.pointWeight = 0;
        out.pos = b.pos;
        return true;
      }
      if (id === 'moon') {
        const b = ephemeris?.byId('moon');
        if (!b || b.distAu <= 0) return false;
        out.radiusPx = Math.tan(moon.drawnAngRadius) * halfHeightTan;
        out.pointWeight = 0;
        out.pos = b.pos;
        return true;
      }
      return planets.getInfo(id, out);
    },

    get enlargeActive() { return enlargeActive; },

    stats() {
      const { calls, triangles, points } = renderer.info.render;
      return { calls, triangles, points, passes };
    },

    // Test-only: displayed (encoded) values, 0..1, over a disc given in CSS px.
    sample(x, y, radiusCssPx) {
      render();
      const gl = renderer.getContext();
      const ratio = renderer.getPixelRatio();
      const cx = x * ratio;
      const cy = gl.drawingBufferHeight - y * ratio; // GL rows run bottom-up
      const radius = Math.max(radiusCssPx * ratio, Math.SQRT1_2); // at least the pixel under (x, y)
      const x0 = Math.max(0, Math.floor(cx - radius));
      const y0 = Math.max(0, Math.floor(cy - radius));
      const w = Math.min(gl.drawingBufferWidth, Math.ceil(cx + radius)) - x0;
      const h = Math.min(gl.drawingBufferHeight, Math.ceil(cy + radius)) - y0;
      const sum = { r: 0, g: 0, b: 0, lum: 0, peak: 0 };
      if (w <= 0 || h <= 0) return sum;
      const pixels = new Uint8Array(w * h * 4);
      gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let n = 0;
      for (let i = 0; i < w * h; i++) {
        const dx = x0 + (i % w) + 0.5 - cx;
        const dy = y0 + Math.floor(i / w) + 0.5 - cy;
        if (dx * dx + dy * dy > radius * radius) continue;
        const r = pixels[4 * i] / 255;
        const g = pixels[4 * i + 1] / 255;
        const b = pixels[4 * i + 2] / 255;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sum.r += r;
        sum.g += g;
        sum.b += b;
        sum.lum += lum;
        sum.peak = Math.max(sum.peak, lum);
        n++;
      }
      if (n) {
        sum.r /= n;
        sum.g /= n;
        sum.b /= n;
        sum.lum /= n;
      }
      return sum;
    },

    // Test-only: reads the frame in the same task as the draw, before the buffer is discarded.
    luminance() {
      render();
      const gl = renderer.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const pixels = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let sum = 0;
      let sumSq = 0;
      let max = 0;
      let lit = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const l = (0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) / 255;
        sum += l;
        sumSq += l * l;
        if (l > max) max = l;
        if (l > 0.3) lit++;
      }
      const n = w * h;
      const mean = sum / n;
      return { mean, variance: sumSq / n - mean * mean, max, litFraction: lit / n };
    },
  };
}
