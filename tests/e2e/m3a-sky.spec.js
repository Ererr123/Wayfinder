// AC 5-7, 10, 12: sky brightness, colour and the ground against it.
import { test, expect, open, state, DAY, NIGHT } from './helpers.js';
import { sample, skyAt, setTime } from './m3a-helpers.js';
import { sun, sunAt, sunAzimuth, predictedSky } from './sky.js';
import { horizonProfile, sampleHorizon } from '../../src/js/render/horizon-profile.js';

const CHECKED = [-1, -4, -8, -12, -18]; // five Sun altitudes compared with the model
const RGB = ['r', 'g', 'b'];
// The model being matched has no Milky Way; m3b-milky-way.spec.js covers that.
const bare = { stars: 0, lines: 0, milkyWay: 0 };

function matches(got, want, label) {
  RGB.forEach((k, i) => expect(Math.abs(got[k] - want[i]), `${label} ${k}: ${got[k].toFixed(3)} vs ${want[i].toFixed(3)}`).toBeLessThan(0.02));
}

test('zenith: darkens in order, never brightens, matches the model; blue by day', async ({ page }) => {
  await open(page, { ...bare, t: sunAt(10), alt: 90 });
  const { width, height } = page.viewportSize();
  const zenith = () => sample(page, width / 2, height / 2, 25);

  const lum = new Map();
  const series = [];
  const altitudes = [...new Set([10, 8, 6, 4, 2, 0, -2, -3, -4, -6, -8, -9, -10, -12, -14, -15, -16, -18, -20, ...CHECKED])]
    .sort((a, b) => b - a);
  for (const h of altitudes) {
    const iso = sunAt(h);
    await setTime(page, iso);
    const s = await zenith();
    lum.set(h, s.lum);
    series.push([h, +s.lum.toFixed(4)]);
    if (CHECKED.includes(h)) matches(s, predictedSky(90, 0, iso), `zenith, Sun ${h}`);
  }
  for (let i = 1; i < series.length; i++) {
    expect(series[i][1], JSON.stringify(series)).toBeLessThanOrEqual(series[i - 1][1] + 1 / 255);
  }
  await setTime(page, DAY);
  const day = await zenith();
  expect(day.b).toBeGreaterThan(day.g);
  expect(day.g).toBeGreaterThan(day.r);
  await setTime(page, sunAt(-25));
  const night = await zenith();
  expect(day.lum).toBeGreaterThan(lum.get(-3));
  expect(lum.get(-3)).toBeGreaterThan(lum.get(-9));
  expect(lum.get(-9)).toBeGreaterThan(lum.get(-15));
  expect(lum.get(-15)).toBeGreaterThanOrEqual(night.lum - 1 / 255);
  expect(night.lum).toBeLessThan(0.04);
  expect(night.lum).toBeGreaterThan(0.005);
  console.log('zenith', JSON.stringify(series), 'night', night.lum.toFixed(4));
});

// The model has no Moon, so compare on an evening without one (new Moon 2026-12-09 00:52 UTC).
// On 2026-12-15 a crescent is up; m5-solar-system.spec.js covers its light.
const MOONLESS = '2026-12-09';

test('horizon sky towards and away from the Sun matches the model; warmer under the Sun', async ({ page }) => {
  const dusk = (alt) => sunAt(alt, MOONLESS);
  for (const offset of [0, 180]) {
    const view = (sunAzimuth(dusk(-4)) + offset) % 360;
    await open(page, { ...bare, t: dusk(-1), az: view, alt: 15 });
    for (const h of CHECKED) {
      const iso = dusk(h);
      await setTime(page, iso);
      matches(await skyAt(page, view, 8, 12), predictedSky(8, view, iso), `az ${offset} from Sun, Sun ${h}`);
    }
  }
  const at = async (offset) => {
    const iso = dusk(-4);
    const az = (sunAzimuth(iso) + offset) % 360;
    await open(page, { ...bare, t: iso, az, alt: 15 });
    return skyAt(page, az, 7, 15);
  };
  const towards = await at(0);
  const away = await at(180);
  expect(towards.lum).toBeGreaterThan(away.lum);
  expect(towards.r / towards.b).toBeGreaterThan(away.r / away.b);
});

test('light pollution never darkens the sky from Bortle 1 to 9, and the ground stays below it', async ({ page }) => {
  const rows = [];
  for (let bortle = 1; bortle <= 9; bortle++) {
    await open(page, { ...bare, bortle, az: 0, alt: 45, fov: 90 });
    const zenith = await skyAt(page, 0, 88, 8);
    const horizon = await skyAt(page, 0, 8, 12);
    rows.push({ bortle, zenith: zenith.lum, horizon: horizon.lum });
  }
  for (let i = 1; i < rows.length; i++) {
    expect(rows[i].zenith, JSON.stringify(rows)).toBeGreaterThanOrEqual(rows[i - 1].zenith - 1 / 255);
    expect(rows[i].horizon, JSON.stringify(rows)).toBeGreaterThanOrEqual(rows[i - 1].horizon - 1 / 255);
  }
  expect(rows[8].zenith).toBeGreaterThan(rows[0].zenith + 0.05);
});

