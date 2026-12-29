// "Share this view": shows everything a link gives away before it can be copied.
import { azAltToWorld, vecToRaDec } from '../astro/frames.js';
import { createSkyModel } from '../astro/sky-model.js';
import { lmtFields } from '../astro/time.js';
import { buildLink, recentre } from '../state/share-link.js';
import { el, setText } from './dom.js';
import { GRID_LAYERS, LAYERS } from './layers.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
const LAYER_NAMES = new Map([
  ...LAYERS.map(({ key, label }) => [key, label]),
  ...GRID_LAYERS.map(({ key, label }) => [key, label]),
  ['stars', 'Stars'],
  ['nightVision', 'Night vision'],
]);

const round2 = (v) => Math.round(v * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');

// snapshot: { utcMs, rate, lat, lon, az, alt, fov, select, settings }. Adds the J2000 centre
// of the view, and moves az and alt so that the rounded site still frames the same stars.
export function linkState(snapshot) {
  const { utcMs, lat, lon, az, alt } = snapshot;
  const matrixAt = (latDeg, lonDeg) => {
    const model = createSkyModel();
    model.update(utcMs, latDeg, lonDeg);
    return model.state.eqjToWorld;
  };
  const exact = matrixAt(lat, lon);
  const world = azAltToWorld(az, alt, [0, 0, 0]);
  // A rotation, so its transpose turns world back into J2000.
  const eqj = [0, 1, 2].map((c) => exact[c] * world[0] + exact[3 + c] * world[1] + exact[6 + c] * world[2]);
  const [raHours, decDeg] = vecToRaDec(eqj, [0, 0]);
  return {
    ...snapshot,
    ...recentre({ az, alt }, exact, matrixAt(round2(lat), round2(lon))),
    raHours,
    decDeg,
  };
}

function instantText(utcMs) {
  const f = lmtFields(utcMs, 0);
  return `${f.day} ${MONTHS[f.month - 1]} ${f.year}, ${pad(f.hour)}:${pad(f.min)}:${pad(f.sec)} UTC`;
}

export function layersText({ bortle, magnitudeLimit, ...flags }) {
  const words = (key) => key.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)
    .replace(/^./, (c) => c.toUpperCase());
  const on = Object.entries(flags)
    .filter(([, value]) => value === true)
    .map(([key]) => LAYER_NAMES.get(key) ?? words(key));
  const limit = magnitudeLimit === null || magnitudeLimit === undefined
    ? 'automatic' : magnitudeLimit.toFixed(1);
  return `${on.length ? on.join(', ') : 'None on'}. Light pollution class ${bortle}, faintest magnitude ${limit}.`;
}

// The builder's list, in words. A location left out is said, not silently missing.
export function contentRows(contents, state, { selectionName = null } = {}) {
  const rows = contents.map(({ label, value }) => {
    if (label === 'Time') return { label, value: instantText(state.utcMs) };
    if (label === 'Layers') return { label, value: layersText(state.settings) };
    if (label === 'Selected object') return { label, value: selectionName ?? value };
    return { label, value };
  });
  if (!rows.some((row) => row.label === 'Location')) {
    rows.splice(1, 0, { label: 'Location', value: 'Not included' });
  }
  return rows;
}

// Opened from disk, the builder returns a bare query: there is no address to hand on.
export const isAddress = (url) => !url.startsWith('?');

export const COPIED = 'Link copied.';
export const COPY_BY_HAND = 'Press Ctrl+C to copy.';

// false when the clipboard is missing or refuses.
export async function copyText(text, clipboard) {
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function initShare({
  root, opener, store, clock, objects, view, overlays,
  base = () => window.location.href, clipboard = () => navigator.clipboard,
}) {
  let snapshot = null; // taken when the dialog opens; the clock runs on without it
  let selectionName = null;

  const list = el('dl', { id: 'share-contents' });
  const include = el('input', { type: 'checkbox', id: 'share-location', onchange: () => write() });
  const field = el('input', {
    type: 'text', id: 'share-link', readonly: true, 'aria-label': 'Link',
    onfocus: () => field.select(),
  });
  const copy = el('button', {
    type: 'button', id: 'share-copy',
    async onclick() {
      if (await copyText(field.value, clipboard())) {
        setText(status, COPIED);
        return;
      }
      field.focus();
      field.select();
      setText(status, COPY_BY_HAND);
    },
  }, 'Copy link');
  const status = el('p', { class: 'status', role: 'status' });
  const offline = el('p', { class: 'footnote muted' },
    'Opened from a file, so there is no address to share. These are the settings a hosted copy would read.');

  const element = el('div', {
    id: 'share', class: 'surface dialog', role: 'dialog', 'aria-label': 'Share this view',
  },
  el('button', { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => overlays.close() }, '×'),
  el('h2', {}, 'Share this view'),
  list,
  el('label', { class: 'check' }, include, el('span', {}, 'Include location, rounded to about 1 km')),
  el('div', { class: 'row' }, field, copy),
  offline,
  status);
  root.append(element);

  function write() {
    const { url, contents } = buildLink(base(), snapshot, { location: include.checked ? 'rounded' : 'none' });
    list.replaceChildren(...contentRows(contents, snapshot, { selectionName })
      .map(({ label, value }) => el('div', {}, el('dt', {}, label), el('dd', {}, value))));
    field.value = url;
    copy.hidden = !isAddress(url);
    offline.hidden = isAddress(url);
    setText(status, '');
  }

  overlays.register('share', {
    element,
    opener,
    modal: true,
    onOpen() {
      const { time, lat, lon, selection, settings } = store.get();
      const { az, alt, fov } = view.camera.getView({});
      selectionName = selection ? objects.get(selection.kind)?.title(selection.id)?.name ?? null : null;
      snapshot = linkState({
        utcMs: clock.utcMs(), rate: time.rate, lat, lon, az, alt, fov,
        select: objects.token(selection), settings,
      });
      include.checked = true;
      write();
    },
  });
}
