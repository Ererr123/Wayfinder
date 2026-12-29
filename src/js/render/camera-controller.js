import { DEG } from '../astro/frames.js';

const ALT_MIN = -10;
const ALT_MAX = 90;
export const FOV_MIN = 1;
export const FOV_MAX = 100;
const TAP_SLOP_PX = 5.5;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;
const DOUBLE_TAP_ZOOM = 0.5;
const WHEEL_ZOOM_PER_PX = 0.0012; // fov *= exp(delta * this), so each notch is the same ratio
const PINCH_WHEEL_ZOOM_PER_PX = 0.01; // trackpad pinch arrives as ctrl + wheel with small deltas
const WHEEL_LINE_PX = 33; // for browsers that report wheel deltas in lines
const SLEW_MS = 600;
const ZOOM_TAU_MS = 90;
const FLING_TAU_MS = 180;
const FLING_WINDOW_MS = 80; // release velocity comes from the last stretch of the drag
const FLING_STOP_PX = 0.02; // per frame
const MAX_STEP_MS = 50; // a stalled tab must not leap
const SAMPLES = 8;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - 4 * (1 - t) ** 3);
const wrap180 = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;

// The world direction (East-Up-South) seen at normalised screen point (nx, ny), -1..1 with +y up,
// by a camera at (az, alt).
export function screenRay(az, alt, fov, aspect, nx, ny, out) {
  const t = Math.tan((fov / 2) * DEG);
  const x = nx * t * aspect, y = ny * t;
  const len = Math.hypot(x, y, 1);
  const ca = Math.cos(alt * DEG), sa = Math.sin(alt * DEG);
  const up = (y * ca + sa) / len; // pitch first, then yaw, as the camera does
  const back = (y * sa - ca) / len;
  const cz = Math.cos(-az * DEG), sz = Math.sin(-az * DEG);
  out[0] = (x / len) * cz + back * sz;
  out[1] = up;
  out[2] = -(x / len) * sz + back * cz;
  return out;
}

// The view (az, alt) that puts world direction w at screen point (nx, ny). Writes into out.
export function viewThrough(w, fov, aspect, nx, ny, nearAlt, out) {
  const t = Math.tan((fov / 2) * DEG);
  const x = nx * t * aspect, y = ny * t;
  const len = Math.hypot(x, y, 1);
  const dx = x / len, dy = y / len, dz = -1 / len;
  // Pitch: dy cos(alt) - dz sin(alt) = w.y has two roots; take the one by the current altitude.
  const r = Math.hypot(dy, dz);
  const mid = Math.atan2(-dz, dy);
  const off = Math.acos(clamp(w[1] / r, -1, 1));
  const a = wrap180((mid - off) / DEG), b = wrap180((mid + off) / DEG);
  const alt = clamp(Math.abs(a - nearAlt) < Math.abs(b - nearAlt) ? a : b, ALT_MIN, ALT_MAX);
  const back = dy * Math.sin(alt * DEG) + dz * Math.cos(alt * DEG);
  out.alt = alt;
  out.az = -(Math.atan2(w[0], w[2]) - Math.atan2(dx, back)) / DEG;
  return out;
}

