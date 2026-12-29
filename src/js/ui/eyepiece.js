// Zero-WebGL HUD reticle overlay scaled to true angular FOV via pinhole projection.
import { DEG } from '../astro/frames.js';
import { el, setText } from './dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const OVERFLOW_LIMIT = 1.4;

export const EYEPIECES = [
  { id: 'off', label: 'Off' },
  { id: 'bino7x50', label: '7×50 binoculars (7.1°)', shape: 'circle', fovDeg: 7.1 },
  { id: 'dob25', label: '8" Dobsonian · 25 mm (1.0°)', shape: 'circle', fovDeg: 1.0 },
  { id: 'dob10', label: '8" Dobsonian · 10 mm (0.4°)', shape: 'circle', fovDeg: 0.4 },
  { id: 'ff200', label: 'Full-frame 200 mm (10.3° × 6.9°)', shape: 'rect', wDeg: 10.3, hDeg: 6.9 },
  { id: 'ff600', label: 'Full-frame 600 mm (3.4° × 2.3°)', shape: 'rect', wDeg: 3.4, hDeg: 2.3 },
];

export const EYEPIECE_IDS = new Set(EYEPIECES.map((e) => e.id));

const BY_ID = new Map(EYEPIECES.map((e) => [e.id, e]));

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function angularToPx(angDeg, camFovDeg, height) {
  const camTan = Math.tan((camFovDeg / 2) * DEG);
  if (!(camTan > 0) || !Number.isFinite(camTan)) return NaN;
  return 2 * Math.tan((angDeg / 2) * DEG) * (height / 2) / camTan;
}

