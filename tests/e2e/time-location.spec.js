import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, query, ready, open, state, NIGHT } from './helpers.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

async function expand(page) {
  if (await page.locator('#loc-body').isHidden()) await page.locator('#loc-header').click();
}
const fields = (page) => page.evaluate(() => ['year', 'month', 'day', 'time'].map((k) => document.getElementById(`loc-${k}`).value)
  .concat(document.getElementById('loc-lst').textContent));
const value = (page, id) => page.locator(`#loc-${id}`).inputValue();
const json = (body) => (route) => route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });

for (const timezoneId of ['UTC', 'Asia/Tokyo', 'America/St_Johns']) {
  test.describe(`browser timezone ${timezoneId}`, () => {
    test.use({ timezoneId });
    test('date and time fields are LMT at lon -122.4194', async ({ page }) => {
      await open(page, { lon: -122.4194 });
      await expand(page);
      expect(await fields(page)).toEqual(['2026', '12', '15', '22:50', '10:50:00 PM']);
      expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
    });
  });
}

test('minute arrow carries the date over midnight; day and month arrows roll over', async ({ page }) => {
  await open(page, { lon: 0, t: '2026-12-31T23:59:00Z' });
  await expand(page);
  const time = page.locator('#loc-time');
  await time.focus();
  await page.keyboard.press('ArrowRight'); // minutes segment
  await page.keyboard.press('ArrowUp');
  await expect(time).toHaveValue('00:00');
  expect((await state(page)).utcMs).toBe(Date.parse('2027-01-01T00:00:00Z'));
  await page.keyboard.press('ArrowDown');
  await expect(time).toHaveValue('23:59');
  expect((await state(page)).utcMs).toBe(Date.parse('2026-12-31T23:59:00Z'));
  await page.locator('#loc-day').press('ArrowUp');
  expect((await fields(page)).slice(0, 3)).toEqual(['2027', '01', '01']);
  await page.locator('#loc-month').press('ArrowDown');
  expect((await fields(page)).slice(0, 3)).toEqual(['2026', '12', '01']);
});

// Regression: arrow-key carry used to run on typed times too, so 10:59 -> 10:05 became 11:05.
for (const [from, to] of [['10:59', '10:05'], ['14:00', '01:00'], ['01:00', '22:00'], ['01:00', '14:00']]) {
  test(`time ${from} to ${to}, typed or picked, keeps the date`, async ({ page }) => {
    const instant = Date.parse(`2026-12-16T${to}:00Z`);
    await open(page, { lon: 0, t: `2026-12-16T${from}:00Z` });
    await expand(page);
    const time = page.locator('#loc-time');
    const [h, m] = to.split(':').map(Number);
    await time.focus(); // Chromium shows this field in 12-hour form in every locale here
    await page.keyboard.type(`${String(h % 12 || 12).padStart(2, '0')}${String(m).padStart(2, '0')}${h < 12 ? 'A' : 'P'}`);
    await expect(time).toHaveValue(to);
    expect((await state(page)).utcMs).toBe(instant);
    await time.fill(from);
    await time.press('Alt+ArrowDown'); // opens the picker; must not count as a step
    await time.fill(to); // one event, as a native picker sends
    expect((await state(page)).utcMs).toBe(instant);
  });
}

test('an emptied year is restored, not read as year 1', async ({ page }) => {
  await open(page);
  await expand(page);
  await page.locator('#loc-year').fill('');
  await page.locator('#loc-year').blur();
  expect(await value(page, 'year')).toBe('2026');
  expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
});

test.describe('timezone past the date line', () => {
  test.use({ timezoneId: 'Pacific/Auckland' });
  test('default longitude stays within 180', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NIGHT)); // summer time, UTC+13
    await page.goto('/?test=1');
    await page.waitForFunction(() => window.__wayfinder);
    expect((await state(page)).lon).toBe(180);
  });
});

// The panel refreshes once a second, so each wait must exceed that.
for (const id of ['year', 'month', 'day']) {
  test(`the running clock never overwrites a focused ${id} field`, async ({ page }) => {
    await open(page, { rate: 600 }); // ten sky minutes a second makes any overwrite obvious
    await expand(page);
    const el = page.locator(`#loc-${id}`);
    await el.focus();
    await el.press('Control+a');
    await el.press('1'); // half-typed, not committed
    await page.waitForTimeout(2300);
    await expect(el).toHaveValue('1');
    await expect(el).toBeFocused();
  });
}

