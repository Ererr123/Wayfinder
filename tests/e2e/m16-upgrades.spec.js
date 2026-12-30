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

test('M16: Ceres 2K texture, TRAPPIST-1 Space tab, InstancedMesh moon filter, direct search & zero errors', async ({ page }, testInfo) => {
  await open(page, { t: '2026-06-21T03:00:00Z', lat: 40.7, lon: -74.0, az: 180, alt: 40, fov: 60 });

  const isMobile = testInfo.project.name === 'mobile';
  const suffix = isMobile ? 'mobile' : 'desktop';

  // 1) 1 Ceres with Dawn 2K ceres.jpg texture
  const ceresOpened = await page.evaluate(() => window.__wayfinder.inspect3d.open('smallbody', 'ceres'));
  expect(ceresOpened).toBe(true);
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-title')).toContainText('Ceres');
  if (!isMobile) {
    await page.screenshot({ path: join(shots, `m16-ceres-${suffix}.png`) });
  }

  // 2) TRAPPIST-1 Space tab enabled via exoplanets.json sy_dist!
  const trappistOpened = await page.evaluate(() => window.__wayfinder.inspect3d.open('exosystem', 'TRAPPIST-1'));
  expect(trappistOpened).toBe(true);
  await expect(page.locator('#inspect-view-space')).toBeVisible();
  await expect(page.locator('#inspect-facts')).toContainText('ly');
  await page.locator('#inspect-view-space').click();
  await waitFrames(page, 8);
  await page.screenshot({ path: join(shots, `m16-trappist-space-${suffix}.png`) });

  // 3) Saturn 291 moons InstancedMesh + Retrograde filter bar
  await page.evaluate(() => window.__wayfinder.inspect3d.open('body', 'saturn'));
  await page.locator('#inspect-view-moons').click();
  await waitFrames(page, 8);
  await expect(page.locator('#inspect-moon-filter')).toBeVisible();
  await expect(page.locator('#inspect-moon-count')).toHaveText('291');

  const stats = await page.evaluate(() => window.__wayfinder.stats());
  console.log(`M16_SATURN_STATS_${suffix.toUpperCase()}=${JSON.stringify(stats)}`);
  // InstancedMesh cuts minor moon draw calls massively (well under old ~320 calls!)
  expect(stats.calls).toBeLessThan(120);
  await page.screenshot({ path: join(shots, `m16-saturn-moons-all-${suffix}.png`) });

  await page.locator('#inspect-moon-retrograde').click();
  await waitFrames(page, 6);
  const retroText = await page.locator('#inspect-moon-count').textContent();
  expect(retroText).toMatch(/^\d+\/291$/);
  await page.screenshot({ path: join(shots, `m16-saturn-moons-retro-${suffix}.png`) });

  await page.evaluate(() => window.__wayfinder.inspect3d.close());

  // 4) Direct command palette search for individual moon ("Titan")
  if (!isMobile) {
    await page.locator('#open-search').click();
    await page.locator('#palette input').fill('Titan');
    const titanRow = page.locator('#palette-list li', { hasText: 'Titan' }).first();
    await expect(titanRow).toBeVisible();
    await titanRow.click();
    await waitFrames(page, 8);
    await expect(page.locator('#inspect-title')).toHaveText('Titan');
    await expect(page.locator('#inspect-exit')).toContainText('Saturn');
    await page.screenshot({ path: join(shots, 'm16-search-titan.png') });
    await page.evaluate(() => window.__wayfinder.inspect3d.close());

    // 5) Direct command palette search for individual exoplanet ("TRAPPIST-1 e")
    await page.locator('#open-search').click();
    await page.locator('#palette input').fill('TRAPPIST-1 e');
    const exoRow = page.locator('#palette-list li', { hasText: 'TRAPPIST-1 e' }).first();
    await expect(exoRow).toBeVisible();
    await exoRow.click();
    await waitFrames(page, 8);
    await expect(page.locator('#inspect-title')).toHaveText('TRAPPIST-1 e');
    await expect(page.locator('#inspect-open-star')).toContainText('TRAPPIST-1 e');
    await page.screenshot({ path: join(shots, 'm16-search-trappist1e.png') });
  }
});
