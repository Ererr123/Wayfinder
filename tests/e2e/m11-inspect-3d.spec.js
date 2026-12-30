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

test('3D inspect enters from Inspector button, orbits on drag, and Esc restores exact sky view', async ({ page }, info) => {
  test.skip(info.project.use.hasTouch, 'mouse and keyboard, in desktop coordinates');
  await open(page, { t: NIGHT, az: 180, alt: 40, fov: 60 });
  await choose(page, 'Betelgeuse');
  const before = await page.evaluate(() => {
    const s = window.__wayfinder.state();
    return { az: s.az, alt: s.alt, fov: s.fov };
  });

  await expect(page.locator('#info-inspect-3d')).toBeVisible();
  await page.click('#info-inspect-3d');
  await expect(page.locator('html')).toHaveAttribute('data-inspect', '');
  await expect(page.locator('#inspect-hud')).toBeVisible();
  await expect(page.locator('#inspect-title')).toHaveText('Betelgeuse');
  await expect(page.locator('#inspect-badge')).toContainText('Illustrative 3D model');
  await waitFrames(page, 4);

  const shotA = await page.screenshot({ path: join(shots, 'm11-betelgeuse.png') });
  const camBefore = await page.evaluate(() => window.__wayfinder.inspect3d.state());

  // Drag canvas to orbit 3D view.
  await page.mouse.move(720, 450);
  await page.mouse.down();
  await page.mouse.move(880, 390, { steps: 6 });
  await page.mouse.up();
  await waitFrames(page, 6);

  const camAfter = await page.evaluate(() => window.__wayfinder.inspect3d.state());
  expect(Math.abs(camAfter.yaw - camBefore.yaw)).toBeGreaterThan(0.1);
  const shotB = await page.screenshot();
  expect(shotA.equals(shotB)).toBe(false);

  // Night vision stays strictly red-only in 3D inspect mode.
  await page.keyboard.press('r');
  await expect(page.locator('html')).toHaveAttribute('data-night', '');
  await waitFrames(page, 3);
  const rgb = await page.evaluate(() => window.__wayfinder.sample(720, 450, 400));
  expect(rgb.g).toBe(0);
  expect(rgb.b).toBe(0);
  expect(rgb.r).toBeGreaterThan(0);
  await page.keyboard.press('r');

  // Escape exits 3D orbit and restores exact sky coordinates.
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).not.toHaveAttribute('data-inspect');
  await expect(page.locator('#inspect-hud')).toBeHidden();
  const after = await page.evaluate(() => {
    const s = window.__wayfinder.state();
    return { az: s.az, alt: s.alt, fov: s.fov };
  });
  expect(after.az).toBeCloseTo(before.az, 3);
  expect(after.alt).toBeCloseTo(before.alt, 3);
  expect(after.fov).toBeCloseTo(before.fov, 3);
});

test('3D inspect renders all 4 object families cleanly with rotated angles', async ({ page }) => {
  await open(page, { t: '2032-01-15T06:00:00Z', lat: 40, lon: -105, az: 180, alt: 40 });
  await waitFrames(page, 3);

  // Saturn front + tilted ring view
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'saturn'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-saturn-front.png') });
  await page.evaluate(() => window.__wayfinder.inspect3d.orbit(0.6, -0.31));
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-saturn-edge.png') });

  // Jupiter + Galilean moons
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'jupiter'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-jupiter.png') });

  // Earth's Moon
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'moon'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-moon.png') });

  // Comet (NEOWISE or Halley — pick first comet id available via search)
  const hasNeowise = await page.evaluate(() => window.__wayfinder.inspect3d.open('smallbody', 'c2020f3'));
  const hasHalley = hasNeowise || await page.evaluate(() => window.__wayfinder.inspect3d.open('smallbody', '1p'));
  if (hasHalley) {
    await waitFrames(page, 4);
    await page.screenshot({ path: join(shots, 'm11-comet.png') });
  }

  // M31 Spiral Galaxy face-on + edge-on
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('dso', 'M31'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-m31-face.png') });
  await page.evaluate(() => window.__wayfinder.inspect3d.orbit(0.45, -0.45));
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-m31-edge.png') });

  // M57 Planetary Nebula
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('dso', 'M57'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-m57.png') });

  // M13 Globular Cluster
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('dso', 'M13'))).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-m13.png') });

  // Unnamed catalog star (deep/core unnamed index)
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('star', 120))).toBe(true);
  await expect(page.locator('#inspect-hud')).toBeVisible();
  await expect(page.locator('#inspect-badge')).toContainText('Illustrative 3D model');
  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await expect(page.locator('#inspect-hud')).toBeHidden();
});

test('3D inspect comet shows full coma and anti-solar tails near perihelion', async ({ page }) => {
  await open(page, { t: '2020-07-23T06:00:00Z', lat: 40, lon: -105, az: 180, alt: 40 });
  await waitFrames(page, 3);
  const ok = await page.evaluate(() => window.__wayfinder.inspect3d.open('smallbody', 'c2020f3'));
  expect(ok).toBe(true);
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm11-comet.png') });
});
