// How a user reaches things in the interface, so that specs say what they mean.
import { expect } from './helpers.js';

export const isPhone = (page) => page.viewportSize().width < 600;

export async function openSearch(page) {
  if (await page.locator('#palette').isHidden()) await page.locator('#open-search').click();
}

// Types a query (opening the palette if needed) and returns the result rows.
export async function search(page, q) {
  await openSearch(page);
  await page.locator('#palette-input').fill(q);
  return page.locator('#palette-list [role=option]');
}

// Searches and takes the first result with Enter.
export async function choose(page, q) {
  await (await search(page, q)).first().waitFor();
  await page.locator('#palette-input').press('Enter');
  await expect(page.locator('#palette')).toBeHidden();
}

// The inspector row with this label, and its value.
export const infoRow = (page, label) => page.locator(`#info-panel [data-row="${label}"]`);
export const infoValue = (page, label) => infoRow(page, label).locator('dd');

// On a phone the date and time fields live in a sheet.
export async function openTime(page) {
  if (isPhone(page) && await page.locator('#time-sheet').isHidden()) await page.locator('#timebar .clock').click();
}
export const field = (page, key) => page.locator(`#time-${key}`);
export const timeFields = (page) => page.evaluate(() => ['year', 'month', 'day', 'hour', 'min']
  .map((k) => document.getElementById(`time-${k}`).value));

export async function openLocation(page) {
  if (await page.locator('#location').isHidden()) await page.locator('#open-location').click();
}

// Types into the location box and submits, as for coordinates or a place name.
export async function submitPlace(page, text) {
  await openLocation(page);
  await page.locator('#loc-query').fill(text);
  await page.locator('#loc-query').press('Enter');
}

export const focused = (page) => page.evaluate(() => {
  const a = document.activeElement;
  return a?.id || a?.tagName.toLowerCase();
});

// The overlays a user can summon, each with a way to get there by pointer.
export const OVERLAYS = {
  palette: (page) => search(page, 'sir'),
  layers: (page) => page.locator('#open-layers').click(),
  location: (page) => openLocation(page),
  help: (page) => page.keyboard.press('?'),
  ...{ time: (page) => openTime(page) }, // a sheet on phones; the bar itself on a desktop
};
