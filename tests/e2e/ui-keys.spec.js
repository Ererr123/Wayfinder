// AC 12, 14-17: layers, shortcuts, hidden interface, focus and Esc.
import { test, expect, open, state } from './helpers.js';
import { choose, focused, openTime, openSearch, field, isPhone, OVERLAYS } from './ui.js';

const settings = async (page) => (await state(page)).settings;
const gone = (page, id) => expect(page.locator(`#${id}`)).toBeHidden();

test('layers: closed at first, and every control reaches the settings', async ({ page }) => {
  await open(page);
  await gone(page, 'layers');
  await page.locator('#open-layers').click();
  await expect(page.locator('#layer-constellationNames')).toHaveCount(0);
  await expect(page.locator('#layer-equator')).toHaveCount(0);
  for (const key of ['atmosphere', 'landscape', 'lines', 'twinkle', 'milkyWay', 'bloom', 'nightVision']) {
    const before = (await settings(page))[key];
    await page.locator(`#layer-${key}`).click();
    expect((await settings(page))[key], key).toBe(!before);
    await page.locator(`#layer-${key}`).click();
  }
  const az = (await state(page)).az;
  await page.locator('#layer-bortle').focus();
  await page.keyboard.press('ArrowRight');
  expect((await settings(page)).bortle).toBe(4);
  expect((await state(page)).az, 'arrows on a slider must not pan').toBe(az);
  await expect(page.locator('#layers')).toContainText('Class 4, simulated');
  await page.locator('#layer-limit').focus();
  await page.keyboard.press('ArrowRight');
  expect((await settings(page)).magnitudeLimit).toBe(7);
  await page.locator('#layer-limit-auto').click();
  expect((await settings(page)).magnitudeLimit).toBeNull();
});

test('every single-key shortcut does its job', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ArrowRight');
  expect((await state(page)).az).toBeCloseTo(180 + 70 / 12, 3);
  await page.keyboard.press('ArrowUp');
  expect((await state(page)).alt).toBeCloseTo(25 + 70 / 12, 3);
  await page.keyboard.press('+');
  expect((await state(page)).fov).toBeCloseTo(56, 3);
  await page.keyboard.press('-');
  expect((await state(page)).fov).toBeCloseTo(70, 3);
  await page.keyboard.press(' ');
  expect((await state(page)).rate).toBe(1);
  await page.keyboard.press(' ');
  expect((await state(page)).rate).toBe(0);
  await page.keyboard.press('r');
  expect((await settings(page)).nightVision).toBe(true);
  await page.keyboard.press('r');
  await page.keyboard.press('l');
  await expect(page.locator('#layers')).toBeVisible();
  // A sheet on a phone is modal, where single keys are off: Esc closes it.
  await page.keyboard.press(isPhone(page) ? 'Escape' : 'l');
  await gone(page, 'layers');
  await page.keyboard.press('?');
  for (const text of ['Search', 'Look around', 'Zoom in', 'Play or pause', 'Now', 'Layers', 'Night vision', 'Hide or show', 'Close', 'Credits']) {
    await expect(page.locator('#help')).toContainText(text);
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  expect((await state(page)).rate).toBe(1);
});

test('shortcuts stay quiet in a text field and with a modifier held', async ({ page }) => {
  await open(page);
  for (const key of ['Alt+r', 'Control+Alt+n', 'Alt+h']) await page.keyboard.press(key);
  await openTime(page);
  await field(page, 'year').focus();
  for (const key of ['r', 'h', 'l', 'n', '?', '/']) await page.keyboard.press(key);
  const s = await state(page);
  expect([s.settings.nightVision, s.rate]).toEqual([false, 0]);
  await gone(page, 'layers');
  await gone(page, 'help');
  await gone(page, 'palette');
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-zen'))).toBe(false);
});

test('Space on a focused button presses only that button', async ({ page }) => {
  await open(page);
  await page.locator('#open-layers').focus();
  await page.keyboard.press(' ');
  await expect(page.locator('#layers')).toBeVisible();
  expect((await state(page)).rate).toBe(0);
});

test('H hides everything; H, Esc and a tap bring it back', async ({ page }) => {
  await open(page);
  const zen = () => page.evaluate(() => document.documentElement.hasAttribute('data-zen'));
  for (const back of ['h', 'Escape']) {
    await page.keyboard.press('h');
    expect(await zen()).toBe(true);
    for (const id of ['#open-search', '#open-location', '#open-layers', '#timebar']) await expect(page.locator(id)).toBeHidden();
    await expect(page.locator('#sky-labels')).toBeHidden();
    await page.keyboard.press(back);
    expect(await zen()).toBe(false);
    await expect(page.locator('#timebar')).toBeVisible();
  }
  await page.keyboard.press('h');
  const at = await page.evaluate(() => window.__wayfinder.star('Sirius'));
  if (isPhone(page)) await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
  expect(await zen()).toBe(false);
  expect((await state(page)).selection, 'the restoring tap selects nothing').toBeNull();
});

test('Esc closes the overlay, then restores the interface, then clears the selection', async ({ page }) => {
  await open(page);
  await choose(page, 'Sirius');
  await page.locator('#open-layers').click();
  await page.keyboard.press('Escape');
  await gone(page, 'layers');
  expect((await state(page)).selection).not.toBeNull();
  expect(await focused(page)).toBe('open-layers');
  await page.keyboard.press('h');
  await page.keyboard.press('Escape');
  await expect(page.locator('#info-panel')).toBeVisible();
  expect((await state(page)).selection).not.toBeNull();
  await page.keyboard.press('Escape');
  expect((await state(page)).selection).toBeNull();
});

test('each overlay returns focus to its opener, and only one is open at a time', async ({ page }) => {
  await open(page);
  for (const [id, opener] of [['layers', 'open-layers'], ['location', 'open-location']]) {
    await page.locator(`#${opener}`).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(`#${id}`)).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await focused(page), id).toBe(opener);
  }
  await page.locator('#open-layers').click();
  if (isPhone(page)) {
    // The sheet is modal: the bar behind it cannot open a second one.
    await expect(page.locator('#topbar')).toHaveJSProperty('inert', true);
  } else {
    await openSearch(page);
    await gone(page, 'layers');
  }
  const visible = await page.evaluate(() => ['palette', 'layers', 'location', 'help', 'time-sheet']
    .filter((id) => document.getElementById(id).checkVisibility()));
  expect(visible).toHaveLength(1);
});

test('dialogs trap Tab, every control has a name and a visible focus outline', async ({ page }) => {
  await open(page);
  await choose(page, 'Sirius');
  for (const [name, reach] of Object.entries(OVERLAYS)) {
    if (name === 'time' && !isPhone(page)) continue;
    await reach(page);
    const modal = isPhone(page) || name === 'palette' || name === 'help';
    const bad = [];
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate((id) => {
        const a = document.activeElement;
        const label = a.getAttribute('aria-label') || a.labels?.[0]?.textContent || a.textContent.trim();
        return {
          tag: a.tagName, id: a.id, label,
          inside: Boolean(a.closest(`#${id}`)),
          outline: getComputedStyle(a).outlineStyle,
        };
      }, name === 'time' ? 'time-sheet' : name);
      if (info.tag === 'BODY') continue;
      if (!info.label) bad.push(`no name: ${info.tag}#${info.id}`);
      if (info.outline === 'none') bad.push(`no outline: ${info.tag}#${info.id} ${info.label}`);
      if (modal && !info.inside) bad.push(`left ${name}: ${info.tag}#${info.id}`);
    }
    expect([...new Set(bad)], name).toEqual([]);
    await page.keyboard.press('Escape');
  }
});
