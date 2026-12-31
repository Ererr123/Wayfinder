// Astrophotography camera sensor + focal length framing rectangle overlay.
// Pure rectilinear FOV math plus a zero-WebGL SVG hairline reticle overlay matching
// Wayfinder's neutral obsidian-hairline aesthetic and nightVision mode.
import { DEG } from '../astro/frames.js';
import { el, setText } from './dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const OVERFLOW_LIMIT = 1.45;
const RAD_TO_DEG = 180 / Math.PI;
const MONO_FONT = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace";

export const SENSORS = Object.freeze([
  Object.freeze({ id: 'ff35', label: 'Full-frame 35mm', widthMm: 36.0, heightMm: 24.0 }),
  Object.freeze({ id: 'apsc', label: 'APS-C', widthMm: 23.5, heightMm: 15.6 }),
  Object.freeze({ id: 'mft', label: 'Micro 4/3', widthMm: 17.3, heightMm: 13.0 }),
  Object.freeze({ id: 'imx571', label: 'IMX571', widthMm: 23.5, heightMm: 15.7 }),
  Object.freeze({ id: 'imx585', label: 'IMX585', widthMm: 11.136, heightMm: 6.264 }),
]);

export const SENSOR_IDS = Object.freeze(SENSORS.map((s) => s.id));
export const FOCAL_LENGTHS = Object.freeze([135, 200, 400, 600, 800, 1000, 1500, 2000]);

const SENSOR_BY_ID = new Map(SENSORS.map((s) => [s.id, s]));

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

export function getSensor(sensorOrId) {
  if (!sensorOrId) return null;
  if (typeof sensorOrId === 'string') return SENSOR_BY_ID.get(sensorOrId) ?? null;
  const { widthMm, heightMm } = sensorOrId;
  if (Number.isFinite(widthMm) && widthMm > 0 && Number.isFinite(heightMm) && heightMm > 0) {
    return sensorOrId;
  }
  return null;
}

// Rectilinear angular FOV in degrees: 2 * atan(sensorSize / (2 * focalLength)).
export function computeSensorFov(sensorOrId, focalLengthMm, { rotated = false } = {}) {
  const sensor = getSensor(sensorOrId);
  const fl = Number(focalLengthMm);
  if (!sensor || !Number.isFinite(fl) || fl <= 0) return null;
  const wMm = rotated ? sensor.heightMm : sensor.widthMm;
  const hMm = rotated ? sensor.widthMm : sensor.heightMm;
  const diagMm = Math.hypot(wMm, hMm);
  const widthDeg = 2 * Math.atan(wMm / (2 * fl)) * RAD_TO_DEG;
  const heightDeg = 2 * Math.atan(hMm / (2 * fl)) * RAD_TO_DEG;
  const diagonalDeg = 2 * Math.atan(diagMm / (2 * fl)) * RAD_TO_DEG;
  return {
    sensor,
    focalLengthMm: fl,
    rotated: Boolean(rotated),
    widthDeg,
    heightDeg,
    diagonalDeg,
    aspectRatio: wMm / hMm,
  };
}

// Formats an angular span cleanly in degrees, arcminutes, or arcseconds.
// Rounds before selecting the unit so 59.96" renders as 1.0' and 59.96' as 1.0°.
export function formatFovAngle(deg) {
  const value = Number(deg);
  if (!Number.isFinite(value) || value < 0) return '';
  const totalArcmin = value * 60;
  const arcsec = Math.round(totalArcmin * 600) / 10;
  if (arcsec < 60) return `${arcsec.toFixed(1)}"`;
  const arcmin = Math.round(totalArcmin * 10) / 10;
  if (arcmin < 60) return `${arcmin.toFixed(1)}'`;
  return `${(Math.round(value * 100) / 100).toFixed(value >= 10 ? 1 : 2)}°`;
}

export function formatSensorReadout(fov) {
  if (!fov) return '';
  return `${formatFovAngle(fov.widthDeg)} × ${formatFovAngle(fov.heightDeg)}`;
}

export function angularToPx(angDeg, camFovDeg, viewportHeightPx) {
  const camTan = Math.tan((camFovDeg / 2) * DEG);
  if (!(camTan > 0) || !Number.isFinite(camTan)) return NaN;
  return (2 * Math.tan((angDeg / 2) * DEG) * (viewportHeightPx / 2)) / camTan;
}

function buildCornerBracketPath(x, y, rw, rh, k) {
  const x2 = x + rw;
  const y2 = y + rh;
  return [
    `M${x.toFixed(2)},${(y + k).toFixed(2)}v${(-k).toFixed(2)}h${k.toFixed(2)}`,
    `M${(x2 - k).toFixed(2)},${y.toFixed(2)}h${k.toFixed(2)}v${k.toFixed(2)}`,
    `M${x.toFixed(2)},${(y2 - k).toFixed(2)}v${k.toFixed(2)}h${k.toFixed(2)}`,
    `M${(x2 - k).toFixed(2)},${y2.toFixed(2)}h${k.toFixed(2)}v${(-k).toFixed(2)}`,
  ].join('');
}

