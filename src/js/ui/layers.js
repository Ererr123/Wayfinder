// Sky layers popover. Writes store.settings; the renderer follows the store.
import { DEFAULT_SETTINGS, updateSettings } from '../state/settings.js';
import { el, setText } from './dom.js';
import { EYEPIECES } from './eyepiece.js';
import { createSensorFrameControls } from './sensor-frames.js';
import { TOURS } from '../data/tours.js';

export const LAYERS = [
  { key: 'atmosphere', label: 'Atmosphere' },
  { key: 'landscape', label: 'Landscape' },
  { key: 'lines', label: 'Constellation lines' },
  { key: 'constellationNames', label: 'Constellation names' },
  { key: 'boundaries', label: 'Constellation boundaries' },
  { key: 'objectNames', label: 'Object names' },
  { key: 'deepSky', label: 'Deep-sky objects' },
  { key: 'deepSkyOutlines', label: 'Deep-sky outlines' },
  { key: 'compactObjects', label: 'Compact objects & AGN' },
  { key: 'meteors', label: 'Meteor showers' },
  { key: 'satellites', label: 'Satellites & ISS' },
  { key: 'twinkle', label: 'Twinkling' },
  { key: 'milkyWay', label: 'Milky Way' },
  { key: 'bloom', label: 'Bloom' },
  { key: 'enlargeBodies', label: 'Enlarge Moon and planets' },
];

export const GRID_LAYERS = [
  { key: 'equator', label: 'Celestial equator' },
  { key: 'ecliptic', label: 'Ecliptic' },
  { key: 'meridian', label: 'Meridian' },
  { key: 'gridEquatorial', label: 'Equatorial grid' },
  { key: 'gridHorizontal', label: 'Horizontal grid' },
  { key: 'gridGalactic', label: 'Galactic grid' },
];

export function initLayers({ root, opener, store, overlays, onSensorChange, onExportPng, onOpenHorizon, onStartTour }) {
  const settings = () => store.get().settings ?? DEFAULT_SETTINGS;
  const set = (patch) => updateSettings(store, patch);

  const boxes = new Map();
  const check = (key, label, extra = null) => {
    const box = el('input', {
      type: 'checkbox', id: `layer-${key}`, onchange: (e) => set({ [key]: e.target.checked }),
    });
    boxes.set(key, box);
    return el('label', { class: 'check' }, box, el('span', {}, label), extra);
  };

  const bortleText = el('span', { class: 'muted num' });
  const bortle = el('input', {
    type: 'range', id: 'layer-bortle', min: 1, max: 9, step: 1,
    oninput: (e) => set({ bortle: Number(e.target.value) }),
  });
  const limitText = el('span', { class: 'muted num' });
  const limit = el('input', {
    type: 'range', id: 'layer-limit', min: 1, max: 8.5, step: 0.5,
    oninput: (e) => set({ magnitudeLimit: Number(e.target.value) }),
  });
  const automatic = el('input', {
    type: 'checkbox', id: 'layer-limit-auto',
    onchange: (e) => set({ magnitudeLimit: e.target.checked ? null : Number(limit.value) }),
  });
  const eyepieceSelect = el('select', {
    id: 'layer-eyepiece',
    onchange: (e) => set({ eyepiece: e.target.value }),
  }, EYEPIECES.map((ep) => el('option', { value: ep.id }, ep.label)));

  const sensorControls = onSensorChange
    ? createSensorFrameControls({ onChange: onSensorChange })
    : null;
  const toolBtns = [];
  if (onExportPng) {
    toolBtns.push(el('button', {
      type: 'button', id: 'layer-export-png', class: 'layer-tool-btn',
      onclick: () => onExportPng(),
    }, 'Save PNG sky chart'));
  }
  if (onOpenHorizon) {
    toolBtns.push(el('button', {
      type: 'button', id: 'layer-horizon-import', class: 'layer-tool-btn',
      onclick: () => { overlays.close(); onOpenHorizon(); },
    }, 'Custom horizon…'));
  }
  const tourButtons = onStartTour
    ? TOURS.map((t) => el('button', {
      type: 'button', class: 'layer-tool-btn',
      onclick: () => { overlays.close(); onStartTour(t.id); },
    }, t.title))
    : [];

  const element = el('div', {
    id: 'layers', class: 'surface popover', role: 'dialog', 'aria-label': 'Layers',
  },
  LAYERS.map(({ key, label }) => check(key, label)),
  el('h3', { class: 'layer-heading' }, 'Lines and grids'),
  GRID_LAYERS.map(({ key, label }) => check(key, label)),
  el('div', { class: 'select-row' },
    el('label', { for: 'layer-eyepiece' }, 'Eyepiece / FOV frame'),
    eyepieceSelect),
  sensorControls ? el('h3', { class: 'layer-heading' }, 'Camera sensor FOV') : null,
  sensorControls?.element ?? null,
  el('div', { class: 'slider' },
    el('label', { for: 'layer-bortle' }, 'Light pollution (Bortle)'), bortleText, bortle),
  el('div', { class: 'slider' },
    el('label', { for: 'layer-limit' }, 'Faintest magnitude'), limitText, limit),
  el('label', { class: 'check' }, automatic, el('span', {}, 'Automatic magnitude limit')),
  check('nightVision', 'Night vision', el('kbd', {}, 'R')),
  toolBtns.length ? el('h3', { class: 'layer-heading' }, 'Tools') : null,
  toolBtns.length ? el('div', { class: 'layer-tools' }, toolBtns) : null,
  tourButtons.length ? el('h3', { class: 'layer-heading' }, 'Guided tours') : null,
  tourButtons.length ? el('div', { class: 'layer-tools' }, tourButtons) : null);
  root.append(element);

  function sync() {
    const s = settings();
    for (const [key, box] of boxes) box.checked = s[key];
    eyepieceSelect.value = s.eyepiece ?? 'off';
    bortle.value = s.bortle;
    setText(bortleText, `Class ${s.bortle}, simulated`);
    bortle.setAttribute('aria-valuetext', `Class ${s.bortle}, simulated`);
    const auto = s.magnitudeLimit === null;
    automatic.checked = auto;
    if (!auto) limit.value = s.magnitudeLimit;
    else if (!limit.dataset.ready) limit.value = 6.5;
    limit.dataset.ready = '1';
    setText(limitText, auto ? 'Automatic' : s.magnitudeLimit.toFixed(1));
  }

  store.subscribe(['settings'], sync);
  sync();
  overlays.register('layers', { element, opener });
}