// motion: { reduced, frozen }, read live; either one removes all easing and inertia.
export function createCameraController({ canvas, camera, motion, onTap }) {
  let az = 180;
  let alt = 25;
  let fov = 70;
  let slew = null; // { az, alt, fov, dAz, dAlt, toFov, screenY, start }
  let followed = null; // () => { az, alt } | null
  let fovTarget = null; // set while a zoom is easing
  let anchorX = 0; // screen point the zoom holds still, -1..1
  let anchorY = 0;
  let vx = 0; // fling, CSS px per ms
  let vy = 0;
  let lastFrame = null;

  // Two pointer slots: one drags, two pinch.
  const pointers = [{ id: null, x: 0, y: 0 }, { id: null, x: 0, y: 0 }];
  let downX = 0;
  let downY = 0;
  let moved = false;
  // Recent drag positions, for the release velocity.
  const trail = Array.from({ length: SAMPLES }, () => ({ t: 0, x: 0, y: 0 }));
  let trailCount = 0;
  let tapAt = -Infinity;
  let tapX = 0;
  let tapY = 0;

  const ray = [0, 0, 0];
  const solved = { az: 0, alt: 0 };

  const still = () => Boolean(motion?.reduced || motion?.frozen);
  const count = () => (pointers[0].id !== null) + (pointers[1].id !== null);
  const offsetAlt = (screenY, atFov) => Math.atan((1 - 2 * screenY) * Math.tan((atFov / 2) * DEG)) / DEG;

  function stop() {
    slew = null;
    fovTarget = null;
    vx = vy = 0;
  }

  const controller = {
    version: 0,
    getView(out = {}) {
      out.az = az;
      out.alt = alt;
      out.fov = fov;
      return out;
    },
    setView(view) {
      stop();
      followed = null;
      apply(view.az ?? az, view.alt ?? alt, view.fov ?? fov);
    },
    // Eases to put (az, alt) at height screenY (fraction of the viewport, 0 = top), and to
    // the field of view `fov` if given.
    slewTo(targetAz, targetAlt, { screenY = 0.5, fov: toFov = fov } = {}) {
      if (!Number.isFinite(targetAz) || !Number.isFinite(targetAlt)) return;
      stop();
      followed = null;
      const endFov = Number.isFinite(toFov) ? clamp(toFov, FOV_MIN, FOV_MAX) : fov;
      const aimAlt = clamp(targetAlt - offsetAlt(screenY, endFov), ALT_MIN, ALT_MAX);
      const dAz = wrap180(targetAz - az); // the short way round
      if (still()) apply(az + dAz, aimAlt, endFov);
      else slew = { az, alt, fov, dAz, dAlt: aimAlt - alt, toFov: endFov, screenY, start: null };
    },
    // Keeps the view on a moving object: fn() returns { az, alt }, or null to leave the view be.
    // Call after slewTo to fly there first. Dragging, panBy, setView or slewTo end it; zoom does
    // not. follow(null) ends it too.
    follow(fn) {
      followed = fn ?? null;
    },
    get following() { return followed !== null; },
    panBy(dAzDeg, dAltDeg) {
      if (!Number.isFinite(dAzDeg) || !Number.isFinite(dAltDeg)) return;
      stop();
      followed = null;
      apply(az + dAzDeg, alt + dAltDeg, fov);
    },
    // Multiplies the field of view: below 1 zooms in.
    zoomBy(factor) {
      if (factor > 0) zoomTo(factor, 0, 0);
    },
    isMoving: () => slew !== null || fovTarget !== null || vx !== 0 || vy !== 0 || (count() > 0 && moved),
    // Advances animation; the renderer calls it with the frame timestamp.
    update(timestampMs) {
      const dt = lastFrame === null ? 0 : clamp(timestampMs - lastFrame, 0, MAX_STEP_MS);
      lastFrame = timestampMs;
      const target = followed?.() ?? null;
      if (slew) {
        slew.start ??= timestampMs;
        const t = clamp((timestampMs - slew.start) / SLEW_MS, 0, 1);
        const k = easeInOut(t);
        if (target) { // land on where it is now, not where it was
          slew.dAz = wrap180(target.az - slew.az);
          slew.dAlt = clamp(target.alt - offsetAlt(slew.screenY, slew.toFov), ALT_MIN, ALT_MAX) - slew.alt;
        }
        apply(slew.az + slew.dAz * k, slew.alt + slew.dAlt * k, slew.fov * (slew.toFov / slew.fov) ** k);
        if (t === 1) slew = null;
        return;
      }
      if (fovTarget !== null) {
        let next = fovTarget * (fov / fovTarget) ** Math.exp(-dt / ZOOM_TAU_MS);
        if (Math.abs(Math.log(next / fovTarget)) < 1e-3) next = fovTarget;
        zoomAt(next, anchorX, anchorY);
        if (next === fovTarget) fovTarget = null;
      }
      if (vx !== 0 || vy !== 0) {
        const decay = Math.exp(-dt / FLING_TAU_MS);
        const travel = FLING_TAU_MS * (1 - decay);
        const before = alt;
        drag(vx * travel, vy * travel);
        vx *= decay;
        vy *= decay;
        if (vy !== 0 && alt === before && (alt === ALT_MIN || alt === ALT_MAX)) vy = 0;
        if (dt > 0 && Math.hypot(vx, vy) * dt < FLING_STOP_PX) vx = vy = 0;
      }
      if (target) apply(target.az, target.alt, fov);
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

  // Grab convention: the sky follows the pointer on both axes.
  function drag(dx, dy) {
    const degPerPx = fov / canvas.clientHeight;
    apply(az - (dx * degPerPx) / Math.max(Math.cos(alt * DEG), 0.2), alt + dy * degPerPx, fov);
  }

  // Sets the field of view, holding still whatever is at screen point (nx, ny). While an object
  // is followed it stays centred instead.
  function zoomAt(nextFov, nx, ny) {
    const f = clamp(nextFov, FOV_MIN, FOV_MAX);
    if (followed || (nx === 0 && ny === 0)) {
      apply(az, alt, f);
      return;
    }
    const aspect = canvas.clientWidth / canvas.clientHeight;
    screenRay(az, alt, fov, aspect, nx, ny, ray);
    viewThrough(ray, f, aspect, nx, ny, alt, solved);
    apply(solved.az, solved.alt, f);
  }

  function zoomTo(factor, nx, ny) {
    slew = null;
    vx = vy = 0;
    anchorX = nx;
    anchorY = ny;
    const next = clamp((fovTarget ?? fov) * factor, FOV_MIN, FOV_MAX);
    if (still()) {
      fovTarget = null;
      zoomAt(next, nx, ny);
    } else fovTarget = next;
  }

  const normalX = (clientX) => ((clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth) * 2 - 1;
  const normalY = (clientY) => 1 - ((clientY - canvas.getBoundingClientRect().top) / canvas.clientHeight) * 2;

  camera.rotation.order = 'YXZ';
  apply(az, alt, fov);

  function record(e) {
    const s = trail[trailCount++ % SAMPLES];
    s.t = e.timeStamp;
    s.x = e.clientX;
    s.y = e.clientY;
  }

  // Release velocity: from the oldest position inside the window to the newest.
  function fling(releasedAt) {
    if (still() || trailCount < 2) return;
    const last = trail[(trailCount - 1) % SAMPLES];
    let first = last;
    for (let i = 2; i <= Math.min(trailCount, SAMPLES); i++) {
      const s = trail[(trailCount - i) % SAMPLES];
      if (releasedAt - s.t > FLING_WINDOW_MS) break;
      first = s;
    }
    const span = releasedAt - first.t;
    if (first === last || span <= 0) return;
    vx = (last.x - first.x) / span;
    vy = (last.y - first.y) / span;
  }

  function release(e) {
    const slot = pointers.find((p) => p.id === e.pointerId);
    if (!slot) return false;
    slot.id = null;
    if (count() === 0) canvas.classList.remove('dragging');
    trailCount = 0; // no fling out of a pinch
    return true;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const slot = pointers.find((p) => p.id === null);
    if (!slot) return;
    stop();
    slot.id = e.pointerId;
    slot.x = e.clientX;
    slot.y = e.clientY;
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
    trailCount = 0;
    if (count() === 1) {
      downX = e.clientX;
      downY = e.clientY;
      moved = false;
      record(e);
    } else moved = true; // a second finger is never a tap
  });

  canvas.addEventListener('pointermove', (e) => {
    const slot = pointers.find((p) => p.id === e.pointerId);
    if (!slot) return;
    const dx = e.clientX - slot.x;
    const dy = e.clientY - slot.y;
    if (count() === 2) {
      const other = pointers[slot === pointers[0] ? 1 : 0];
      const before = Math.hypot(slot.x - other.x, slot.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      slot.x = e.clientX;
      slot.y = e.clientY;
      // The midpoint moves half as far as the finger; then zoom about it.
      followed = null;
      drag(dx / 2, dy / 2);
      if (before > 0 && after > 0) {
        zoomAt((fov * before) / after, normalX((slot.x + other.x) / 2), normalY((slot.y + other.y) / 2));
      }
      return;
    }
    slot.x = e.clientX;
    slot.y = e.clientY;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) >= TAP_SLOP_PX) moved = true;
    if (moved) followed = null; // a tap that wobbles does not end tracking
    drag(dx, dy);
    record(e);
  });

  canvas.addEventListener('pointerup', (e) => {
    const single = count() === 1;
    if (single && moved) fling(e.timeStamp);
    const x = e.clientX, y = e.clientY;
    if (!release(e) || !single || moved) return;
    if (e.timeStamp - tapAt < DOUBLE_TAP_MS && Math.hypot(x - tapX, y - tapY) < DOUBLE_TAP_PX) {
      tapAt = -Infinity;
      zoomTo(DOUBLE_TAP_ZOOM, normalX(x), normalY(y));
      return;
    }
    tapAt = e.timeStamp;
    tapX = x;
    tapY = y;
    onTap?.(x, y, e.pointerType);
  });
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault(); // keeps trackpad pinch from zooming the page
    const px = e.deltaMode === 1 ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
    const rate = e.ctrlKey ? PINCH_WHEEL_ZOOM_PER_PX : WHEEL_ZOOM_PER_PX;
    zoomTo(Math.exp(px * rate), normalX(e.clientX), normalY(e.clientY));
  }, { passive: false });

  return controller;
}
