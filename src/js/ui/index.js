// Single boundary between the composition root and the interface.
import { formatCoordLabel, parseCoordinates } from '../astro/coords.js';
import { vecToRaDec } from '../astro/frames.js';
import { autoEnterFovFor, buildInspectParams } from '../astro/inspect-params.js';
import { formatSeparation } from '../astro/separation.js';
import { createTimeModes } from '../astro/time-modes.js';
import { refreshSmallBodies } from '../astro/sbdb-refresh.js';
import { TOURS } from '../data/tours.js';
import { DEFAULT_SETTINGS, updateSettings } from '../state/settings.js';
import { el, setText } from './dom.js';
import { createImageExport } from './export-image.js';
import { createEyepieceOverlay } from './eyepiece.js';
import { initHelp } from './help.js';
import { createHorizonImportPopover, sampleCustomHorizon } from './horizon-import.js';
import { createInspectHud } from './inspect-hud.js';
import { initInspector } from './inspector.js';
import { initLayers } from './layers.js';
import { initLocation } from './location.js';
import { createOverlays } from './overlays.js';
import { initPalette } from './palette.js';
import { initPins } from './pins.js';
import { createPrefs } from './prefs.js';
import { createProviders } from './providers.js';
import { moonFacts } from '../data/systems.js';
import { createSensorFrameOverlay } from './sensor-frames.js';
import { createShortcuts } from './shortcuts.js';
import { initShare } from './share.js';
import { initTimeBar } from './time-bar.js';
import { initTonight } from './tonight.js';
import { createTourStepper } from './tours.js';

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
    smallBodies, getSmallBodyData, applySmallBodyData, smallBodyElements, dsoSource, exoticSource, exoplanetSource, satelliteSource,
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
  const sensorOverlay = createSensorFrameOverlay(root);
  let sensorState = { sensorId: 'off', focalLengthMm: 400, rotated: false };
  function syncEyepiece() {
    const cam = view.camera.getView(view0);
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    const nightVision = Boolean(store.get().settings?.nightVision);
    eyepieceOverlay.update(store.get().settings?.eyepiece ?? 'off', cam.fov, w, h);
    if (sensorState.sensorId && sensorState.sensorId !== 'off') {
      sensorOverlay.update({ ...sensorState, nightVision }, cam.fov, w, h);
    } else {
      sensorOverlay.clear();
    }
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

  // ── 3D Object Inspection ("Orbit") mode ───────────────────────────────────
  let autoEnterBlockedKey = null;
  let lastCamFov = view.camera.getView(view0).fov;
  const inspectHistory = [];

  // Keep camera zoom smoothly converging on the selected object whenever it is on screen!
  const zoomAnchorVec = [0, 0, 0];
  const zoomAnchorAzAlt = [0, 0];
  const zoomAnchorScreen = { x: 0, y: 0, onScreen: false };
  const zoomAnchorOut = { az: 0, alt: 0, onScreen: false };
  view.camera.setZoomAnchor?.(() => {
    const sel = store.get().selection;
    if (!sel || !objects.position(sel, zoomAnchorVec)) return null;
    horizontal(zoomAnchorVec, zoomAnchorAzAlt);
    if (zoomAnchorAzAlt[1] < -2) return null;
    view.project(zoomAnchorAzAlt[0], zoomAnchorAzAlt[1], zoomAnchorScreen);
    zoomAnchorOut.az = zoomAnchorAzAlt[0];
    zoomAnchorOut.alt = zoomAnchorAzAlt[1];
    zoomAnchorOut.onScreen = zoomAnchorScreen.onScreen;
    return zoomAnchorOut;
  });

  const inspectHud = createInspectHud({
    root,
    onExit: () => popInspect3d(),
    onReset: () => view.resetInspect3d?.(),
    onToggleRotate: () => {
      const next = !view.isInspect3dRotating?.();
      view.setInspect3dRotate?.(next);
      inspectHud.setRotating(next);
    },
    onSwitchView: (v) => {
      if (v?.model) view.switchInspect3dModel?.(v.model);
    },
    onClearFocus: () => view.clearInspect3dFocus?.(),
    onOpenNeighborStar: (starIndex) => {
      pushInspectHistory();
      enterInspect3d({ kind: 'star', id: starIndex }, true);
    },
    onDrillDown: (info) => drillIntoInfo(info),
    onMoonFilter: (mode, query) => view.setInspect3dMoonFilter?.(mode, query) ?? null,
    onToggleSmallBodyOrbits: (on) => view.setInspect3dSmallBodyOrbits?.(on),
  });
  view.setInspect3dFocusCallback?.((info) => inspectHud.showFocusInfo(info));
  view.setInspect3dLabelsCallback?.((items) => inspectHud.updateLabels(items));
  view.setInspect3dDrillCallback?.((info) => drillIntoInfo(info));

  let activeInspectSelection = null;
  let activeInspectTitle = null;

  function pushInspectHistory() {
    const curSel = activeInspectSelection ?? store.get().selection;
    if (curSel) {
      inspectHistory.push({ selection: curSel, title: activeInspectTitle });
    }
  }

  function drillIntoInfo(info) {
    if (!info) return;
    if (info.canOpenStar && Number.isInteger(info.starIndex)) {
      pushInspectHistory();
      enterInspect3d({ kind: 'star', id: info.starIndex }, true);
    } else if (info.canOpenDetail && info.drillTarget) {
      pushInspectHistory();
      enterInspect3d(info.drillTarget, true);
    }
  }

  function enterInspect3d(selection, fromHistory = false) {
    if (!selection || !view.openInspect3d) return false;
    const dsoEntry = selection.kind === 'dso' ? dsoSource?.entry?.(selection.id) ?? null : null;
    const exoticEntry = selection.kind === 'exotic' ? exoticSource?.entry?.(selection.id) ?? null : null;
    const exoHost = selection.kind === 'exosystem' ? exoplanetSource?.entry?.(selection.id) ?? null : null;
    const curSbData = getSmallBodyData?.() ?? { format: 1, bodies: smallBodyElements ?? [] };
    const params = buildInspectParams(selection, {
      catalog, ephemeris, smallBodies, smallBodyElements: curSbData.bodies ?? [], dsoEntry, exoticEntry, exoHost,
    });
    if (!params) return false;
    if (!fromHistory) inspectHistory.length = 0;
    activeInspectSelection = selection;
    activeInspectTitle = params.title ?? null;
    overlays.close();
    if (!view.openInspect3d(params)) return false;
    page.toggleAttribute('data-inspect', true);
    const backLabel = inspectHistory.length ? inspectHistory[inspectHistory.length - 1].title : null;
    inspectHud.show(params, view.isInspect3dRotating?.() ?? true, backLabel);
    autoEnterBlockedKey = `${selection.kind}:${selection.id}`;
    return true;
  }

  function popInspect3d() {
    if (inspectHistory.length > 0) {
      const prev = inspectHistory.pop();
      enterInspect3d(prev.selection, true);
      return true;
    }
    return exitInspect3d();
  }

  function exitInspect3d() {
    if (!view.isInspect3dOpen?.()) return false;
    inspectHistory.length = 0;
    activeInspectSelection = null;
    activeInspectTitle = null;
    view.closeInspect3d?.();
    inspectHud.hide();
    page.toggleAttribute('data-inspect', false);
    const sel = store.get().selection;
    autoEnterBlockedKey = sel ? `${sel.kind}:${sel.id}` : null;
    lastCamFov = view.camera.getView(view0).fov;
    return true;
  }

  function checkAutoEnterInspect() {
    if (view.isInspect3dOpen?.()) return;
    const sel = store.get().selection;
    const curFov = view.camera.getView(view0).fov;
    const zoomingIn = curFov < lastCamFov - 1e-6;
    lastCamFov = curFov;
    if (!sel) {
      autoEnterBlockedKey = null;
      return;
    }
    const key = `${sel.kind}:${sel.id}`;
    const framing = objects.get(sel.kind)?.framingFov?.(sel.id);
    const threshold = autoEnterFovFor(sel, framing);
    if (threshold === null) return;
    if (curFov > threshold * 1.4 && autoEnterBlockedKey === key) {
      autoEnterBlockedKey = null;
    }
    if (zoomingIn && curFov <= threshold && autoEnterBlockedKey !== key && !overlays.isModal() && !zen()) {
      // Only auto-enter when the selected object is actually inside the center cone of the viewport!
      if (objects.position(sel, zoomAnchorVec)) {
        horizontal(zoomAnchorVec, zoomAnchorAzAlt);
        view.project(zoomAnchorAzAlt[0], zoomAnchorAzAlt[1], zoomAnchorScreen);
        const cx = (window.innerWidth || 1) * 0.5;
        const cy = (window.innerHeight || 1) * 0.5;
        const distPx = Math.hypot(zoomAnchorScreen.x - cx, zoomAnchorScreen.y - cy);
        if (zoomAnchorScreen.onScreen && distPx <= 0.34 * Math.min(cx, cy)) {
          enterInspect3d(sel);
        }
      }
    }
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
    onInspect3d: enterInspect3d,
  });
  const toast = el('p', { id: 'wf-toast', class: 'surface wf-toast', role: 'status', 'aria-live': 'polite' });
  toast.hidden = true;
  root.append(toast);
  let toastTimer = null;
  function notify(msg) {
    setText(toast, msg);
    toast.hidden = !msg;
    clearTimeout(toastTimer);
    if (msg) toastTimer = setTimeout(() => { toast.hidden = true; }, 4200);
  }

  const imageExport = createImageExport({ store, clock, view, modes, overlays, notify });

  const horizonImport = createHorizonImportPopover({
    root,
    onChange(profile) {
      if (!profile) {
        view.setCustomHorizon?.(null);
        notify('Restored default skyline.');
        return;
      }
      const arr = new Float32Array(360);
      for (let i = 0; i < 360; i++) arr[i] = sampleCustomHorizon(profile, i);
      view.setCustomHorizon?.(arr);
      notify(`Applied custom horizon: ${profile.name}`);
    },
  });

  const tourStepper = createTourStepper({
    root,
    async onStop(stop) {
      if (!stop) return;
      const sel = stop.selection ?? await objects.resolve(stop.token);
      if (!sel) {
        notify(`Could not resolve tour stop: ${stop.title}`);
        return;
      }
      store.set({ selection: sel });
      const v = objects.position(sel, [0, 0, 0]);
      if (v && !aim(v, stop.fovDeg ?? null)) {
        notify(`${stop.title} is currently below the horizon.`);
      }
    },
    async onInspect(stop) {
      const sel = stop.selection ?? await objects.resolve(stop.token);
      if (sel) enterInspect3d(sel);
    },
  });

  initLayers({
    root,
    opener: layersButton,
    store,
    overlays,
    onSensorChange(next) {
      sensorState = { ...sensorState, ...next };
      syncEyepiece();
    },
    onExportPng: imageExport.supported() ? () => imageExport.save({ location: true }) : null,
    onOpenHorizon: () => horizonImport.open(),
    onStartTour: (tourId) => tourStepper.start(tourId),
  });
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
      onOff('compactObjects', 'compact objects & AGN'),
      onOff('satellites', 'satellites & ISS'),
      { id: 'now', label: 'Go to now', run: timeBar.goNow },
      { id: 'play', label: store.get().time.rate === 0 ? 'Play time' : 'Pause time', run: timeBar.togglePlay },
      { id: 'location', label: 'Set location', run: () => overlays.open('location') },
      { id: 'tonight', label: "What's up tonight", run: () => overlays.open('tonight') },
      { id: 'share', label: 'Share this view', run: () => overlays.open('share') },
      ...(pins ? [{ id: 'pins', label: 'Saved pins and custom star names', run: () => pins.openList() }] : []),
      ...(imageExport.supported() ? [
        { id: 'export-png', label: 'Save PNG sky chart', run: () => imageExport.save({ location: true }) },
        { id: 'export-png-noloc', label: 'Save PNG sky chart (no location)', run: () => imageExport.save({ location: false }) },
      ] : []),
      { id: 'horizon-import', label: 'Import custom backyard horizon', run: () => horizonImport.open() },
      ...(satelliteSource ? [{
        id: 'refresh-satellites',
        label: 'Refresh satellites (CelesTrak)',
        run: async () => {
          notify('Refreshing satellite TLEs…');
          try {
            const res = await satelliteSource.refreshFromCelestrak();
            notify(`Updated ${res.count ?? 0} satellites from CelesTrak.`);
          } catch (err) {
            notify(`Satellite refresh unavailable: ${err?.message ?? 'offline'}`);
          }
        },
      }] : []),
      {
        id: 'refresh-sbdb',
        label: 'Refresh comets and asteroids (JPL SBDB)',
        run: async () => {
          notify('Checking JPL SBDB…');
          try {
            const curData = getSmallBodyData?.() ?? { format: 1, bodies: smallBodyElements ?? [] };
            const sstrs = (curData.bodies ?? []).map((b) => b.name || b.id).filter(Boolean).slice(0, 6);
            const res = await refreshSmallBodies({
              sstrs,
              existingData: curData,
            });
            if (!res.ok) {
              notify(`JPL SBDB unavailable (${res.errors?.[0]?.error ?? 'offline'}).`);
              return;
            }
            const applied = applySmallBodyData?.(res.data);
            const total = res.updated.length + res.added.length;
            notify(applied
              ? `Updated & saved ${total} small bodies from JPL SBDB.`
              : `JPL SBDB checked (${total} updated/added).`);
          } catch (err) {
            notify(`JPL SBDB unavailable: ${err?.message ?? 'offline'}`);
          }
        },
      },
      ...TOURS.map((t) => ({
        id: `tour-${t.id}`,
        label: `Tour: ${t.title}`,
        run: () => tourStepper.start(t.id),
      })),
      { id: 'layers', label: 'Open layers', run: () => overlays.open('layers') },
      { id: 'zen', label: 'Hide interface', run: () => setZen(true) },
      { id: 'help', label: 'Show keyboard shortcuts', run: () => overlays.open('help') },
      { id: 'credits', label: 'Show credits', run: () => help.showCredits() },
      ...facing,
    ];
  }

  function openMoonFromSearch(parentId, moon) {
    if (!parentId || !moon) return;
    const parentName = parentId[0].toUpperCase() + parentId.slice(1);
    store.set({ selection: { kind: 'body', id: parentId } });
    inspectHistory.length = 0;
    inspectHistory.push({ selection: { kind: 'body', id: parentId }, title: parentName });
    const facts = moonFacts(moon);
    enterInspect3d({
      kind: 'detail-world',
      id: moon.id,
      title: moon.name,
      subtitle: `${moon.isMajor === false ? 'Minor' : 'Major'} satellite of ${parentName}`,
      facts,
      worldKind: 'moon',
      color: moon.color,
    }, true);
  }

  function openExoplanetFromSearch(hostName, planetName) {
    if (!hostName) return;
    const sel = { kind: 'exosystem', id: hostName };
    store.set({ selection: sel });
    enterInspect3d(sel);
    if (planetName) {
      view.focusInspect3dTargetByName?.(planetName);
    }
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
      openMoon: openMoonFromSearch,
      openExoplanet: openExoplanetFromSearch,
    }),
  });
  const help = initHelp({ root, overlays, shortcuts });

  // ── Keys ──────────────────────────────────────────────────────────────────
  // A modal overlay, hidden interface, or 3D inspect mode blocks sky shortcuts.
  const free = () => !overlays.isModal() && !zen() && !view.isInspect3dOpen?.();
  const add = (keys, label, run, extra = {}) => shortcuts.add({ keys, label, run, when: free, ...extra });
  const search = () => overlays.open('palette');

  add(['/'], 'Search', search);
  // Claimed in every state, or the browser's own search box opens over the app.
  shortcuts.add({
    keys: ['ctrl+k', 'meta+k'], label: 'Search', allowInField: true,
    run: () => { if (!zen() && !view.isInspect3dOpen?.()) search(); },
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
  add(['i'], 'Inspect selected object in 3D', () => {
    if (view.isInspect3dOpen?.()) exitInspect3d();
    else {
      const sel = store.get().selection;
      if (sel) enterInspect3d(sel);
    }
  }, { when: () => !overlays.isModal() && !zen() });
  add(['h'], 'Hide or show the interface', () => setZen(!zen()), { when: () => !overlays.isModal() && !view.isInspect3dOpen?.() });
  add(['?'], 'Keyboard shortcuts', () => overlays.toggle('help'));
  // One step per press: drill-up history, 3D inspect, overlay, hidden interface, ruler, then inspector.
  shortcuts.add({
    keys: ['Escape'],
    label: 'Close',
    allowInField: true,
    run() {
      if (view.isInspect3dOpen?.() && popInspect3d()) return;
      if (tourStepper.isActive()) { tourStepper.exit(); return; }
      if (!horizonImport.element.hidden) { horizonImport.close(); return; }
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
      if (view.isInspect3dOpen?.()) return true;
      if (zen()) { setZen(false); return true; }
      return consumed;
    },
    measureWith,
    enterInspect3d,
    exitInspect3d,
    syncFrame() {
      if (view.isInspect3dOpen?.()) return;
      syncEyepiece();
      if (rulerAnchor && rulerTarget) updateRuler();
      checkAutoEnterInspect();
    },
    hasRulerAnchor: () => Boolean(rulerAnchor && !rulerTarget),
  };
}
