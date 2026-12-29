import { test, expect, open, onPixels, hideOverlays, DAY, TWILIGHT } from './helpers.js';

// Scans a level view: below alt 0 must be pure ground, above 6 deg must be pure sky.
function scan({ data, width, height }, ground) {
  const cx = width / 2, cy = height / 2;
  const f = cy / Math.tan((35 * Math.PI) / 180);
  const isGround = (i) => ground.every((v, k) => Math.abs(data[i + k] - v) <= 2);
  let gaps = 0, tooHigh = 0, highest = 0, treeColumns = 0;
  for (let x = 0; x < width; x++) {
    const cosAz = 1 / Math.hypot(1, (x + 0.5 - cx) / f);
    const limit = cy - (f * Math.tan((6 * Math.PI) / 180)) / cosAz;
    for (let y = Math.ceil(cy) + 1; y < height; y++) if (!isGround(4 * (y * width + x))) gaps++;
    // Walk up from the horizon while still ground: isolated faint star pixels can share the night colour.
    let top = Math.floor(cy);
    while (top > 0 && isGround(4 * ((top - 1) * width + x))) top--;
    if (top < limit - 1) tooHigh++;
    const deg = Math.atan(((cy - top) / f) * cosAz) / (Math.PI / 180);
    highest = Math.max(highest, deg);
    if (deg > 1.5) treeColumns++;
  }
  return { gaps, tooHigh, highest, treeFraction: treeColumns / width };
}

for (const [label, t, ground] of [['day', DAY, [20, 23, 26]], ['night', '2026-12-16T07:00:00Z', [5, 6, 8]]]) {
  test(`horizon covers 360 deg and stays under 6 deg (${label})`, async ({ page }) => {
    const portrait = page.viewportSize().width < 600; // horizontal FOV is only ~36 deg there
    const step = portrait ? 30 : 90;
    let highest = 0;
    for (let az = 0; az < 360; az += step) {
      await open(page, { t, az, alt: 0 });
      await hideOverlays(page);
      const r = await onPixels(page, scan, ground);
      expect(r.gaps, `non-ground pixels below the horizon at az ${az}`).toBe(0);
      expect(r.tooHigh, `ground above 6 deg at az ${az}`).toBe(0);
      highest = Math.max(highest, r.highest);
    }
    expect(highest).toBeGreaterThan(0.8);
  });
}

test('horizon hides the set Sun', async ({ page }) => {
  await open(page, { t: TWILIGHT, az: 239, alt: 0 });
  await hideOverlays(page);
  // Twilight ground is a blend of the night and day colours: any flat colour, but only one.
  const colours = await onPixels(page, ({ data, width, height }) => {
    const seen = new Set();
    for (let y = height / 2 + 2; y < height; y++) {
      for (let x = 0; x < width; x++) { const i = 4 * (y * width + x); seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`); }
    }
    return [...seen];
  });
  expect(colours).toHaveLength(1);
});

test('horizon is identical on every reload', async ({ page }) => {
  const shot = async () => {
    await open(page, { t: DAY, alt: 0 });
    await hideOverlays(page);
    return page.screenshot();
  };
  expect((await shot()).equals(await shot())).toBe(true);
});
