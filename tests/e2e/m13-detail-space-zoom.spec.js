import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { test, expect, open, NIGHT } from './helpers.js';
import { choose } from './ui.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

async function waitFrames(page, n = 8) {
  await page.evaluate((count) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= count ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

test('M13 2K textured planets, Solar System orrery, Pleiades named 3D stars, Rigel Space view, and selection zoom', async ({ page }) => {
  await open(page, { t: '2032-01-15T06:00:00Z', lat: 40, lon: -105, az: 180, alt: 40, fov: 60 });

  // 1. Textured Earth (2K day map + clouds + specular oceans + night city lights)
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'earth'))).toBe(true);
  await page.waitForTimeout(350);
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm13-earth.png') });

  // 2. Textured Jupiter, Mars, Saturn, Moon
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'jupiter'))).toBe(true);
  await page.waitForTimeout(250);
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm13-jupiter.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'mars'))).toBe(true);
  await page.waitForTimeout(250);
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm13-mars.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'saturn'))).toBe(true);
  await page.waitForTimeout(250);
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm13-saturn.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'moon'))).toBe(true);
  await page.waitForTimeout(250);
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm13-moon.png') });

  // 3. Upgraded Solar System orrery (real NASA/SDO Sun + 2K textured planets!)
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'sun'))).toBe(true);
  await page.waitForTimeout(300);
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm13-solar-system.png') });

  // 4. Upgraded TRAPPIST-1 (real animated star + procedural PBR exoplanets!)
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('exosystem', 'TRAPPIST-1'))).toBe(true);
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm13-trappist1.png') });

  // 5. Pleiades (M45) — REAL named HYG 3D stars + reflection nebula + labels!
  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await choose(page, 'Pleiades');
  await page.click('#info-inspect-3d');
  await expect(page.locator('#inspect-title')).toHaveText('Pleiades');
  await waitFrames(page, 6);
  const labelText = await page.locator('#inspect-labels').innerText();
  expect(labelText).toContain('Alcyone');
  expect(labelText).toContain('Merope');
  await page.screenshot({ path: join(shots, 'm13-pleiades.png') });

  // 6. Rigel — System (real A+B+C triple!) + Space (real HYG 3D neighborhood!)
  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await choose(page, 'Rigel');
  await page.click('#info-inspect-3d');
  await expect(page.locator('#inspect-view-system')).toHaveAttribute('aria-pressed', 'true');
  await waitFrames(page, 6);
  await page.screenshot({ path: join(shots, 'm13-rigel-system.png') });

  await page.click('#inspect-view-space');
  await expect(page.locator('#inspect-view-space')).toHaveAttribute('aria-pressed', 'true');
  await waitFrames(page, 6);
  expect(await page.locator('#inspect-labels').innerText()).toContain('Rigel');
  await page.screenshot({ path: join(shots, 'm13-rigel-space.png') });
});

test('M13 selection-anchored zoom converges on selected star from wide FOV', async ({ page }, info) => {
  test.skip(info.project.use.hasTouch, 'mouse and keyboard, in desktop coordinates');
  await open(page, { t: NIGHT, az: 180, alt: 40, fov: 65 });
  await choose(page, 'Betelgeuse');
  await waitFrames(page, 4);
  const star = await page.evaluate(() => window.__wayfinder.star('Betelgeuse'));
  // Scroll in near bottom-left corner — must converge on Betelgeuse, NOT corner!
  await page.mouse.move(140, 680);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, -180);
    await waitFrames(page, 2);
  }
  const after = await page.evaluate(() => ({
    s: window.__wayfinder.state(),
    star: window.__wayfinder.star('Betelgeuse'),
  }));
  expect(after.s.fov).toBeLessThan(40);
  expect(Math.hypot(after.star.x - 720, after.star.y - 450)).toBeLessThan(350);
  expect(star).toBeTruthy();
});
