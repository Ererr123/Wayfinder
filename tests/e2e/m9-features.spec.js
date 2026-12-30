import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { test, expect, open, NIGHT } from './helpers.js';
import { choose } from './ui.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

test('coordinate search jumps to pasted RA/Dec and offers pin action', async ({ page }) => {
  await open(page, { t: NIGHT });
  await page.click('#open-search');
  await page.fill('#palette-input', '05h 35m 17s -05° 23\' 28"');
  const items = page.locator('#palette-list li');
  await expect(items.first()).toContainText('Go to 05h 35m -05° 23\'');
  await expect(items.nth(1)).toContainText('Pin custom name at 05h 35m -05° 23\'');
  await items.first().click();
  await expect(page.locator('#palette')).toBeHidden();
});

test('custom star pin saves, shows IAU notice, persists across reload, and can be deleted', async ({ page }) => {
  await open(page, { t: NIGHT });
  await page.click('#open-search');
  await page.fill('#palette-input', '05h 55m 10s +07° 24\' 25"');
  await page.locator('#palette-list li').nth(1).click();

  await expect(page.locator('#pins-dialog')).toBeVisible();
  await page.fill('#pin-name', 'My Gift Star');
  await page.fill('#pin-note', 'Certificate #1042');
  await page.click('#pins-dialog button[type="submit"]');
  await expect(page.locator('#pins-dialog')).toContainText('My Gift Star');
  await page.screenshot({ path: join(shots, 'm9-pins.png') });

  // Jump to pin and inspect IAU naming notice.
  await page.locator('#pins-dialog button', { hasText: 'Jump to' }).click();
  await expect(page.locator('#info-panel')).toBeVisible();
  await expect(page.locator('#star-name')).toHaveText('My Gift Star');
  await expect(page.locator('#info-notice')).toContainText('IAU');

  // Verify persistence across reload via search.
  await open(page, { t: NIGHT });
  await page.click('#open-search');
  await page.fill('#palette-input', 'My Gift Star');
  await expect(page.locator('#palette-list li').first()).toContainText('My Gift Star');
  await page.locator('#palette-list li').first().click();
  await page.click('#info-pin');
  await expect(page.locator('#pins-dialog')).toBeVisible();
  await page.click('#pin-cancel');
  await page.locator('#pins-dialog button', { hasText: 'Delete' }).click();
  await expect(page.locator('#pins-dialog')).toContainText('No saved pins');
});

test('angular separation ruler measures Betelgeuse to Rigel and clears with Esc', async ({ page }) => {
  await open(page, { t: NIGHT, fov: 60 });
  await choose(page, 'betelgeuse');
  await expect(page.locator('#info-measure')).toBeVisible();
  await page.click('#info-measure');
  await expect(page.locator('#info-ruler')).toContainText('Anchor: Betelgeuse');

  // Click Rigel directly on the canvas to complete the measurement.
  const rigel = await page.evaluate(() => window.__wayfinder.star('Rigel'));
  expect(rigel?.onScreen).toBe(true);
  await page.mouse.click(rigel.x, rigel.y);

  await expect(page.locator('#info-ruler')).toContainText('Rigel');
  await expect(page.locator('#info-ruler')).toContainText('18° 3');
  await expect(page.locator('.label-ruler')).toBeVisible();
  await page.screenshot({ path: join(shots, 'm9-ruler.png') });

  // First Escape clears ruler while keeping inspector open.
  await page.keyboard.press('Escape');
  await expect(page.locator('#info-ruler')).toBeHidden();
  await expect(page.locator('#info-panel')).toBeVisible();
});

test('eyepiece FOV overlay scales cleanly and follows night vision', async ({ page }, info) => {
  test.skip(info.project.use.hasTouch, 'mouse and keyboard, in desktop coordinates');
  await open(page, { t: NIGHT, fov: 20 });
  await page.click('#open-layers');
  await page.selectOption('#layer-eyepiece', 'bino7x50');
  await page.keyboard.press('Escape');

  const overlay = page.locator('#eyepiece-overlay');
  await expect(overlay).toBeVisible();
  await expect(overlay.locator('svg')).toBeVisible();
  await expect(overlay).toContainText('7×50 binoculars');
  await page.screenshot({ path: join(shots, 'm9-eyepiece.png') });

  // Switch to rectangular sensor frame and enable night vision.
  await page.click('#open-layers');
  await page.selectOption('#layer-eyepiece', 'ff200');
  await page.keyboard.press('r');
  await expect(page.locator('html')).toHaveAttribute('data-night', '');
  await expect(overlay.locator('svg rect')).toHaveCount(1);
});
