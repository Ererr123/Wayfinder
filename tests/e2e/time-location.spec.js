import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, query, ready, open, state, NIGHT, noDeviceFix } from './helpers.js';
import { openTime, field, timeFields, openLocation, submitPlace } from './ui.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

const json = (body) => (route) => route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });

for (const timezoneId of ['UTC', 'Asia/Tokyo', 'America/St_Johns']) {
  test.describe(`browser timezone ${timezoneId}`, () => {
    test.use({ timezoneId });
    test('date and time fields are LMT at lon -122.4194', async ({ page }) => {
      await open(page, { lon: -122.4194 });
      await openTime(page);
      expect(await timeFields(page)).toEqual(['2026', '12', '15', '22', '50']);
      await expect(page.locator('#time-mode')).toHaveText('LMT');
      expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
    });
  });
}

test('minute arrow carries the date over midnight; day and month arrows roll over', async ({ page }) => {
  await open(page, { lon: 0, t: '2026-12-31T23:59:00Z' });
  await openTime(page);
  await field(page, 'min').focus();
  await page.keyboard.press('ArrowUp');
  expect(await timeFields(page)).toEqual(['2027', '01', '01', '00', '00']);
  expect((await state(page)).utcMs).toBe(Date.parse('2027-01-01T00:00:00Z'));
  await page.keyboard.press('ArrowDown');
  expect(await timeFields(page)).toEqual(['2026', '12', '31', '23', '59']);
  expect((await state(page)).utcMs).toBe(Date.parse('2026-12-31T23:59:00Z'));
  await field(page, 'day').press('ArrowUp');
  expect((await timeFields(page)).slice(0, 3)).toEqual(['2027', '01', '01']);
  await field(page, 'month').press('ArrowDown');
  expect((await timeFields(page)).slice(0, 3)).toEqual(['2026', '12', '01']);
});

// Regression: arrow-key carry used to run on typed times too, so 10:59 -> 10:05 became 11:05.
for (const [from, to] of [['10:59', '10:05'], ['14:00', '01:00'], ['01:00', '22:00'], ['01:00', '14:00']]) {
  test(`time ${from} to ${to}, typed key by key or in one go, keeps the date`, async ({ page }) => {
    const instant = Date.parse(`2026-12-16T${to}:00Z`);
    await open(page, { lon: 0, t: `2026-12-16T${from}:00Z` });
    await openTime(page);
    const [h, m] = to.split(':');
    await field(page, 'hour').focus();
    await page.keyboard.type(h);
    await field(page, 'min').focus();
    await page.keyboard.type(m);
    await page.keyboard.press('Enter');
    expect((await state(page)).utcMs).toBe(instant);
    for (const [hh, mm] of [from.split(':'), [h, m]]) {
      await field(page, 'hour').fill(hh); // one event each, as a paste sends
      await field(page, 'min').fill(mm);
      await field(page, 'min').press('Enter');
    }
    expect((await state(page)).utcMs).toBe(instant);
  });
}