test('the running clock never overwrites a focused time field', async ({ page }) => {
  await open(page, { rate: 600 });
  await expand(page);
  const time = page.locator('#loc-time');
  await time.focus();
  const held = await time.inputValue();
  const lst = await page.locator('#loc-lst').textContent();
  await page.waitForTimeout(2300);
  await expect(time).toHaveValue(held);
  expect(await page.locator('#loc-lst').textContent()).not.toBe(lst);
  await time.blur();
  await expect.poll(() => time.inputValue()).not.toBe(held);
});

test('typed coordinates and address survive the running clock', async ({ page }) => {
  await open(page, { rate: 600 });
  await expand(page);
  for (const [id, text] of [['lat', '12.5'], ['address', 'x']]) {
    const el = page.locator(`#loc-${id}`);
    await el.fill(text);
    await page.waitForTimeout(1500);
    await expect(el).toHaveValue(text);
  }
});

test('year 44 is accepted and stays year 44', async ({ page }) => {
  await open(page, { lon: 0 });
  await expand(page);
  const year = page.locator('#loc-year');
  await year.focus();
  await year.press('Control+a');
  await year.pressSequentially('44');
  await year.press('Tab');
  await expect(year).toHaveValue('44');
  expect(new Date((await state(page)).utcMs).toISOString()).toBe('0044-12-16T07:00:00.000Z');
  await page.locator('#loc-month').fill('2');
  await page.locator('#loc-month').press('Tab');
  await page.locator('#loc-day').fill('29'); // 44 is a leap year
  await page.locator('#loc-day').press('Tab'); // number inputs commit on change
  expect(new Date((await state(page)).utcMs).toISOString()).toBe('0044-02-29T07:00:00.000Z');
  await page.locator('#loc-year').press('ArrowUp');
  expect(new Date((await state(page)).utcMs).toISOString()).toBe('0045-02-28T07:00:00.000Z');
  await page.waitForTimeout(1200);
  await expect(year).toHaveValue('45');
});

test('apply sets the location and returns to live time', async ({ page }) => {
  await open(page);
  await expand(page);
  await page.locator('#loc-lat').fill('-35');
  await page.locator('#loc-lon').fill('149');
  await page.locator('#loc-apply').click();
  const s = await state(page);
  expect([s.lat, s.lon, s.rate, s.az, s.alt]).toEqual([-35, 149, 1, 180, 25]);
  expect(Math.abs(s.utcMs - Date.now())).toBeLessThan(5000);
  await page.locator('#loc-lat').fill('95');
  await page.locator('#loc-apply').click();
  expect((await state(page)).lat).toBe(-35);
});

// ---- Geocoder (always stubbed) ----
const place = (name) => [{ display_name: name, lat: '51.5', lon: '-0.12' }];

test('geocoder name containing HTML renders as text', async ({ page, net }, info) => {
  const name = '<img src=x onerror="window.__pwned=1"><b>Bold</b> town';
  net.nominatim = json(place(name));
  await open(page);
  await expand(page);
  await page.locator('#loc-address').fill('town');
  const row = page.locator('.loc-suggestion');
  await expect(row).toHaveText(name);
  expect(await page.locator('#loc-dropdown img, #loc-dropdown b').count()).toBe(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  await page.screenshot({ path: join(shots, `${info.project.name}-geocoder.png`) });
  await row.click();
  const s = await state(page);
  expect([s.lat, s.lon, s.rate]).toEqual([51.5, -0.12, 1]);
});

for (const [label, fail] of [
  ['HTTP 500', (route, net) => { net.ignored.add(route.request().url()); return route.fulfill({ status: 500, body: '', headers: { 'access-control-allow-origin': '*' } }); }],
  ['network failure', (route, net) => { net.ignored.add(route.request().url()); return route.abort(); }],
  ['invalid JSON', (route) => route.fulfill({ body: '<html>', headers: { 'access-control-allow-origin': '*' } })],
]) {
  test(`geocoder ${label} shows "Search unavailable"`, async ({ page, net }) => {
    net.nominatim = fail;
    await open(page);
    await expand(page);
    await page.locator('#loc-address').fill('london');
    await expect(page.locator('.loc-message')).toHaveText('Search unavailable');
    await page.locator('#loc-address').press('Enter');
    expect((await state(page)).lat).toBe(40);
  });
}

test('slow geocoder: typing is debounced and a stale answer never appears', async ({ page, net }) => {
  const asked = [];
  net.nominatim = async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    asked.push(q);
    await new Promise((r) => setTimeout(r, q === 'first' ? 2000 : 100));
    await json(place(`result for ${q}`))(route).catch(() => {});
  };
  await open(page);
  await expand(page);
  const address = page.locator('#loc-address');
  await address.pressSequentially('first', { delay: 40 });
  await expect.poll(() => asked).toEqual(['first']);
  await address.press('Enter'); // nothing to pick yet
  expect((await state(page)).lat).toBe(40);
  await address.fill('second');
  await expect(page.locator('.loc-suggestion')).toHaveText('result for second');
  await page.waitForTimeout(2200);
  await expect(page.locator('.loc-suggestion')).toHaveText('result for second');
  expect(asked).toEqual(['first', 'second']);
});

