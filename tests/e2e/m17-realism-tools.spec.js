import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { expect, open, test } from './helpers.js';
import { choose } from './ui.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

async function waitFrames(page, n = 6) {
  await page.evaluate((count) => new Promise((resolve) => {
    let i = 0;
    const step = () => (++i >= count ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

test('M17: realism maps, small-body orbits, Sirius binary, ISS, tours, sensor FOV, horizon import, PWA & zero 404s', async ({ page }, testInfo) => {
  const notFound = [];
  page.on('response', (res) => {
    if (res.status() === 404) notFound.push(res.url());
  });

  await open(page, { t: '2026-12-16T07:00:00Z', lat: 40, lon: -105, az: 180, alt: 35, fov: 60 });

  const isMobile = testInfo.project.name === 'mobile';
  const suffix = isMobile ? 'mobile' : 'desktop';

  // 1) PWA assets served cleanly
  const pwa = await page.evaluate(async () => {
    const manifestRes = await fetch('./manifest.webmanifest');
    const manifestJson = await manifestRes.json();
    const iconRes = await fetch('./icon.svg');
    return {
      manifestStatus: manifestRes.status,
      manifestName: manifestJson?.name ?? null,
      iconStatus: iconRes.status,
    };
  });
  expect(pwa.manifestStatus).toBe(200);
  expect(pwa.manifestName).toBe('Wayfinder');
  expect(pwa.iconStatus).toBe(200);

  // 2) Sun 3D System view + toggleable small-body orbits
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'sun'))).toBe(true);
  await waitFrames(page, 8);
  const sbBtn = page.locator('#inspect-small-bodies');
  await expect(sbBtn).toBeVisible();
  await expect(sbBtn).toHaveAttribute('aria-pressed', 'true');
  if (!isMobile) {
    await page.screenshot({ path: join(shots, 'm17-sun-smallbodies.png') });
  }
  await sbBtn.click();
  await expect(sbBtn).toHaveAttribute('aria-pressed', 'false');
  await sbBtn.click();
  await expect(sbBtn).toHaveAttribute('aria-pressed', 'true');

  // 3) Saturn 3D globe (ring shadows on cloud deck)
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'saturn'))).toBe(true);
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-title')).toHaveText('Saturn');
  if (!isMobile) {
    await page.screenshot({ path: join(shots, 'm17-saturn-ring-shadows.png') });
  }

  // 4) NASA spacecraft maps: Moon (LROC), Pluto (New Horizons), Enceladus (Cassini), Titan (Cassini VIMS + haze)
  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'moon'))).toBe(true);
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-title')).toHaveText('Moon');
  if (!isMobile) {
    await page.screenshot({ path: join(shots, 'm17-moon-lroc.png') });
  }

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'pluto'))).toBe(true);
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-title')).toHaveText('Pluto');
  if (!isMobile) {
    await page.screenshot({ path: join(shots, 'm17-pluto-nh.png') });
  }

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'saturn'))).toBe(true);
  await page.locator('#inspect-view-moons').click();
  await waitFrames(page, 6);
  const satTargets = await page.evaluate(() => window.__wayfinder.inspect3d.targets());
  const encIdx = satTargets.findIndex((t) => t.name === 'Enceladus');
  expect(encIdx).toBeGreaterThanOrEqual(0);
  await page.evaluate((i) => window.__wayfinder.inspect3d.focus(i), encIdx);
  await waitFrames(page, 5);
  await expect(page.locator('#inspect-open-star')).toContainText('Enceladus');
  await page.locator('#inspect-open-star').click();
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-title')).toHaveText('Enceladus');
  if (!isMobile) {
    await page.screenshot({ path: join(shots, 'm17-enceladus-cassini.png') });
  }

  expect(await page.evaluate(() => window.__wayfinder.inspect3d.open('detail-world', 'titan'))).toBe(true);
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-title')).toContainText(/titan/i);
  if (!isMobile) {
    await page.screenshot({ path: join(shots, 'm17-titan-cassini.png') });
  }

  // 5) Sirius 3D binary (orbit3d)
  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await choose(page, 'Sirius');
  await page.locator('#info-inspect-3d').click();
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-view-system')).toHaveAttribute('aria-pressed', 'true');
  if (!isMobile) {
    await page.screenshot({ path: join(shots, 'm17-sirius-orbit3d.png') });
  }
  await page.evaluate(() => window.__wayfinder.inspect3d.close());
  await waitFrames(page, 4);

  // 6) Satellites: search ISS -> verify ISS (ZARYA) row -> live Altitude / Speed / Period facts
  await page.locator('#open-search').click();
  await page.locator('#palette input').fill('ISS');
  const issRow = page.locator('#palette-list li', { hasText: 'ISS (ZARYA)' }).first();
  await expect(issRow).toBeVisible();
  await issRow.click();
  await waitFrames(page, 6);
  const inspectorText = await page.locator('#info-panel').innerText();
  expect.soft(inspectorText, 'ISS inspector title').toContain('ISS (ZARYA)');
  expect.soft(inspectorText, 'ISS live Altitude fact (caught main.js lastSatUtc NaN bug)').toMatch(/Altitude/i);
  expect.soft(inspectorText, 'ISS live Speed fact').toMatch(/Speed/i);
  expect.soft(inspectorText, 'ISS live Orbital period fact').toMatch(/period/i);
  await page.keyboard.press('Escape');
  await waitFrames(page, 3);

  // 7) Guided Tour: open Layers -> start Orion Star Factory -> verify #tour-stepper -> Next -> screenshot
  await page.locator('#open-layers').click();
  await expect(page.locator('#layer-export-png')).toBeVisible();
  await page.locator('#layers button', { hasText: 'Orion Star Factory' }).click();
  const stepper = page.locator('#tour-stepper');
  await expect(stepper).toBeVisible();
  await page.locator('#tour-next').click();
  await waitFrames(page, 6);
  await expect(page.locator('#tour-stop-title')).toContainText("De Mairan");
  await page.screenshot({ path: join(shots, `m17-tour-${suffix}.png`) });
  await page.locator('#tour-exit').click();
  await expect(stepper).toBeHidden();

  // 8) Sensor FOV frame: open Layers -> select camera sensor -> capture screenshot
  if (!isMobile) {
    await page.locator('#open-layers').click();
    await page.locator('#sensor-frame-select').selectOption('ff35');
    await waitFrames(page, 6);
    await page.locator('#open-layers').click();
    await waitFrames(page, 4);
    await page.screenshot({ path: join(shots, 'm17-sensor-fov.png') });
    await expect.soft(page.locator('#sensor-frame-overlay'), 'sensor frame overlay should become visible when preset selected').toBeVisible();
  }

  // 9) Custom horizon import: paste CSV -> apply -> confirm saved -> screenshot -> clear
  if (!isMobile) {
    await page.locator('#open-layers').click();
    await page.locator('#layer-horizon-import').click();
    await expect(page.locator('#horizon-import')).toBeVisible();
    await page.locator('#horizon-data').fill('0,5\n90,14\n180,3\n270,9');
    await page.locator('#horizon-apply').click();
    await expect(page.locator('#horizon-status')).toContainText(/Saved/i);
    await page.screenshot({ path: join(shots, 'm17-horizon-import.png') });
    await page.locator('#horizon-clear').click();
    await expect(page.locator('#horizon-status')).toContainText(/Cleared/i);
    await page.locator('#horizon-import button[aria-label="Close"]').click();
  }

  // 10) Zero 404 responses (no missing textures or catalogs)
  expect(notFound, '404 responses').toEqual([]);
});
