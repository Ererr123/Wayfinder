// Composition root: wires maths, data, state, renderer and UI together.
import { applyMat3, vecToRaDec, worldToAzAlt } from './astro/frames.js';
import { createSkyModel } from './astro/sky-model.js';
import { CONSTELLATION_LINES } from './data/constellation-lines.js';
import { loadStarCatalog } from './data/star-catalog.js';
import { createObjectRegistry } from './objects/registry.js';
import { createStarSource } from './objects/star-source.js';
import { DEEP_TIER_FOV_DEG } from './render/mag-limit.js';
import { createSkyRenderer } from './render/sky-renderer.js';
import { createClock } from './state/clock.js';
import { defaultObserver } from './state/default-observer.js';
import { DEFAULT_SETTINGS } from './state/settings.js';
import { createStore } from './state/store.js';
import { parseUrlState } from './state/url-state.js';
import { installTestHook } from './test-hook.js';
import { initUi } from './ui/index.js';

async function init() {
  const url = parseUrlState(window.location.search);
  const fromUrl = url.lat !== undefined && url.lon !== undefined;
  const now = Date.now();
  const store = createStore({
    ...(fromUrl ? { lat: url.lat, lon: url.lon } : defaultObserver()),
    locationSource: fromUrl ? 'url' : 'default',
    time: { anchorUtcMs: now, anchorRealMs: now, rate: 1 },
    selection: null,
    settings: Object.freeze({ ...DEFAULT_SETTINGS, ...url.settings }),
  });
  const clock = createClock(store);
  if (url.utcMs !== undefined) clock.setUtc(url.utcMs, url.rate ?? 0);
  else if (url.rate !== undefined) clock.setRate(url.rate);

  const catalog = await loadStarCatalog({ baseUrl: import.meta.env.BASE_URL });
  const catalogReadyMs = performance.now();
  const objects = createObjectRegistry([createStarSource(catalog)]);

  // Shared, live object: consumers read it when they are about to animate.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motion = { reduced: reducedMotion.matches, frozen: url.test === true };
  reducedMotion.addEventListener('change', (e) => { motion.reduced = e.matches; });

  const sky = createSkyModel();
  let ui = null;
  const view = createSkyRenderer({
    canvas: document.getElementById('c'),
    catalog,
    positionOf: objects.position,
    lines: CONSTELLATION_LINES,
    labelRoot: document.getElementById('sky-labels'),
    motion,
    onTap(x, y) {
      if (ui?.onTap(x, y)) return;
      const selection = view.pick(x, y);
      if (selection) store.set({ selection });
    },
  });
  view.camera.setView({ az: url.az, alt: url.alt, fov: url.fov });

  let epochYears = 0; // epoch the star buffers are currently propagated to
  function tick() {
    const utc = clock.utcMs();
    const s = store.get();
    if (sky.update(utc, s.lat, s.lon)) view.applySky(sky.state);
    if (catalog.setEpoch(sky.state.yearsSinceJ2000)) {
      epochYears = sky.state.yearsSinceJ2000;
      view.starsMoved();
    }
  }
  tick(); // UI callbacks below need a valid sky before the first frame

  // Direction helpers for the UI; neither modifies its input vector.
  const rotated = [0, 0, 0];
  const horizontal = (eqj, out) => worldToAzAlt(applyMat3(sky.state.eqjToWorld, eqj, rotated), out);
  const ofDate = (eqj, out) => vecToRaDec(applyMat3(sky.state.eqjToEqd, eqj, rotated), out);

  // Subscribed before initUi, so saved preferences it applies reach the renderer.
  store.subscribe(['settings'], (s) => view.applySettings(s.settings));
  store.subscribe(['selection'], (s) => view.setSelection(s.selection));
  view.applySettings(store.get().settings);
  ui = initUi({
    store,
    clock,
    catalog,
    objects,
    view,
    url,
    sky: sky.state,
    motion,
    horizontal,
    ofDate,
    autoDetect: !fromUrl,
  });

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

  window.addEventListener('resize', view.resize);

  let frames = 0;
  let firstFrameMs = 0;
  let markReady;
  const ready = new Promise((resolve) => { markReady = resolve; });
  if (url.test) {
    installTestHook({ store, clock, sky, view, catalog, objects, ready, epochYears: () => epochYears });
  }

  function frame(timestampMs) {
    requestAnimationFrame(frame);
    tick();
    updateDeepTier();
    view.render(timestampMs);
    if (frames < 2) {
      frames++;
      if (frames === 1) firstFrameMs = performance.now();
      else markReady({ catalogReadyMs, firstFrameMs });
    }
  }
  requestAnimationFrame(frame);
}

init().catch((error) => {
  console.error(error);
  const message = document.getElementById('fatal');
  message.textContent = 'Wayfinder could not start. Reload the page, or check that WebGL is enabled.';
  message.hidden = false;
});
