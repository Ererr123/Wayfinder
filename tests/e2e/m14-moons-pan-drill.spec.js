import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { test, expect, open } from './helpers.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

async function waitFrames(page, n = 6) {
  await page.evaluate((count) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= count ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

test('M14 Saturn 11 moons, camera pan, Titan drill-down, Solar System->Earth drill, and 51 Peg Space tab', async ({ page }) => {
  await open(page, { t: '2032-01-15T06:00:00Z', lat: 40, lon: -105, az: 180, alt: 40, fov: 60 });

  // 1. Saturn Moons: ALL 291 confirmed moons (major + inclined 3D irregular clouds)!
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'saturn'))).toBe(true);
  await page.click('#inspect-view-moons');
  await waitFrames(page, 6);
  const satNote = await page.locator('#inspect-note').innerText();
  expect(satNote).toContain('All confirmed Saturnian moons');
  const satTargets = await page.evaluate(() => window.__wayfinder.inspect3d.targets());
  expect(satTargets.length).toBeGreaterThanOrEqual(250);
  expect(satTargets.some((t) => t.name === 'Mimas')).toBe(true);
  expect(satTargets.some((t) => t.name === 'Hyperion')).toBe(true);
  expect(satTargets.some((t) => t.name === 'Phoebe')).toBe(true);
  const labels = await page.locator('#inspect-labels').innerText();
  expect(labels).toContain('Titan');
  expect(labels).toContain('Rhea');
  await page.screenshot({ path: join(shots, 'm15-saturn-291-moons.png') });

  // 1b. Jupiter Moons: ALL 107 confirmed Jovian moons!
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'jupiter'))).toBe(true);
  await page.click('#inspect-view-moons');
  await waitFrames(page, 6);
  const jupTargets = await page.evaluate(() => window.__wayfinder.inspect3d.targets());
  expect(jupTargets.length).toBeGreaterThanOrEqual(100);
  await page.screenshot({ path: join(shots, 'm15-jupiter-107-moons.png') });

  // Re-open Saturn moons for Titan drill test
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'saturn'))).toBe(true);
  await page.click('#inspect-view-moons');
  await waitFrames(page, 5);

  // 2. Focus Titan inside Saturn Moons -> Open Titan full 3D globe -> Back to Saturn!
  const titanIdx = satTargets.findIndex((t) => t.name === 'Titan');
  await page.evaluate((i) => window.__wayfinder.inspect3d.focus(i), titanIdx);
  await waitFrames(page, 5);
  await expect(page.locator('#inspect-open-star')).toContainText('Open Titan in 3D');
  await page.click('#inspect-open-star');
  await expect(page.locator('#inspect-title')).toHaveText('Titan');
  await expect(page.locator('#inspect-exit')).toContainText('Back to Saturn');
  await waitFrames(page, 5);
  await page.screenshot({ path: join(shots, 'm14-titan-detail.png') });
  await page.click('#inspect-exit');
  await expect(page.locator('#inspect-title')).toHaveText('Saturn');

  // 3. Solar System pan moves camera target cleanly + drill straight into Earth!
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'sun'))).toBe(true);
  await waitFrames(page, 5);
  const beforePan = await page.evaluate(() => window.__wayfinder.inspect3d.state());
  await page.evaluate(() => window.__wayfinder.inspect3d.pan(220, -140));
  await waitFrames(page, 4);
  const afterPan = await page.evaluate(() => window.__wayfinder.inspect3d.state());
  expect(Math.hypot(afterPan.target[0] - beforePan.target[0], afterPan.target[2] - beforePan.target[2])).toBeGreaterThan(0.5);

  const sunTargets = await page.evaluate(() => window.__wayfinder.inspect3d.targets());
  const earthIdx = sunTargets.findIndex((t) => t.name === 'Earth');
  await page.evaluate((i) => window.__wayfinder.inspect3d.focus(i), earthIdx);
  await waitFrames(page, 4);
  await page.click('#inspect-open-star');
  await expect(page.locator('#inspect-title')).toHaveText('Earth');
  await expect(page.locator('#inspect-exit')).toContainText('Back to Sun');
  await page.waitForTimeout(250);
  await waitFrames(page, 5);
  await page.screenshot({ path: join(shots, 'm14-sun-to-earth.png') });

  // 4. 51 Peg (HYG-matched exoplanet system) exposes System | Star | Space!
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exosystem', '51 Peg'))).toBe(true);
  await expect(page.locator('#inspect-view-system')).toBeVisible();
  await expect(page.locator('#inspect-view-globe')).toBeVisible();
  await expect(page.locator('#inspect-view-space')).toBeVisible();
  await page.click('#inspect-view-space');
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm14-51peg-space.png') });
});
