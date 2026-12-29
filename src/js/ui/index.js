// Single boundary between the composition root and the interface.
import { formatCoordLabel, parseCoordinates } from '../astro/coords.js';
import { vecToRaDec } from '../astro/frames.js';
import { formatSeparation } from '../astro/separation.js';
import { createTimeModes } from '../astro/time-modes.js';
import { DEFAULT_SETTINGS, updateSettings } from '../state/settings.js';
import { el, setText } from './dom.js';
import { createEyepieceOverlay } from './eyepiece.js';
import { initHelp } from './help.js';
import { initInspector } from './inspector.js';
import { initLayers } from './layers.js';
import { initLocation } from './location.js';
import { createOverlays } from './overlays.js';
import { initPalette } from './palette.js';
import { initPins } from './pins.js';
import { createPrefs } from './prefs.js';
import { createProviders } from './providers.js';
import { createShortcuts } from './shortcuts.js';
import { initShare } from './share.js';
import { initTimeBar } from './time-bar.js';
import { initTonight } from './tonight.js';

const ZOOM_STEP = 1.25;
const PAN_DIVISIONS = 12;
const ENLARGE_PAUSE_COS = Math.cos((5 * Math.PI) / 180);
// Fraction of the screen height where a chosen object lands: above the sheet on phones.
const PHONE_AIM = 0.25;
const PHONE_SHEET_TOP = 0.45;

// Applies what was saved, under what the URL says, then saves what the user changes.
function restorePreferences({ store, url }) {
  const prefs = createPrefs({ getStorage: () => window.localStorage });
  const saved = prefs.load();
  const fromUrl = url.lat !== undefined && url.lon !== undefined;

  store.set({ timeMode: saved.timeMode ?? 'lmt', placeLabel: null });
  updateSettings(store, Object.fromEntries(
    Object.entries(saved.settings).filter(([key]) => !(key in url.settings)),
  ));
  const place = fromUrl ? null : saved.location;
  if (place) {
    store.set({ lat: place.lat, lon: place.lon, locationSource: place.source, placeLabel: place.label });
  }

  let previous = store.get().settings ?? DEFAULT_SETTINGS;
  store.subscribe(['settings'], ({ settings }) => {
    const changed = Object.entries(settings).filter(([key, value]) => !Object.is(previous[key], value));
    previous = settings;
    prefs.update({ settings: Object.fromEntries(changed) });
  });
  store.subscribe(['timeMode'], ({ timeMode }) => prefs.update({ timeMode }));
  return { prefs, hasPlace: Boolean(place) };
}

function installNightFilter() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  const filter = document.createElementNS(NS, 'filter');
  filter.id = 'night-filter';
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  const matrix = document.createElementNS(NS, 'feColorMatrix');
  matrix.setAttribute('type', 'matrix');
  // All light goes to the red channel, weighted by brightness. The weights sum to 1 so
  // white reaches full red: anything less cannot give small text 4.5:1 contrast.
  matrix.setAttribute('values', '0.2126 0.7152 0.0722 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0');
  filter.append(matrix);
  svg.append(filter);
  document.body.append(svg);
}

