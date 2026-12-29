// AC 17: bloom touches only what is far brighter than the sky.
import { test, expect, open, star, horizontal, DEG, NIGHT } from './helpers.js';
import { sample, changed } from './m3a-helpers.js';
import { rows } from './data.js';

const core = rows('core');
const apart = (a, b) => Math.acos(Math.min(1, Math.sin(a.dec * DEG) * Math.sin(b.dec * DEG)
  + Math.cos(a.dec * DEG) * Math.cos(b.dec * DEG) * Math.cos((a.ra - b.ra) * 15 * DEG))) / DEG;
const up = (s) => horizontal([s.ra, s.dec]).alt;
// Nothing comparable within 3 deg and nothing that blooms within 12.
const mag6 = core.find((s) => Math.abs(s.mag - 6) < 0.05 && up(s) > 35
  && core.every((o) => o === s || ((o.mag > 5.5 || apart(o, s) > 3) && (o.mag > 2.5 || apart(o, s) > 12))));
const stats = (page) => page.evaluate(() => window.__wayfinder.stats());

async function both(page, extra, read) {
  const out = [];
  for (const bloom of [0, 1]) {
    await open(page, { ...extra, bloom });
    out.push(await read(bloom));
  }
  return out;
}

test('a mag 6 star keeps its contrast and the sky around it does not change', async ({ page }) => {
  const o = horizontal([mag6.ra, mag6.dec]);
  const [off, on] = await both(page, { az: o.az, alt: o.alt, lines: 0 }, async () => {
    const { width, height } = page.viewportSize();
    const at = (dx, r) => sample(page, width / 2 + dx, height / 2, r);
    return { peak: (await at(0, 2)).peak, back: (await at(30, 8)).lum, empty: (await at(100, 20)).lum };
  });
  expect(off.peak - off.back).toBeGreaterThan(0.03);
  expect(Math.abs((on.peak - on.back) / (off.peak - off.back) - 1)).toBeLessThan(0.1);
  expect(Math.abs(on.empty - off.empty)).toBeLessThan(0.01);
});

test('Sirius gains a halo, and no pixel far from a bright star changes', async ({ page }) => {
  const o = horizontal('Sirius');
  const halo = [];
  const pictures = [];
  await both(page, { az: o.az, alt: o.alt, lines: 0 }, async () => {
    const p = await star(page, 'Sirius');
    let sum = 0;
    for (let i = 0; i < 8; i++) sum += (await sample(page, p.x + 14 * Math.cos((i * Math.PI) / 4), p.y + 14 * Math.sin((i * Math.PI) / 4), 3)).lum / 8;
    halo.push(sum);
    pictures.push(await page.screenshot());
  });
  console.log('Sirius halo at 14 px (levels)', halo.map((v) => (v * 255).toFixed(1)).join(' -> '));
  expect(halo[1] - halo[0]).toBeGreaterThan(2 / 255);
  const { width, height } = page.viewportSize();
  const n = await changed(page, pictures[0], pictures[1], 2);
  expect(n).toBeGreaterThan(50);
  expect(n / (width * height), 'share of the frame that changed').toBeLessThan(0.03);
});

// Without stars, nothing in a night, light-polluted or twilight sky reaches the threshold.
for (const [label, extra] of [
  ['the Milky Way centre', { lat: -30, lon: -70, t: '2026-06-15T04:40:00Z', az: 100, alt: 70 }],
  ['a city sky', { bortle: 9 }],
  ['nautical twilight', { t: '2026-12-16T00:20:00Z', az: 240, alt: 15 }],
]) {
  test(`bloom leaves the dark sky untouched: ${label}`, async ({ page }) => {
    const pictures = [];
    await both(page, { ...extra, stars: 0 }, async () => pictures.push(await page.screenshot()));
    expect(await changed(page, pictures[0], pictures[1], 1)).toBe(0);
  });
}

test('bloom off removes its nine passes, within the draw budget', async ({ page }) => {
  const c = horizontal([17.76, -29], NIGHT);
  const [off, on] = await both(page, { az: c.az, alt: 30 }, () => stats(page));
  expect(on.passes - off.passes).toBe(9);
  expect(off.passes).toBe(2);
  expect(on.calls).toBeLessThanOrEqual(24);
  expect(on.calls - (on.passes - 1)).toBeLessThanOrEqual(12);
});
