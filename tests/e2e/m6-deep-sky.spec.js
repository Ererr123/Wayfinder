// M6 end-to-end verification: deep-sky glows, outlines, M31 PA, Bortle contrast, M45 no double-draw,
// M31/M32 tap picking, inspector size formatting, frameOnChoice, and draw-call budget.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as Astronomy from 'astronomy-engine';
import { expect, open, test } from './helpers.js';

const shots = join(process.cwd(), 'tests', 'screenshots');
mkdirSync(shots, { recursive: true });

const DENVER = { lat: 40, lon: -105 };
const NIGHT_AUTUMN = '2026-10-15T06:00:00Z'; // M31 & M32 high, dark night, near new Moon
const NIGHT_WINTER = '2026-01-10T06:00:00Z'; // M42 & M45 high
const NIGHT_SUMMER = '2026-06-15T06:00:00Z'; // M13 high

const waitFrames = (page, count = 3) => page.evaluate((n) => new Promise((resolve) => {
  let i = 0;
  const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
  requestAnimationFrame(step);
}), count);

function eqjToHor(raHours, decDeg, isoUtc, site) {
  const obs = new Astronomy.Observer(site.lat, site.lon, 0);
  const time = new Astronomy.AstroTime(new Date(isoUtc));
  const rot = Astronomy.Rotation_EQJ_EQD(time);
  const raRad = (raHours * Math.PI) / 12;
  const decRad = (decDeg * Math.PI) / 180;
  const vEqj = new Astronomy.Vector(
    Math.cos(decRad) * Math.cos(raRad),
    Math.cos(decRad) * Math.sin(raRad),
    Math.sin(decRad),
    time,
  );
  const vEqd = Astronomy.RotateVector(rot, vEqj);
  const eqd = Astronomy.EquatorFromVector(vEqd);
  const h = Astronomy.Horizon(time, obs, eqd.ra, eqd.dec, 'normal');
  return { az: h.azimuth, alt: h.altitude };
}

async function openCenteredDso(page, id, isoUtc, site, extra = {}) {
  await open(page, { lat: site.lat, lon: site.lon, t: isoUtc, az: 180, alt: 60, fov: 60, ...extra });
  const target = await page.evaluate((dsoId) => window.__wayfinder.dso(dsoId), id);
  expect(target).not.toBeNull();
  await open(page, {
    lat: site.lat, lon: site.lon, t: isoUtc,
    az: target.az.toFixed(4), alt: Math.max(-5, Math.min(89, target.alt)).toFixed(4),
    fov: extra.fov ?? 5,
    ...extra,
  });
  await waitFrames(page, 4);
  return page.evaluate((dsoId) => window.__wayfinder.dso(dsoId), id);
}

async function hideUi(page) {
  await page.keyboard.press('h');
  await waitFrames(page, 2);
}

