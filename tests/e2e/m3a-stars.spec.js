// AC 2-4, 8, 9, 11: star optics, extinction, scintillation and the magnitude limit.
import { test, expect, open, state, star, horizontal, DEG, NIGHT, query, onPixels, hideOverlays } from './helpers.js';
import { sample, changed } from './m3a-helpers.js';
import { rows } from './data.js';
import { sun } from './sky.js';

const core = rows('core');
const pure = { atmosphere: 0, milkyWay: 0, bloom: 0, lines: 0 };

const named = (name) => core.find((s) => s.name === name);
const radec = (s) => [s.ra, s.dec];
const apart = (a, b) => Math.acos(Math.min(1, Math.sin(a.dec * DEG) * Math.sin(b.dec * DEG)
  + Math.cos(a.dec * DEG) * Math.cos(b.dec * DEG) * Math.cos((a.ra - b.ra) * 15 * DEG))) / DEG;
// A star of about this magnitude, high at NIGHT, with nothing comparable within 3 deg.
const isolated = (mag) => core.find((s) => Math.abs(s.mag - mag) < 0.05 && horizontal(radec(s)).alt > 35
  && core.every((o) => o === s || o.mag > mag + 0.3 || apart(o, s) > 3));
const mag4 = isolated(4);
const mag6 = isolated(6);

// First dark instant around NIGHT at which the object stands near `alt`.
function when([ra, dec], alt, tolerance = 0.3) {
  // Outwards from NIGHT, up to months away: some stars are only that high at night in other seasons.
  for (let m = 0; m < 1440 * 200; m += 2) {
    for (const sign of [1, -1]) {
      const iso = new Date(Date.parse(NIGHT) + sign * m * 60000).toISOString().replace('.000', '');
      const o = horizontal([ra, dec], iso);
      if (Math.abs(o.alt - alt) < tolerance && sun(iso).alt < -18) return { iso, ...o };
    }
  }
  throw new Error(`never at alt ${alt}`);
}

async function aim(page, s, extra = {}, alt = 45) {
  const c = when(radec(s), Math.min(alt, 90 - Math.abs(40 - s.dec) - 1), 0.5);
  await open(page, { t: c.iso, az: c.az, alt: c.alt, ...extra });
  const { width, height } = page.viewportSize();
  return { x: width / 2, y: height / 2 };
}

test('flux falls with magnitude: Sirius > Vega > Polaris > mag 4 > mag 6', async ({ page }) => {
  const flux = [];
  for (const s of [named('Sirius'), named('Vega'), named('Polaris'), mag4, mag6]) {
    const p = await aim(page, s, pure);
    const disc = await sample(page, p.x, p.y, 26);
    flux.push({ mag: s.mag, sum: disc.lum, peak: disc.peak });
  }
  for (let i = 1; i < flux.length; i++) expect(flux[i].sum, JSON.stringify(flux)).toBeLessThan(flux[i - 1].sum);
  expect(flux[4].peak, `mag 6 above a black sky ${JSON.stringify(flux[4])}`).toBeGreaterThanOrEqual(0.05);
});

// Light along the spike axes relative to what off-axis pixels at the same radius show,
// read pixel by pixel between radii r0 and r1. 1 means round; above 1 means spikes.
function spikeRatio(page, centre, r0, r1) {
  return onPixels(page, ({ data, width }, { centre, r0, r1 }) => {
    const bins = new Map();
    const axis = [];
    for (let y = Math.floor(centre.y - r1); y <= centre.y + r1; y++) {
      for (let x = Math.floor(centre.x - r1); x <= centre.x + r1; x++) {
        const dx = x + 0.5 - centre.x, dy = y + 0.5 - centre.y;
        const r = Math.hypot(dx, dy);
        if (r < r0 || r > r1) continue;
        const i = 4 * (y * width + x);
        const v = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        const perp = Math.min(Math.abs(dx), Math.abs(dy));
        if (perp <= 0.7) axis.push({ r, v });
        else if (perp > 0.35 * r) {
          const key = Math.floor(r);
          const bin = bins.get(key) ?? { r: 0, v: 0, n: 0 };
          bin.r += r; bin.v += v; bin.n++;
          bins.set(key, bin);
        }
      }
    }
    const profile = [...bins.values()].map((b) => ({ r: b.r / b.n, v: b.v / b.n })).sort((a, b) => a.r - b.r);
    let seen = 0, expected = 0;
    for (const p of axis) {
      let i = profile.findIndex((q) => q.r > p.r);
      if (i < 0) i = profile.length - 1;
      i = Math.max(1, i);
      const a = profile[i - 1], b = profile[i];
      // Log space: a star profile falls too steeply for straight lines between bins.
      const f = (p.r - a.r) / (b.r - a.r);
      expected += Math.max(0, Math.exp(Math.log(a.v + 1) * (1 - f) + Math.log(b.v + 1) * f) - 1);
      seen += p.v;
    }
    return { ratio: seen / expected, level: expected / axis.length, n: axis.length };
  }, { centre, r0, r1 });
}

