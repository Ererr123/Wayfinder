import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, open, test } from './helpers.js';

const shots = join('C:\\Users\\djpal\\OneDrive\\Documents\\GitHub\\Wayfinder', 'tests', 'screenshots');
mkdirSync(shots, { recursive: true });

const waitFrames = (page, count = 3) => page.evaluate((n) => new Promise((resolve) => {
  let i = 0;
  const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
  requestAnimationFrame(step);
}), count);

test('Grids and reference lines add at most 1 draw call and render cleanly', async ({ page }) => {
  await open(page, { lat: 40, lon: -105, t: '2026-12-16T07:00:00Z', az: 180, alt: 40, fov: 70 });
  await waitFrames(page, 3);
  const off = await page.evaluate(() => window.__wayfinder.stats().calls);

  await open(page, {
    lat: 40, lon: -105, t: '2026-12-16T07:00:00Z', az: 180, alt: 40, fov: 70,
    equator: 1, ecliptic: 1, meridian: 1, gridEquatorial: 1,
  });
  await waitFrames(page, 3);
  const eq = await page.evaluate(() => window.__wayfinder.stats().calls);
  console.log('Grid draw calls:', { off, eq, delta: eq - off });
  expect(eq - off).toBeLessThanOrEqual(1);
  await page.screenshot({ path: join(shots, 'm8a-eq-ecl.png') });

  await open(page, {
    lat: 40, lon: -105, t: '2026-12-16T07:00:00Z', az: 180, alt: 40, fov: 70,
    gridHorizontal: 1, gridGalactic: 1, ecliptic: 1, equator: 1, meridian: 1,
  });
  await waitFrames(page, 3);
  const all = await page.evaluate(() => window.__wayfinder.stats().calls);
  console.log('All grids draw calls:', { off, all, delta: all - off });
  expect(all - off).toBeLessThanOrEqual(1);
  await page.screenshot({ path: join(shots, 'm8a-grids-all.png') });

  // Verify Share dialog 2-column formatting fix
  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('Share this view');
  await page.locator('#palette-list li').first().click();
  await expect(page.locator('#share')).toBeVisible();
  await page.screenshot({ path: join(shots, 'm8-share-fixed.png') });
});
