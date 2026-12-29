// Saved preferences: restored, never stronger than the address, and safe when broken.
import { test, expect, ready, state, open, NIGHT } from './helpers.js';
import { submitPlace, openLocation } from './ui.js';

const KEY = 'wayfinder.prefs';
const bare = `/?test=1&t=${NIGHT}`;
const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
async function visit(page, url = bare) {
  await page.goto(url);
  await ready(page);
}
// Writes the storage once, before the app first runs.
async function seed(page, value) {
  await page.goto('/favicon-none').catch(() => {});
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, typeof value === 'string' ? value : JSON.stringify(value)]);
}

test('settings, time mode and place survive a reload', async ({ page, net }) => {
  await visit(page);
  await page.keyboard.press('r');
  await page.locator('#time-mode').click();
  await submitPlace(page, '12.5, 34.5');
  await expect.poll(async () => (await saved(page))?.location?.lat).toBe(12.5);
  net.requests.length = 0;
  await visit(page);
  const s = await state(page);
  expect([s.settings.nightVision, s.timeMode, s.lat, s.lon]).toEqual([true, 'utc', 12.5, 34.5]);
  expect(net.requests.filter((u) => u.includes('ipapi')), 'a saved place disables detection').toEqual([]);
});

test('the address wins over what was saved, and its values are not saved', async ({ page }) => {
  await open(page);
  await seed(page, { v: 1, timeMode: 'lmt', settings: { bortle: 7, lines: false }, location: { lat: 1, lon: 2, source: 'manual', label: 'Saved' } });
  await visit(page, `/?test=1&t=${NIGHT}&lat=40&lon=-105&bortle=2&stars=0`);
  const s = await state(page);
  expect([s.lat, s.lon, s.settings.bortle, s.settings.stars, s.settings.lines]).toEqual([40, -105, 2, false, false]);
  await page.keyboard.press('r');
  await expect.poll(async () => (await saved(page)).settings.nightVision).toBe(true);
  const after = await saved(page);
  expect([after.settings.bortle, after.settings.stars, after.location.lat]).toEqual([7, undefined, 1]);
});

for (const [label, value] of [
  ['not JSON', '{{{'],
  ['wrong version', { v: 99, settings: { nightVision: true } }],
  ['wrong types', { v: 1, timeMode: 'mars', settings: { bortle: 'x', nightVision: 'yes' }, location: { lat: 999, lon: 'a', source: 'manual' } }],
  ['null', 'null'],
]) {
  test(`corrupted preferences (${label}) are ignored`, async ({ page }) => {
    await open(page);
    await seed(page, value);
    await visit(page);
    const s = await state(page);
    expect([s.settings.bortle, s.settings.nightVision, s.timeMode, s.locationSource]).toEqual([3, false, 'lmt', 'default']);
    expect(Number.isFinite(s.lat) && Math.abs(s.lat) <= 90).toBe(true);
  });
}

test('storage that throws does not stop the app', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } });
  });
  await visit(page);
  await page.keyboard.press('r');
  await submitPlace(page, '12, 34');
  await page.waitForTimeout(500);
  expect((await state(page)).lat).toBe(12);
});

test('a saved place name with markup is shown as text', async ({ page }) => {
  const label = '<img src=x onerror="window.__pwned=1">';
  await open(page);
  await seed(page, { v: 1, settings: {}, location: { lat: 1, lon: 2, source: 'search', label } });
  await visit(page);
  await expect(page.locator('#open-location')).toHaveText(label);
  await openLocation(page);
  await expect(page.locator('#loc-current')).toContainText(label);
  expect(await page.locator('#ui img').count()).toBe(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});
