// Each settings URL parameter, night vision, and the screenshots to look at.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, open, state, hideOverlays, horizontal, DAY, NIGHT } from './helpers.js';
import { sample, skyAt, changed, expandPanel } from './m3a-helpers.js';
import { sunAt, sunAzimuth } from './sky.js';
import { horizonProfile, sampleHorizon } from '../../src/js/render/horizon-profile.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));
const shot = async (page, extra) => {
  await open(page, extra);
  await hideOverlays(page);
  return page.screenshot();
};

test('lines=0, stars=0 and bortle each change the picture; bad values are ignored', async ({ page }) => {
  const base = await shot(page, {});
  expect(await changed(page, base, await shot(page, { lines: 0 })), 'lines').toBeGreaterThan(200);
  expect(await changed(page, base, await shot(page, { stars: 0 })), 'stars').toBeGreaterThan(300);
  expect((await page.evaluate(() => window.__wayfinder.luminance())).litFraction).toBeLessThan(1e-5);
  expect(await changed(page, base, await shot(page, { bortle: 8 })), 'bortle').toBeGreaterThan(10000);
  const bad = await shot(page, { bortle: 12, stars: 'no', magnitudeLimit: 99, nightVision: 'yes' });
  expect(await changed(page, base, bad, 0), 'invalid values').toBe(0);
  expect((await state(page)).settings).toMatchObject({ bortle: 3, stars: true, magnitudeLimit: null, nightVision: false });
});

test('atmosphere=0: black sky, stars by day, no extinction', async ({ page }) => {
  await open(page, { t: DAY, atmosphere: 0, stars: 0, milkyWay: 0, lines: 0, alt: 70 });
  const { width, height } = page.viewportSize();
  expect((await sample(page, width / 2, height / 4, 40)).peak).toBeLessThan(2 / 255);
  const sirius = [6.752481, -16.716116];
  const o = horizontal(sirius, DAY);
  // Sirius may be below the horizon by day; Capella or Vega then stands in.
  const [ra, dec] = [sirius, [18.615639, 38.783692], [5.278155, 45.997991]].find((s) => horizontal(s, DAY).alt > 10) ?? sirius;
  const c = horizontal([ra, dec], DAY);
  expect(c.alt, `no test star up by day (Sirius ${o.alt.toFixed(0)})`).toBeGreaterThan(10);
  await open(page, { t: DAY, atmosphere: 0, lines: 0, az: c.az, alt: c.alt });
  expect((await sample(page, width / 2, height / 2, 3)).peak).toBeGreaterThan(0.5);
  await open(page, { t: DAY, lines: 0, az: c.az, alt: c.alt });
  const day = await sample(page, width / 2, height / 2, 3);
  expect(day.peak - (await sample(page, width / 2 + 25, height / 2, 6)).lum).toBeLessThan(0.02);
});

test('landscape=0 removes the trees but still hides what is below the horizon', async ({ page }) => {
  const profile = horizonProfile();
  // The tallest crown: sky when the trees go.
  let az = 0;
  for (let a = 0; a < 360; a += 0.05) if (sampleHorizon(profile, a) > sampleHorizon(profile, az)) az = a;
  const alt = sampleHorizon(profile, az) * 0.6;
  const read = async (landscape) => {
    await open(page, { t: DAY, az, alt: 2, fov: 10, landscape, lines: 0 });
    return { crown: (await skyAt(page, az, alt, 1)).lum, below: (await skyAt(page, az, -1, 6)).lum };
  };
  const trees = await read(1);
  const flat = await read(0);
  expect(flat.crown - trees.crown).toBeGreaterThan(0.3);
  expect(Math.abs(flat.below - trees.below)).toBeLessThan(2 / 255);
});

test('nightVision=1 leaves no green or blue anywhere on the canvas', async ({ page }) => {
  for (const extra of [{}, { t: DAY }, { t: sunAt(-4), az: Math.round(sunAzimuth(sunAt(-4))), alt: 10 }, { atmosphere: 0 }]) {
    await open(page, { ...extra, nightVision: 1 });
    // A selection ring and lines are on screen too.
    await page.locator('#search-input').fill('betelgeuse');
    await page.locator('#search-input').press('Enter');
    const all = await sample(page, 720, 450, 3000);
    expect(all.g, JSON.stringify(extra)).toBe(0);
    expect(all.b, JSON.stringify(extra)).toBe(0);
    expect(all.r).toBeGreaterThan(0);
  }
});

// Smooth sky, averaged across columns, must not step: a band shows as a jump between rows.
test('no banding or rings in the twilight sky', async ({ page }) => {
  const iso = sunAt(-6);
  await open(page, { t: iso, az: Math.round(sunAzimuth(iso)), alt: 25, stars: 0, lines: 0 });
  await hideOverlays(page);
  const png = (await page.screenshot()).toString('base64');
  const worst = await page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const bottom = Math.floor(img.height * 0.55);
    let worst = 0;
    for (const at of [0.25, 0.5, 0.75]) {
      const px = g.getImageData(Math.floor(img.width * at) - 40, 0, 80, bottom).data;
      for (let k = 0; k < 3; k++) {
        const rows = Array.from({ length: bottom }, (_, y) => {
          let sum = 0;
          for (let x = 0; x < 80; x++) sum += px[4 * (y * 80 + x) + k];
          return sum / 80;
        });
        for (let y = 1; y < bottom; y++) worst = Math.max(worst, Math.abs(rows[y] - rows[y - 1]));
      }
    }
    return worst;
  }, png);
  console.log('worst row step (levels)', worst.toFixed(2));
  expect(worst).toBeLessThan(1.5);
});

const towards = () => Math.round(sunAzimuth(sunAt(-4)));
const SHOTS = {
  sunset: () => ({ t: sunAt(1), az: Math.round(sunAzimuth(sunAt(1))), alt: 12 }),
  civil: () => ({ t: sunAt(-3), az: towards(), alt: 20 }),
  nautical: () => ({ t: sunAt(-9), az: towards(), alt: 20 }),
  astronomical: () => ({ t: sunAt(-15), az: towards(), alt: 20 }),
  'civil-opposite': () => ({ t: sunAt(-4), az: (towards() + 180) % 360, alt: 20 }),
  bortle9: () => ({ bortle: 9 }),
  'night-vision': () => ({ nightVision: 1 }),
  'orion-zoom': () => ({ alt: 45, fov: 35 }),
  'sirius-fov10': () => ({ az: horizontal('Sirius', NIGHT).az, alt: horizontal('Sirius', NIGHT).alt, fov: 10 }),
};
for (const [name, extra] of Object.entries(SHOTS)) {
  test(`screenshot m3a ${name}`, async ({ page }, info) => {
    await open(page, extra());
    await page.screenshot({ path: join(shots, `${info.project.name}-m3a-${name}.png`) });
  });
}

test('screenshot m3a: interface over the day sky', async ({ page }, info) => {
  await open(page, { t: DAY, alt: 40 });
  await page.locator('#search-input').fill('betelgeuse');
  await page.locator('#search-input').press('Enter');
  await expandPanel(page);
  await page.screenshot({ path: join(shots, `${info.project.name}-m3a-day-panels.png`) });
});
