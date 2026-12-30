// Pure spherical orbit camera controller for the 3D object inspector.
// Works with any camera exposing position.set(x, y, z) and lookAt(x, y, z),
// and any EventTarget-like canvas surface (including mocks in Node tests).

const DEFAULT_YAW = 0.45;
const DEFAULT_PITCH = 0.22;
const DEFAULT_DIST = 4.2;
const DEFAULT_MIN_DIST = 1.6;
const DEFAULT_MAX_DIST = 14;
const DEFAULT_AUTO_ROTATE_SPEED = 0.08;

const PITCH_MIN = -1.50;
const PITCH_MAX = 1.50;
const ORBIT_RAD_PER_PX = 0.0065;
const WHEEL_ZOOM_PER_PX = 0.0012;
const PINCH_WHEEL_ZOOM_PER_PX = 0.01;
const WHEEL_LINE_PX = 33;
const DAMP_TAU_S = 0.09;
const MAX_DT_S = 0.05;
const SNAP_EPS = 1e-5;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function createOrbitCamera({ camera, motion } = {}) {
  let defYaw = DEFAULT_YAW;
  let defPitch = DEFAULT_PITCH;
  let defDist = DEFAULT_DIST;
  let minDist = DEFAULT_MIN_DIST;
  let maxDist = DEFAULT_MAX_DIST;
  let defAutoRotate = true;
  const autoRotateSpeed = DEFAULT_AUTO_ROTATE_SPEED;

  const reduced = () => Boolean(motion?.reduced);
  const snapNow = () => Boolean(motion?.reduced || motion?.frozen);

  let yaw = defYaw;
  let pitch = defPitch;
  let distance = defDist;
  let tx = 0;
  let ty = 0;
  let tz = 0;
  let targetYaw = defYaw;
  let targetPitch = defPitch;
  let targetDist = defDist;
  let targetTx = 0;
  let targetTy = 0;
  let targetTz = 0;
  let autoRotate = !reduced();

  // Active pointers for 1-finger drag (orbit), Shift/right/middle drag (pan), and 2-finger pinch.
  const pointers = new Map();
  let lastPinchDist = null;
  let panPointerId = null;

  function applyCamera() {
    if (!camera) return;
    const cp = Math.cos(pitch);
    const x = tx + distance * cp * Math.sin(yaw);
    const y = ty + distance * Math.sin(pitch);
    const z = tz + distance * cp * Math.cos(yaw);
    camera.position?.set(x, y, z);
    camera.lookAt?.(tx, ty, tz);
  }

  function snapToTargets() {
    yaw = targetYaw;
    pitch = targetPitch;
    distance = targetDist;
    tx = targetTx;
    ty = targetTy;
    tz = targetTz;
    applyCamera();
  }

  function pointerSpan() {
    if (pointers.size < 2) return null;
    const iter = pointers.values();
    const a = iter.next().value;
    const b = iter.next().value;
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  const controller = {
    configure(opts = {}) {
      if (Number.isFinite(opts.minDist) && opts.minDist > 0) minDist = opts.minDist;
      if (Number.isFinite(opts.maxDist) && opts.maxDist > 0) maxDist = opts.maxDist;
      if (maxDist < minDist) maxDist = minDist;

      if (Number.isFinite(opts.defaultDist)) {
        defDist = clamp(opts.defaultDist, minDist, maxDist);
      } else {
        defDist = clamp(defDist, minDist, maxDist);
      }
      if (Number.isFinite(opts.yaw)) defYaw = opts.yaw;
      if (Number.isFinite(opts.pitch)) defPitch = clamp(opts.pitch, PITCH_MIN, PITCH_MAX);
      if (opts.autoRotate !== undefined) defAutoRotate = Boolean(opts.autoRotate);

      targetYaw = defYaw;
      targetPitch = defPitch;
      targetDist = defDist;
      targetTx = 0;
      targetTy = 0;
      targetTz = 0;
      autoRotate = reduced() ? false : defAutoRotate;
      snapToTargets();
    },

    panBy(dRight, dUp) {
      if (!Number.isFinite(dRight) || !Number.isFinite(dUp)) return;
      const scale = distance * 0.0022;
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      targetTx += (-dRight * rx + dUp * fx) * scale;
      targetTz += (-dRight * rz + dUp * fz) * scale;
      autoRotate = false;
      if (snapNow()) snapToTargets();
    },

    setTarget(x, y, z, nextDist = null) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
      targetTx = x;
      targetTy = y;
      targetTz = z;
      if (Number.isFinite(nextDist)) {
        targetDist = clamp(nextDist, minDist, maxDist);
      }
      if (snapNow()) snapToTargets();
    },

    setMinDistance(m) {
      if (Number.isFinite(m) && m > 0) minDist = m;
    },

    orbitBy(dYaw, dPitch) {
      if (!Number.isFinite(dYaw) || !Number.isFinite(dPitch)) return;
      targetYaw += dYaw;
      targetPitch = clamp(targetPitch + dPitch, PITCH_MIN, PITCH_MAX);
      autoRotate = false;
      if (snapNow()) snapToTargets();
    },

    zoomBy(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      targetDist = clamp(targetDist * factor, minDist, maxDist);
      if (snapNow()) snapToTargets();
    },

    reset() {
      targetYaw = defYaw;
      targetPitch = defPitch;
      targetDist = defDist;
      targetTx = 0;
      targetTy = 0;
      targetTz = 0;
      autoRotate = reduced() ? false : defAutoRotate;
      if (snapNow()) snapToTargets();
    },

    setAutoRotate(enabled) {
      autoRotate = reduced() ? false : Boolean(enabled);
    },

    update(dtSeconds) {
      if (Number.isFinite(dtSeconds) && dtSeconds > 0) {
        const dt = Math.min(dtSeconds, MAX_DT_S);
        if (autoRotate && !reduced() && pointers.size === 0) {
          targetYaw += autoRotateSpeed * dt;
        }
        if (reduced()) {
          yaw = targetYaw;
          pitch = targetPitch;
          distance = targetDist;
          tx = targetTx;
          ty = targetTy;
          tz = targetTz;
        } else {
          const alpha = 1 - Math.exp(-dt / DAMP_TAU_S);
          yaw += (targetYaw - yaw) * alpha;
          pitch += (targetPitch - pitch) * alpha;
          distance += (targetDist - distance) * alpha;
          tx += (targetTx - tx) * alpha;
          ty += (targetTy - ty) * alpha;
          tz += (targetTz - tz) * alpha;
          if (Math.abs(targetYaw - yaw) < SNAP_EPS) yaw = targetYaw;
          if (Math.abs(targetPitch - pitch) < SNAP_EPS) pitch = targetPitch;
          if (Math.abs(targetDist - distance) < SNAP_EPS) distance = targetDist;
          if (Math.abs(targetTx - tx) < SNAP_EPS) tx = targetTx;
          if (Math.abs(targetTy - ty) < SNAP_EPS) ty = targetTy;
          if (Math.abs(targetTz - tz) < SNAP_EPS) tz = targetTz;
        }
        pitch = clamp(pitch, PITCH_MIN, PITCH_MAX);
        distance = clamp(distance, minDist, maxDist);
      }
      applyCamera();
    },

    getState() {
      return { yaw, pitch, distance, autoRotate, target: [tx, ty, tz] };
    },

    getMinDistance: () => minDist,

    attachEvents(canvas) {
      if (!canvas || typeof canvas.addEventListener !== 'function') return () => {};

      const onPointerDown = (e) => {
        const isPan = e.button === 1 || e.button === 2 || Boolean(e.shiftKey);
        if (e.button !== undefined && e.button !== 0 && !isPan && e.pointerType === 'mouse') return;
        if (isPan) panPointerId = e.pointerId;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try {
          canvas.setPointerCapture?.(e.pointerId);
        } catch {
          // Ignore capture errors on mock or detached surfaces.
        }
        lastPinchDist = pointers.size >= 2 ? pointerSpan() : null;
      };

      const onPointerMove = (e) => {
        const prev = pointers.get(e.pointerId);
        if (!prev) return;
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        prev.x = e.clientX;
        prev.y = e.clientY;

        if (pointers.size >= 2) {
          const span = pointerSpan();
          if (lastPinchDist !== null && span > 0 && lastPinchDist > 0) {
            autoRotate = false;
            controller.zoomBy(lastPinchDist / span);
          }
          lastPinchDist = span;
        } else if (panPointerId === e.pointerId || e.shiftKey) {
          controller.panBy(dx, dy);
        } else {
          controller.orbitBy(-dx * ORBIT_RAD_PER_PX, dy * ORBIT_RAD_PER_PX);
        }
      };

      const onPointerUp = (e) => {
        if (panPointerId === e.pointerId) panPointerId = null;
        pointers.delete(e.pointerId);
        lastPinchDist = pointers.size >= 2 ? pointerSpan() : null;
      };

      const onContextMenu = (e) => e.preventDefault?.();

      const onWheel = (e) => {
        e.preventDefault?.();
        const scale = e.deltaMode === 1 ? WHEEL_LINE_PX : 1;
        const gain = e.ctrlKey ? PINCH_WHEEL_ZOOM_PER_PX : WHEEL_ZOOM_PER_PX;
        const factor = Math.exp(e.deltaY * scale * gain);
        controller.zoomBy(factor);
      };

      const onDblClick = (e) => {
        e.preventDefault?.();
        controller.reset();
      };

      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
      canvas.addEventListener('lostpointercapture', onPointerUp);
      canvas.addEventListener('wheel', onWheel, { passive: false });
      canvas.addEventListener('dblclick', onDblClick);
      canvas.addEventListener('contextmenu', onContextMenu);

      return () => {
        pointers.clear();
        panPointerId = null;
        lastPinchDist = null;
        canvas.removeEventListener?.('pointerdown', onPointerDown);
        canvas.removeEventListener?.('pointermove', onPointerMove);
        canvas.removeEventListener?.('pointerup', onPointerUp);
        canvas.removeEventListener?.('pointercancel', onPointerUp);
        canvas.removeEventListener?.('lostpointercapture', onPointerUp);
        canvas.removeEventListener?.('wheel', onWheel);
        canvas.removeEventListener?.('dblclick', onDblClick);
        canvas.removeEventListener?.('contextmenu', onContextMenu);
      };
    },
  };

  applyCamera();
  return controller;
}
