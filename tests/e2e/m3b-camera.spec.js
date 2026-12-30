// AC 18: field of view limits, zoom towards the pointer, pinch, double-tap, inertia.
import { test, expect, open, ready, query, state, star, horizontal } from './helpers.js';

const touch = (info) => info.project.name === 'mobile';
const rigel = () => {
  const o = horizontal('Rigel');
  return { az: o.az + 6, alt: o.alt - 8 }; // Rigel well off centre
};
const near = (a, b, px, label) => expect(Math.hypot(a.x - b.x, a.y - b.y), `${label} ${JSON.stringify([a, b])}`).toBeLessThan(px);
const frame = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

// ?test=1 freezes motion, which would hide every easing. Unfreeze that one flag in the served
// bundle, so the hook can watch the real animation.
async function openMoving(page, extra) {
  let patched = 0;
  await page.route(/\/assets\/[^/]*\.js$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/frozen:[\w$]+\.test===!0/, () => {
      patched++;
      return 'frozen:!1';
    });
    await route.fulfill({ response, body });
  });
  await page.goto(query(extra));
  await ready(page);
  expect(patched, 'the motion flag was not found in the bundle').toBe(1);
}

// The view in every frame for `ms`, with times.
const record = (page, ms) => page.evaluate((ms) => new Promise((done) => {
  const out = [];
  const start = performance.now();
  const step = () => {
    const s = window.__wayfinder.state();
    out.push({ t: performance.now() - start, az: s.az, alt: s.alt, fov: s.fov });
    if (performance.now() - start < ms) requestAnimationFrame(step);
    else done(out);
  };
  step();
}), ms);
// When the view last was further than `within` degrees from where it came to rest.
const settledAt = (frames, key, within = 1e-3) => {
  const last = frames.at(-1)[key];
  const i = frames.findLastIndex((f) => Math.abs(f[key] - last) > within);
  return i < 0 ? 0 : frames[i + 1].t;
};

// A quick drag to the right, sent with its own timestamps 10 ms apart: under load, round trips
// alone would fall outside the release-velocity window. `hold` seconds pass before letting go.
async function flick(page, hold = 0) {
  const cdp = await page.context().newCDPSession(page);
  const { width, height } = page.viewportSize();
  const x = width / 2 - 80, y = height * 0.4;
  let time = Date.now() / 1000;
  const send = (type, px, buttons) => cdp.send('Input.dispatchMouseEvent', {
    type, x: px, y, button: 'left', buttons, clickCount: 1, timestamp: (time += 0.01),
  });
  await send('mouseMoved', x, 0);
  await send('mousePressed', x, 1);
  for (let i = 1; i <= 6; i++) await send('mouseMoved', x + i * 20, 1);
  time += hold;
  await send('mouseReleased', x + 120, 0);
  await cdp.detach();
}

for (const fov of [1, 100]) {
  test(`fov ${fov} is reachable and picking hits the star under the pointer`, async ({ page }, info) => {
    const o = horizontal('Betelgeuse');
    await open(page, { az: o.az, alt: o.alt - fov * 0.2, fov });
    expect((await state(page)).fov).toBe(fov);
    const p = await star(page, 'Betelgeuse');
    if (touch(info)) await page.touchscreen.tap(p.x, p.y);
    else await page.mouse.click(p.x, p.y);
    await expect(page.locator('#star-name')).toHaveText('Betelgeuse');
  });
}

test('the wheel zooms towards the pointer, easing and settling within a second', async ({ page }, info) => {
  test.skip(touch(info), 'no wheel on touch');
  await openMoving(page, rigel());
  const before = await star(page, 'Rigel');
  await page.mouse.move(before.x, before.y);
  const [frames] = await Promise.all([record(page, 1500), page.mouse.wheel(0, -900)]);
  const end = frames.at(-1).fov;
  expect(end).toBeCloseTo(70 * Math.exp(-900 * 0.0012), 1);
  expect(frames.filter((f) => f.fov < 69 && f.fov > end + 1).length, 'in-between frames').toBeGreaterThan(2);
  expect(settledAt(frames, 'fov')).toBeLessThan(1000);
  near(await star(page, 'Rigel'), before, 3, 'the star under the pointer moved');
  await page.mouse.wheel(0, 900);
  await expect.poll(async () => (await state(page)).fov).toBe(70);
  near(await star(page, 'Rigel'), before, 3, 'zooming back');
});

test('a released drag coasts and settles within a second', async ({ page }, info) => {
  test.skip(touch(info), 'covered by the touch flick');
  await openMoving(page);
  await flick(page);
  const frames = await record(page, 1600);
  const coast = Math.abs(frames.at(-1).az - frames[0].az);
  expect(coast, 'no inertia').toBeGreaterThan(2);
  expect(settledAt(frames, 'az', 0.2), 'within about 2 px of rest').toBeLessThan(1000);
  console.log('coast stops fully after ms', Math.round(settledAt(frames, 'az')));
  // Holding still before letting go means no throw.
  await flick(page, 0.2);
  const after = await record(page, 300);
  expect(after.at(-1).az).toBe(after[0].az);
});