test('an emptied year is marked and not applied, never read as year 1', async ({ page }) => {
  await open(page);
  await openTime(page);
  const year = field(page, 'year');
  await year.fill('');
  await year.blur();
  await expect(year).toHaveAttribute('aria-invalid', 'true');
  expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
  await year.focus();
  await year.press('Escape');
  await expect(year).toHaveValue('2026');
  await expect(year).not.toHaveAttribute('aria-invalid', 'true');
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

// The bar refreshes four times a second, so each wait must exceed that.
for (const key of ['year', 'month', 'day']) {
  test(`the running clock never overwrites a focused ${key} field`, async ({ page }) => {
    await open(page, { rate: 600 }); // ten sky minutes a second makes any overwrite obvious
    await openTime(page);
    const el = field(page, key);
    await el.focus();
    await el.press('Control+a');
    await el.press('1'); // half-typed, not committed
    await page.waitForTimeout(1500);
    await expect(el).toHaveValue('1');
    await expect(el).toBeFocused();
  });
}

test('the running clock never overwrites any field while a time field is focused', async ({ page }) => {
  await open(page, { rate: 600 });
  await openTime(page);
  const min = field(page, 'min');
  await min.focus();
  const held = await timeFields(page);
  const before = (await state(page)).utcMs;
  await page.waitForTimeout(1500);
  expect(await timeFields(page)).toEqual(held);
  expect((await state(page)).utcMs).toBeGreaterThan(before + 600000);
  await min.blur();
  await expect.poll(() => timeFields(page)).not.toEqual(held);
});

test('typed location text survives the running clock', async ({ page }) => {
  await open(page, { rate: 600 });
  await openLocation(page);
  for (const text of ['12.5, ', 'x']) {
    await page.locator('#loc-query').fill(text);
    await page.waitForTimeout(800);
    await expect(page.locator('#loc-query')).toHaveValue(text);
  }
});

test('year 44 is accepted and stays year 44', async ({ page }) => {
  await open(page, { lon: 0 });
  await openTime(page);
  const year = field(page, 'year');
  await year.focus();
  await year.press('Control+a');
  await year.pressSequentially('44');
  await year.press('Tab');
  await expect(year).toHaveValue('44');
  expect(new Date((await state(page)).utcMs).toISOString()).toBe('0044-12-16T07:00:00.000Z');
  await field(page, 'month').fill('2');
  await field(page, 'month').press('Enter');
  await field(page, 'day').fill('29'); // 44 is a leap year
  await field(page, 'day').press('Enter');
  expect(new Date((await state(page)).utcMs).toISOString()).toBe('0044-02-29T07:00:00.000Z');
  await year.press('ArrowUp');
  expect(new Date((await state(page)).utcMs).toISOString()).toBe('0045-02-28T07:00:00.000Z');
  await year.blur();
  await page.waitForTimeout(600);
  await expect(year).toHaveValue('45');
});

// Since M4 a new place keeps the instant; Now is what returns to live time.
test('typed coordinates set the location and keep the instant; Now goes live', async ({ page, net }) => {
  net.nominatim = json([]);
  await open(page);
  await submitPlace(page, '-35, 149');
  let s = await state(page);
  expect([s.lat, s.lon, s.rate, s.utcMs, s.az, s.alt]).toEqual([-35, 149, 0, Date.parse(NIGHT), 180, 25]);
  await submitPlace(page, '95, 149');
  await expect(page.locator('#loc-status')).toHaveText('No place found for that name.');
  expect((await state(page)).lat).toBe(-35);
  await page.keyboard.press('Escape');
  if (await page.locator('#time-now').isHidden()) await openTime(page);
  await page.locator('#time-now').click();
  s = await state(page);
  expect(s.rate).toBe(1);
  expect(Math.abs(s.utcMs - Date.now())).toBeLessThan(5000);
});

// ---- Geocoder (always stubbed) ----
const place = (name) => [{ display_name: name, lat: '51.5', lon: '-0.12' }];

test('geocoder name containing HTML renders as text', async ({ page, net }, info) => {
  const name = '<img src=x onerror="window.__pwned=1"><b>Bold</b> town';
  net.nominatim = json(place(name));
  await open(page);
  await submitPlace(page, 'town');
  const row = page.locator('#loc-results button');
  await expect(row).toHaveText(name);
  expect(await page.locator('#location img, #location b').count()).toBe(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  await page.screenshot({ path: join(shots, `${info.project.name}-geocoder.png`) });
  await row.click();
  const s = await state(page);
  expect([s.lat, s.lon, s.rate]).toEqual([51.5, -0.12, 0]);
  // The chosen name reaches the top bar, also as text.
  await expect(page.locator('#open-location')).toHaveText(name);
  expect(await page.locator('#ui img, #ui b').count()).toBe(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
});

const BROKEN = 'The location service returned an error.';
for (const [label, message, fail] of [
  ['HTTP 500', BROKEN, (route, net) => { net.ignored.add(route.request().url()); return route.fulfill({ status: 500, body: '', headers: { 'access-control-allow-origin': '*' } }); }],
  ['network failure', "Can't reach the location service. Enter coordinates instead.", (route, net) => { net.ignored.add(route.request().url()); return route.abort(); }],
  ['invalid JSON', BROKEN, (route) => route.fulfill({ body: '<html>', headers: { 'access-control-allow-origin': '*' } })],
]) {
  test(`geocoder ${label} shows a plain message`, async ({ page, net }) => {
    net.nominatim = fail;
    await open(page);
    await submitPlace(page, 'london');
    await expect(page.locator('#loc-status')).toHaveText(message);
    expect((await state(page)).lat).toBe(40);
  });
}

test('slow geocoder: typing asks nothing and a stale answer never appears', async ({ page, net }) => {
  const asked = [];
  net.nominatim = async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    asked.push(q);
    await new Promise((r) => setTimeout(r, q === 'first' ? 2000 : 100));
    await json(place(`result for ${q}`))(route).catch(() => {});
  };
  await open(page);
  await openLocation(page);
  const query = page.locator('#loc-query');
  await query.pressSequentially('first', { delay: 40 });
  await page.waitForTimeout(600);
  expect(asked).toEqual([]);
  await query.press('Enter');
  await expect.poll(() => asked).toEqual(['first']);
  await query.fill('second');
  await query.press('Enter');
  await expect(page.locator('#loc-results button')).toHaveText('result for second');
  await page.waitForTimeout(2200);
  await expect(page.locator('#loc-results button')).toHaveText('result for second');
  expect(asked).toEqual(['first', 'second']);
  expect((await state(page)).lat).toBe(40);
});

// ---- Automatic location (no URL parameters) ----
// README: a refusal is respected. Only a device that cannot answer leads to the IP locator.
test('a refused permission asks no IP locator', async ({ page, net }) => {
  net.ipapi = json({ latitude: 48.85, longitude: 2.35 });
  await page.goto('/?test=1');
  await ready(page);
  await page.waitForTimeout(1000);
  expect(net.requests.filter((u) => u.includes('ipapi'))).toEqual([]);
  expect((await state(page)).locationSource).toBe('default');
});

test('a device with no fix falls back to the stubbed IP locator', async ({ page, net }) => {
  net.ipapi = json({ latitude: 48.85, longitude: 2.35 });
  await page.addInitScript(noDeviceFix);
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
  await page.addInitScript(noDeviceFix);
  const release = slowIp(net);
  await page.goto('/?test=1');
  await ready(page);
  await submitPlace(page, '10, 20');
  release();
  await page.waitForTimeout(800);
  expect((await state(page)).lat).toBe(10);
});

test('a late IP fix does not overwrite coordinates being typed', async ({ page, net }) => {
  await page.addInitScript(noDeviceFix);
  const release = slowIp(net);
  await page.goto('/?test=1');
  await ready(page);
  await openLocation(page);
  await page.locator('#loc-query').fill('10');
  release();
  await page.waitForTimeout(800);
  await expect(page.locator('#loc-query')).toHaveValue('10');
  expect((await state(page)).locationSource).toBe('default');
});

test('a slow GPS fix does not replace a later choice', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (ok) => {
      window.sendFix = () => ok({ coords: { latitude: -33.9, longitude: 18.4 } });
    };
  });
  await open(page);
  await openLocation(page);
  await page.locator('#loc-device').click();
  await submitPlace(page, '51.5, 0');
  await page.evaluate(() => window.sendFix());
  expect((await state(page)).lat).toBe(51.5);
  await openLocation(page);
  await expect(page.locator('#loc-device')).toBeEnabled();
});

test('an automatic fix does not cancel a GPS request the user made', async ({ page, net }) => {
  await page.addInitScript(noDeviceFix);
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
  await openLocation(page);
  await page.locator('#loc-device').click();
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
