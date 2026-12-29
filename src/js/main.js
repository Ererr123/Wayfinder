// Composition root: wires maths, data, state, renderer and UI together.
import { applyMat3, worldToAzAlt } from './astro/frames.js';
import { createSkyModel } from './astro/sky-model.js';
import { CONSTELLATION_LINES } from './data/constellation-lines.js';
import { loadStarCatalog } from './data/star-catalog.js';
import { createSkyRenderer } from './render/sky-renderer.js';
import { createClock } from './state/clock.js';
import { defaultObserver } from './state/default-observer.js';
import { createStore } from './state/store.js';
import { parseUrlState } from './state/url-state.js';
import { installTestHook } from './test-hook.js';
import { initInspector } from './ui/inspector.js';
import { initLocationPanel } from './ui/location-panel.js';
import { initSearch } from './ui/search.js';

async function init() {
  const url = parseUrlState(window.location.search);
  const fromUrl = url.lat !== undefined && url.lon !== undefined;
  const now = Date.now();
  const store = createStore({
    ...(fromUrl ? { lat: url.lat, lon: url.lon } : defaultObserver()),
    locationSource: fromUrl ? 'url' : 'default',
    time: { anchorUtcMs: now, anchorRealMs: now, rate: 1 },
    selection: null,
  });
  const clock = createClock(store);
  if (url.utcMs !== undefined) clock.setUtc(url.utcMs, url.rate ?? 0);
  else if (url.rate !== undefined) clock.setRate(url.rate);

  const catalog = await loadStarCatalog({ baseUrl: import.meta.env.BASE_URL });
  const catalogReadyMs = performance.now();

  const sky = createSkyModel();
  const view = createSkyRenderer({
    canvas: document.getElementById('c'),
    catalog,
    lines: CONSTELLATION_LINES,
    labelRoot: document.getElementById('sky-labels'),
    onTap(x, y) {
      const index = view.pickStar(x, y);
      if (index >= 0) store.set({ selection: { kind: 'star', index } });
    },
  });
  view.camera.setView({ az: url.az, alt: url.alt, fov: url.fov });

  function tick() {
    const utc = clock.utcMs();
    const s = store.get();
    if (sky.update(utc, s.lat, s.lon)) view.applySky(sky.state);
    if (catalog.setEpoch(sky.state.yearsSinceJ2000)) view.starsMoved();
  }
  tick(); // UI callbacks below need a valid sky before the first frame

  const pos = [0, 0, 0];
  const azAlt = [0, 0];
  function horizontalOf(index) {
    catalog.positionOf(index, pos);
    return worldToAzAlt(applyMat3(sky.state.eqjToWorld, pos, pos), azAlt);
  }

  store.subscribe(['selection'], (s) => view.setSelection(s.selection));
  initInspector({ store, catalog, altitudeOf: (index) => horizontalOf(index)[1] });
  initSearch({
    catalog,
    onPick(index) {
      store.set({ selection: { kind: 'star', index } });
      const [az, alt] = horizontalOf(index);
      if (alt > 0) view.camera.setView({ az, alt });
    },
  });
  initLocationPanel({ store, clock, autoDetect: !fromUrl });
  document.getElementById('counter').textContent = `${catalog.total} named stars`;

  window.addEventListener('resize', view.resize);

  let frames = 0;
  let firstFrameMs = 0;
  let markReady;
  const ready = new Promise((resolve) => { markReady = resolve; });
  if (url.test) installTestHook({ store, clock, sky, view, catalog, ready });

  function frame() {
    requestAnimationFrame(frame);
    tick();
    view.render();
    if (frames < 2) {
      frames++;
      if (frames === 1) firstFrameMs = performance.now();
      else markReady({ catalogReadyMs, firstFrameMs });
    }
  }
  frame();
}

init().catch((error) => {
  document.getElementById('counter').textContent = 'Wayfinder could not start';
  console.error(error);
});