export function createSensorFrameOverlay(root) {
  const svg = svgEl('svg', { 'aria-hidden': 'true' });
  Object.assign(svg.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    display: 'block',
    color: 'var(--ink, #e8eaed)',
    pointerEvents: 'none',
  });

  const frameRect = svgEl('rect', {
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1',
    'stroke-opacity': '0.32',
    'stroke-dasharray': '4 4',
  });
  const brackets = svgEl('path', {
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.25',
    'stroke-opacity': '0.92',
  });
  const centerTick = svgEl('path', {
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1',
    'stroke-opacity': '0.55',
  });
  svg.append(frameRect, brackets, centerTick);

  const readoutTitle = el('span', {});
  const readoutDims = el('span', { class: 'num' });
  readoutDims.style.fontFamily = MONO_FONT;
  readoutDims.style.fontVariantNumeric = 'tabular-nums';

  const readout = el('div', { id: 'sensor-frame-readout' }, readoutTitle, readoutDims);
  Object.assign(readout.style, {
    position: 'absolute',
    left: '50%',
    transform: 'translateX(-50%)',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    maxWidth: 'calc(100vw - 24px)',
    padding: '3px 8px',
    fontSize: '11px',
    lineHeight: '1.35',
    color: 'var(--ink, #e8eaed)',
    background: 'rgba(11, 13, 18, 0.84)',
    border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
    borderRadius: '4px',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
  });

  const badge = el('div', { class: 'muted num' });
  Object.assign(badge.style, {
    position: 'absolute',
    left: '50%',
    bottom: '72px',
    transform: 'translateX(-50%)',
    maxWidth: 'calc(100vw - 24px)',
    padding: '3px 8px',
    fontSize: '11px',
    fontFamily: MONO_FONT,
    fontVariantNumeric: 'tabular-nums',
    color: 'var(--ink, #e8eaed)',
    background: 'var(--surface, #0b0d12)',
    border: '1px solid var(--line, rgba(255, 255, 255, 0.12))',
    borderRadius: '4px',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
  });

  const element = el('div', { id: 'sensor-frame-overlay', 'aria-hidden': 'true' }, svg, readout, badge);
  Object.assign(element.style, {
    position: 'fixed',
    inset: '0',
    overflow: 'hidden',
    pointerEvents: 'none',
  });
  element.hidden = true;
  root?.append?.(element);

  let lastKey = '';

  function applyPalette(nightVision) {
    if (nightVision) {
      svg.style.color = '#ea0000';
      readout.style.color = '#ea0000';
      readout.style.background = '#000000';
      readout.style.borderColor = 'rgba(234, 0, 0, 0.35)';
      badge.style.color = '#ea0000';
      badge.style.background = '#000000';
      badge.style.borderColor = 'rgba(234, 0, 0, 0.35)';
    } else {
      svg.style.color = 'var(--ink, #e8eaed)';
      readout.style.color = 'var(--ink, #e8eaed)';
      readout.style.background = 'rgba(11, 13, 18, 0.84)';
      readout.style.borderColor = 'var(--line, rgba(255, 255, 255, 0.12))';
      badge.style.color = 'var(--ink, #e8eaed)';
      badge.style.background = 'var(--surface, #0b0d12)';
      badge.style.borderColor = 'var(--line, rgba(255, 255, 255, 0.12))';
    }
  }

  function clear() {
    lastKey = '';
    element.hidden = true;
  }

  function update(config, camFovDeg, width, height) {
    const sensorId = config?.sensorId ?? null;
    const focalLengthMm = Number(config?.focalLengthMm);
    const rotated = Boolean(config?.rotated);
    const nightVision = Boolean(config?.nightVision);
    const w = Math.max(0, Math.round(width || 0));
    const h = Math.max(0, Math.round(height || 0));
    const camFov = Number(camFovDeg);

    if (!sensorId || sensorId === 'off' || !(camFov > 0 && camFov < 180) || w <= 0 || h <= 0) {
      clear();
      return null;
    }

    const fov = computeSensorFov(sensorId, focalLengthMm, { rotated });
    if (!fov) {
      clear();
      return null;
    }

    const key = `${sensorId}:${fov.focalLengthMm}:${rotated ? 1 : 0}:${nightVision ? 1 : 0}:${camFov.toFixed(4)}:${w}x${h}`;
    if (key === lastKey) return fov;
    lastKey = key;

    applyPalette(nightVision);

    const rw = angularToPx(fov.widthDeg, camFov, h);
    const rh = angularToPx(fov.heightDeg, camFov, h);
    if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) {
      element.hidden = true;
      return fov;
    }

    const titleText = config?.label ?? `${fov.sensor.label} · ${fov.focalLengthMm} mm`;
    const dimsText = formatSensorReadout(fov);
    element.hidden = false;

    if (rw > w * OVERFLOW_LIMIT || rh > h * OVERFLOW_LIMIT) {
      svg.style.display = 'none';
      readout.hidden = true;
      badge.hidden = false;
      setText(badge, `${titleText}  ${dimsText} · wider than view`);
      return fov;
    }

    const cx = w / 2;
    const cy = h / 2;
    const x = cx - rw / 2;
    const y = cy - rh / 2;
    const k = Math.min(18, Math.max(4, Math.min(rw, rh) * 0.18));

    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.style.display = 'block';
    frameRect.setAttribute('x', x.toFixed(2));
    frameRect.setAttribute('y', y.toFixed(2));
    frameRect.setAttribute('width', rw.toFixed(2));
    frameRect.setAttribute('height', rh.toFixed(2));
    brackets.setAttribute('d', buildCornerBracketPath(x, y, rw, rh, k));

    if (Math.min(rw, rh) >= 24) {
      const ch = Math.min(6, Math.min(rw, rh) * 0.12);
      centerTick.setAttribute('d', [
        `M${(cx - ch).toFixed(2)},${cy.toFixed(2)}h${(2 * ch).toFixed(2)}`,
        `M${cx.toFixed(2)},${(cy - ch).toFixed(2)}v${(2 * ch).toFixed(2)}`,
      ].join(''));
      centerTick.style.display = 'block';
    } else {
      centerTick.style.display = 'none';
    }

    const topPx = Math.min(h - 92, Math.max(56, y + rh + 10));
    readout.style.top = `${topPx.toFixed(1)}px`;
    readout.hidden = false;
    badge.hidden = true;
    setText(readoutTitle, titleText);
    setText(readoutDims, dimsText);
    return fov;
  }

  return { element, update, clear };
}

