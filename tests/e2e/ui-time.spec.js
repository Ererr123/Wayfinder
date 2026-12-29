// AC 8-11: time bar, modes, rates and typed values.
import { test, expect, open, state, NIGHT } from './helpers.js';
import { openTime, field, timeFields, isPhone } from './ui.js';

const mode = (page) => page.locator('#time-mode');
const rate = async (page) => (await state(page)).rate;

test.describe('device zone Europe/Madrid', () => {
  test.use({ timezoneId: 'Europe/Madrid' });
  test('LMT by default; UTC and civil change the fields, not the instant', async ({ page }) => {
    await open(page, { lon: -122.4194 });
    await openTime(page);
    await expect(mode(page)).toHaveText('LMT');
    await expect(mode(page)).toHaveAttribute('aria-label', /LMT, UTC-8:10/);
    const seen = [await timeFields(page)];
    for (const [label, offset] of [['UTC', /UTC\+0:00/], ['Europe/Madrid', /UTC\+1:00/], ['LMT', /UTC-8:10/]]) {
      // On a phone the mode button is on the bar, behind the sheet.
      if (await page.locator('#time-sheet').isVisible()) await page.keyboard.press('Escape');
      await mode(page).click();
      await expect(mode(page)).toHaveText(label);
      await expect(mode(page)).toHaveAttribute('aria-label', offset);
      await openTime(page);
      expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
      seen.push(await timeFields(page));
    }
    expect(seen).toEqual([
      ['2026', '12', '15', '22', '50'], ['2026', '12', '16', '07', '00'],
      ['2026', '12', '16', '08', '00'], ['2026', '12', '15', '22', '50'],
    ]);
  });

  test('civil time before 1900 falls back to LMT and says so', async ({ page }) => {
    await open(page, { t: '1850-06-01T12:00:00Z' });
    await mode(page).click();
    await mode(page).click();
    await expect(mode(page)).toHaveText('LMT');
    await expect(mode(page)).toHaveAttribute('aria-label', /no civil time before 1900/);
    await expect(page.locator('#time-message')).toContainText('no civil time before 1900');
  });

  test('years 1 and 3000 can be typed in all three modes', async ({ page }) => {
    await open(page);
    for (let i = 0; i < 3; i++) {
      for (const year of ['1', '3000']) {
        await openTime(page);
        await field(page, 'month').fill('6');
        await field(page, 'day').fill('15');
        await field(page, 'year').fill(year);
        await field(page, 'year').press('Enter');
        await expect(page.locator('#ui [aria-invalid=true]')).toHaveCount(0);
        await field(page, 'year').blur();
        await expect(field(page, 'year')).toHaveValue(year);
        const shown = new Date((await state(page)).utcMs).getUTCFullYear();
        expect(String(shown)).toBe(year);
      }
      if (await page.locator('#time-sheet').isVisible()) await page.keyboard.press('Escape');
      await mode(page).click();
    }
  });
});

test('invalid input is marked, explained and not applied', async ({ page }) => {
  await open(page);
  await openTime(page);
  for (const [key, text, message] of [['year', '0', /Year/], ['year', '3001', /Year/], ['month', '13', /Month/],
    ['day', '32', /day/i], ['hour', '24', /Hour/], ['min', '60', /Minute/], ['min', 'x', /Minute/]]) {
    const el = field(page, key);
    await el.fill(text);
    await el.press('Enter');
    await expect(el, `${key}=${text}`).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#time-message')).toHaveText(message);
    expect((await state(page)).utcMs, `${key}=${text}`).toBe(Date.parse(NIGHT));
    await el.press('Escape');
    await expect(el).not.toHaveAttribute('aria-invalid', 'true');
  }
  await field(page, 'month').fill('2');
  await field(page, 'day').fill('30');
  await field(page, 'day').press('Enter');
  await expect(field(page, 'day')).toHaveAttribute('aria-invalid', 'true');
});

test('a field being typed in is left alone while time plays', async ({ page }) => {
  await open(page, { rate: 1000 });
  await openTime(page);
  await field(page, 'year').focus();
  await field(page, 'year').press('Control+a');
  await page.keyboard.type('19', { delay: 700 });
  await page.waitForTimeout(700);
  await expect(field(page, 'year')).toHaveValue('19');
});

test('rates step from -10000x to 10000x; 0x does not drift; Now returns to live', async ({ page }) => {
  await open(page);
  expect(await rate(page)).toBe(0);
  await page.waitForTimeout(600);
  expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
  await openTime(page);
  const play = page.locator('#time-play');
  await play.click();
  expect(await rate(page)).toBe(1);
  await expect(play).toHaveAttribute('aria-label', 'Pause');
  const up = [];
  for (let i = 0; i < 5; i++) {
    await page.locator('#time-faster').click();
    up.push(await rate(page));
  }
  expect(up).toEqual([10, 100, 1000, 10000, 10000]);
  await expect(page.locator('#time-rate')).toHaveText('10,000×');
  const down = [];
  for (let i = 0; i < 11; i++) {
    await page.locator('#time-slower').click();
    down.push(await rate(page));
  }
  expect(down).toEqual([1000, 100, 10, 1, -1, -10, -100, -1000, -10000, -10000, -10000]);
  await play.click();
  expect(await rate(page)).toBe(0);
  await expect(page.locator('#time-rate')).toHaveText('Paused');
  await play.click();
  expect(await rate(page), 'play restores the rate').toBe(-10000);
  await page.locator('#time-now').click();
  expect(await rate(page)).toBe(1);
  expect(Math.abs((await state(page)).utcMs - Date.now())).toBeLessThan(5000);
});

test('playing into the end of the range shows the limit', async ({ page }) => {
  await open(page, { t: '3000-12-31T12:00:00Z', lon: 0, rate: 100000 });
  await expect(page.locator('#time-rate')).toHaveText('At limit', { useInnerText: false });
});

test('phone sheet: closing with an invalid month keeps the clock and lingers the message', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  await open(page);
  await openTime(page);
  await field(page, 'month').fill('13');
  await page.locator('#time-sheet').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#time-sheet')).toBeHidden();
  expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
  await expect(page.locator('#time-message')).toBeVisible();
  await expect(page.locator('#time-message')).toHaveText(/Month/);
  expect(await page.evaluate(() => Boolean(document.getElementById('time-message').closest('#time-sheet')))).toBe(false);
  // Double-Escape on an invalid entry still reverts first, then closes cleanly.
  await openTime(page);
  await field(page, 'month').fill('13');
  await field(page, 'month').press('Enter');
  await expect(field(page, 'month')).toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('#time-sheet')).toBeVisible();
  await expect(field(page, 'month')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(field(page, 'month')).toHaveValue('12');
  await expect(page.locator('#time-message')).toHaveText('');
  await page.keyboard.press('Escape');
  await expect(page.locator('#time-sheet')).toBeHidden();
  expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
});