export function createEyepieceOverlay(root) {
  const svg = svgEl('svg', { 'aria-hidden': 'true' });
  Object.assign(svg.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    display: 'block',
    color: 'var(--ink)',
    pointerEvents: 'none',
  });

  const circle = svgEl('circle', {
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1',
    'stroke-opacity': '0.78',
  });
  const rect = svgEl('rect', {
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1',
    'stroke-opacity': '0.45',
  });
  const ticks = svgEl('path', {
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1',
    'stroke-opacity': '0.92',
  });
  svg.append(circle, rect, ticks);

  const label = el('div', { class: 'num' });
  Object.assign(label.style, {
    position: 'absolute',
    left: '50%',
    transform: 'translateX(-50%)',
    padding: '2px 7px',
    fontSize: '11px',
    lineHeight: '1.3',
    color: 'var(--ink)',
    opacity: '0.88',
    background: 'rgba(11, 13, 18, 0.72)',
    border: '1px solid var(--line)',
    borderRadius: '4px',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
  });

  const badge = el('div', { class: 'muted num' });
  Object.assign(badge.style, {
    position: 'absolute',
    left: '50%',
    bottom: '68px',
    transform: 'translateX(-50%)',
    padding: '3px 8px',
    fontSize: '11px',
    background: 'var(--surface)',
    border: '1px solid var(--line)',
    borderRadius: '4px',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
  });

  const element = el('div', { id: 'eyepiece-overlay', 'aria-hidden': 'true' }, svg, label, badge);
  Object.assign(element.style, {
    position: 'fixed',
    inset: '0',
    overflow: 'hidden',
    pointerEvents: 'none',
  });
  element.hidden = true;
  root.append(element);

  let lastId = 'off';
  let lastFov = NaN;
  let lastW = 0;
  let lastH = 0;

  function update(id, camFovDeg, width, height) {
    const safeId = EYEPIECE_IDS.has(id) ? id : 'off';
    const w = Math.max(0, Math.round(width || 0));
    const h = Math.max(0, Math.round(height || 0));
    const fov = Number(camFovDeg);

    if (
      safeId === lastId
      && w === lastW
      && h === lastH
      && (safeId === 'off' || (Number.isFinite(fov) && Math.abs(fov - lastFov) < 1e-4))
    ) {
      return;
    }

    lastId = safeId;
    lastFov = fov;
    lastW = w;
    lastH = h;

    const spec = BY_ID.get(safeId);
    if (!spec || spec.id === 'off' || !(fov > 0 && fov < 180) || w <= 0 || h <= 0) {
      element.hidden = true;
      return;
    }

    element.hidden = false;
    const cx = w / 2;
    const cy = h / 2;

    if (spec.shape === 'circle') {
      const diameter = angularToPx(spec.fovDeg, fov, h);
      if (!Number.isFinite(diameter) || diameter <= 0) {
        element.hidden = true;
        return;
      }
      if (diameter > w * OVERFLOW_LIMIT || diameter > h * OVERFLOW_LIMIT) {
        svg.style.display = 'none';
        label.hidden = true;
        badge.hidden = false;
        setText(badge, `${spec.label} · wider than view`);
        return;
      }

      const r = diameter / 2;
      const tickLen = Math.min(8, r * 0.25);
      const chGap = r > 12 ? 3 : 0;
      const chArm = r > 12 ? Math.min(6, Math.max(2, r * 0.12)) : 0;

      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.style.display = 'block';
      circle.setAttribute('cx', cx.toFixed(2));
      circle.setAttribute('cy', cy.toFixed(2));
      circle.setAttribute('r', r.toFixed(2));
      circle.style.display = 'block';
      rect.style.display = 'none';

      const parts = [
        // Rim ticks at N, E, S, W.
        `M${cx.toFixed(2)},${(cy - r).toFixed(2)}v${tickLen.toFixed(2)}`,
        `M${cx.toFixed(2)},${(cy + r).toFixed(2)}v${(-tickLen).toFixed(2)}`,
        `M${(cx - r).toFixed(2)},${cy.toFixed(2)}h${tickLen.toFixed(2)}`,
        `M${(cx + r).toFixed(2)},${cy.toFixed(2)}h${(-tickLen).toFixed(2)}`,
      ];
      if (r > chGap + chArm + 4) {
        parts.push(
          `M${(cx - chGap - chArm).toFixed(2)},${cy.toFixed(2)}h${chArm.toFixed(2)}`,
          `M${(cx + chGap).toFixed(2)},${cy.toFixed(2)}h${chArm.toFixed(2)}`,
          `M${cx.toFixed(2)},${(cy - chGap - chArm).toFixed(2)}v${chArm.toFixed(2)}`,
          `M${cx.toFixed(2)},${(cy + chGap).toFixed(2)}v${chArm.toFixed(2)}`,
        );
      }
      ticks.setAttribute('d', parts.join(''));

      const topPx = Math.min(h - 92, Math.max(56, cy + r + 8));
      label.style.top = `${topPx.toFixed(1)}px`;
      label.hidden = false;
      badge.hidden = true;
      setText(label, spec.label);
      return;
    }

    // Rectangular sensor/lens frame.
    const rw = angularToPx(spec.wDeg, fov, h);
    const rh = angularToPx(spec.hDeg, fov, h);
    if (!Number.isFinite(rw) || !Number.isFinite(rh) || rw <= 0 || rh <= 0) {
      element.hidden = true;
      return;
    }
    if (rw > w * OVERFLOW_LIMIT || rh > h * OVERFLOW_LIMIT) {
      svg.style.display = 'none';
      label.hidden = true;
      badge.hidden = false;
      setText(badge, `${spec.label} · wider than view`);
      return;
    }

    const x = cx - rw / 2;
    const y = cy - rh / 2;
    const k = Math.min(14, Math.max(4, Math.min(rw, rh) * 0.16));

    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.style.display = 'block';
    circle.style.display = 'none';
    rect.setAttribute('x', x.toFixed(2));
    rect.setAttribute('y', y.toFixed(2));
    rect.setAttribute('width', rw.toFixed(2));
    rect.setAttribute('height', rh.toFixed(2));
    rect.style.display = 'block';

    const parts = [
      // Four crisp corner L-brackets.
      `M${x.toFixed(2)},${(y + k).toFixed(2)}v${(-k).toFixed(2)}h${k.toFixed(2)}`,
      `M${(x + rw - k).toFixed(2)},${y.toFixed(2)}h${k.toFixed(2)}v${k.toFixed(2)}`,
      `M${x.toFixed(2)},${(y + rh - k).toFixed(2)}v${k.toFixed(2)}h${k.toFixed(2)}`,
      `M${(x + rw - k).toFixed(2)},${(y + rh).toFixed(2)}h${k.toFixed(2)}v${(-k).toFixed(2)}`,
    ];
    ticks.setAttribute('d', parts.join(''));

    const topPx = Math.min(h - 92, Math.max(56, y + rh + 8));
    label.style.top = `${topPx.toFixed(1)}px`;
    label.hidden = false;
    badge.hidden = true;
    setText(label, spec.label);
  }

  return { element, update };
}