test('1. M31 size, PA orientation (35° N through E), and glow/outline screenshots', async ({ page }) => {
  const m31 = await openCenteredDso(page, 'M31', NIGHT_AUTUMN, DENVER, {
    fov: 5, bortle: 2, deepSky: 1, deepSkyOutlines: 1,
  });
  console.log('M31 @ fov 5:', m31);

  const vh = await page.evaluate(() => window.innerHeight);
  const expectedMajorPx = 2 * Math.tan(((177.83 / 2) * Math.PI) / (180 * 60)) * (vh / 2) / Math.tan((5 * Math.PI) / 360);
  expect(Math.abs(m31.majorPx - expectedMajorPx)).toBeLessThan(3);

  // Independently compute expected PA on screen from celestial north and east offsets around M31.
  const m31Eqj = { ra: 0.71231, dec: 41.26875 };
  const h0 = eqjToHor(m31Eqj.ra, m31Eqj.dec, NIGHT_AUTUMN, DENVER);
  const hN = eqjToHor(m31Eqj.ra, m31Eqj.dec + 0.5, NIGHT_AUTUMN, DENVER);
  const hE = eqjToHor(m31Eqj.ra + (0.5 / 15) / Math.cos((m31Eqj.dec * Math.PI) / 180), m31Eqj.dec, NIGHT_AUTUMN, DENVER);
  const p = await page.evaluate(({ h0, hN, hE }) => ({
    p0: window.__wayfinder.project(h0.az, h0.alt),
    pN: window.__wayfinder.project(hN.az, hN.alt),
    pE: window.__wayfinder.project(hE.az, hE.alt),
  }), { h0, hN, hE });
  const nx = p.pN.x - p.p0.x;
  const ny = p.pN.y - p.p0.y;
  const ex = p.pE.x - p.p0.x;
  const ey = p.pE.y - p.p0.y;
  const paRad = (35 * Math.PI) / 180;
  const ax = Math.cos(paRad) * nx + Math.sin(paRad) * ex;
  const ay = Math.cos(paRad) * ny + Math.sin(paRad) * ey;
  let expectedPa = (Math.atan2(-ax, -ay) * 180) / Math.PI;
  expectedPa = ((expectedPa % 180) + 180) % 180;
  let diff = Math.abs(m31.paScreenDeg - expectedPa);
  if (diff > 90) diff = 180 - diff;
  console.log('M31 PA check:', { actual: m31.paScreenDeg.toFixed(2), expected: expectedPa.toFixed(2), diff: diff.toFixed(2) });
  expect(diff).toBeLessThan(2.5);

  await hideUi(page);
  await page.screenshot({ path: join(shots, 'm6-m31-outlines.png') });

  // Open without outlines for pure glow screenshot.
  await openCenteredDso(page, 'M31', NIGHT_AUTUMN, DENVER, {
    fov: 5, bortle: 2, deepSky: 1, deepSkyOutlines: 0,
  });
  await hideUi(page);
  await page.screenshot({ path: join(shots, 'm6-m31-glow.png') });
});

test('2. M31 contrast drops from Bortle 3 to Bortle 8 and vanishes in daylight', async ({ page }) => {
  const sampleContrast = async (iso, bortle) => {
    await openCenteredDso(page, 'M31', iso, DENVER, {
      fov: 60, bortle, stars: 0, milkyWay: 0, lines: 0, landscape: 0, deepSky: 1, deepSkyOutlines: 0,
    });
    return page.evaluate(() => {
      const d = window.__wayfinder.dso('M31');
      const on = window.__wayfinder.sample(d.x, d.y, 4).lum;
      const off = window.__wayfinder.sample(d.x + 65, d.y, 6).lum;
      return { on, off, diff: on - off };
    });
  };
  const b3 = await sampleContrast(NIGHT_AUTUMN, 3);
  const b8 = await sampleContrast(NIGHT_AUTUMN, 8);
  const day = await sampleContrast('2026-10-15T18:00:00Z', 3);
  console.log('M31 contrast:', { b3, b8, day });
  expect(b3.diff).toBeGreaterThan(0.005);
  expect(b8.diff).toBeLessThan(b3.diff);
  expect(Math.abs(day.diff)).toBeLessThan(0.008);
});

test('3. M42 and M13 screenshots with outlines on', async ({ page }) => {
  await openCenteredDso(page, 'M42', NIGHT_WINTER, DENVER, { fov: 5, bortle: 2, deepSky: 1, deepSkyOutlines: 1 });
  await hideUi(page);
  await page.screenshot({ path: join(shots, 'm6-m42-outlines.png') });

  await openCenteredDso(page, 'M13', NIGHT_SUMMER, DENVER, { fov: 5, bortle: 2, deepSky: 1, deepSkyOutlines: 1 });
  await hideUi(page);
  await page.screenshot({ path: join(shots, 'm6-m13-outlines.png') });
});

