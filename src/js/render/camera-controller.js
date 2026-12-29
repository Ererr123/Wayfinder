import { DEG } from '../astro/frames.js';

const ALT_MIN = -10;
const ALT_MAX = 90;
const FOV_MIN = 10;
const FOV_MAX = 90;
const TAP_SLOP_PX = 5.5;
const WHEEL_DEG_PER_PX = 0.04;
const WHEEL_LINE_PX = 33; // for browsers that report wheel deltas in lines

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function createCameraController({ canvas, camera, onTap }) {
  let az = 180;
  let alt = 25;
  let fov = 70;
  let pointerId = null;
  let lastX = 0;
  let lastY = 0;
  let downX = 0;
  let downY = 0;
  let moved = false;

  const controller = {
    version: 0,
    getView(out = {}) {
      out.az = az;
      out.alt = alt;
      out.fov = fov;
      return out;
    },
    setView(view) {
      apply(view.az ?? az, view.alt ?? alt, view.fov ?? fov);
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
    const px = e.deltaMode === 1 ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
    apply(az, alt, fov + px * WHEEL_DEG_PER_PX);
  }, { passive: false });

  return controller;
}
