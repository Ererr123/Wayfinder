// Facts about the selection, drawn from the object registry and the sky model.
// Nothing here knows what kind of object it is showing.
import { vecToRaDec } from '../astro/frames.js';
import { CONSTELLATIONS } from '../data/constellations.js';
import { el, setText } from './dom.js';
import { formatInstant, formatRow } from './format.js';

const TICK_MS = 250;
const CONSTELLATION_NAMES = new Map(CONSTELLATIONS.map((c) => [c.abbr, c.name]));

export function initInspector({
  root, store, clock, objects, sky, horizontal, ofDate, modes, getFov, onZoomTo, getMoon, getLight,
  onPin, onMeasure, getRulerStatus, onClearRuler, onInspect3d,
}) {
  const title = el('h2', { id: 'star-name' });
  const also = el('p', { id: 'info-also', class: 'muted' });
  const zoomBtn = el('button', {
    type: 'button',
    id: 'info-zoom',
    onclick: () => {
      const { selection } = store.get();
      if (!selection || !onZoomTo) return;
      const targetFov = objects.get(selection.kind)?.framingFov?.(selection.id);
      if (!Number.isFinite(targetFov)) return;
      onZoomTo(selection, targetFov);
      syncZoom();
    },
  }, 'Zoom to');
  zoomBtn.hidden = true;
  const pinBtn = el('button', {
    type: 'button',
    id: 'info-pin',
    onclick: () => {
      const { selection } = store.get();
      if (selection && onPin) onPin(selection);
    },
  }, 'Pin custom name');
  pinBtn.hidden = !onPin;
  const measureBtn = el('button', {
    type: 'button',
    id: 'info-measure',
    onclick: () => {
      const { selection } = store.get();
      if (selection && onMeasure) onMeasure(selection);
      syncRuler();
    },
  }, 'Measure from here');
  measureBtn.hidden = !onMeasure;
  const inspect3dBtn = el('button', {
    type: 'button',
    id: 'info-inspect-3d',
    onclick: () => {
      const { selection } = store.get();
      if (selection && onInspect3d) onInspect3d(selection);
    },
  }, 'Inspect 3D');
  inspect3dBtn.hidden = !onInspect3d;
  const actionsRow = el('div', { id: 'info-actions' }, zoomBtn, inspect3dBtn, pinBtn, measureBtn);
  const rulerClear = el('button', {
    type: 'button',
    id: 'info-ruler-clear',
    onclick: () => {
      onClearRuler?.();
      syncRuler();
    },
  }, 'Clear');
  const rulerText = el('span', { class: 'num' });
  const rulerRow = el('p', { id: 'info-ruler', class: 'notice ruler-readout' }, rulerText, rulerClear);
  rulerRow.hidden = true;
  const notice = el('p', { id: 'info-notice', class: 'notice' });
  const close = el('button', {
    type: 'button', id: 'info-close', class: 'close', 'aria-label': 'Close',
    onclick: () => store.set({ selection: null }),
  }, '×');
  const group = (heading) => {
    const head = el('h3', {}, heading);
    const list = el('dl');
    return { head, list, keys: '', cells: [], node: el('section', {}, head, list) };
  };
  const object = group('Object');
  const position = group('Position');
  const events = group('Rise and set');
  const footer = el('p', { class: 'muted footnote' },
    'Rise and set allow for 34\' of refraction. Altitude does not.');
  const element = el('aside', {
    id: 'info-panel', class: 'surface', role: 'region', 'aria-label': 'Selected object',
  }, close, title, also, actionsRow, rulerRow, notice, object.node, position.node, events.node, footer);
  element.hidden = true;
  root.append(element);

  // rows: [label, text]. Cells are reused, so only changed text touches the DOM.
  function fill(target, rows) {
    const shown = rows.filter(([, text]) => text !== null && text !== undefined);
    const keys = shown.map(([label]) => label).join('|');
    if (keys !== target.keys) {
      target.keys = keys;
      target.cells = shown.map(([label]) => el('dd', { class: 'num' }));
      target.list.replaceChildren(...shown.map(([label], i) => el('div', { 'data-row': label },
        el('dt', {}, label), target.cells[i])));
    }
    shown.forEach(([, text], i) => setText(target.cells[i], text));
    target.node.hidden = shown.length === 0;
  }

  function instant(ms) {
    const { timeMode, lon } = store.get();
    return formatInstant(
      modes.fields(timeMode, ms, lon),
      modes.fields(timeMode, clock.utcMs(), lon),
    );
  }

  const v = [0, 0, 0];
  const radec = [0, 0];
  const date = [0, 0];
  const azAlt = [0, 0];

  function sharedRows(source, id) {
    if (!source.position(id, v)) return { altitude: null, rows: [] };
    const con = source.constellation(id);
    vecToRaDec(v, radec);
    ofDate(v, date);
    horizontal(v, azAlt);
    const row = (label, type, value) => [label, formatRow({ type, value }, instant)];
    return {
      altitude: azAlt[1],
      rows: [
        ['Constellation', CONSTELLATION_NAMES.get(con) ?? con],
        row('RA (J2000)', 'ra', radec[0]),
        row('Dec (J2000)', 'dec', radec[1]),
        row('RA (of date)', 'ra', date[0]),
        row('Dec (of date)', 'dec', date[1]),
        row('Altitude', 'angle', azAlt[1]),
        row('Azimuth', 'angle', azAlt[0]),
      ],
    };
  }

  function eventRows(e) {
    if (!e) return [];
    const at = (ms) => (ms === null || ms === undefined ? null : instant(ms));
    const transit = at(e.transitMs);
    let state = null;
    if (e.kind === 'circumpolar') state = 'Circumpolar';
    else if (e.kind === 'never') state = 'Never rises';
    return [
      ['Visibility', state],
      ['Rises', at(e.riseMs)],
      ['Transits', transit && `${transit} at ${e.transitAltDeg.toFixed(1)}°`],
      ['Sets', at(e.setMs)],
    ];
  }

  let shownAt = 0;
  let currentTitle = '';
  let currentAltitude = null;
  let lastCanZoom = false;

  function syncZoom() {
    const { selection } = store.get();
    if (!selection || !getFov || !onZoomTo) {
      if (lastCanZoom || !zoomBtn.hidden) {
        zoomBtn.hidden = true;
        lastCanZoom = false;
      }
      return;
    }
    const targetFov = objects.get(selection.kind)?.framingFov?.(selection.id);
    const fov = getFov();
    const canZoom = Number.isFinite(targetFov)
      && Number.isFinite(fov)
      && fov > targetFov + 1e-3
      && currentAltitude !== null
      && currentAltitude > 0;
    if (canZoom !== lastCanZoom || zoomBtn.hidden === canZoom) {
      zoomBtn.hidden = !canZoom;
      lastCanZoom = canZoom;
    }
    if (canZoom) {
      const label = `Zoom to ${currentTitle}`;
      if (zoomBtn.getAttribute('aria-label') !== label) zoomBtn.setAttribute('aria-label', label);
    }
  }

  function syncRuler() {
    if (!getRulerStatus) {
      rulerRow.hidden = true;
      return;
    }
    const status = getRulerStatus();
    if (!status) {
      rulerRow.hidden = true;
      setText(measureBtn, 'Measure from here');
      return;
    }
    rulerRow.hidden = false;
    setText(rulerText, status.text);
    setText(measureBtn, status.buttonLabel ?? 'Measure from here');
  }

  function refresh() {
    shownAt = performance.now();
    const { selection, lat, lon, timeMode, settings } = store.get();
    const moon = getMoon?.() ?? null;
    const light = getLight?.() ?? null;
    const env = {
      utcMs: sky.utcMs,
      latDeg: lat,
      lonDeg: lon,
      sky,
      bortle: settings?.bortle,
      ...(moon ? { moon } : null),
      ...(light && light.moonNl !== undefined ? { moonNl: light.moonNl } : null),
    };
    const info = objects.describe(selection, env);
    element.hidden = !info;
    root.toggleAttribute('data-inspector', Boolean(info));
    if (!info) {
      currentTitle = '';
      currentAltitude = null;
      syncZoom();
      syncRuler();
      return;
    }

    const source = objects.get(selection.kind);
    currentTitle = info.title.name;
    setText(title, currentTitle);
    setText(also, info.title.also.join(' · '));
    also.hidden = info.title.also.length === 0;
    const hasPos = Boolean(source.position(selection.id, v));
    pinBtn.hidden = !onPin || !hasPos;
    if (!pinBtn.hidden) setText(pinBtn, selection.kind === 'pin' ? 'Edit pin' : 'Pin custom name');
    measureBtn.hidden = !onMeasure || !hasPos;
    const canInspect = Boolean(onInspect3d)
      && (selection.kind === 'star' || selection.kind === 'body' || selection.kind === 'smallbody'
        || selection.kind === 'dso' || selection.kind === 'exotic' || selection.kind === 'exosystem');
    inspect3dBtn.hidden = !canInspect;
    const shared = sharedRows(source, selection.id);
    currentAltitude = shared.altitude;
    const below = info.events !== null && shared.altitude !== null && shared.altitude < 0;
    const text = [below ? 'Below the horizon' : null, info.notice].filter(Boolean).join('. ');
    setText(notice, text);
    notice.hidden = !text;
    syncZoom();
    syncRuler();

    const [constellation, ...rest] = shared.rows;
    const showConstellation = constellation && info.events !== null;
    fill(object, [...(showConstellation ? [constellation] : []),
      ...info.rows.map((r) => [r.label, formatRow(r, instant)])]);
    fill(position, info.events === null ? [] : rest);
    setText(events.head, `Rise and set, ${modes.label(timeMode, clock.utcMs())}`);
    fill(events, eventRows(info.events));
    footer.hidden = events.node.hidden;
  }

  store.subscribe(['selection', 'lat', 'lon', 'time', 'timeMode', 'settings'], (state, changed) => {
    if (changed.includes('selection')) element.scrollTop = 0;
    refresh();
    // The sky model catches up on the next frame.
    setTimeout(refresh, 60);
  });
  setInterval(() => {
    if (element.hidden) return;
    syncZoom();
    const interval = Math.abs(store.get().time.rate) > 10 ? TICK_MS : 1000;
    if (performance.now() - shownAt >= interval - 20) refresh();
  }, TICK_MS);
  refresh();
  return { refresh };
}