// ---- Automatic location (no URL parameters) ----
test('denied GPS falls back to the stubbed IP locator', async ({ page, net }) => {
  net.ipapi = json({ latitude: 48.85, longitude: 2.35 });
  await page.goto('/?test=1');
  await ready(page);
  await expect.poll(async () => (await state(page)).lat).toBe(48.85);
});

test('granted GPS is used and the IP locator is not asked', async ({ page, context, net }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.9, longitude: 18.4 });
  await page.goto('/?test=1');
  await ready(page);
  await expect.poll(async () => (await state(page)).lat).toBe(-33.9);
  expect(net.requests.filter((u) => u.includes('ipapi'))).toEqual([]);
});

function slowIp(net) {
  let release;
  const gate = new Promise((r) => { release = r; });
  net.ipapi = async (route) => { await gate; await json({ latitude: 48.85, longitude: 2.35 })(route); };
  return () => release();
}

test('a late IP fix does not replace an applied position', async ({ page, net }) => {
  const release = slowIp(net);
  await page.goto('/?test=1');
  await ready(page);
  await expand(page);
  await page.locator('#loc-lat').fill('10');
  await page.locator('#loc-lon').fill('20');
  await page.locator('#loc-apply').click();
  release();
  await page.waitForTimeout(800);
  expect((await state(page)).lat).toBe(10);
});

test('a late IP fix does not overwrite coordinates being typed', async ({ page, net }) => {
  const release = slowIp(net);
  await page.goto('/?test=1');
  await ready(page);
  await expand(page);
  await page.locator('#loc-lat').fill('10');
  release();
  await page.waitForTimeout(800);
  await expect(page.locator('#loc-lat')).toHaveValue('10');
});

test('a slow GPS fix does not replace a later choice', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (ok) => {
      window.sendFix = () => ok({ coords: { latitude: -33.9, longitude: 18.4 } });
    };
  });
  await open(page);
  await expand(page);
  await page.locator('#loc-gps').click();
  await page.locator('#loc-lat').fill('51.5');
  await page.locator('#loc-lon').fill('0');
  await page.locator('#loc-apply').click();
  await page.evaluate(() => window.sendFix());
  expect((await state(page)).lat).toBe(51.5);
  await expect(page.locator('#loc-gps')).toBeEnabled();
});

test('an automatic fix does not cancel a GPS request the user made', async ({ page, net }) => {
  const release = slowIp(net);
  await page.addInitScript(() => {
    let calls = 0;
    navigator.geolocation.getCurrentPosition = (ok, fail) => {
      if (calls++ === 0) fail(); // the automatic attempt, which falls back to IP
      else window.sendFix = () => ok({ coords: { latitude: -33.9, longitude: 18.4 } });
    };
  });
  await page.goto('/?test=1');
  await ready(page);
  await expand(page);
  await page.locator('#loc-gps').click();
  release();
  await expect.poll(async () => (await state(page)).lat).toBe(48.85);
  await page.evaluate(() => window.sendFix());
  expect((await state(page)).lat).toBe(-33.9);
});

test('URL coordinates disable auto-detection', async ({ page, net }) => {
  await page.goto(query());
  await ready(page);
  await page.waitForTimeout(500);
  expect(net.requests.filter((u) => u.includes('ipapi'))).toEqual([]);
});
