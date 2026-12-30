import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOV_MAX, FOV_MIN, createCameraController, screenRay, viewThrough,
} from '../../src/js/render/camera-controller.js';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);

function setup(motion = { reduced: false, frozen: false }) {
  const on = {};
  const taps = [];
  const canvas = {
    clientWidth: 800, clientHeight: 600,
    classList: { add() {}, remove() {} },
    setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    addEventListener: (type, fn) => { on[type] = fn; },
  };
  const camera = { rotation: { set() {} }, updateProjectionMatrix() {}, updateMatrixWorld() {} };
  const camCtl = createCameraController({ canvas, camera, motion, onTap: (x, y) => taps.push([x, y]) });
  const send = (type, x, y, t, id = 1, extra = {}) =>
    on[type]({ pointerId: id, button: 0, clientX: x, clientY: y, timeStamp: t, preventDefault() {}, ...extra });
  const run = (from, ms) => { for (let t = from; t <= from + ms; t += 16) camCtl.update(t); };
  return { camCtl, send, run, taps, view: () => camCtl.getView() };
}

test('viewThrough inverts screenRay', () => {
  for (const [az, alt] of [[0, 0], [137, 41], [300, -5], [12, 70]]) {
    const ray = screenRay(az, alt, 60, 1.6, 0.7, -0.4, [0, 0, 0]);
    const v = viewThrough(ray, 60, 1.6, 0.7, -0.4, alt, {});
    near(((v.az - az + 540) % 360) - 180, 0, 1e-6, 'az');
    near(v.alt, alt, 1e-6, 'alt');
  }
});

test('the wheel zooms towards the pointer and settles within a second', () => {
  const { camCtl, send, run, view } = setup();
  const before = screenRay(180, 25, 70, 4 / 3, 0.5, 0.5, [0, 0, 0]);
  send('wheel', 600, 150, 0, 1, { deltaY: -600, deltaMode: 0 });
  assert.equal(view().fov, 70); // eased, not jumped
  run(0, 1000);
  near(view().fov, 70 * Math.exp(-0.72), 1e-9);
  assert.equal(camCtl.isMoving(), false);
  const after = screenRay(view().az, view().alt, view().fov, 4 / 3, 0.5, 0.5, [0, 0, 0]);
  before.forEach((v, i) => near(after[i], v, 1e-6, 'anchor'));
});

test('the field of view stays within FOV_MIN and FOV_MAX', () => {
  const { camCtl, view } = setup({ reduced: true });
  camCtl.zoomBy(1e-6);
  assert.equal(view().fov, FOV_MIN);
  camCtl.zoomBy(1e6);
  assert.equal(view().fov, FOV_MAX);
});

test('a released drag coasts, then stops', () => {
  const { camCtl, send, run, view } = setup();
  send('pointerdown', 400, 300, 0);
  for (let i = 1; i <= 6; i++) send('pointermove', 400 + 20 * i, 300, 16 * i);
  send('pointerup', 520, 300, 100);
  const released = view().az;
  run(100, 1500);
  assert.ok(view().az < released - 3, `${released} -> ${view().az}`);
  assert.equal(camCtl.isMoving(), false);
});

test('reduced motion has no inertia and no easing', () => {
  const { camCtl, send, run, view } = setup({ reduced: true });
  send('pointerdown', 400, 300, 0);
  send('pointermove', 500, 300, 16);
  send('pointerup', 500, 300, 20);
  const released = view().az;
  run(20, 500);
  assert.equal(view().az, released);
  camCtl.slewTo(90, 10, { fov: 5 });
  near(view().az, 90);
  assert.equal(view().fov, 5);
});

test('pinch zooms by the ratio of finger distances and never taps', () => {
  const { send, view, taps } = setup();
  send('pointerdown', 300, 300, 0, 1);
  send('pointerdown', 500, 300, 5, 2);
  send('pointermove', 200, 300, 16, 1);
  send('pointermove', 600, 300, 20, 2);
  near(view().fov, 35, 1e-9);
  send('pointerup', 200, 300, 30, 1);
  send('pointerup', 600, 300, 34, 2);
  assert.equal(taps.length, 0);
});

test('a double tap zooms in on the point; the first tap selects', () => {
  const { send, run, view, taps } = setup();
  for (const t of [0, 150]) {
    send('pointerdown', 400, 300, t);
    send('pointerup', 400, 300, t + 30);
  }
  run(200, 800);
  assert.equal(taps.length, 1);
  near(view().fov, 35, 1e-9);
});

test('slewTo reaches the target and field of view; follow tracks it until a drag', () => {
  const { camCtl, send, run, view } = setup();
  const target = { az: 90, alt: 30 };
  camCtl.slewTo(target.az, target.alt, { fov: 10 });
  camCtl.follow(() => target);
  camCtl.update(0);
  target.az = 95; // it moves while we fly
  run(16, 700);
  near(view().az, 95);
  near(view().alt, 30);
  near(view().fov, 10);
  target.az = 100;
  camCtl.update(800);
  near(view().az, 100);
  camCtl.zoomBy(2);
  run(816, 600);
  near(view().az, 100);
  assert.equal(camCtl.following, true);
  send('pointerdown', 400, 300, 1500);
  send('pointermove', 450, 300, 1516);
  assert.equal(camCtl.following, false);
});