// ctx: { store, clock, catalog, objects, view, url, sky, motion, horizontal, ofDate, autoDetect, ephemeris?, getMoon?, getLight? }
// Returns { onTap(x, y) }; true means the tap was consumed and must not pick a star.
export function initUi(ctx) {
  const {
    store, clock, catalog, objects, view, url, sky, horizontal, ofDate, autoDetect, ephemeris, pinSource,
  } = ctx;
  const root = document.getElementById('ui');
  const page = document.documentElement;
  const mobile = window.matchMedia('(max-width: 599px)');
  const { prefs, hasPlace } = restorePreferences({ store, url });
  const modes = createTimeModes({
    civilOffsetMin: (ms) => -Math.round(new Date(ms).getTimezoneOffset()),
    zoneName: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });

  installNightFilter();
  const night = () => page.toggleAttribute('data-night', store.get().settings.nightVision);
  store.subscribe(['settings'], night);
  night();

  const overlays = createOverlays({ root, isMobile: () => mobile.matches });
  const shortcuts = createShortcuts({ target: window });

  const searchButton = el('button', { type: 'button', id: 'open-search', onclick: () => overlays.open('palette') }, 'Search');
  const tonightButton = el('button', { type: 'button', id: 'open-tonight', onclick: () => overlays.toggle('tonight') }, 'Tonight');
  const locationButton = el('button', { type: 'button', id: 'open-location', onclick: () => overlays.toggle('location') });
  const layersButton = el('button', { type: 'button', id: 'open-layers', onclick: () => overlays.toggle('layers') }, 'Layers');
  root.append(el('header', { id: 'topbar' },
    searchButton, el('div', {}, tonightButton, locationButton, layersButton)));

  const view0 = {};
  const azAlt = [0, 0];
  // Turns to a J2000 direction; false, without moving, when it is below the horizon.
  function aim(vector, fov = null) {
    horizontal(vector, azAlt);
    if (azAlt[1] <= 0) return false;
    const screenY = mobile.matches ? PHONE_AIM : 0.5;
    view.camera.slewTo(azAlt[0], azAlt[1], fov === null ? { screenY } : { screenY, fov });
    return true;
  }

  const moonAzAlt = [0, 0];
  function getMoon() {
    if (ctx.getMoon) return ctx.getMoon();
    const moon = ephemeris?.byId?.('moon');
    if (!moon || !(moon.distAu > 0)) return null;
    horizontal(moon.pos, moonAzAlt);
    return { altDeg: moonAzAlt[1], phaseAngleDeg: moon.phaseAngleDeg };
  }
  const getLight = ctx.getLight ?? (view.lightState ? () => view.lightState() : undefined);

  const timeBar = initTimeBar({ root, store, clock, modes, overlays, mobile });
  const eyepieceOverlay = createEyepieceOverlay(root);
  function syncEyepiece() {
    const cam = view.camera.getView(view0);
    eyepieceOverlay.update(store.get().settings?.eyepiece ?? 'off', cam.fov, window.innerWidth || 1, window.innerHeight || 1);
  }
  store.subscribe(['settings'], syncEyepiece);
  window.addEventListener('resize', syncEyepiece);

  // ── Angular separation ruler ──────────────────────────────────────────────
  let rulerAnchor = null;
  let rulerTarget = null;
  const rulerVecA = [0, 0, 0];
  const rulerVecB = [0, 0, 0];
  let inspectorApi = null;

  function selectionName(sel) {
    if (!sel) return '';
    return objects.get(sel.kind)?.title?.(sel.id)?.name ?? '';
  }

  function updateRuler() {
    if (!rulerAnchor || !rulerTarget) {
      view.clearRuler?.();
      return;
    }
    const pa = objects.position(rulerAnchor, rulerVecA);
    const pb = objects.position(rulerTarget, rulerVecB);
    if (!pa || !pb) {
      view.clearRuler?.();
      return;
    }
    view.setRuler?.(pa, pb);
  }

  function clearRuler() {
    rulerAnchor = null;
    rulerTarget = null;
    view.clearRuler?.();
    inspectorApi?.refresh();
  }

  function measureFrom(sel) {
    if (rulerAnchor && !rulerTarget && rulerAnchor.kind === sel.kind && rulerAnchor.id === sel.id) {
      clearRuler();
      return;
    }
    if (rulerAnchor && !rulerTarget) {
      rulerTarget = sel;
      updateRuler();
      inspectorApi?.refresh();
      return;
    }
    rulerAnchor = sel;
    rulerTarget = null;
    view.clearRuler?.();
    inspectorApi?.refresh();
  }

  function measureWith(sel) {
    if (!sel) return false;
    const base = rulerAnchor ?? store.get().selection;
    if (!base) return false;
    if (base.kind === sel.kind && base.id === sel.id) return false;
    rulerAnchor = base;
    rulerTarget = sel;
    updateRuler();
    inspectorApi?.refresh();
    return true;
  }

  function getRulerStatus() {
    if (!rulerAnchor) return null;
    const aName = selectionName(rulerAnchor);
    if (!rulerTarget) {
      return {
        text: `Anchor: ${aName} — Shift-click another object`,
        buttonLabel: 'Cancel measure',
      };
    }
    const info = view.rulerInfo?.();
    const bName = selectionName(rulerTarget);
    if (!info) {
      return {
        text: `Measuring: ${aName} ↔ ${bName}`,
        buttonLabel: 'Measure from here',
      };
    }
    const sep = formatSeparation(info.sepDeg);
    const pa = info.paDeg !== null ? ` · PA ${Math.round(info.paDeg)}°` : '';
    return {
      text: `${aName} ↔ ${bName}: ${sep}${pa}`,
      buttonLabel: 'Measure from here',
    };
  }

  const pins = pinSource
    ? initPins({
      root,
      store,
      overlays,
      pinSource,
      choose: (sel) => choose(sel),
      parseCoords: parseCoordinates,
      formatCoords: formatCoordLabel,
    })
    : null;

  pinSource?.onChange?.(() => {
    const missingAnchor = rulerAnchor?.kind === 'pin' && !pinSource.has(rulerAnchor.id);
    const missingTarget = rulerTarget?.kind === 'pin' && !pinSource.has(rulerTarget.id);
    if (missingAnchor || missingTarget) clearRuler();
  });

  const pinRadec = [0, 0];
  function handlePinSelection(selection) {
    if (!pins || !selection) return;
    if (selection.kind === 'pin') {
      pins.openEdit(selection.id);
      return;
    }
    const pos = objects.position(selection, [0, 0, 0]);
    if (!pos) return;
    vecToRaDec(pos, pinRadec);
    pins.openNew({
      name: selectionName(selection),
      raHours: pinRadec[0],
      decDeg: pinRadec[1],
      refKind: selection.kind,
      refId: selection.id,
    });
  }

  inspectorApi = initInspector({
    root,
    store,
    clock,
    objects,
    sky,
    horizontal,
    ofDate,
    modes,
    getFov: () => view.camera.getView(view0).fov,
    getMoon,
    getLight,
    onZoomTo: (selection, fov) => {
      const vector = objects.position(selection, [0, 0, 0]);
      if (vector) aim(vector, fov);
    },
    onPin: pins ? handlePinSelection : undefined,
    onMeasure: measureFrom,
    getRulerStatus,
    onClearRuler: clearRuler,
  });
  initLayers({ root, opener: layersButton, store, overlays });
  initTonight({
    root,
    opener: tonightButton,
    store,
    clock,
    objects,
    overlays,
    modes,
    mobile,
    aim: (vector) => aim(vector),
    sync: ctx.sync ?? (() => {}),
  });
  initShare({ root, opener: null, store, clock, objects, view, overlays });
  initLocation({
    root, opener: locationButton, store, overlays, prefs, autoDetect: autoDetect && !hasPlace,
  });

  const enlargeNote = el('p', { id: 'enlarge-note', 'aria-live': 'polite' });
  enlargeNote.hidden = true;
  root.append(enlargeNote);

  function moonNearSun() {
    if (!ephemeris?.byId) return false;
    const moon = ephemeris.byId('moon');
    const sun = ephemeris.byId('sun');
    if (!moon || !sun || moon.distAu <= 0 || sun.distAu <= 0) return false;
    const dot = moon.pos[0] * sun.pos[0] + moon.pos[1] * sun.pos[1] + moon.pos[2] * sun.pos[2];
    return dot > ENLARGE_PAUSE_COS;
  }

  function syncEnlargeNote() {
    const on = Boolean(store.get().settings?.enlargeBodies);
    enlargeNote.hidden = !on;
    if (!on) return;
    setText(enlargeNote, moonNearSun()
      ? 'Moon and planets enlarged 4× (paused near Sun)'
      : 'Moon and planets enlarged 4×');
  }

  store.subscribe(['settings', 'time', 'lat', 'lon'], syncEnlargeNote);
  syncEnlargeNote();
  if (ephemeris?.byId) {
    setInterval(() => {
      if (store.get().settings?.enlargeBodies) syncEnlargeNote();
    }, 1000);
  }

  // ── Looking at things ─────────────────────────────────────────────────────
  function choose(selection) {
    store.set({ selection });
    const vector = objects.position(selection, [0, 0, 0]);
    if (!vector) return;
    const source = objects.get(selection.kind);
    if (source?.frameOnChoice === true) {
      const targetFov = source.framingFov?.(selection.id);
      const currentFov = view.camera.getView(view0).fov;
      if (Number.isFinite(targetFov) && Number.isFinite(currentFov) && currentFov > targetFov) {
        aim(vector, targetFov);
        return;
      }
    }
    aim(vector);
  }

  // On a phone the sheet must not cover what was just tapped.
  const screen = { x: 0, y: 0, onScreen: false };
  store.subscribe(['selection'], ({ selection }) => {
    if (!mobile.matches || !selection || view.camera.isMoving()) return;
    const vector = objects.position(selection, [0, 0, 0]);
    if (!vector) return;
    horizontal(vector, azAlt);
    view.project(azAlt[0], azAlt[1], screen);
    if (screen.onScreen && screen.y > window.innerHeight * PHONE_SHEET_TOP) aim(vector);
  });

  // ── Actions, shared by keys and palette commands ──────────────────────────
  const toggleSetting = (key) => updateSettings(store, { [key]: !store.get().settings[key] });

  function setZen(on) {
    if (on) overlays.close();
    page.toggleAttribute('data-zen', on);
    view.setAnnotations(!on);
  }
  const zen = () => page.hasAttribute('data-zen');

  const pan = (dAz, dAlt) => {
    const step = view.camera.getView(view0).fov / PAN_DIVISIONS;
    view.camera.panBy(dAz * step, dAlt * step);
  };

  function commands() {
    const s = store.get().settings;
    const onOff = (key, name) => ({
      id: key, label: `${s[key] ? 'Turn off' : 'Turn on'} ${name}`, run: () => toggleSetting(key),
    });
    const facing = [['north', 0], ['east', 90], ['south', 180], ['west', 270]].map(([name, az]) => ({
      id: `face-${name}`, label: `Face ${name}`, run: () => view.camera.slewTo(az, 20),
    }));
    return [
      onOff('nightVision', 'night vision'),
      onOff('lines', 'constellation lines'),
      onOff('equator', 'celestial equator'),
      onOff('ecliptic', 'ecliptic'),
      onOff('meridian', 'meridian'),
      onOff('gridEquatorial', 'equatorial grid'),
      onOff('gridHorizontal', 'horizontal grid'),
      onOff('gridGalactic', 'galactic grid'),
      onOff('atmosphere', 'atmosphere'),
      onOff('landscape', 'landscape'),
      { id: 'now', label: 'Go to now', run: timeBar.goNow },
      { id: 'play', label: store.get().time.rate === 0 ? 'Play time' : 'Pause time', run: timeBar.togglePlay },
      { id: 'location', label: 'Set location', run: () => overlays.open('location') },
      { id: 'tonight', label: "What's up tonight", run: () => overlays.open('tonight') },
      { id: 'share', label: 'Share this view', run: () => overlays.open('share') },
      ...(pins ? [{ id: 'pins', label: 'Saved pins and custom star names', run: () => pins.openList() }] : []),
      { id: 'layers', label: 'Open layers', run: () => overlays.open('layers') },
      { id: 'zen', label: 'Hide interface', run: () => setZen(true) },
      { id: 'help', label: 'Show keyboard shortcuts', run: () => overlays.open('help') },
      { id: 'credits', label: 'Show credits', run: () => help.showCredits() },
      ...facing,
    ];
  }

  initPalette({
    root, opener: searchButton, overlays,
    providers: createProviders({
      objects,
      catalog,
      choose,
      aim,
      commands,
      parseCoords: parseCoordinates,
      formatCoords: formatCoordLabel,
      openPinNew: pins ? (prefill) => pins.openNew(prefill) : undefined,
    }),
  });
  const help = initHelp({ root, overlays, shortcuts });

  // ── Keys ──────────────────────────────────────────────────────────────────
  // A modal overlay owns the keyboard, and a hidden interface answers only to H and Esc.
  const free = () => !overlays.isModal() && !zen();
  const add = (keys, label, run, extra = {}) => shortcuts.add({ keys, label, run, when: free, ...extra });
  const search = () => overlays.open('palette');

  add(['/'], 'Search', search);
  // Claimed in every state, or the browser's own search box opens over the app.
  shortcuts.add({
    keys: ['ctrl+k', 'meta+k'], label: 'Search', allowInField: true,
    run: () => { if (!zen()) search(); },
  });
  const step = { repeats: true };
  add(['ArrowLeft'], 'Look around', () => pan(-1, 0), step);
  add(['ArrowRight'], 'Look around', () => pan(1, 0), step);
  add(['ArrowUp'], 'Look around', () => pan(0, 1), step);
  add(['ArrowDown'], 'Look around', () => pan(0, -1), step);
  add(['+', '='], 'Zoom in', () => view.camera.zoomBy(1 / ZOOM_STEP), step);
  add(['-'], 'Zoom out', () => view.camera.zoomBy(ZOOM_STEP), step);
  add([' '], 'Play or pause', timeBar.togglePlay);
  add(['n'], 'Now', timeBar.goNow);
  add(['t'], 'Tonight', () => overlays.toggle('tonight'));
  add(['l'], 'Layers', () => overlays.toggle('layers'));
  add(['r'], 'Night vision', () => toggleSetting('nightVision'), { when: () => !overlays.isModal() });
  add(['h'], 'Hide or show the interface', () => setZen(!zen()), { when: () => !overlays.isModal() });
  add(['?'], 'Keyboard shortcuts', () => overlays.toggle('help'));
  // One step per press: overlay, then hidden interface, then inspector.
  shortcuts.add({
    keys: ['Escape'],
    label: 'Close',
    allowInField: true,
    run() {
      if (overlays.close()) return;
      if (zen()) setZen(false);
      else if (rulerAnchor) clearRuler();
      else if (store.get().selection) store.set({ selection: null });
    },
  });

  // ── Pointer ───────────────────────────────────────────────────────────────
  // A press outside an open popover closes it, and that tap selects nothing.
  let consumed = false;
  document.addEventListener('pointerdown', (e) => {
    consumed = false;
    const element = overlays.element();
    if (!element || element.contains(e.target) || overlays.opener()?.contains(e.target)) return;
    // A modal overlay's surroundings are inert, so a press there lands on the page itself.
    consumed = true;
    overlays.close();
  }, true);

  return {
    onTap() {
      if (zen()) { setZen(false); return true; }
      return consumed;
    },
    measureWith,
    syncFrame() {
      syncEyepiece();
      if (rulerAnchor && rulerTarget) updateRuler();
    },
    hasRulerAnchor: () => Boolean(rulerAnchor && !rulerTarget),
  };
}
