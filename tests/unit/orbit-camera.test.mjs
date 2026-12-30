import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrbitCamera } from '../../src/js/render/orbit-camera.js';

const near = (a, b, tol = 1e-5, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);

function createMockSetup(motion = { reduced: false }) {
  const pos = [0, 0, 0];
  const lookedAt = [];
  const camera = {
    position: {
      set(x, y, z) {
        pos[0] = x;
        pos[1] = y;
        pos[2] = z;
      },
    },
    lookAt(x, y, z) {
      lookedAt.push([x, y, z]);
    },
  };

  const listeners = new Map();
  const canvas = {
    captured: [],
    setPointerCapture(id) {
      this.captured.push(id);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type, event) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };

  const orbit = createOrbitCamera({ camera, motion });
  const advance = (seconds, step = 1 / 60) => {
    const steps = Math.ceil(seconds / step);
    for (let i = 0; i < steps; i++) orbit.update(step);
  };

  return { orbit, pos, lookedAt, canvas, advance };
}

test('initial state matches defaults and updates camera position on sphere', () => {
  const { orbit, pos, lookedAt } = createMockSetup();
  const s = orbit.getState();
  near(s.yaw, 0.45);
  near(s.distance, 4.2);
  assert.equal(s.autoRotate, true);
  near(Math.hypot(pos[0], pos[1], pos[2]), 4.2, 1e-6);
  assert.deepEqual(lookedAt.at(-1), [0, 0, 0]);
});

test('auto-rotate advances yaw and respects motion.reduced', () => {
  const a = createMockSetup({ reduced: false });
  const startYaw = a.orbit.getState().yaw;
  a.advance(1.5);
  assert.ok(a.orbit.getState().yaw > startYaw + 0.05);

  const b = createMockSetup({ reduced: true });
  assert.equal(b.orbit.getState().autoRotate, false);
  b.orbit.setAutoRotate(true);
  assert.equal(b.orbit.getState().autoRotate, false);
  const bYaw = b.orbit.getState().yaw;
  b.advance(1.5);
  assert.equal(b.orbit.getState().yaw, bYaw);
});

test('configure updates defaults and clamps pitch and distance', () => {
  const { orbit, pos } = createMockSetup();
  orbit.configure({ defaultDist: 50, minDist: 2, maxDist: 10, yaw: 0, pitch: 5, autoRotate: false });
  const s = orbit.getState();
  assert.equal(s.distance, 10);
  assert.equal(s.pitch, 1.50);
  assert.equal(s.yaw, 0);
  assert.equal(s.autoRotate, false);
  near(Math.hypot(pos[0], pos[1], pos[2]), 10, 1e-6);
});

test('orbitBy disables auto-rotate, clamps pitch, and eases smoothly', () => {
  const { orbit, advance } = createMockSetup();
  const initialYaw = orbit.getState().yaw;
  orbit.orbitBy(0.5, -10);
  assert.equal(orbit.getState().autoRotate, false);
  assert.ok(orbit.getState().yaw < initialYaw + 0.5); // eased, not jumped
  advance(1.0);
  near(orbit.getState().yaw, initialYaw + 0.5, 1e-4);
  near(orbit.getState().pitch, -1.50, 1e-4);
});

test('zoomBy clamps to [minDist, maxDist] and snaps under reduced motion', () => {
  const smooth = createMockSetup({ reduced: false });
  smooth.orbit.zoomBy(0.5);
  assert.equal(smooth.orbit.getState().distance, 4.2); // smoothed
  smooth.advance(1.0);
  near(smooth.orbit.getState().distance, 2.1, 1e-4);

  smooth.orbit.zoomBy(0.01);
  smooth.advance(1.0);
  near(smooth.orbit.getState().distance, 1.6, 1e-4);

  const reduced = createMockSetup({ reduced: true });
  reduced.orbit.zoomBy(100);
  assert.equal(reduced.orbit.getState().distance, 14);
  reduced.orbit.zoomBy(0.001);
  assert.equal(reduced.orbit.getState().distance, 1.6);
});

test('reset eases back to configured defaults and restores autoRotate', () => {
  const { orbit, advance } = createMockSetup();
  orbit.configure({ defaultDist: 6.0, yaw: 1.0, pitch: 0.3, autoRotate: true });
  orbit.orbitBy(0.8, 0.4);
  orbit.zoomBy(1.5);
  advance(1.0);

  orbit.reset();
  assert.equal(orbit.getState().autoRotate, true);
  orbit.setAutoRotate(false); // isolate ease target check
  advance(1.0);
  near(orbit.getState().yaw, 1.0, 1e-3);
  near(orbit.getState().pitch, 0.3, 1e-3);
  near(orbit.getState().distance, 6.0, 1e-3);
});

test('attachEvents handles drag, pinch, wheel, dblclick reset, and detaches cleanly', () => {
  const { orbit, canvas, advance } = createMockSetup({ reduced: true });
  const detach = orbit.attachEvents(canvas);

  // 1-pointer drag
  const yaw0 = orbit.getState().yaw;
  const pitch0 = orbit.getState().pitch;
  canvas.emit('pointerdown', { pointerId: 1, button: 0, pointerType: 'mouse', clientX: 100, clientY: 100 });
  canvas.emit('pointermove', { pointerId: 1, clientX: 200, clientY: 150 });
  canvas.emit('pointerup', { pointerId: 1 });
  assert.ok(orbit.getState().yaw < yaw0);
  assert.ok(orbit.getState().pitch > pitch0);
  assert.equal(orbit.getState().autoRotate, false);

  // 2-pointer pinch (doubling span halves distance)
  const distBeforePinch = orbit.getState().distance;
  canvas.emit('pointerdown', { pointerId: 1, clientX: 100, clientY: 200 });
  canvas.emit('pointerdown', { pointerId: 2, clientX: 200, clientY: 200 });
  canvas.emit('pointermove', { pointerId: 2, clientX: 300, clientY: 200 });
  canvas.emit('pointerup', { pointerId: 1 });
  canvas.emit('pointerup', { pointerId: 2 });
  near(orbit.getState().distance, distBeforePinch / 2, 1e-5);

  // wheel zoom calls preventDefault
  let prevented = false;
  const distBeforeWheel = orbit.getState().distance;
  canvas.emit('wheel', {
    deltaY: 100,
    deltaMode: 0,
    ctrlKey: false,
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.ok(orbit.getState().distance > distBeforeWheel);

  // dblclick resets
  canvas.emit('dblclick', { preventDefault() {} });
  near(orbit.getState().yaw, 0.45, 1e-5);
  near(orbit.getState().distance, 4.2, 1e-5);

  // detach cleans up all listeners
  detach();
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'dblclick']) {
    assert.equal(canvas.listenerCount(type), 0, `${type} listener left behind`);
  }

  // After detach, events do nothing
  canvas.emit('wheel', { deltaY: 500, deltaMode: 0, preventDefault() {} });
  advance(0.1);
  near(orbit.getState().distance, 4.2, 1e-5);
});