// Largest change in one frame while running.
function biggestStep(camCtl, view, from, ms) {
  let step = 0;
  for (let t = from; t <= from + ms; t += 16) {
    const before = view();
    camCtl.update(t);
    const after = view();
    step = Math.max(step, Math.abs(((after.az - before.az + 540) % 360) - 180), Math.abs(after.alt - before.alt));
  }
  return step;
}

test('a wheel notch or a press during a followed slew does not make the view jump', () => {
  for (const interrupt of ['wheel', 'press']) {
    const { camCtl, send, view } = setup();
    const target = { az: 30, alt: 40 };
    camCtl.slewTo(target.az, target.alt);
    camCtl.follow(() => target);
    biggestStep(camCtl, view, 0, 128);
    if (interrupt === 'wheel') send('wheel', 400, 300, 130, 1, { deltaY: -100, deltaMode: 0 });
    else {
      send('pointerdown', 400, 300, 130);
      send('pointerup', 400, 300, 140);
    }
    // 150 deg in 600 ms peaks at 12 deg a frame.
    assert.ok(biggestStep(camCtl, view, 144, 900) < 13, interrupt);
    near(view().az, 30, 1e-6, interrupt);
    near(view().alt, 40, 1e-6, interrupt);
    if (interrupt === 'wheel') near(view().fov, 70 * Math.exp(-0.12), 1e-9);
  }
});

test('follow holds the object at screenY, through zooming too', () => {
  const { camCtl, run, view } = setup();
  const target = { az: 90, alt: 30 };
  const height = (v) => 30 - v.alt - Math.atan(0.4 * Math.tan((v.fov * Math.PI) / 360)) * (180 / Math.PI);
  camCtl.slewTo(target.az, target.alt, { screenY: 0.3 });
  camCtl.follow(() => target);
  run(0, 700);
  near(height(view()), 0);
  camCtl.zoomBy(0.5);
  run(716, 900);
  near(height(view()), 0);
});

test('zooming by the pointer near the zenith never whips the view round', () => {
  for (const alt of [70, 80, 89]) {
    for (const [x, y] of [[400, 260], [430, 270], [400, 240], [340, 300], [460, 300], [0, 0]]) {
      const { camCtl, send, view } = setup();
      camCtl.setView({ az: 180, alt });
      send('wheel', x, y, 0, 1, { deltaY: -100, deltaMode: 0 });
      assert.ok(biggestStep(camCtl, view, 0, 800) < 2, `alt ${alt} at ${x},${y}`);
      assert.ok(Math.abs(view().az - 180) < 8, `alt ${alt} at ${x},${y}: az ${view().az}`);
    }
  }
});

test('a follow callback that returns NaN leaves the view alone', () => {
  const { camCtl, run, view } = setup();
  camCtl.follow(() => ({ az: NaN, alt: 10 }));
  run(0, 100);
  assert.deepEqual(view(), { az: 180, alt: 25, fov: 70 });
  camCtl.slewTo(90, 10);
  camCtl.follow(() => ({ az: 90, alt: Infinity }));
  run(116, 700);
  near(view().az, 90);
  near(view().alt, 10);
});

test('a sideways wheel event does not cancel a slew', () => {
  const { camCtl, send, run, view } = setup();
  camCtl.slewTo(90, 10);
  run(0, 128);
  send('wheel', 400, 300, 130, 1, { deltaY: 0, deltaX: 80, deltaMode: 0 });
  run(144, 700);
  near(view().az, 90);
});

test('scrolling in while an object is selected converges onto it instead of stray cursor', () => {
  const { camCtl, send, run, view } = setup();
  camCtl.setView({ az: 180, alt: 25, fov: 60 });
  camCtl.setZoomAnchor(() => ({ az: 192, alt: 31, onScreen: true }));
  // Scroll near the opposite corner — camera must pull toward selected object (192, 31)
  send('wheel', 120, 480, 0, 1, { deltaY: -400, deltaMode: 0 });
  run(0, 900);
  assert.ok(view().fov < 45);
  assert.ok(Math.abs(view().az - 192) < Math.abs(180 - 192), `az ${view().az} did not converge toward 192`);
  assert.ok(Math.abs(view().alt - 31) < Math.abs(25 - 31), `alt ${view().alt} did not converge toward 31`);
});

test('scrolling mid-slew keeps flying to the target while zooming', () => {
  const { camCtl, send, run, view } = setup();
  camCtl.setView({ az: 100, alt: 20, fov: 70 });
  camCtl.slewTo(150, 35, { fov: 70 });
  run(0, 128);
  send('wheel', 200, 200, 130, 1, { deltaY: -300, deltaMode: 0 });
  run(144, 800);
  near(view().az, 150, 0.25);
  near(view().alt, 35, 0.25);
  assert.ok(view().fov < 60);
});
