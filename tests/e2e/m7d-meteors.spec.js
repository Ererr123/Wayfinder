import { expect, open, test } from './helpers.js';

const DENVER = { lat: 40, lon: -105 };

test('Perseids peak shows positive rate, search shows simulated notice, winter has rate 0', async ({ page }) => {
  // Perseids peak 2027-08-13 ~06:00 UTC (before dawn in Denver, radiant high in NE)
  await open(page, { lat: DENVER.lat, lon: DENVER.lon, t: '2027-08-13T08:00:00Z', az: 45, alt: 45, fov: 70, bortle: 2 });
  const peak = await page.evaluate(() => window.__wayfinder.meteors());
  console.log('Perseids peak:', peak);
  expect(peak.rate).toBeGreaterThan(10);

  // Search Perseids in palette
  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('Perseids');
  await expect(page.locator('#palette-list li').first()).toContainText('Perseids');
  await page.locator('#palette-list li').first().click();
  await expect(page.locator('#info-panel')).toContainText('Active');
  await expect(page.locator('#info-panel')).toContainText('Meteors shown are simulated.');

  // Off-peak quiet date (mid-February)
  await open(page, { lat: DENVER.lat, lon: DENVER.lon, t: '2027-02-15T07:00:00Z', az: 180, alt: 45, fov: 70, bortle: 2 });
  const quiet = await page.evaluate(() => window.__wayfinder.meteors());
  console.log('Quiet night:', quiet);
  expect(quiet.rate).toBe(0);
  expect(quiet.count).toBe(0);
});
