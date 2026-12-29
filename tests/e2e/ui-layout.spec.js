// AC 1, 2, 13, 18: how much of the sky the interface takes, what it looks like, night vision
// and phones.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, open, state, DAY } from './helpers.js';
import { choose, openTime, openLocation, submitPlace, field, search, isPhone, OVERLAYS } from './ui.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

test('the idle interface leaves the sky alone', async ({ page }, info) => {
  await open(page);
  for (const id of ['palette', 'layers', 'location', 'help', 'time-sheet', 'info-panel']) {
    await expect(page.locator(`#${id}`)).toBeHidden();
  }
  const share = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('#ui button, #ui input, #ui .surface, #ui p')]
      .filter((n) => n.checkVisibility() && (n.textContent || n.matches('input, .surface')))
      .filter((n, _, all) => !all.some((o) => o !== n && o.contains(n)))
      .map((n) => n.getBoundingClientRect());
    return boxes.reduce((sum, b) => sum + b.width * b.height, 0) / (innerWidth * innerHeight);
  });
  console.log(info.project.name, 'idle interface share', (share * 100).toFixed(2), '%');
  expect(share).toBeLessThan(isPhone(page) ? 0.12 : 0.05);
  await page.screenshot({ path: join(shots, `${info.project.name}-ui-idle.png`) });
});

test('no glow, blur or gradient anywhere, and nothing but local fonts', async ({ page }) => {
  await open(page);
  await choose(page, 'Sirius');
  for (const [name, reach] of Object.entries(OVERLAYS)) {
    await reach(page);
    const bad = await page.evaluate(() => [...document.querySelectorAll('#ui *')].flatMap((n) => {
      const s = getComputedStyle(n);
      const out = [];
      if (s.boxShadow !== 'none') out.push(`shadow ${n.id || n.tagName}`);
      if (s.textShadow !== 'none') out.push(`text shadow ${n.id || n.tagName}`);
      if (s.backdropFilter !== 'none') out.push(`blur ${n.id || n.tagName}`);
      if (s.backgroundImage.includes('gradient')) out.push(`gradient ${n.id || n.tagName}`);
      return out;
    }));
    expect(bad, name).toEqual([]);
    await page.keyboard.press('Escape');
  }
  expect(await page.evaluate(() => [...document.fonts].length)).toBe(0);
});

// Highest green and blue anywhere on screen.
async function offRed(page, name, info) {
  const png = await page.screenshot({ path: join(shots, `${info.project.name}-ui-night-${name}.png`), caret: 'initial' });
  return page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let gb = 0, r = 0, count = 0, x = -1, y = -1;
    for (let i = 0; i < d.length; i += 4) {
      r = Math.max(r, d[i]);
      const v = Math.max(d[i + 1], d[i + 2]);
      if (v > 0) count++;
      if (v > gb) { gb = v; x = (i / 4) % c.width; y = Math.floor(i / 4 / c.width); }
    }
    return { gb, r, count, x, y };
  }, png.toString('base64'));
}

test('night vision: red only, in every panel, ring, slider and checkbox', async ({ page, net }, info) => {
  test.setTimeout(60000);
  net.nominatim = (route) => route.fulfill({
    json: [{ display_name: 'Town, Land', lat: '10', lon: '20' }], headers: { 'access-control-allow-origin': '*' },
  });
  await open(page, { t: DAY, nightVision: 1 });
  const results = {};
  const look = async (name) => { results[name] = await offRed(page, name, info); };
  await choose(page, 'Betelgeuse');
  await look('inspector');
  await search(page, 'al');
  await page.keyboard.press('ArrowDown');
  await look('palette');
  await page.keyboard.press('Escape');
  await page.locator('#open-layers').click();
  await page.locator('#layer-bortle').focus();
  await page.keyboard.press('ArrowRight');
  await look('layers-slider');
  await page.locator('#layer-lines').focus();
  await page.keyboard.press('Tab');
  await look('layers-checkbox');
  await page.keyboard.press('Escape');
  await submitPlace(page, 'town');
  await expect(page.locator('#loc-results button')).toBeVisible();
  await page.keyboard.press('Tab');
  await look('location');
  await page.keyboard.press('Escape');
  await openTime(page);
  await field(page, 'month').fill('13');
  await field(page, 'month').press('Enter');
  await field(page, 'year').focus(); // ring and selected text
  await look('time-invalid');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await field(page, 'year').evaluate((e) => e.blur());
  await page.keyboard.press('?');
  await page.locator('#help').evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await look('help');
  console.log(info.project.name, 'night vision', JSON.stringify(results));
  for (const [name, m] of Object.entries(results)) {
    expect(m.gb, `${name}: ${JSON.stringify(m)}`).toBe(0);
    expect(m.r, name).toBeGreaterThan(150);
  }
});

