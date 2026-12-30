// AC 14-16: the band is where the Galaxy is, dims where it should, and has no seam.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, open, onPixels, hideOverlays, horizontal } from './helpers.js';
import { galactic, when, eveningAt, view, lumAt, locate, mean, SOUTH, TROPIC } from './m3b-helpers.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

// Displayed luminance with and without the Milky Way at (l, b), seen at `alt`.
async function pair(page, l, b, alt, site, extra = {}) {
  const c = when(l, b, alt, site);
  const out = {};
  for (const milkyWay of [1, 0]) {
    await open(page, view(site, c.iso, c.az, c.alt, { ...extra, milkyWay }));
    out[milkyWay] = (await lumAt(page, [[l, b]]))[0];
  }
  return { on: out[1], off: out[0], added: out[1] - out[0] };
}

test('AC 14: Sagittarius > Cygnus > anticentre > poles, and the poles add nothing', async ({ page }) => {
  const m = {};
  for (const [name, l, b] of [['sgr', 1.5, -4], ['cyg', 71, 3], ['anti', 180, 0], ['north', 0, 90], ['south', 0, -90]]) {
    m[name] = await pair(page, l, b, 40, TROPIC);
  }
  console.log('AC14 added (levels)', Object.entries(m).map(([k, v]) => `${k} ${(v.added * 255).toFixed(1)}`).join(', '));
  expect(m.sgr.on).toBeGreaterThan(m.cyg.on);
  expect(m.cyg.on).toBeGreaterThan(m.anti.on);
  expect(m.anti.on).toBeGreaterThan(m.north.on);
  expect(m.anti.on).toBeGreaterThan(m.south.on);
  expect(Math.abs(m.north.added)).toBeLessThan(0.01);
  expect(Math.abs(m.south.added)).toBeLessThan(0.01);
});

test('AC 15: the Great Rift is darker than the band on both sides of it', async ({ page }) => {
  const c = when(30, 3, 45, SOUTH);
  await open(page, view(SOUTH, c.iso, c.az, c.alt));
  const ls = [27, 28.5, 30, 31.5, 33];
  const across = async (b) => mean(await lumAt(page, ls.map((l) => [l, b]), 10));
  const [lane, above, below] = [await across(2.8), await across(9), await across(-2.5)];
  expect(lane, `rift ${lane} above ${above} below ${below}`).toBeLessThan(above - 2 / 255);
  expect(lane).toBeLessThan(below - 4 / 255);
});

// Centre against a ring, in galactic degrees.
async function standsOut(page, l, b, ring) {
  const c = when(l, b, 35, SOUTH);
  await open(page, view(SOUTH, c.iso, c.az, c.alt));
  const points = Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    return [l + (ring * Math.cos(a)) / Math.cos((b * Math.PI) / 180), b + ring * Math.sin(a)];
  });
  const [centre] = await lumAt(page, [[l, b]]);
  return { centre, around: mean(await lumAt(page, points, 10)) };
}

test('AC 15: both Magellanic Clouds exceed their surroundings', async ({ page }) => {
  for (const [name, l, b] of [['LMC', 280.5, -32.9], ['SMC', 302.8, -44.3]]) {
    const m = await standsOut(page, l, b, 7);
    expect(m.centre - m.around, `${name} ${JSON.stringify(m)}`).toBeGreaterThan(3 / 255);
  }
});

test('the Coalsack is a hole beside Crux', async ({ page }) => {
  const m = await standsOut(page, 302.8, 0, 5);
  expect(m.around - m.centre, JSON.stringify(m)).toBeGreaterThan(5 / 255);
});

test('AC 16: contrast falls from Bortle 1 to 9 and is gone by 7', async ({ page }) => {
  const added = [];
  for (let bortle = 1; bortle <= 9; bortle++) added.push((await pair(page, 1.5, -4, 45, SOUTH, { bortle })).added);
  console.log('AC16 Bortle (levels)', added.map((v) => (v * 255).toFixed(1)).join(' '));
  expect(added[0]).toBeGreaterThan(20 / 255);
  for (let i = 1; i < 9; i++) expect(added[i]).toBeLessThanOrEqual(added[i - 1] + 1 / 255);
  for (const v of added.slice(6)) expect(Math.abs(v)).toBeLessThan(1 / 255);
});

