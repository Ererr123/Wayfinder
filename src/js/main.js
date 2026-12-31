// Composition root: wires maths, data, state, renderer and UI together.
import { createEphemeris } from './astro/ephemeris.js';
import { applyMat3, vecToRaDec, worldToAzAlt } from './astro/frames.js';
import { createSkyModel } from './astro/sky-model.js';
import { createSmallBodies } from './astro/small-bodies.js';
import { loadStarCatalog } from './data/star-catalog.js';
import { loadSbdbCache, saveSbdbCache } from './data/sbdb-cache.js';
import { loadMoonsCatalog } from './data/systems.js';
import { createBodySource } from './objects/body-source.js';
import { createConstellationSource } from './objects/constellation-source.js';
import { createDeepSkySource } from './objects/deep-sky-source.js';
import { createExoplanetSource } from './objects/exoplanet-source.js';
import { createExoticSource } from './objects/exotic-source.js';
import { createPinSource } from './objects/pin-source.js';
import { createObjectRegistry } from './objects/registry.js';
import { createSatelliteSource } from './objects/satellite-source.js';
import { createShowerSource } from './objects/shower-source.js';
import { createSmallBodySource } from './objects/small-body-source.js';
import { createStarSource } from './objects/star-source.js';
import { DEEP_TIER_FOV_DEG } from './render/mag-limit.js';
import { createSkyRenderer } from './render/sky-renderer.js';
import { createClock } from './state/clock.js';
import { defaultObserver } from './state/default-observer.js';
import { DEFAULT_SETTINGS } from './state/settings.js';
import { createStore } from './state/store.js';
import { parseUrlState } from './state/url-state.js';
import { installTestHook } from './test-hook.js';
import { loadCustomHorizon, sampleCustomHorizon } from './ui/horizon-import.js';
import { initUi } from './ui/index.js';

const FOLLOW_FOV_DEG = 10;