test('diffraction spikes around Sirius, none around Polaris', async ({ page }) => {
  await aim(page, named('Sirius'), pure);
  await hideOverlays(page);
  const sirius = await spikeRatio(page, await star(page, 'Sirius'), 8, 15);
  console.log('spike ratio Sirius', sirius.ratio.toFixed(2));
  expect(sirius.ratio, JSON.stringify(sirius)).toBeGreaterThan(1.3);
  await aim(page, named('Polaris'), pure);
  await hideOverlays(page);
  // Too steep a profile to interpolate. The star is centred on a pixel corner, where the pixel
  // centres (3.5, 0.5) and (2.5, 2.5) are exactly the same distance out: compare those.
  const polaris = await onPixels(page, ({ data, width, height }) => {
    const median = (offsets) => {
      const values = [];
      for (const [dx, dy] of offsets) {
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            const x = Math.floor(width / 2 + sx * dx), y = Math.floor(height / 2 + sy * dy);
            const i = 4 * (y * width + x);
            values.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
          }
        }
      }
      values.sort((a, b) => a - b);
      return (values[(values.length >> 1) - 1] + values[values.length >> 1]) / 2;
    };
    return { axes: median([[3.5, 0.5], [0.5, 3.5]]), diagonals: median([[2.5, 2.5]]) };
  });
  console.log('Polaris axes/diagonals', (polaris.axes / polaris.diagonals).toFixed(2));
  expect(polaris.diagonals, JSON.stringify(polaris)).toBeGreaterThan(5);
  expect(Math.abs(polaris.axes / polaris.diagonals - 1), JSON.stringify(polaris)).toBeLessThan(0.1);
});

test('star colour survives tone mapping: Betelgeuse warm, Rigel blue-white', async ({ page }) => {
  const halo = async (name) => {
    await aim(page, named(name), pure);
    const p = await star(page, name);
    const sum = { r: 0, b: 0 };
    for (let i = 0; i < 8; i++) {
      const s = await sample(page, p.x + 5 * Math.cos(i * Math.PI / 4), p.y + 5 * Math.sin(i * Math.PI / 4), 1.5);
      sum.r += s.r;
      sum.b += s.b;
    }
    return sum.r / sum.b;
  };
  expect(await halo('Betelgeuse')).toBeGreaterThan(1.2);
  expect(await halo('Rigel')).toBeLessThan(0.95);
});

test('extinction: the same star is dimmer and no bluer at alt 3 than at alt 30', async ({ page }) => {
  const at = async (alt) => {
    const c = when(radec(named('Sirius')), alt, 0.2);
    await open(page, { t: c.iso, az: c.az, alt: c.alt, landscape: 0, lines: 0, bloom: 0 });
    const { width, height } = page.viewportSize();
    const disc = await sample(page, width / 2, height / 2, 6);
    const sky = await sample(page, width / 2 + 45, height / 2, 6);
    return { lum: disc.lum - sky.lum, br: (disc.b - sky.b) / (disc.r - sky.r) };
  };
  const low = await at(3);
  const high = await at(30);
  expect(low.lum).toBeLessThan(high.lum * 0.95);
  expect(low.br).toBeLessThanOrEqual(high.br + 0.01);
});

