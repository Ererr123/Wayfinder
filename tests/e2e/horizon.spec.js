import { test, expect, open, onPixels, hideOverlays, DAY, NIGHT } from './helpers.js';
import { sunAt, sunAzimuth } from './sky.js';
import { horizonProfile, sampleHorizon } from '../../src/js/render/horizon-profile.js';

// Scans a level view against the geometric horizon profile:
// - below alt = 0 must show zero sky/star leaks (stays grounded and darker than the sky above)
// - skyline must stay below 6 deg
// - sky immediately above the ridge must stand clear of the ground silhouette
function scan({ data, width, height }, { azDeg, profile, maxCheckDeg = 6 }) {
  const cx = width / 2;
  const cy = height / 2;
  const f = cy / Math.tan((35 * Math.PI) / 180);
  const lum = (i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];

  // Sample expected ground brightness well below the horizon (alt ~ -15 deg) for reference.
  const refRow = Math.min(height - 1, Math.floor(cy + f * Math.tan((15 * Math.PI) / 180)));
  let refSum = 0;
  for (let x = 0; x < width; x++) refSum += lum(4 * (refRow * width + x));
  const refGroundLum = refSum / width;

  // Approximate the rendered ground ceiling at each column using the known profile.
  const n = profile.length;
  const sampleAt = (az) => {
    const wrapped = ((az % 360) + 360) % 360;
    const pos = (wrapped / 360) * n;
    const i0 = Math.floor(pos) % n;
    const i1 = (i0 + 1) % n;
    const frac = pos - Math.floor(pos);
    return profile[i0] + (profile[i1] - profile[i0]) * frac;
  };

  let gaps = 0;
  let tooHigh = 0;
  let highest = 0;
  let contrast = 0;

  for (let x = 0; x < width; x++) {
    const dx = x + 0.5 - cx;
    const rayAz = azDeg + (Math.atan2(dx, f) * 180) / Math.PI;
    const cosAz = 1 / Math.hypot(1, dx / f);
    const ridgeAlt = sampleAt(rayAz);
    highest = Math.max(highest, ridgeAlt);
    if (ridgeAlt > maxCheckDeg) tooHigh++;

    const ridgeY = cy - (f * Math.tan((ridgeAlt * Math.PI) / 180)) / cosAz;
    const skyTop = Math.max(3, Math.floor(ridgeY) - 6);
    let sky = 0;
    for (let y = skyTop; y < skyTop + 4; y++) sky += lum(4 * (y * width + x)) / 4;

    // Sample a row safely inside the ground below alt = 0 to catch any sky leak or bright disc.
    const checkStart = Math.max(Math.ceil(cy) + 2, Math.ceil(ridgeY) + 4);
    for (let y = checkStart; y < height; y++) {
      const l = lum(4 * (y * width + x));
      // Sky glow/stars/Sun leaking through would jump well above the local skyline ground tone.
      if (l > sky * 0.92 && sky > refGroundLum + 10) gaps++;
    }
    contrast += (sky - refGroundLum) / width;
  }
  return { gaps, tooHigh, highest, contrast, groundLum: refGroundLum };
}

for (const [label, t, minContrast] of [['day', DAY, 60], ['night', NIGHT, 4]]) {
  test(`horizon covers 360 deg and stays under 6 deg (${label})`, async ({ page }) => {
    const profile = Array.from(horizonProfile());
    const portrait = page.viewportSize().width < 600; // horizontal FOV is only ~36 deg there
    const step = portrait ? 30 : 90;
    let highest = 0;
    for (let az = 0; az < 360; az += step) {
      await open(page, { t, az, alt: 0, lines: 0 });
      await hideOverlays(page);
      const r = await onPixels(page, scan, { azDeg: az, profile });
      expect(r.gaps, `sky pixels leaking below the horizon at az ${az}`).toBe(0);
      expect(r.tooHigh, `ground above 6 deg at az ${az}`).toBe(0);
      expect(r.contrast, `sky minus ground at az ${az}`).toBeGreaterThan(minContrast);
      expect(r.groundLum, 'ground stays understated').toBeLessThan(65);
      highest = Math.max(highest, r.highest);
    }
    expect(highest).toBeGreaterThan(0.8);
  });
}

