// AC 3-5: the search palette.
import { test, expect, open, state, DAY } from './helpers.js';
import { search, choose, focused } from './ui.js';

const rowsOf = (page) => page.locator('#palette-list [role=option]');

test('typos, Bayer names and catalog numbers find the star', async ({ page }) => {
  await open(page);
  for (const [q, name] of [['betlgeuse', 'Betelgeuse'], ['aldebran', 'Aldebaran'], ['alpha ori', 'Betelgeuse'],
    ['alp cma', 'Sirius'], ['58 ori', 'Betelgeuse'], ['hip 24436', 'Rigel']]) {
    const rows = await search(page, q);
    await expect(rows.first(), q).toContainText(name);
    expect(await rows.count()).toBeLessThanOrEqual(8);
  }
  await expect(await search(page, 'qqqqqq')).toHaveCount(0);
  await expect(page.locator('#palette')).toContainText('No match');
});

test('the keyboard alone opens, moves, chooses and closes', async ({ page }) => {
  await open(page);
  for (const key of ['/', 'Control+k']) {
    await page.keyboard.press(key);
    await expect(page.locator('#palette')).toBeVisible();
    expect(await focused(page)).toBe('palette-input');
    await page.keyboard.press('Escape');
    await expect(page.locator('#palette')).toBeHidden();
  }
  await page.keyboard.press('/');
  const input = page.locator('#palette-input');
  await expect(input).toHaveAttribute('role', 'combobox');
  await expect(input).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.type('al');
  await expect(rowsOf(page).nth(1)).toBeVisible();
  await expect(input).toHaveAttribute('aria-expanded', 'true');
  const second = await rowsOf(page).nth(1).locator('.label').textContent();
  await page.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', await rowsOf(page).nth(1).getAttribute('id'));
  await expect(rowsOf(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp'); // wraps to the last row
  await expect(rowsOf(page).last()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('#palette')).toBeHidden();
  await expect(page.locator('#star-name')).toHaveText(second);
});

test('Tab stays inside the palette and Esc returns focus to the button that opened it', async ({ page }) => {
  await open(page);
  await page.locator('#open-search').focus();
  await page.keyboard.press('Enter');
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement.closest('#palette')))).toBe(true);
  }
  await page.keyboard.press('Escape');
  expect(await focused(page)).toBe('open-search');
});

test('a constellation turns the view; one below the horizon says so and does not move', async ({ page }) => {
  await open(page, { az: 0, alt: 30 });
  await choose(page, 'Orion');
  const s = await state(page);
  expect(s.az).toBeGreaterThan(130);
  expect(s.az).toBeLessThan(230);
  expect(s.selection).toEqual({ kind: 'constellation', id: 'Ori' });
  const rows = await search(page, 'Sagittarius');
  await rows.filter({ hasText: 'Archer' }).first().click();
  await expect(page.locator('#info-panel')).toContainText('Sagittarius');
  await expect(page.locator('#info-panel')).toContainText('Below the horizon');
  expect((await state(page)).az).toBe(s.az);
});

test('commands run from the palette', async ({ page }) => {
  await open(page, { t: DAY });
  await choose(page, 'night vision');
  expect((await state(page)).settings.nightVision).toBe(true);
  await choose(page, 'face east');
  expect((await state(page)).az).toBeCloseTo(90, 3);
  await choose(page, 'turn off atmosphere');
  expect((await state(page)).settings.atmosphere).toBe(false);
});

test('markup typed into the search stays text', async ({ page }) => {
  await open(page);
  await search(page, '<img src=x onerror="window.__pwned=1">');
  await expect(page.locator('#palette')).toContainText('No match');
  expect(await page.locator('#palette img').count()).toBe(0);
});