test('nothing overflows sideways and touch targets are at least 44 px', async ({ page, net }, info) => {
  test.skip(!isPhone(page), 'phone layout');
  net.nominatim = (route) => route.fulfill({
    json: [{ display_name: 'A very long place name, '.repeat(8), lat: '10', lon: '20' }],
    headers: { 'access-control-allow-origin': '*' },
  });
  await open(page);
  const problems = {};
  const check = async (name) => {
    const bad = await page.evaluate(() => {
      const out = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push('page scrolls sideways');
      for (const n of document.querySelectorAll('#ui *')) {
        if (!n.checkVisibility() || n.closest('[inert]')) continue;
        const b = n.getBoundingClientRect();
        const label = `${n.tagName.toLowerCase()}#${n.id} "${(n.getAttribute('aria-label') || n.textContent).slice(0, 30)}"`;
        if (b.width && (b.left < -0.5 || b.right > innerWidth + 0.5)) out.push(`off screen: ${label}`);
        if (!n.matches('button, input, [role=option]')) continue;
        // A checkbox is pressed through its whole row.
        const t = n.type === 'checkbox' ? n.closest('label').getBoundingClientRect() : b;
        if (t.width < 43.5 || t.height < 43.5) out.push(`small: ${label} ${Math.round(t.width)}x${Math.round(t.height)}`);
      }
      for (const n of document.querySelectorAll('#ui .surface')) {
        if (n.checkVisibility() && n.scrollWidth > n.clientWidth + 1) out.push(`scrolls sideways: #${n.id}`);
      }
      return out;
    });
    if (bad.length) problems[name] = bad;
    await page.screenshot({ path: join(shots, `${info.project.name}-ui-${name}.png`) });
  };
  await check('bar');
  await choose(page, 'Betelgeuse');
  await check('inspector');
  for (const [name, reach] of Object.entries(OVERLAYS)) {
    await reach(page);
    await expect(page.locator('#info-panel')).toBeHidden(); // one thing at a time
    if (name === 'location') {
      await submitPlace(page, 'long');
      await expect(page.locator('#loc-results button')).toBeVisible();
    }
    await check(name);
    await page.keyboard.press('Escape');
  }
  expect(problems).toEqual({});
});

test('the phone sheet is at most half the screen, with the chosen star above it', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  await open(page, { az: 90, alt: 60 });
  const check = async () => {
    const sheet = await page.locator('#info-panel').boundingBox();
    expect(sheet.height).toBeLessThanOrEqual(844 / 2);
    const name = await page.locator('#star-name').textContent();
    const at = await page.evaluate((n) => window.__wayfinder.star(n), name);
    expect(at.onScreen, name).toBe(true);
    expect(at.y, `${name} must show above the sheet`).toBeLessThan(sheet.y - 8);
    expect(at.y).toBeGreaterThan(60);
  };
  await choose(page, 'Sirius');
  await check();
  await page.locator('#info-close').click();
  // Tapping a star low on the screen lifts it clear of the sheet.
  const low = await page.evaluate(() => window.__wayfinder.star('Rigel'));
  await open(page, { az: low.az, alt: low.alt + 20 });
  const at = await page.evaluate(() => window.__wayfinder.star('Rigel'));
  expect(at.y).toBeGreaterThan(844 * 0.6);
  await page.touchscreen.tap(at.x, at.y);
  await expect(page.locator('#star-name')).toHaveText('Rigel');
  await check();
});

test('palette results stay visible when the keyboard takes half the screen', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  await open(page);
  await search(page, 'al');
  await page.setViewportSize({ width: 390, height: 440 });
  await expect.poll(async () => {
    const box = await page.locator('#palette').boundingBox();
    return box.y + box.height;
  }).toBeLessThanOrEqual(440);
  await expect(page.locator('#palette-list [role=option]').first()).toBeInViewport();
});

for (const [name, reach] of [
  ['palette', (page) => search(page, 'al')],
  ['inspector', (page) => choose(page, 'Betelgeuse')],
  ['layers', (page) => page.locator('#open-layers').click()],
  ['location-error', async (page, net) => {
    net.nominatim = (route) => { net.ignored.add(route.request().url()); return route.abort(); };
    await submitPlace(page, 'london');
    await expect(page.locator('#loc-status')).toContainText("Can't reach");
  }],
  ['zen', (page) => page.keyboard.press('h')],
  ['night', async (page) => { await choose(page, 'Betelgeuse'); await page.keyboard.press('r'); await openLocation(page); }],
]) {
  test(`screenshot: ${name}`, async ({ page, net }, info) => {
    await open(page);
    await reach(page, net);
    await page.screenshot({ path: join(shots, `${info.project.name}-ui-${name}.png`) });
  });
}