// Sun 1 deg down: its disc must stay completely hidden below the ridge (no bright circular peak).
test('horizon hides the set Sun', async ({ page }) => {
  const iso = sunAt(-1);
  await open(page, { t: iso, az: sunAzimuth(iso), alt: 0 });
  await hideOverlays(page);
  const stats = await onPixels(page, ({ data, width, height }) => {
    const lum = (x, y) => {
      const i = 4 * (y * width + x);
      return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    };
    const cy = Math.floor(height / 2);
    const cx = Math.floor(width / 2);
    let maxLum = 0;
    let centerPeak = 0;
    for (let y = cy + 4; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const l = lum(x, y);
        if (l > maxLum) maxLum = l;
        if (Math.abs(x - cx) < 16 && y < cy + 28 && l > centerPeak) centerPeak = l;
      }
    }
    // Check that the column straight below the Sun isn't a bright disc spike compared to neighbors.
    let sideMax = 0;
    for (let y = cy + 4; y < cy + 28; y++) {
      for (const sx of [cx - 80, cx + 80]) {
        if (sx >= 0 && sx < width) sideMax = Math.max(sideMax, lum(sx, y));
      }
    }
    return { maxLum, centerJump: centerPeak - sideMax };
  });
  expect(stats.maxLum, 'no bright solar disc below horizon').toBeLessThan(85);
  expect(stats.centerJump, 'no local disc peak under the set Sun').toBeLessThan(12);
});

test('horizon responds dynamically to sky lighting without losing dark-site restraint', async ({ page }) => {
  const sampleGround = async (opts) => {
    await open(page, { alt: 0, lines: 0, ...opts });
    await hideOverlays(page);
    return onPixels(page, ({ data, width, height }) => {
      const y = Math.floor(height * 0.56);
      const x0 = Math.floor(width * 0.35);
      const x1 = Math.floor(width * 0.65);
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let x = x0; x < x1; x++) {
        const i = 4 * (y * width + x);
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
      return { r: r / n, g: g / n, b: b / n, lum: (0.2126 * r + 0.7152 * g + 0.0722 * b) / n };
    });
  };

  const b1 = await sampleGround({ t: NIGHT, bortle: 1 });
  const b9 = await sampleGround({ t: NIGHT, bortle: 9 });
  const day = await sampleGround({ t: DAY });
  expect(b9.lum, 'city sky dome lifts ground over Bortle 1').toBeGreaterThan(b1.lum + 4);
  expect(day.lum, 'day ground brighter than night').toBeGreaterThan(b1.lum + 12);
  expect(b1.lum, 'dark-site ground stays very dark').toBeLessThan(18);
  expect(b9.r, 'Bortle 9 ground stays warmer than blue').toBeGreaterThan(b9.b);
});

test('horizon is identical on every reload', async ({ page }) => {
  const shot = async () => {
    await open(page, { t: DAY, alt: 0 });
    await hideOverlays(page);
    return page.screenshot();
  };
  expect((await shot()).equals(await shot())).toBe(true);
});

test('flat horizon (landscape=0) stays strictly below alt 0 with hairline cue', async ({ page }) => {
  const profile = horizonProfile();
  let az = 0;
  for (let a = 0; a < 360; a += 0.1) if (sampleHorizon(profile, a) > sampleHorizon(profile, az)) az = a;
  await open(page, { t: DAY, az, alt: 0, fov: 20, landscape: 0, lines: 0 });
  await hideOverlays(page);
  const res = await onPixels(page, ({ data, width, height }) => {
    const cx = Math.floor(width / 2);
    const cy = Math.floor(height / 2);
    const lum = (y) => {
      const i = 4 * (y * width + cx);
      return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    };
    return { above: lum(cy - 12), below: lum(cy + 12) };
  });
  expect(res.above - res.below).toBeGreaterThan(60);
});