// AC 12. The treeline is measured where it is, not at a fixed altitude.
const profile = horizonProfile();
const peakNear = (az) => Math.max(...Array.from({ length: 81 }, (_, i) => sampleHorizon(profile, az - 2 + i / 20)));

async function groundAndSky(page, az) {
  const ground = await skyAt(page, az, -3, 12);
  const sky = await skyAt(page, az, peakNear(az) + 1, 5);
  return { ground: ground.lum, sky: sky.lum };
}

test('the treeline is darker than the sky above it in all six states', async ({ page }) => {
  const measured = [];
  const towards = Math.round(sunAzimuth(sunAt(-4)));
  for (const az of [towards, (towards + 180) % 360]) {
    await open(page, { ...bare, t: sunAt(-3), az, alt: 8 });
    for (const [name, iso] of [['day', DAY], ['civil', sunAt(-3)], ['nautical', sunAt(-9)], ['astronomical', sunAt(-15)], ['night', sunAt(-25)]]) {
      await setTime(page, iso);
      measured.push({ name, az, ...(await groundAndSky(page, az)) });
    }
  }
  await open(page, { ...bare, bortle: 9, az: towards, alt: 8 });
  measured.push({ name: 'bortle 9', az: towards, ...(await groundAndSky(page, towards)) });
  for (const m of measured) expect(m.sky - m.ground, JSON.stringify(m)).toBeGreaterThan(1.5 / 255);
  console.log('ground/sky (0..255)', measured.map((m) => `${m.name}@${m.az} ${(m.ground * 255).toFixed(1)}/${(m.sky * 255).toFixed(1)}`).join(', '));
});

test('playback: the sky never jumps while the Sun crosses the horizon', async ({ page }) => {
  // The clock runs while the app loads, so start well above the horizon.
  const start = sunAt(8);
  const az = Math.round(sun(sunAt(1.5)).az);
  await open(page, { ...bare, t: start, rate: 600, az, alt: 20 });
  // One sample set per frame until the Sun is well down.
  const frames = await page.evaluate((az) => new Promise((done) => {
    const w = window.__wayfinder;
    const points = [[az, 30], [az - 20, 8], [az + 15, 5], [az + 25, 20], [az, -3]].map(([a, h]) => w.project(a, h));
    const out = [];
    const step = () => {
      const lums = points.map((p) => w.sample(p.x, p.y, 8).lum);
      const { sunAltDeg } = w.state();
      out.push({ sunAltDeg, lums, passes: w.stats().passes, calls: w.stats().calls });
      if (sunAltDeg > -1.5) requestAnimationFrame(step);
      else done(out);
    };
    requestAnimationFrame(step);
  }), az);
  expect(frames.length).toBeGreaterThan(20);
  let worst = 0;
  for (let i = 1; i < frames.length; i++) {
    // Dropped frames would widen a step; judge by change per 0.05 deg of Sun at least.
    const scale = Math.max(1, (frames[i - 1].sunAltDeg - frames[i].sunAltDeg) / 0.05);
    frames[i].lums.forEach((v, k) => { worst = Math.max(worst, Math.abs(v - frames[i - 1].lums[k]) / scale); });
  }
  expect(worst * 255).toBeLessThan(3);
  for (const f of frames) {
    // Scene, nine bloom passes and final; one more when the sky lookup is redrawn.
    expect([11, 12]).toContain(f.passes);
    expect(f.calls).toBeLessThanOrEqual(24);
    expect(f.calls - (f.passes - 1)).toBeLessThanOrEqual(12);
  }
  console.log(`playback: ${frames.length} frames, worst step ${(worst * 255).toFixed(2)}/255`);
});

test('a static sky redraws nothing extra, within the draw budget', async ({ page }) => {
  await open(page);
  const read = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(window.__wayfinder.stats())))));
  const a = await read();
  const b = await read();
  expect(a.passes).toBe(b.passes);
  expect(a.passes).toBe(11); // scene, nine bloom, final; the lookup is drawn only when the Sun moves
  expect(a.calls - (a.passes - 1)).toBeLessThanOrEqual(12);
  expect(a.calls).toBeLessThanOrEqual(24);
  expect((await state(page)).utcMs).toBe(Date.parse(NIGHT));
});
