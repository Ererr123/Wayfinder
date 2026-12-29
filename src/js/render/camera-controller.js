import { DEG } from '../astro/frames.js';

const ALT_MIN = -10;
const ALT_MAX = 90;
const FOV_MIN = 10;
const FOV_MAX = 90;
const TAP_SLOP_PX = 5.5;
const WHEEL_DEG_PER_PX = 0.04;
const WHEEL_LINE_PX = 33; // for browsers that report wheel deltas in lines
const SLEW_MS = 600;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - 4 * (1 - t) ** 3);

// motion: { reduced, frozen }, read live; either one makes every slew instant.
export function createCameraController({ canvas, camera, motion, onTap }) {
  let az = 180;
  let alt = 25;
  let fov = 70;
  let pointerId = null;
  let lastX = 0;
  let lastY = 0;
  let downX = 0;
  let downY = 0;
  let moved = false;
  let slew = null; // { az, alt, dAz, dAlt, start }

  const controller = {
    version: 0,
    getView(out = {}) {
      out.az = az;
      out.alt = alt;
      out.fov = fov;
      return out;
    },
    setView(view) {
      slew = null;
      apply(view.az ?? az, view.alt ?? alt, view.fov ?? fov);
    },
    // Eases to put (az, alt) at height screenY (fraction of the viewport, 0 = top).
    slewTo(targetAz, targetAlt, { screenY = 0.5 } = {}) {
      if (!Number.isFinite(targetAz) || !Number.isFinite(targetAlt)) return;
      const offset = Math.atan((1 - 2 * screenY) * Math.tan((fov / 2) * DEG)) / DEG;
      const aimAlt = clamp(targetAlt - offset, ALT_MIN, ALT_MAX);
      const dAz = ((((targetAz - az + 180) % 360) + 360) % 360) - 180; // the short way round
      if (motion?.reduced || motion?.frozen) {
        slew = null;
        apply(az + dAz, aimAlt, fov);
      } else {
        slew = { az, alt, dAz, dAlt: aimAlt - alt, start: null };
      }
    },
    panBy(dAzDeg, dAltDeg) {
      if (!Number.isFinite(dAzDeg) || !Number.isFinite(dAltDeg)) return;
      slew = null;
      apply(az + dAzDeg, alt + dAltDeg, fov);
    },
    // Multiplies the field of view: below 1 zooms in.
    zoomBy(factor) {
      if (factor > 0) apply(az, alt, fov * factor);
    },
    isMoving: () => slew !== null || (pointerId !== null && moved),
    // Advances animation; the renderer calls it with the frame timestamp.
    update(timestampMs) {
      if (!slew) return;
      slew.start ??= timestampMs;
      const t = clamp((timestampMs - slew.start) / SLEW_MS, 0, 1);
      const k = easeInOut(t);
      apply(slew.az + slew.dAz * k, slew.alt + slew.dAlt * k, fov);
      if (t === 1) slew = null;
    },
  };

  function apply(nextAz, nextAlt, nextFov) {
    const a = ((nextAz % 360) + 360) % 360;
    const h = clamp(nextAlt, ALT_MIN, ALT_MAX);
    const f = clamp(nextFov, FOV_MIN, FOV_MAX);
    if (a === az && h === alt && f === fov && controller.version > 0) return;
    az = a;
    alt = h;
    fov = f;
    // Yaw then pitch; compass azimuth turns clockwise, three.js yaw anticlockwise.
    camera.rotation.set(alt * DEG, -az * DEG, 0);
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    controller.version++;
  }

  camera.rotation.order = 'YXZ';
  apply(az, alt, fov);

  function end() {
    pointerId = null;
    canvas.classList.remove('dragging');
  }

  canvas.addEventListener('pointerdown', (e) => {
    slew = null;
    if (pointerId !== null || e.button !== 0) return;
    pointerId = e.pointerId;
    lastX = downX = e.clientX;
    lastY = downY = e.clientY;
    moved = false;
    canvas.setPointerCapture(pointerId);
    canvas.classList.add('dragging');
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointerId) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) >= TAP_SLOP_PX) moved = true;
    // Grab convention: the sky follows the pointer on both axes.
    const degPerPx = fov / canvas.clientHeight;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    apply(az - (dx * degPerPx) / Math.max(Math.cos(alt * DEG), 0.2), alt + dy * degPerPx, fov);
  });

  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pointerId) return;
    end();
    if (!moved) onTap?.(e.clientX, e.clientY, e.pointerType);
  });
  canvas.addEventListener('pointercancel', (e) => { if (e.pointerId === pointerId) end(); });
  canvas.addEventListener('lostpointercapture', (e) => { if (e.pointerId === pointerId) end(); });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault(); // keeps trackpad pinch from zooming the page
    slew = null;
    const px = e.deltaMode === 1 ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
    apply(az, alt, fov + px * WHEEL_DEG_PER_PX);
  }, { passive: false });

  return controller;
}
