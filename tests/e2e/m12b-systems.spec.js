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

test('M12b Solar System orrery, TRAPPIST-1, 51 Pegasi, Alpha Centauri, Saturn moons, and honest solitary stars', async ({ page }) => {
  await open(page, { t: NIGHT, az: 180, alt: 40, fov: 60 });

  // 1. Sun lands on real Solar System orrery with System <-> Star toggle
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'sun'))).toBe(true);
  await expect(page.locator('#inspect-mode-toggle')).toBeVisible();
  await expect(page.locator('#inspect-view-system')).toHaveAttribute('aria-pressed', 'true');
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12b-solar-system.png') });

  // Focus Jupiter inside Solar System orrery
  const sunTargets = await page.evaluate(() => window.__wayfinder.inspect3d.targets());
  const jupIdx = sunTargets.findIndex((t) => t.name === 'Jupiter');
  expect(jupIdx).toBeGreaterThan(0);
  await page.evaluate((i) => window.__wayfinder.inspect3d.focus(i), jupIdx);
  await expect(page.locator('#inspect-title')).toHaveText('Jupiter');
  await expect(page.locator('#inspect-focus-back')).toBeVisible();
  await page.click('#inspect-focus-back');
  await expect(page.locator('#inspect-title')).toHaveText('Sun');

  // Toggle to Star globe
  await page.click('#inspect-view-globe');
  await expect(page.locator('#inspect-view-globe')).toHaveAttribute('aria-pressed', 'true');
  await waitFrames(page, 4);

  // 2. Search TRAPPIST-1 (real non-HYG NASA Exoplanet Archive host!)
  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await choose(page, 'TRAPPIST-1');
  await expect(page.locator('#star-name')).toHaveText('TRAPPIST-1');
  await page.click('#info-inspect-3d');
  await expect(page.locator('#inspect-title')).toHaveText('TRAPPIST-1');
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12b-trappist1.png') });
  const t1Targets = await page.evaluate(() => window.__wayfinder.inspect3d.targets());
  expect(t1Targets.length).toBe(8); // host + 7 real planets

  // 3. 51 Pegasi (HYG-matched real exoplanet host)
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exosystem', '51 Peg'))).toBe(true);
  await expect(page.locator('#inspect-title')).toHaveText('51 Peg');
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12b-51peg.png') });

  // 4. Sirius binary system (Sirius A + real white dwarf companion Sirius B)
  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await choose(page, 'Sirius');
  await page.click('#info-inspect-3d');
  await expect(page.locator('#inspect-view-system')).toHaveAttribute('aria-pressed', 'true');
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12b-sirius-system.png') });

  // 5. Saturn Globe <-> Moons toggle (Enceladus, Rhea, Titan, Iapetus)
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'saturn'))).toBe(true);
  await expect(page.locator('#inspect-mode-toggle')).toBeVisible();
  await expect(page.locator('#inspect-view-globe')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#inspect-view-moons');
  await expect(page.locator('#inspect-view-moons')).toHaveAttribute('aria-pressed', 'true');
  await waitFrames(page, 4);
  await page.screenshot({ path: join(shots, 'm12b-saturn-moons.png') });
  const satTargets = await page.evaluate(() => window.__wayfinder.inspect3d.targets());
  expect(satTargets.some((t) => t.name === 'Titan')).toBe(true);
  expect(satTargets.some((t) => t.name === 'Enceladus')).toBe(true);

  // 6. Solitary star shows Star | Space toggle (no System tab) + honest empty catalog note
  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await choose(page, 'Betelgeuse');
  await page.click('#info-inspect-3d');
  await expect(page.locator('#inspect-view-system')).toHaveCount(0);
  await expect(page.locator('#inspect-view-globe')).toBeVisible();
  await expect(page.locator('#inspect-view-space')).toBeVisible();
  await expect(page.locator('#inspect-note')).toContainText('No confirmed exoplanets or companions in catalog.');
});
