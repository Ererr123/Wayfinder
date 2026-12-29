import { test, expect, open, onPixels, hideOverlays, DAY, NIGHT } from './helpers.js';
import { sunAt, sunAzimuth } from './sky.js';

// The ground is one flat colour (plus 1/255 dither) whose value follows the light, so it is read
// from the bottom row and compared with the sky instead of with a constant.
const DITHER = 2;

// Scans a level view: below alt 0 must be that colour, above 6 deg must not, and the sky just
// above the silhouette must stand clear of it (otherwise a hole would pass unnoticed).
function scan({ data, width, height }) {
  const cx = width / 2, cy = height / 2;
  const f = cy / Math.tan((35 * Math.PI) / 180);
  const ground = [0, 1, 2].map((k) => {
    const values = [];
    for (let x = 0; x < width; x++) values.push(data[4 * ((height - 1) * width + x) + k]);
    return values.sort((a, b) => a - b)[width >> 1];
  });
  const isGround = (i) => ground.every((v, k) => Math.abs(data[i + k] - v) <= 2);
  const lum = (i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  const groundLum = 0.2126 * ground[0] + 0.7152 * ground[1] + 0.0722 * ground[2];
  let gaps = 0, tooHigh = 0, highest = 0, contrast = 0;
  for (let x = 0; x < width; x++) {
    const cosAz = 1 / Math.hypot(1, (x + 0.5 - cx) / f);
    const limit = cy - (f * Math.tan((6 * Math.PI) / 180)) / cosAz;
    for (let y = Math.ceil(cy) + 1; y < height; y++) if (!isGround(4 * (y * width + x))) gaps++;
    // Walk up from the horizon while still ground: isolated faint star pixels can match it.
    let top = Math.floor(cy);
    while (top > 0 && isGround(4 * ((top - 1) * width + x))) top--;
    if (top < limit - 1) tooHigh++;
    highest = Math.max(highest, Math.atan(((cy - top) / f) * cosAz) / (Math.PI / 180));
    // Mean of a few sky pixels just above the ridge, clear of its antialiased edge.
    let sky = 0;
    for (let y = top - 6; y < top - 2; y++) sky += lum(4 * (y * width + x)) / 4;
    contrast += (sky - groundLum) / width;
  }
  return { gaps, tooHigh, highest, contrast, groundLum };
}

for (const [label, t, minContrast] of [['day', DAY, 60], ['night', NIGHT, 4]]) {
  test(`horizon covers 360 deg and stays under 6 deg (${label})`, async ({ page }) => {
    const portrait = page.viewportSize().width < 600; // horizontal FOV is only ~36 deg there
    const step = portrait ? 30 : 90;
    let highest = 0;
    for (let az = 0; az < 360; az += step) {
      await open(page, { t, az, alt: 0, lines: 0 });
      await hideOverlays(page);
      const r = await onPixels(page, scan);
      expect(r.gaps, `non-ground pixels below the horizon at az ${az}`).toBe(0);
      expect(r.tooHigh, `ground above 6 deg at az ${az}`).toBe(0);
      expect(r.contrast, `sky minus ground at az ${az}`).toBeGreaterThan(minContrast);
      expect(r.groundLum, 'ground stays dark').toBeLessThan(30);
      highest = Math.max(highest, r.highest);
    }
    expect(highest).toBeGreaterThan(0.8);
  });
}

// Sun 1 deg down: its disc is still coloured and drawn, so only the ground can hide it.
test('horizon hides the set Sun', async ({ page }) => {
  const iso = sunAt(-1);
  await open(page, { t: iso, az: sunAzimuth(iso), alt: 0 });
  await hideOverlays(page);
  const worst = await onPixels(page, ({ data, width, height }) => {
    const lo = [255, 255, 255], hi = [0, 0, 0];
    for (let y = height / 2 + 2; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let k = 0; k < 3; k++) {
          const v = data[4 * (y * width + x) + k];
          lo[k] = Math.min(lo[k], v);
          hi[k] = Math.max(hi[k], v);
        }
      }
    }
    return { spread: Math.max(...hi.map((v, k) => v - lo[k])), max: Math.max(...hi) };
  });
  expect(worst.spread).toBeLessThanOrEqual(2 * DITHER);
  expect(worst.max).toBeLessThan(30);
});

test('horizon is identical on every reload', async ({ page }) => {
  const shot = async () => {
    await open(page, { t: DAY, alt: 0 });
    await hideOverlays(page);
    return page.screenshot();
  };
  expect((await shot()).equals(await shot())).toBe(true);
});