test('extinction: a star near the horizon drops below the limit', async ({ page }) => {
  // Mag 6 is drawn high up and lost in 4 magnitudes of air at alt 2.
  for (const [alt, visible] of [[40, true], [2, false]]) {
    const c = when(radec(mag6), alt, 0.2);
    await open(page, { t: c.iso, az: c.az, alt: c.alt, landscape: 0, lines: 0 });
    const { width, height } = page.viewportSize();
    const label = await page.evaluate(([x, y]) => window.__wayfinder.pickAt(x, y), [width / 2, height / 2]);
    const disc = await sample(page, width / 2, height / 2, 2);
    const sky = await sample(page, width / 2 + 20, height / 2, 2);
    if (visible) {
      expect(label).not.toBeNull();
      expect(disc.peak - sky.lum).toBeGreaterThan(0.03);
    } else {
      expect(disc.peak - sky.lum).toBeLessThan(0.02);
      expect(label === null || !label.endsWith(` ${mag6.hip}`)).toBe(true);
    }
  }
});

// Peak above the surrounding sky, and what a click there selects.
async function probeStar(page, s, extra) {
  const p = await aim(page, s, { lines: 0, ...extra });
  const disc = await sample(page, p.x, p.y, 2);
  const sky = await sample(page, p.x + 25, p.y, 6);
  await page.mouse.click(p.x, p.y);
  return { contrast: disc.peak - sky.lum, selection: (await state(page)).selection };
}

test('light pollution and magnitudeLimit hide faint stars, and hidden stars cannot be picked', async ({ page }) => {
  const dark = await probeStar(page, mag6, { bortle: 3 });
  expect(dark.contrast).toBeGreaterThan(0.03);
  expect(dark.selection).toMatchObject({ kind: 'star' });
  expect(Number.isInteger(dark.selection.id)).toBe(true);
  for (const extra of [{ bortle: 9 }, { magnitudeLimit: 3 }]) {
    const lit = await probeStar(page, mag6, extra);
    expect(lit.contrast, JSON.stringify(extra)).toBeLessThan(0.015);
    expect(lit.selection, JSON.stringify(extra)).not.toEqual(dark.selection);
  }
  // Class 9 still shows mag 3.
  const bright = await probeStar(page, isolated(3), { bortle: 9 });
  expect(bright.contrast).toBeGreaterThan(0.1);
  expect(bright.selection).not.toBeNull();
});

for (const fov of [10, 90]) {
  test(`picking hits the star under the pointer at fov ${fov}`, async ({ page }, info) => {
    const p = await aim(page, named('Vega'), { fov });
    if (info.project.name === 'mobile') await page.touchscreen.tap(p.x, p.y);
    else await page.mouse.click(p.x, p.y);
    await expect(page.locator('#star-name')).toHaveText('Vega');
  });
}

test('twinkle: stars flicker by default, not with twinkle=0, reduced motion or test=1', async ({ page }) => {
  // Low in the south-east, where the amplitude is largest; time is frozen, only frames advance.
  const run = async (extra, media = 'no-preference') => {
    await page.emulateMedia({ reducedMotion: media });
    const url = new URL(query({ az: 150, alt: 12, ...extra }), 'http://x');
    if (extra.test === undefined) url.searchParams.delete('test');
    await page.goto(url.pathname + url.search);
    await page.waitForLoadState('networkidle');
    // Outside test=1 the Milky Way is baked and fades in after the first frame; wait it out.
    await page.waitForTimeout(3000);
    await page.addStyleTag({ content: '.panel,#hints,#sky-labels{visibility:hidden!important}' });
    const frame = () => page.screenshot();
    const first = await frame();
    let most = 0;
    for (let i = 0; i < 3; i++) most = Math.max(most, await changed(page, first, await frame()));
    return most;
  };
  expect(await run({ test: undefined }), 'default').toBeGreaterThan(5);
  expect(await run({ test: undefined, twinkle: 0 }), 'twinkle=0').toBe(0);
  expect(await run({ test: undefined }, 'reduce'), 'reduced motion').toBe(0);
  expect(await run({ test: '1' }), 'test=1').toBe(0);
});