for (const [label, prepare] of [
  ['test=1', (page) => open(page)],
  ['reduced motion', async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openMoving(page);
  }],
]) {
  test(`no inertia and no easing with ${label}`, async ({ page }, info) => {
    test.skip(touch(info), 'mouse and wheel');
    await prepare(page);
    await flick(page);
    const after = await record(page, 300);
    expect(after.at(-1).az).toBe(after[0].az);
    await page.mouse.wheel(0, -900);
    await frame(page);
    expect((await state(page)).fov).toBeCloseTo(70 * Math.exp(-900 * 0.0012), 3);
  });
}

test('double click or double tap on a star halves the field of view and brings the star nearer the middle', async ({ page }, info) => {
  await openMoving(page, rigel());
  const before = await star(page, 'Rigel');
  const press = () => (touch(info) ? page.touchscreen.tap(before.x, before.y) : page.mouse.click(before.x, before.y));
  await press();
  await press();
  await expect.poll(async () => (await state(page)).fov).toBe(35);
  const { width, height } = page.viewportSize();
  const off = (p) => Math.hypot(p.x - width / 2, p.y - height / 2);
  expect(off(await star(page, 'Rigel'))).toBeLessThan(off(before) * 0.6);
});

// ---- Real touches: CDP input goes through the browser's own gesture handling ----
async function fingers(page) {
  const cdp = await page.context().newCDPSession(page);
  // Stamped 10 ms apart like a real touch screen; CDP round trips alone are far slower.
  let time = Date.now() / 1000;
  return (type, ...points) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map(([x, y], id) => ({ x, y, id })), timestamp: (time += 0.01),
  });
}

async function pinch(touchSend, mid, from, to, staggered = false) {
  const at = (half) => [[mid.x - half, mid.y], [mid.x + half, mid.y]];
  if (staggered) await touchSend('touchStart', at(from)[0]);
  await touchSend('touchStart', ...at(from));
  for (let i = 1; i <= 8; i++) await touchSend('touchMove', ...at(from + ((to - from) * i) / 8));
  await touchSend('touchEnd');
}

test.describe('touch', () => {
  test.beforeEach(({}, info) => test.skip(!touch(info), 'needs a touch screen'));

  test('pinch zooms by the ratio of finger distances about the midpoint, and selects nothing', async ({ page }) => {
    await open(page, rigel());
    const send = await fingers(page);
    const at = await star(page, 'Rigel');
    await pinch(send, at, 40, 80);
    expect((await state(page)).fov).toBeCloseTo(35, 0);
    near(await star(page, 'Rigel'), at, 8, 'midpoint');
    await pinch(send, at, 80, 40, true);
    expect((await state(page)).fov).toBeCloseTo(70, 0);
    expect((await state(page)).selection).toBeNull();
    expect(await page.evaluate(() => window.visualViewport.scale)).toBe(1);
  });

  test('two fingers resting on a star and lifting do not select it', async ({ page }) => {
    await open(page, rigel());
    const send = await fingers(page);
    const at = await star(page, 'Rigel');
    for (const staggered of [false, true]) {
      if (staggered) await send('touchStart', [at.x, at.y]);
      await send('touchStart', [at.x, at.y], [at.x + 90, at.y]);
      await send('touchEnd');
      await frame(page);
      expect((await state(page)).selection, `staggered ${staggered}`).toBeNull();
      expect((await state(page)).fov).toBe(70);
    }
    // Lifting one finger and dragging on with the other must not tap either.
    await send('touchStart', [at.x, at.y], [at.x + 90, at.y]);
    await send('touchMove', [at.x, at.y]);
    await send('touchMove', [at.x + 30, at.y]);
    await send('touchEnd');
    expect((await state(page)).selection).toBeNull();
  });

  test('a flicked finger coasts and settles within a second', async ({ page }) => {
    await openMoving(page);
    const send = await fingers(page);
    const { width, height } = page.viewportSize();
    const x = width / 2 - 80, y = height * 0.4;
    await send('touchStart', [x, y]);
    for (let i = 1; i <= 6; i++) {
      await send('touchMove', [x + i * 20, y]);
    }
    await send('touchEnd');
    const frames = await record(page, 1600);
    expect(Math.abs(frames.at(-1).az - frames[0].az)).toBeGreaterThan(2);
    expect(settledAt(frames, 'az', 0.2), 'within about 2 px of rest').toBeLessThan(1000);
  console.log('coast stops fully after ms', Math.round(settledAt(frames, 'az')));
    expect((await state(page)).selection).toBeNull();
  });
});
