import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { test, expect, open, NIGHT } from './helpers.js';
import { choose } from './ui.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

async function waitFrames(page, n = 4) {
  await page.evaluate((count) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= count ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

test('M12a NASA-style stars, exotic 3D objects, sharpened M31, and night vision', async ({ page }) => {
  await open(page, { t: NIGHT, az: 180, alt: 40, fov: 60 });

  // Capture Betelgeuse, Sun, Rigel
  await choose(page, 'Betelgeuse');
  await page.click('#info-inspect-3d');
  await expect(page.locator('#inspect-title')).toHaveText('Betelgeuse');
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-betelgeuse.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'sun'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-sun.png') });

  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await choose(page, 'Rigel');
  await page.click('#info-inspect-3d');
  await expect(page.locator('#inspect-title')).toHaveText('Rigel');
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-rigel.png') });

  // Capture Exotic 3D models
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exotic', 'sgra'))).toBe(true);
  await expect(page.locator('#inspect-title')).toHaveText('Sagittarius A*');
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-sgra.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exotic', 'm87bh'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-m87bh.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exotic', '3c273'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-3c273.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exotic', 'crab'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-crab-pulsar.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exotic', 'siriusb'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-sirius-b.png') });

  // Night vision stays strictly red-only on black hole 3D inspect
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exotic', 'sgra'))).toBe(true);
  await page.keyboard.press('r');
  await expect(page.locator('html')).toHaveAttribute('data-night', '');
  await waitFrames(page, 3);
  const rgb = await page.evaluate(() => window.__wayfinder.sample(720, 450, 400));
  expect(rgb.g).toBe(0);
  expect(rgb.b).toBe(0);
  expect(rgb.r).toBeGreaterThan(0);
  await page.keyboard.press('r');

  // Sharpened M31 face-on + edge-on
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('dso', 'M31'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-m31-face.png') });
  await page.evaluate(() => window.__wayfinder.inspect3d.orbit(0.45, -0.45));
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-m31-edge.png') });

  // Esc restores sky
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).not.toHaveAttribute('data-inspect');
});

test('M12a Compact objects & AGN layer is off by default and toggles cleanly', async ({ page }) => {
  await open(page, { t: NIGHT, az: 180, alt: 40, fov: 60 });
  const initial = await page.evaluate(() => window.__wayfinder.state().settings.compactObjects);
  expect(initial).toBe(false);

  // Open Layers popover and check label & toggle
  await page.click('#open-layers');
  const box = page.locator('#layer-compactObjects');
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect(page.locator('#layers')).toContainText('Compact objects & AGN');
  await box.check();
  await expect(box).toBeChecked();
  await page.keyboard.press('Escape');

  // Search Sgr A* and verify inspector + Inspect 3D button work
  await choose(page, 'Sagittarius A*');
  await expect(page.locator('#star-name')).toHaveText('Sagittarius A*');
  await expect(page.locator('#info-inspect-3d')).toBeVisible();
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12a-layer-on.png') });
});