test('AC 16: invisible by day and civil twilight, growing as the sky darkens', async ({ page }) => {
  const added = [];
  for (const sun of [20, -3, -6, -12, -15, -18]) {
    const t = sun === 20 ? '2026-06-14T16:00:00Z' : eveningAt(sun);
    const o = horizontal(galactic(1.5, -4), t, SOUTH);
    // Sagittarius is under the ground at noon; Carina is up then.
    const [l, b] = o.alt > 8 ? [1.5, -4] : [287.6, -0.7];
    const at = horizontal(galactic(l, b), t, SOUTH);
    expect(at.alt, `no bright part up at Sun ${sun}`).toBeGreaterThan(8);
    const lum = [];
    for (const milkyWay of [1, 0]) {
      await open(page, view(SOUTH, t, at.az, at.alt, { milkyWay }));
      lum.push((await lumAt(page, [[l, b]]))[0]);
    }
    added.push(lum[0] - lum[1]);
  }
  console.log('AC16 Sun 20,-3,-6,-12,-15,-18 (levels)', added.map((v) => (v * 255).toFixed(1)).join(' '));
  for (const v of added.slice(0, 3)) expect(Math.abs(v)).toBeLessThan(1.5 / 255);
  for (let i = 3; i < added.length; i++) expect(added[i]).toBeGreaterThanOrEqual(added[i - 1] - 1 / 255);
  expect(added.at(-1)).toBeGreaterThan(10 / 255);
});

// A seam is a break along one meridian: pixels either side of it differ more than pixels the same
// distance apart just beside it. The absolute difference ignores the brightness gradient.
test('no seam along any galactic meridian', async ({ page }) => {
  let worst = { excess: -Infinity };
  for (let L = 0; L < 360; L += 30) {
    // atmosphere=0 gives full strength whatever the hour.
    const t = '2026-06-15T04:40:00Z';
    const lat = Math.max(-60, Math.min(60, galactic(L, 0)[1]));
    let site, o;
    for (let lon = -180; lon < 180 && !(o?.alt > 45); lon += 15) {
      site = { lat, lon };
      o = horizontal(galactic(L, 0), t, site);
    }
    expect(o.alt).toBeGreaterThan(45);
    await open(page, view(site, t, o.az, o.alt, { atmosphere: 0, fov: 40, bloom: 0, deepSky: 0 }));
    await hideOverlays(page);
    const bs = Array.from({ length: 281 }, (_, i) => -14 + i / 10);
    const lines = [];
    for (const off of [0, -0.64, -0.32, 0.32, 0.64]) {
      lines.push([await locate(page, bs.map((b) => [L + off - 0.08, b])), await locate(page, bs.map((b) => [L + off + 0.08, b]))]);
    }
    const [at, ...controls] = await onPixels(page, ({ data, width }, lines) => {
      const ratio = width / window.innerWidth;
      const lum = (p) => {
        const i = 4 * (Math.floor(p.y * ratio) * width + Math.floor(p.x * ratio));
        return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      };
      return lines.map(([left, right]) => {
        let sum = 0, n = 0;
        left.forEach((p, k) => {
          if (!p.onScreen || !right[k].onScreen) return;
          sum += Math.abs(lum(right[k]) - lum(p));
          n++;
        });
        return { mean: n ? sum / n : NaN, n };
      });
    }, lines);
    expect(at.n, `samples at l=${L}`).toBeGreaterThan(150);
    const usual = mean(controls.map((c) => c.mean));
    const excess = at.mean - usual;
    if (excess > worst.excess) worst = { L, excess, across: at.mean, usual };
  }
  console.log('seam: worst meridian', JSON.stringify(worst));
  expect(worst.excess, JSON.stringify(worst)).toBeLessThan(0.7);
});

// ---- To look at ----
const VIEWS = { sagittarius: [8, 0], cygnus: [75, 1], carina: [296, -1], winter: [200, -4] };
for (const [name, [l, b]] of Object.entries(VIEWS)) {
  for (const ratio of [1, 2]) {
    test.describe(`ratio ${ratio}`, () => {
      test.use({ deviceScaleFactor: ratio });
      test(`screenshot m3b ${name} at ratio ${ratio}`, async ({ page }, info) => {
        const site = name === 'cygnus' || name === 'winter' ? { lat: 35, lon: -70 } : SOUTH;
        const c = when(l, b, name === 'cygnus' ? 70 : 50, site);
        await open(page, view(site, c.iso, c.az, c.alt, { stars: 1, bortle: 1, fov: 70 }));
        await hideOverlays(page);
        await page.screenshot({ path: join(shots, `${info.project.name}-m3b-${name}-x${ratio}.png`) });
      });
    });
  }
}
