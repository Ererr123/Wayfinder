import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, open, state, star, horizontal, DEG, peaks, DAY } from './helpers.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));
const touch = (info) => info.project.name === 'mobile';

async function drag(page, info, dx, dy) {
  const { width, height } = page.viewportSize();
  const x = Math.round(width / 2 - dx / 2), y = Math.round(height * 0.45 - dy / 2);
  if (!touch(info)) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 10 });
    return page.mouse.up();
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type, px, py) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
  await send('touchStart', x, y);
  for (let i = 1; i <= 10; i++) await send('touchMove', x + (dx * i) / 10, y + (dy * i) / 10);
  await send('touchEnd');
}

const tap = (page, info, x, y) => (touch(info) ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));

test('dragging right moves the sky right; dragging down raises the view', async ({ page }, info) => {
  await open(page);
  const before = await star(page, 'Betelgeuse');
  await drag(page, info, 100, 0);
  const s1 = await state(page);
  expect(s1.az).toBeLessThan(180);
  expect((await star(page, 'Betelgeuse')).x).toBeGreaterThan(before.x + 50);
  const mid = await star(page, 'Betelgeuse');
  await drag(page, info, 0, 100);
  expect((await state(page)).alt).toBeGreaterThan(25);
  expect((await star(page, 'Betelgeuse')).y).toBeGreaterThan(mid.y + 50);
  expect((await state(page)).selection).toBeNull();
  expect(await page.evaluate(() => [window.scrollX, window.scrollY, window.visualViewport.scale])).toEqual([0, 0, 1]);
});

test('clicking or tapping a star selects the one under the pointer', async ({ page }, info) => {
  for (const name of ['Rigel', 'Betelgeuse']) {
    const o = horizontal(name);
    await open(page, { az: o.az, alt: o.alt - 8 });
    const p = await star(page, name);
    await tap(page, info, p.x, p.y);
    await expect(page.locator('#star-name')).toHaveText(name);
    await expect(page.locator('#info-panel')).toBeVisible();
  }
  await page.screenshot({ path: join(shots, `${info.project.name}-inspector.png`) });
  await page.locator('#info-close').click();
  await expect(page.locator('#info-panel')).toBeHidden();
});

test('pick radius: 18 px off selects by touch, not by mouse', async ({ page }, info) => {
  const o = horizontal('Rigel');
  await open(page, { az: o.az, alt: o.alt - 8, fov: 30 });
  const p = await star(page, 'Rigel');
  await tap(page, info, p.x + 18, p.y);
  if (touch(info)) await expect(page.locator('#star-name')).toHaveText('Rigel');
  else await expect(page.locator('#info-panel')).toBeHidden();
});

test('search fly-to centres the target within 1 deg', async ({ page }, info) => {
  await open(page, { az: 0, alt: 60 });
  await page.locator('#search-input').fill('sir');
  await expect(page.locator('.result-item').first()).toContainText('Sirius');
  await page.screenshot({ path: join(shots, `${info.project.name}-search.png`) });
  await page.locator('#search-input').fill('Sirius');
  await page.locator('#search-input').press('Enter');
  const s = await state(page);
  const o = horizontal('Sirius');
  const sep = Math.acos(Math.min(1, Math.sin(s.alt * DEG) * Math.sin(o.alt * DEG)
    + Math.cos(s.alt * DEG) * Math.cos(o.alt * DEG) * Math.cos((s.az - o.az) * DEG))) / DEG;
  expect(sep).toBeLessThan(1);
  const { width, height } = page.viewportSize();
  expect((await peaks(page, [{ x: width / 2, y: height / 2 }], 6))[0]).toBeGreaterThan(100);
  await expect(page.locator('#star-name')).toHaveText('Sirius');
  await expect(page.locator('#i-dist')).toHaveText('8.6 ly');
  await expect(page.locator('#i-not-visible')).toBeHidden();
  await page.screenshot({ path: join(shots, `${info.project.name}-flyto.png`) });
});