test('4. M45 (glow: none) shows no difference when toggling deepSky', async ({ page }) => {
  await openCenteredDso(page, 'M45', NIGHT_WINTER, DENVER, { fov: 10, bortle: 3, deepSky: 1, deepSkyOutlines: 0 });
  const on = await page.evaluate(() => {
    const d = window.__wayfinder.dso('M45');
    return window.__wayfinder.sample(d.x, d.y, 20).lum;
  });
  await page.locator('#open-layers').click();
  await page.locator('#layer-deepSky').uncheck();
  await waitFrames(page, 3);
  const off = await page.evaluate(() => {
    const d = window.__wayfinder.dso('M45');
    return window.__wayfinder.sample(d.x, d.y, 20).lum;
  });
  console.log('M45 deepSky on vs off:', { on, off, diff: Math.abs(on - off) });
  expect(Math.abs(on - off)).toBeLessThan(0.005);
});

test('5. M31/M32 tap picking (24 px cap prevents M31 from stealing M32)', async ({ page }) => {
  await openCenteredDso(page, 'M31', NIGHT_AUTUMN, DENVER, {
    fov: 4, bortle: 2, deepSky: 1, deepSkyOutlines: 1, stars: 0,
  });
  const picks = await page.evaluate(() => {
    const m31 = window.__wayfinder.dso('M31');
    const m32 = window.__wayfinder.dso('M32');
    return {
      dist: Math.hypot(m32.x - m31.x, m32.y - m31.y),
      hitM32: window.__wayfinder.pickAt(m32.x, m32.y),
      hitM31: window.__wayfinder.pickAt(m31.x, m31.y),
    };
  });
  console.log('M31 vs M32 picks:', picks);
  expect(picks.hitM32).toBe('M 32');
  expect(picks.hitM31).toBe('Andromeda Galaxy');
});

test('6. Search frameOnChoice, size formatting, live Bortle visibility, M102 alias', async ({ page }) => {
  await open(page, { lat: DENVER.lat, lon: DENVER.lon, t: NIGHT_AUTUMN, az: 180, alt: 50, fov: 60, bortle: 3 });
  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('M31');
  await expect(page.locator('#palette-list li').first()).toContainText('M31');
  await page.locator('#palette-list li').first().click();

  await expect.poll(() => page.evaluate(() => window.__wayfinder.state().fov), { timeout: 5000 }).toBeLessThan(25);
  await expect(page.locator('#info-panel')).toContainText('3.0° × 1.2°');
  const visB3 = await page.locator('#info-panel').innerText();
  expect(visB3).toMatch(/Naked eye|Binoculars/i);

  await page.locator('#open-layers').click();
  await page.locator('#layer-bortle').fill('9');
  await page.locator('#layer-bortle').dispatchEvent('input');
  await waitFrames(page, 2);
  const visB9 = await page.locator('#info-panel').innerText();
  expect(visB9).not.toBe(visB3);

  await page.keyboard.press('Escape');
  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('M102');
  await expect(page.locator('#palette-list li').first()).toContainText('M101');
});

test('7. Draw-call delta (+2 default, +3 outlines on) and zero errors', async ({ page }) => {
  await open(page, {
    lat: DENVER.lat, lon: DENVER.lon, t: NIGHT_AUTUMN, az: 180, alt: 60, fov: 40, deepSky: 0, deepSkyOutlines: 0,
  });
  await waitFrames(page, 3);
  const off = await page.evaluate(() => window.__wayfinder.stats().calls);
  await page.locator('#open-layers').click();
  await page.locator('#layer-deepSky').check();
  await waitFrames(page, 3);
  const glow = await page.evaluate(() => window.__wayfinder.stats().calls);
  await page.locator('#layer-deepSkyOutlines').check();
  await waitFrames(page, 3);
  const both = await page.evaluate(() => window.__wayfinder.stats().calls);
  console.log('DSO draw calls:', { off, glow, both, deltaGlow: glow - off, deltaBoth: both - off });
  expect(glow - off).toBeLessThanOrEqual(2);
  expect(both - off).toBeLessThanOrEqual(3);
});
