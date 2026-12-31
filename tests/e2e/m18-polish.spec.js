import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { expect, open, test } from './helpers.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

async function waitFrames(page, n = 6) {
  await page.evaluate((count) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= count ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

test('M18 polish: Mimas/Charon NASA maps, live satellites layer, Tonight satellite passes & zero 404s', async ({ page }, testInfo) => {
  const errors = [];
  const notFound = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (r) => { if (r.status() === 404) notFound.push(r.url()); });

  await open(page, { t: '2026-12-31T03:00:00Z', lat: 40.015, lon: -105.27, az: 180, alt: 35, fov: 60 });
  const isMobile = testInfo.project.name === 'mobile';

  // 1) Mimas & Charon real NASA maps
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('detail-world', 'mimas'))).toBe(true);
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-scale')).toContainText('PIA17214');
  if (!isMobile) await page.screenshot({ path: join(shots, 'm18-mimas-cassini.png') });

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('detail-world', 'charon'))).toBe(true);
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-scale')).toContainText('PIA19866');
  if (!isMobile) await page.screenshot({ path: join(shots, 'm18-charon-nh.png') });

  await page.evaluate(() => window.__wayfinder.inspect3d.close());

  // 2) Layers "Satellites & ISS" toggle exists and is checked by default
  await page.locator('#open-layers').click();
  await expect(page.locator('#layer-satellites')).toBeVisible();
  await expect(page.locator('#layer-satellites')).toBeChecked();
  await page.keyboard.press('Escape');

  // 3) Tonight panel includes Satellite passes section
  await page.locator('#open-tonight').click();
  await expect(page.locator('#tonight-satellites')).toBeVisible({ timeout: 10000 });
  if (!isMobile) {
    await page.locator('#tonight-satellites').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, 'm18-tonight-satellites.png') });
  } else {
    await page.locator('#tonight-satellites').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, 'm18-tonight-satellites-mobile.png') });
  }

  expect(notFound, notFound.join('\n')).toEqual([]);
  expect(errors, errors.join('\n')).toEqual([]);
});