test('a star below the horizon is inspected without moving the view', async ({ page }) => {
  await open(page);
  await page.locator('#search-input').fill('Vega');
  await page.locator('#search-input').press('Enter');
  await expect(page.locator('#i-not-visible')).toHaveText('Below the horizon');
  expect((await state(page)).az).toBe(180);
  expect((await state(page)).alt).toBe(25);
});

test('unknown distance reads "unknown", and no star shows NaN', async ({ page, request }) => {
  const { columns, rows } = await (await request.get('/data/named-stars.json')).json();
  const unknown = rows.find((r) => r[columns.indexOf('dist_pc')] === null);
  await open(page);
  if (!unknown) { test.info().annotations.push({ type: 'note', description: 'no null distance in data' }); return; }
  await page.locator('#search-input').fill(unknown[0]);
  await page.locator('#search-input').press('Enter');
  await expect(page.locator('#i-dist')).toHaveText('unknown');
  await expect(page.locator('#info-panel')).not.toContainText(/NaN|undefined|null/);
});

test('wheel zooms the sky within limits and not over a panel', async ({ page }, info) => {
  test.skip(touch(info), 'no wheel on touch');
  await open(page);
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -5000);
  await expect.poll(async () => (await state(page)).fov).toBe(10);
  await page.mouse.wheel(0, 50000);
  await expect.poll(async () => (await state(page)).fov).toBe(90);
  await page.locator('#location-panel').hover();
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(300);
  expect((await state(page)).fov).toBe(90);
});

test('resize keeps picking and labels aligned', async ({ page }) => {
  const o = horizontal('Rigel');
  await open(page, { az: o.az, alt: o.alt - 8 });
  await page.setViewportSize({ width: 800, height: 600 });
  await expect.poll(async () => Math.round((await star(page, 'Rigel')).x)).toBe(400);
  const p = await star(page, 'Rigel');
  expect((await peaks(page, [p]))[0]).toBeGreaterThan(100);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('#star-name')).toHaveText('Rigel');
});

test.describe('device pixel ratio 2', () => {
  test.use({ deviceScaleFactor: 2 });
  test('canvas is sharp, stars line up, picking works', async ({ page }, info) => {
    const o = horizontal('Rigel');
    await open(page, { az: o.az, alt: o.alt - 8 });
    const size = page.viewportSize();
    expect(await page.evaluate(() => [window.devicePixelRatio, document.getElementById('c').width])).toEqual([2, size.width * 2]);
    const p = await star(page, 'Rigel');
    expect((await peaks(page, [p]))[0]).toBeGreaterThan(100);
    await page.screenshot({ path: join(shots, `${info.project.name}-dpr2.png`) });
    await tap(page, info, p.x, p.y);
    await expect(page.locator('#star-name')).toHaveText('Rigel');
  });
});

test('panels do not overlap or leave the viewport', async ({ page }, info) => {
  await open(page);
  const size = page.viewportSize();
  await page.locator('#search-input').fill('Sirius');
  await page.locator('#search-input').press('Enter');
  if (await page.locator('#loc-body').isHidden()) await page.locator('#loc-header').click();
  await page.screenshot({ path: join(shots, `${info.project.name}-panels-open.png`) });
  const boxes = [];
  for (const id of ['#search-wrap', '#info-panel', '#location-panel']) boxes.push([id, await page.locator(id).boundingBox()]);
  for (const [id, b] of boxes) {
    expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= size.width && b.y + b.height <= size.height, id).toBe(true);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, p] = boxes[i], [c, q] = boxes[j];
      expect(p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height, `${a} overlaps ${c}`).toBe(false);
    }
  }
});

test('invisible daytime stars cannot be selected', async ({ page }) => {
  await open(page, { t: DAY, az: 0, alt: 40 });
  const at = await star(page, 'Polaris');
  expect(at.onScreen).toBe(true);
  await page.mouse.click(at.x, at.y);
  expect((await state(page)).selection).toBe(null);
});