async function init() {
  const url = parseUrlState(window.location.search);
  const fromUrl = url.lat !== undefined && url.lon !== undefined;
  const now = Date.now();
  const initialSettings = {
    ...DEFAULT_SETTINGS,
    ...(window.innerWidth <= 640 && url.settings.constellationNames === undefined
      ? { constellationNames: false }
      : null),
    ...url.settings,
  };
  const store = createStore({
    ...(fromUrl ? { lat: url.lat, lon: url.lon } : defaultObserver()),
    locationSource: fromUrl ? 'url' : 'default',
    time: { anchorUtcMs: now, anchorRealMs: now, rate: 1 },
    selection: null,
    settings: Object.freeze(initialSettings),
  });
  const clock = createClock(store);
  if (url.utcMs !== undefined) clock.setUtc(url.utcMs, url.rate ?? 0);
  else if (url.rate !== undefined) clock.setRate(url.rate);

  const [catalog, figures, smallBodyJson, satJson] = await Promise.all([
    loadStarCatalog({ baseUrl: import.meta.env.BASE_URL }),
    fetch(`${import.meta.env.BASE_URL}data/constellations/figures.json`).then((r) => {
      if (!r.ok) throw new Error(`Constellation figures request failed: ${r.status}`);
      return r.json();
    }),
    fetch(`${import.meta.env.BASE_URL}data/small-bodies/elements.json`).then((r) => {
      if (!r.ok) throw new Error(`Small bodies request failed: ${r.status}`);
      return r.json();
    }),
    fetch(`${import.meta.env.BASE_URL}data/satellites/tle-snapshot.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);
  const catalogReadyMs = performance.now();
  const ephemeris = createEphemeris();
  let liveSmallBodyJson = loadSbdbCache() ?? smallBodyJson;
  let smallBodies = createSmallBodies(liveSmallBodyJson);
  const smallBodySource = createSmallBodySource(smallBodies, liveSmallBodyJson);
  let view = null;
  let dsoPromise = null;
  function loadDeepSkyData() {
    dsoPromise ??= fetch(`${import.meta.env.BASE_URL}data/deep-sky/objects.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`Deep-sky catalog request failed: ${r.status}`);
        return r.json();
      })
      .then((data) => {
        view?.addDeepSky(data.objects);
        return data;
      })
      .catch((err) => {
        dsoPromise = null; // allow retry on failure
        throw err;
      });
    return dsoPromise;
  }
  const dsoSource = createDeepSkySource(loadDeepSkyData);
  const exoticSource = createExoticSource();
  const exoplanetSource = createExoplanetSource(import.meta.env.BASE_URL);
  const satelliteSource = satJson ? createSatelliteSource(satJson) : null;
  const showerSource = createShowerSource();
  let objects = null;
  const pinSource = createPinSource({
    getStorage: () => window.localStorage,
    resolvePosition: (refKind, refId, out) => objects?.get(refKind)?.position?.(refId, out) ?? null,
    resolveRefLabel: (refKind, refId) => objects?.get(refKind)?.title?.(refId)?.name ?? null,
  });
  objects = createObjectRegistry([
    createBodySource(ephemeris),
    createStarSource(catalog),
    createConstellationSource(catalog, figures),
    dsoSource,
    exoticSource,
    exoplanetSource,
    smallBodySource,
    ...(satelliteSource ? [satelliteSource] : []),
    showerSource,
    pinSource,
  ]);

  // Shared, live object: consumers read it when they are about to animate.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motion = { reduced: reducedMotion.matches, frozen: url.test === true };
  reducedMotion.addEventListener('change', (e) => { motion.reduced = e.matches; });

  const sky = createSkyModel();
  let ui = null;
  view = createSkyRenderer({
    canvas: document.getElementById('c'),
    catalog,
    positionOf: objects.position,
    ephemeris,
    objects,
    figures,
    labelRoot: document.getElementById('sky-labels'),
    motion,
    onTap(x, y, shiftKey) {
      if (ui?.onTap(x, y)) return;
      const selection = view.pick(x, y);
      if (!selection) return;
      if ((shiftKey || ui?.hasRulerAnchor?.()) && ui?.measureWith?.(selection)) return;
      store.set({ selection });
    },
  });
  view.camera.setView({ az: url.az, alt: url.alt, fov: url.fov });
  view.addSmallBodies(smallBodies);

  const savedHorizon = loadCustomHorizon();
  if (savedHorizon) {
    const arr = new Float32Array(360);
    for (let i = 0; i < 360; i++) arr[i] = sampleCustomHorizon(savedHorizon, i);
    view.setCustomHorizon?.(arr);
  }

  let epochYears = 0; // epoch the star buffers are currently propagated to
  let lastSmallUtc = NaN;
  let lastSmallLat = NaN;
  let lastSmallLon = NaN;
  let lastSatUtc = NaN;
  let lastSatLat = NaN;
  let lastSatLon = NaN;
  function tick() {
    const utc = clock.utcMs();
    const s = store.get();
    view.setTimeRate?.(s.time.rate);
    // Update ephemeris before sky consumers so discs, eclipse light and moonlight stay in sync.
    const bodiesChanged = ephemeris.update(utc, s.lat, s.lon);
    showerSource.update(utc);
    if (sky.update(utc, s.lat, s.lon)) view.applySky(sky.state);
    if (bodiesChanged) view.bodiesMoved();
    if (
      satelliteSource
      && (!Number.isFinite(lastSatUtc) || Math.abs(utc - lastSatUtc) >= 1000 || s.lat !== lastSatLat || s.lon !== lastSatLon)
    ) {
      lastSatUtc = utc;
      lastSatLat = s.lat;
      lastSatLon = s.lon;
      satelliteSource.update(utc, s.lat, s.lon, { eqjToWorld: sky.state.eqjToWorld });
      view.satellitesMoved?.(utc, s.lat, s.lon);
    }
    if (Math.abs(utc - lastSmallUtc) >= 1000 || s.lat !== lastSmallLat || s.lon !== lastSmallLon) {
      lastSmallUtc = utc;
      lastSmallLat = s.lat;
      lastSmallLon = s.lon;
      smallBodies.update(utc, s.lat, s.lon);
      view.smallBodiesMoved();
    }
    if (catalog.setEpoch(sky.state.yearsSinceJ2000)) {
      epochYears = sky.state.yearsSinceJ2000;
      view.starsMoved();
    }
  }
  tick(); // UI callbacks below need a valid sky and ephemeris before the first frame

  // Direction helpers for the UI; neither modifies its input vector.
  const rotated = [0, 0, 0];
  const horizontal = (eqj, out) => worldToAzAlt(applyMat3(sky.state.eqjToWorld, eqj, rotated), out);
  const ofDate = (eqj, out) => vecToRaDec(applyMat3(sky.state.eqjToEqd, eqj, rotated), out);

  // Auto-follow state: preallocated outputs so following allocates nothing per frame.
  const followVec = [0, 0, 0];
  const followAzAlt = [0, 0];
  const followOut = { az: 0, alt: 0 };
  const followScreen = { x: 0, y: 0, onScreen: false };
  let followArmed = false;
  let wasFollowing = false;

  function followTarget() {
    const sel = store.get().selection;
    if (!sel || !objects.position(sel, followVec)) return null;
    horizontal(followVec, followAzAlt);
    followOut.az = followAzAlt[0];
    followOut.alt = followAzAlt[1];
    return followOut;
  }

  let frames = 0;
  let moonMapReady = null;
  let boundariesPromise = null;
  let boundariesLoaded = false;
  function maybeLoadBoundaries() {
    if (boundariesLoaded || boundariesPromise || !store.get().settings.boundaries) return;
    boundariesPromise = fetch(`${import.meta.env.BASE_URL}data/constellations/boundaries.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`Constellation boundaries request failed: ${r.status}`);
        return r.json();
      })
      .then((data) => {
        // Set last: a malformed file throws here and must stay open to another try.
        view.addBoundaries(data.edges);
        boundariesLoaded = true;
      })
      .catch((err) => {
        console.warn(err);
        boundariesPromise = null; // allow retry if toggled on again
      });
  }

  // Subscribed before initUi, so saved preferences it applies reach the renderer.
  store.subscribe(['settings'], (s) => {
    view.applySettings(s.settings);
    if (frames >= 1) maybeLoadBoundaries();
  });
  store.subscribe(['selection'], (s) => {
    view.setSelection(s.selection);
    if (!s.selection) {
      view.camera.follow(null);
      followArmed = false;
      wasFollowing = false;
    } else {
      followArmed = true;
      wasFollowing = false;
    }
  });
  view.applySettings(store.get().settings);
  ui = initUi({
    store,
    clock,
    catalog,
    objects,
    ephemeris,
    pinSource,
    smallBodies,
    getSmallBodyData: () => liveSmallBodyJson,
    applySmallBodyData(nextData) {
      if (!nextData?.bodies?.length) return false;
      saveSbdbCache(nextData);
      liveSmallBodyJson = nextData;
      smallBodies = createSmallBodies(liveSmallBodyJson);
      smallBodySource.replace(smallBodies, liveSmallBodyJson);
      view.replaceSmallBodies?.(smallBodies);
      lastSmallUtc = NaN;
      tick();
      return true;
    },
    smallBodyElements: liveSmallBodyJson.bodies ?? [],
    dsoSource,
    exoticSource,
    exoplanetSource,
    satelliteSource,
    view,
    url,
    sky: sky.state,
    lightState: () => view.lightState(),
    sync: tick,
    motion,
    horizontal,
    ofDate,
    autoDetect: !fromUrl,
  });

  if (url.select) {
    objects.resolve(url.select).then((selection) => {
      if (selection && !store.get().selection) store.set({ selection });
    });
  }

  const camera = {};
  let wasNarrow = false;
  let deepDrawn = false;
  function updateDeepTier() {
    const narrow = view.camera.getView(camera).fov < DEEP_TIER_FOV_DEG;
    // Only on crossing the threshold, so a failed load is retried once per zoom-in.
    if (narrow && !wasNarrow) catalog.loadDeep().catch(() => {});
    wasNarrow = narrow;
    // Watch the state, not our own promise: search can start the load too.
    if (!deepDrawn && catalog.deepState === 'ready') {
      deepDrawn = true;
      view.addTier(catalog.tiers[1]);
    }
  }

  function updateFollow() {
    if (wasFollowing && !view.camera.following) {
      // User dragged or panned: stop following until another object is selected.
      followArmed = false;
      wasFollowing = false;
      return;
    }
    if (!followArmed || view.camera.following) return;
    if (view.camera.getView(camera).fov >= FOLLOW_FOV_DEG) return;
    const sel = store.get().selection;
    if (!sel || !objects.position(sel, followVec)) return;
    horizontal(followVec, followAzAlt);
    view.project(followAzAlt[0], followAzAlt[1], followScreen);
    if (followScreen.onScreen) {
      view.camera.follow(followTarget);
      wasFollowing = true;
    }
  }

  window.addEventListener('resize', view.resize);

  let firstFrameMs = 0;
  let markReady;
  let dsoReady = null;
  let exoReady = null;
  let moonsReady = null;
  let inspect3dReady = null;
  function startDeepSkyLoad() {
    dsoReady ??= dsoSource.ready().catch((err) => {
      console.warn(err);
      dsoReady = null;
    });
    return dsoReady;
  }
  function startExoplanetLoad() {
    exoReady ??= exoplanetSource.ready().catch((err) => {
      console.warn(err);
      exoReady = null;
    });
    return exoReady;
  }
  function startMoonsLoad() {
    moonsReady ??= loadMoonsCatalog(import.meta.env.BASE_URL).catch((err) => {
      console.warn(err);
      moonsReady = null;
    });
    return moonsReady;
  }
  function startInspect3dPreload() {
    inspect3dReady ??= view.preloadInspect3d?.().catch((err) => {
      console.warn(err);
      inspect3dReady = null;
    });
    return inspect3dReady;
  }
  const ready = new Promise((resolve) => { markReady = resolve; });
  if (url.test) {
    installTestHook({
      store, clock, sky, view, catalog, objects, ephemeris, ready,
      epochYears: () => epochYears,
      enterInspect3d: (sel) => ui?.enterInspect3d?.(sel) ?? false,
      exitInspect3d: () => ui?.exitInspect3d?.() ?? false,
    });
    if (store.get().settings.boundaries) maybeLoadBoundaries();
    startDeepSkyLoad();
    startExoplanetLoad();
    startMoonsLoad();
    startInspect3dPreload();
  }

  function frame(timestampMs) {
    requestAnimationFrame(frame);
    tick();
    updateDeepTier();
    updateFollow();
    ui?.syncFrame?.();
    view.render(timestampMs);
    if (frames < 2) {
      frames++;
      if (frames === 1) {
        firstFrameMs = performance.now();
        moonMapReady = view.loadMoonMap();
        maybeLoadBoundaries();
        startDeepSkyLoad();
        startExoplanetLoad();
        startMoonsLoad();
        startInspect3dPreload();
      } else if (url.test) {
        const waits = [moonMapReady];
        if (boundariesPromise) waits.push(boundariesPromise);
        if (dsoReady) waits.push(dsoReady);
        if (exoReady) waits.push(exoReady);
        if (moonsReady) waits.push(moonsReady);
        if (inspect3dReady) waits.push(inspect3dReady);
        if (waits.length) {
          Promise.allSettled(waits).then(() => markReady({ catalogReadyMs, firstFrameMs }));
        } else {
          markReady({ catalogReadyMs, firstFrameMs });
        }
      } else {
        markReady({ catalogReadyMs, firstFrameMs });
      }
    }
  }
  if (!url.test && typeof navigator !== 'undefined' && 'serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  requestAnimationFrame(frame);
}

init().catch((error) => {
  console.error(error);
  const message = document.getElementById('fatal');
  message.textContent = 'Wayfinder could not start. Reload the page, or check that WebGL is enabled.';
  message.hidden = false;
});