export function createSensorFrameControls({ initial = {}, onChange } = {}) {
  let state = {
    sensorId: initial.sensorId ?? 'off',
    focalLengthMm: Number.isFinite(Number(initial.focalLengthMm)) ? Number(initial.focalLengthMm) : 400,
    rotated: Boolean(initial.rotated),
  };

  const sensorSelect = el(
    'select',
    {
      id: 'sensor-frame-select',
      'aria-label': 'Camera sensor preset',
      onchange: () => {
        state = { ...state, sensorId: sensorSelect.value };
        sync();
        onChange?.(getState());
      },
    },
    el('option', { value: 'off' }, 'Off'),
    ...SENSORS.map((s) => el('option', { value: s.id }, s.label)),
  );
  sensorSelect.value = state.sensorId;

  const focalSelect = el(
    'select',
    {
      id: 'sensor-focal-select',
      'aria-label': 'Focal length in millimetres',
      onchange: () => {
        state = { ...state, focalLengthMm: Number(focalSelect.value) };
        sync();
        onChange?.(getState());
      },
    },
    ...FOCAL_LENGTHS.map((mm) => el('option', { value: String(mm) }, `${mm} mm`)),
  );
  focalSelect.value = String(state.focalLengthMm);

  const rotateBtn = el(
    'button',
    {
      type: 'button',
      id: 'sensor-rotate-btn',
      'aria-pressed': String(state.rotated),
      onclick: () => {
        state = { ...state, rotated: !state.rotated };
        sync();
        onChange?.(getState());
      },
    },
    'Rotate 90°',
  );

  const readout = el('span', { class: 'muted num' });
  readout.style.fontFamily = MONO_FONT;
  readout.style.fontVariantNumeric = 'tabular-nums';
  readout.style.fontSize = '11px';

  const row = el('div', { class: 'sensor-frame-controls' }, sensorSelect, focalSelect, rotateBtn, readout);
  Object.assign(row.style, {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '8px',
  });

  function sync() {
    const active = state.sensorId !== 'off';
    focalSelect.disabled = !active;
    rotateBtn.disabled = !active;
    rotateBtn.setAttribute('aria-pressed', String(state.rotated));
    const fov = active ? computeSensorFov(state.sensorId, state.focalLengthMm, { rotated: state.rotated }) : null;
    setText(readout, fov ? formatSensorReadout(fov) : 'Frame off');
  }

  function getState() {
    return { ...state };
  }

  function setState(next) {
    state = {
      sensorId: next?.sensorId ?? 'off',
      focalLengthMm: Number.isFinite(Number(next?.focalLengthMm)) ? Number(next.focalLengthMm) : state.focalLengthMm,
      rotated: Boolean(next?.rotated),
    };
    sensorSelect.value = state.sensorId;
    focalSelect.value = String(state.focalLengthMm);
    sync();
  }

  sync();
  return { element: row, getState, setState };
}
