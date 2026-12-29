import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, open, test } from './helpers.js';

const shots = join('C:\\Users\\djpal\\OneDrive\\Documents\\GitHub\\Wayfinder', 'tests', 'screenshots');
mkdirSync(shots, { recursive: true });

test('Tonight panel loads all sections and Share dialog builds link', async ({ page }) => {
  await open(page, { lat: 40, lon: -105, t: '2026-12-16T07:00:00Z', az: 180, alt: 40, fov: 70, bortle: 3 });
  await page.keyboard.press('t');
  await expect(page.locator('#tonight')).toBeVisible();
  await expect(page.locator('#tonight-night')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#tonight-moon')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#tonight-planets')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#tonight-deep')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#tonight-showers')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#tonight-eclipses')).toBeVisible({ timeout: 5000 });
  await page.screenshot({ path: join(shots, 'm8-tonight.png') });

  // Open Share this view from palette
  await page.keyboard.press('Escape');
  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('Share this view');
  await page.locator('#palette-list li').first().click();
  await expect(page.locator('#share')).toBeVisible();
  const link = await page.locator('#share-link').inputValue();
  expect(link).toContain('bortle=3');
  await page.screenshot({ path: join(shots, 'm8-share.png') });
});
