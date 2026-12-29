import { readdirSync, statSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { test, expect, open, ready, state, NIGHT, TWILIGHT, DAY, SITE, peaks, pinhole, horizontal, noDeviceFix } from './helpers.js';
import { starlessCore } from './data.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const shots = join(root, 'tests', 'screenshots');

// The sky itself has a gradient now, so variance no longer separates stars from none (under 2x).
// Pixels brighter than 0.3 do: only stars reach that at night. Measured with probe.mjs on M3a
// (Night S, D3D11 and SwiftShader): 7.2e-4 or more with stars, at most 7.7e-7 (one pixel) without.
const LIT_FLOOR = 1.0e-4;

test('night sky is not blank, stays within budget, loads no CSV', async ({ page, net }, info) => {
  await open(page);
  const lum = await page.evaluate(() => window.__wayfinder.luminance());
  expect(lum.litFraction).toBeGreaterThan(LIT_FLOOR);
  expect(lum.max).toBeGreaterThan(0.5);
  const stats = await page.evaluate(() => window.__wayfinder.stats());
  expect(stats.calls).toBeGreaterThan(0);
  expect(stats.calls).toBeLessThanOrEqual(24);
  expect(stats.calls - (stats.passes - 1), 'scene draw calls').toBeLessThanOrEqual(12);
  expect(net.requests.filter((u) => /\.csv/i.test(u))).toEqual([]);
  expect(net.requests.filter((u) => u.startsWith('http') && !u.startsWith('http://127.0.0.1'))).toEqual([]);
  console.log(info.project.name, JSON.stringify({ lum, stats, timing: await page.evaluate(() => window.__wayfinder.timing()) }));
});

test('the blank-frame check rejects a starless sky', async ({ page }) => {
  await page.route('**/stars/core.bin', (r) => r.fulfill({ body: starlessCore() }));
  await open(page);
  const lum = await page.evaluate(() => window.__wayfinder.luminance());
  expect(lum.litFraction).toBeLessThan(LIT_FLOOR / 10);
  expect(lum.max).toBeLessThan(0.5);
});

const SHOTS = [
  ['night-n', NIGHT, 0, 25], ['night-e', NIGHT, 90, 25], ['night-s', NIGHT, 180, 25], ['night-w', NIGHT, 270, 25],
  ['twilight', TWILIGHT, 239, 15], ['day', DAY, 180, 25],
];
for (const [name, t, az, alt] of SHOTS) {
  test(`screenshot ${name}`, async ({ page }, info) => {
    await open(page, { t, az, alt });
    const s = await state(page);
    if (name === 'twilight') {
      expect(s.sunAltDeg).toBeGreaterThan(-6);
      expect(s.sunAltDeg).toBeLessThan(0);
    }
    if (name === 'day') expect(Math.abs(s.sunAltDeg - 26.7)).toBeLessThan(0.5);
    await page.screenshot({ path: join(shots, `${info.project.name}-${name}.png`) });
  });
}

test('stars fade out by day', async ({ page }) => {
  await open(page, { t: DAY });
  const view = { az: 180, alt: 25, fov: 70 };
  const lum = await page.evaluate(() => window.__wayfinder.luminance());
  expect(lum.variance).toBeGreaterThan(0);
  const size = page.viewportSize();
  const up = ['Sirius', 'Rigel', 'Capella', 'Aldebaran', 'Betelgeuse'].map((n) => horizontal(n, DAY)).filter((o) => o.alt > 8);
  const pts = up.map((o) => pinhole(o, { ...view, az: o.az, alt: o.alt }, size));
  for (let i = 0; i < up.length; i++) {
    await page.goto(`/?lat=${SITE.lat}&lon=${SITE.lon}&t=${DAY}&test=1&az=${up[i].az}&alt=${up[i].alt}`);
    await ready(page);
    const [at, beside] = await peaks(page, [pts[i], { x: pts[i].x + 12, y: pts[i].y + 12 }]);
    expect(Math.abs(at - beside)).toBeLessThan(12);
  }
});

test('offline with no URL parameters at night: stars appear', async ({ browser, baseURL }, info) => {
  const context = await browser.newContext({ ...info.project.use, baseURL, timezoneId: 'America/Denver' });
  const page = await context.newPage();
  const errors = [];
  const aborted = new Set();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !aborted.has(m.location().url)) errors.push(m.text()); });
  await page.route((u) => u.protocol.startsWith('http') && u.hostname !== '127.0.0.1', (r) => {
    aborted.add(r.request().url());
    return r.abort();
  });
  await page.clock.setFixedTime(new Date(NIGHT));
  await page.addInitScript(noDeviceFix); // so that both outside services are tried
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const png = await page.screenshot({ path: join(shots, `${info.project.name}-offline-default.png`) });
  // No hook without ?test=1: count bright pixels on the screenshot, with panels hidden.
  await page.addStyleTag({ content: '#ui,#sky-labels{visibility:hidden!important}' });
  const countBright = async () => page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height * 0.55).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 90 && d[i + 1] > 90) n++;
    return n;
  }, (await page.screenshot()).toString('base64'));
  expect(png.length).toBeGreaterThan(0);
  await expect.poll(countBright).toBeGreaterThan(20);
  // Nothing was chosen or detected: the default position, said to be one.
  await expect(page.locator('#open-location')).toHaveText('Set location');
  await expect(page.locator('#loc-current')).toHaveText('40.00, -105.00');
  await expect(page.locator('#location')).toContainText('No location set. Showing a default sky.');
  expect(errors).toEqual([]);
  expect([...aborted].map((u) => new URL(u).hostname)).toEqual(['ipapi.co']);
  await context.close();
});

test('offline with the real clock and no parameters starts cleanly', async ({ page }) => {
  await page.goto('/');
  const year = String(new Date().getFullYear());
  await expect(page.locator('#timebar .clock, #time-year').filter({ visible: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.getElementById('time-year').value)).toBe(year);
  await expect(page.locator('#time-rate')).toHaveText(/^1×$/, { useInnerText: false });
});

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

test('dist: size caps, no unpkg, no CSV', () => {
  for (const file of walk(resolve(root, process.env.E2E_DIST ?? 'dist'))) {
    const cap = file.endsWith('deep.bin') ? 2.5e6 : 2e6;
    expect(statSync(file).size, file).toBeLessThanOrEqual(cap);
    expect(file.endsWith('.csv'), file).toBe(false);
    if (/\.(js|css|html)$/.test(file)) expect(readFileSync(file, 'utf8')).not.toContain('unpkg');
  }
});
