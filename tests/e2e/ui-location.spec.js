// AC 19-22: places. Nominatim and ipapi are always stubbed; nothing leaves the machine.
import { test, expect, open, ready, state, NIGHT, noDeviceFix } from './helpers.js';
import { openLocation, submitPlace } from './ui.js';

const cors = { 'access-control-allow-origin': '*' };
const json = (body) => (route) => route.fulfill({ json: body, headers: cors });
const status = (page) => page.locator('#loc-status');
const bare = `/?test=1&t=${NIGHT}`;

function counting(net, body = [{ display_name: 'Town, Land', lat: '10', lon: '20' }]) {
  const asked = [];
  net.nominatim = (route) => {
    asked.push(Date.now());
    return json(body)(route);
  };
  return asked;
}

test('only Enter or Search asks, at most once a second, and repeats are remembered', async ({ page, net }) => {
  const asked = counting(net);
  await open(page);
  await openLocation(page);
  await page.locator('#loc-query').pressSequentially('madrid', { delay: 60 });
  await page.waitForTimeout(400);
  expect(asked).toHaveLength(0);
  await page.locator('#location button[type=submit]').click();
  await expect(page.locator('#loc-results button')).toHaveText('Town, Land');
  await expect(page.locator('#location')).toContainText('© OpenStreetMap contributors');
  await submitPlace(page, 'paris');
  await expect(page.locator('#loc-results button')).toBeVisible();
  expect(asked).toHaveLength(2);
  expect(asked[1] - asked[0]).toBeGreaterThan(950);
  await submitPlace(page, '  MADRID ');
  await expect(page.locator('#loc-results button')).toBeVisible();
  expect(asked, 'a cached answer').toHaveLength(2);
});

test('typed coordinates apply with no request', async ({ page, net }) => {
  const asked = counting(net);
  await open(page);
  for (const [text, lat, lon] of [['-33.9, 18.4', -33.9, 18.4], ['40N 105.3W', 40, -105.3], ['19.8 -155.5', 19.8, -155.5]]) {
    await submitPlace(page, text);
    const s = await state(page);
    expect([s.lat, s.lon, s.locationSource], text).toEqual([lat, lon, 'manual']);
  }
  expect(asked).toHaveLength(0);
});

test('no match, offline, busy and timeout each say something different', async ({ page, net }) => {
  test.setTimeout(30000);
  await open(page);
  const answers = {
    nothing: json([]),
    offline: (route) => { net.ignored.add(route.request().url()); return route.abort(); },
    busy: (route) => { net.ignored.add(route.request().url()); return route.fulfill({ status: 429, body: '', headers: cors }); },
    slow: () => {}, // never answered
  };
  net.nominatim = (route) => answers[new URL(route.request().url()).searchParams.get('q')](route, net);
  const seen = [];
  for (const [q, text] of [['nothing', 'No place found for that name.'],
    ['offline', "Can't reach the location service. Enter coordinates instead."],
    ['busy', 'The location service is busy. Wait a minute and try again.'],
    ['slow', 'The location service took too long. Try again.']]) {
    await submitPlace(page, q);
    await expect(status(page)).toHaveText(text, { timeout: 12000 });
    seen.push(await status(page).textContent());
    expect((await state(page)).lat).toBe(40);
  }
  expect(new Set(seen).size).toBe(4);
});

test('a device position that is refused says so and changes nothing', async ({ page }) => {
  await open(page);
  await openLocation(page);
  await page.locator('#loc-device').click();
  await expect(status(page)).toHaveText('Location permission was refused.');
  expect((await state(page)).lat).toBe(40);
});

test('GPS names its source and is kept by the button', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.9, longitude: 18.4 });
  await open(page);
  await openLocation(page);
  await page.locator('#loc-device').click();
  await expect.poll(async () => (await state(page)).lat).toBe(-33.9);
  await openLocation(page);
  await expect(page.locator('#location')).toContainText('From this device');
});

test('a network-address fix is marked approximate', async ({ page, net }) => {
  net.ipapi = json({ latitude: 48.85, longitude: 2.35 });
  await page.addInitScript(noDeviceFix);
  await page.goto(bare);
  await ready(page);
  await expect.poll(async () => (await state(page)).lat).toBe(48.85);
  await openLocation(page);
  await expect(page.locator('#location')).toContainText('Approximate, from your network address');
});

// Published positions, to 0.1 deg; presets.js cites the exact source of each.
const SITES = [['Mauna Kea', 19.82, -155.47], ['Paranal', -24.63, -70.40],
  ['Roque de los Muchachos', 28.76, -17.89], ['Joshua Tree', 34.1, -116.27]];
test('presets apply without any network', async ({ page, net }) => {
  await open(page);
  for (const [name, lat, lon] of SITES) {
    await openLocation(page);
    await page.locator('.presets button', { hasText: name }).click();
    const s = await state(page);
    expect(Math.abs(s.lat - lat), name).toBeLessThan(0.1);
    expect(Math.abs(s.lon - lon), name).toBeLessThan(0.1);
    await expect(page.locator('#open-location')).toContainText(name);
  }
  expect(net.requests.filter((u) => !u.startsWith('http://127.0.0.1') && u.startsWith('http'))).toEqual([]);
});
