// M5 end-to-end tests: Moon phases & features, moonlight, solar/lunar eclipses,
// Saturn rings, Jupiter & Galilean moons, enlargement/UI, draw calls & errors.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Astronomy from 'astronomy-engine';
import { test, expect, open, ready, hideOverlays, DEG } from './helpers.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const shots = join(root, 'tests', 'screenshots');

const RAD = Math.PI / 180;
const DENVER = { lat: 40, lon: -105 };
const BUENOS_AIRES = { lat: -35, lon: -58 };
const DALLAS = { lat: 32.78, lon: -96.80 };
const SYDNEY = { lat: -33.87, lon: 151.21 };

function bodyHor(body, iso, site) {
  const time = Astronomy.MakeTime(new Date(iso));
  const obs = new Astronomy.Observer(site.lat, site.lon, 0);
  // Use ofdate=true because Astronomy.Horizon expects equatorial coordinates of date.
  const eq = Astronomy.Equator(body, time, obs, true, true);
  // No atmospheric refraction ('normal' adds ~0.05 deg near horizon; Wayfinder doesn't refract).
  const hor = Astronomy.Horizon(time, obs, eq.ra, eq.dec);
  return { az: hor.azimuth, alt: hor.altitude, eq, time };
}

// Returns exact screen-space unit vectors for celestial north and celestial east at a body's position,
// accounting for parallactic angle at any latitude, azimuth, and altitude.
async function skyBasisOnScreen(page, astroBody, iso, site) {
  const time = Astronomy.MakeTime(new Date(iso));
  const obs = new Astronomy.Observer(site.lat, site.lon, 0);
  const eq = Astronomy.Equator(astroBody, time, obs, false, true); // J2000
  const eps = 0.01; // deg
  const cosDec = Math.max(0.05, Math.cos(eq.dec * RAD));
  const pts = await page.evaluate(
    ([ra0, dec0, raE, decN]) => ({
      c: window.__wayfinder.radec(ra0, dec0),
      n: window.__wayfinder.radec(ra0, decN),
      e: window.__wayfinder.radec(raE, dec0),
    }),
    [eq.ra, eq.dec, eq.ra + (eps / 15) / cosDec, eq.dec + eps],
  );
  const nLen = Math.hypot(pts.n.x - pts.c.x, pts.n.y - pts.c.y);
  const eLen = Math.hypot(pts.e.x - pts.c.x, pts.e.y - pts.c.y);
  return {
    north: { x: (pts.n.x - pts.c.x) / nLen, y: (pts.n.y - pts.c.y) / nLen },
    east: { x: (pts.e.x - pts.c.x) / eLen, y: (pts.e.y - pts.c.y) / eLen },
  };
}

function paToScreenUnit(paDeg, basis) {
  const pa = paDeg * RAD;
  const s = Math.sin(pa);
  const c = Math.cos(pa);
  return {
    x: s * basis.east.x + c * basis.north.x,
    y: s * basis.east.y + c * basis.north.y,
  };
}

function selenoToScreen(moonInfo, basis, lonDeg, latDeg) {
  const lo = lonDeg * RAD;
  const la = latDeg * RAD;
  const tx = Math.cos(la) * Math.cos(lo);
  const ty = Math.cos(la) * Math.sin(lo);
  const tz = Math.sin(la);

  const sLo = moonInfo.subLon * RAD;
  const sLa = moonInfo.subLat * RAD;
  const ox = Math.cos(sLa) * Math.cos(sLo);
  const oy = Math.cos(sLa) * Math.sin(sLo);
  const oz = Math.sin(sLa);

  // Tangent east = normalize(ez x o) = normalize((-oy, ox, 0))
  const eLen = Math.hypot(ox, oy);
  const ex = -oy / eLen;
  const ey = ox / eLen;
  const ez = 0;

  // Tangent north = o x east
  const nx = oy * ez - oz * ey;
  const ny = oz * ex - ox * ez;
  const nz = ox * ey - oy * ex;

  const de = tx * ex + ty * ey + tz * ez;
  const dn = tx * nx + ty * ny + tz * nz;
  const dz = tx * ox + ty * oy + tz * oz;

  const un = paToScreenUnit(moonInfo.northPaDeg, basis);
  const ue = paToScreenUnit(moonInfo.northPaDeg + 90, basis);

  return {
    x: moonInfo.x + (de * ue.x + dn * un.x) * moonInfo.radiusPx,
    y: moonInfo.y + (de * ue.y + dn * un.y) * moonInfo.radiusPx,
    dz,
  };
}

async function waitFrames(page, count = 4) {
  await page.evaluate(
    (n) => new Promise((resolve) => {
      let i = 0;
      const step = () => (++i >= n ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    }),
    count,
  );
}

async function openCenteredBody(page, astroBody, iso, site, extra = {}) {
  const h = bodyHor(astroBody, iso, site);
  await open(page, {
    lat: site.lat,
    lon: site.lon,
    t: iso,
    az: h.az,
    alt: h.alt,
    landscape: 0,
    ...extra,
  });
  await waitFrames(page, 4);
  return h;
}

async function sampleRing(page, cx, cy, radius, n = 24) {
  return page.evaluate(({ cx, cy, radius, n }) => {
    const w = window.__wayfinder;
    const samples = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const x = cx + Math.cos(a) * radius;
      const y = cy + Math.sin(a) * radius;
      samples.push({ a, x, y, ...w.sample(x, y, 3) });
    }
    return samples;
  }, { cx, cy, radius, n });
}

test('1a. Waxing crescent Moon (North lat +40): bright limb, earthshine, screenshot', async ({ page }) => {
  const iso = '2025-03-04T02:26:00Z';
  await openCenteredBody(page, Astronomy.Body.Moon, iso, DENVER, { fov: 1 });
  const moon = await page.evaluate(() => window.__wayfinder.body('moon'));
  const basis = await skyBasisOnScreen(page, Astronomy.Body.Moon, iso, DENVER);
  expect(moon).not.toBeNull();
  expect(moon.radiusPx).toBeGreaterThan(150);
  expect(moon.litFraction).toBeGreaterThan(0.15);
  expect(moon.litFraction).toBeLessThan(0.35);

  const litDir = paToScreenUnit(moon.brightLimbPaDeg, basis);
  const litPt = { x: moon.x + litDir.x * moon.radiusPx * 0.85, y: moon.y + litDir.y * moon.radiusPx * 0.85 };
  const darkPt = { x: moon.x - litDir.x * moon.radiusPx * 0.55, y: moon.y - litDir.y * moon.radiusPx * 0.55 };
  const skyPt = { x: moon.x + moon.radiusPx * 1.35, y: moon.y };

  const [litS, darkS, skyS] = await page.evaluate(
    ([a, b, c]) => [a, b, c].map((p) => window.__wayfinder.sample(p.x, p.y, 4)),
    [litPt, darkPt, skyPt],
  );
  console.log('Crescent N:', {
    moon: { rPx: moon.radiusPx.toFixed(1), lit: moon.litFraction.toFixed(3), brightPa: moon.brightLimbPaDeg.toFixed(1), northPa: moon.northPaDeg.toFixed(1) },
    litLum: litS.lum.toFixed(4), darkLum: darkS.lum.toFixed(4), skyLum: skyS.lum.toFixed(4),
  });

  expect(litS.lum).toBeGreaterThan(0.25);
  expect(litS.lum).toBeGreaterThan(darkS.lum * 2.5);
  expect(darkS.lum).toBeGreaterThan(skyS.lum);

  // Measure lit-side angle from rim samples around 0.86 R.
  const ring = await sampleRing(page, moon.x, moon.y, moon.radiusPx * 0.86, 36);
  let wx = 0, wy = 0, wSum = 0;
  for (const s of ring) {
    const excess = Math.max(0, s.lum - skyS.lum - 0.04);
    wx += Math.cos(s.a) * excess;
    wy += Math.sin(s.a) * excess;
    wSum += excess;
  }
  expect(wSum).toBeGreaterThan(0.5);
  const dot = (wx * litDir.x + wy * litDir.y) / Math.hypot(wx, wy);
  const angleErrDeg = Math.acos(Math.max(-1, Math.min(1, dot))) / DEG;
  console.log('Crescent N bright-limb angle error (deg):', angleErrDeg.toFixed(2));
  expect(angleErrDeg).toBeLessThan(12);

  await hideOverlays(page);
  await page.screenshot({ path: join(shots, 'm5-moon-crescent-n.png') });
});

test('1b. Waxing crescent Moon (South lat -35): flipped orientation, bright limb, screenshot', async ({ page }) => {
  const iso = '2025-03-04T23:30:00Z';
  await openCenteredBody(page, Astronomy.Body.Moon, iso, BUENOS_AIRES, { fov: 1 });
  const moon = await page.evaluate(() => window.__wayfinder.body('moon'));
  const basis = await skyBasisOnScreen(page, Astronomy.Body.Moon, iso, BUENOS_AIRES);
  expect(moon).not.toBeNull();
  expect(moon.radiusPx).toBeGreaterThan(150);

  const litDir = paToScreenUnit(moon.brightLimbPaDeg, basis);
  const litPt = { x: moon.x + litDir.x * moon.radiusPx * 0.85, y: moon.y + litDir.y * moon.radiusPx * 0.85 };
  const darkPt = { x: moon.x - litDir.x * moon.radiusPx * 0.55, y: moon.y - litDir.y * moon.radiusPx * 0.55 };
  const skyPt = { x: moon.x + moon.radiusPx * 1.35, y: moon.y };

  const [litS, darkS, skyS] = await page.evaluate(
    ([a, b, c]) => [a, b, c].map((p) => window.__wayfinder.sample(p.x, p.y, 4)),
    [litPt, darkPt, skyPt],
  );
  console.log('Crescent S:', {
    moon: { rPx: moon.radiusPx.toFixed(1), lit: moon.litFraction.toFixed(3), brightPa: moon.brightLimbPaDeg.toFixed(1), northPa: moon.northPaDeg.toFixed(1) },
    litLum: litS.lum.toFixed(4), darkLum: darkS.lum.toFixed(4), skyLum: skyS.lum.toFixed(4),
  });

  expect(litS.lum).toBeGreaterThan(0.2);
  expect(litS.lum).toBeGreaterThan(darkS.lum * 2.0);
  expect(darkS.lum).toBeGreaterThan(skyS.lum);

  const ring = await sampleRing(page, moon.x, moon.y, moon.radiusPx * 0.86, 36);
  let wx = 0, wy = 0, wSum = 0;
  for (const s of ring) {
    const excess = Math.max(0, s.lum - skyS.lum - 0.04);
    wx += Math.cos(s.a) * excess;
    wy += Math.sin(s.a) * excess;
    wSum += excess;
  }
  expect(wSum).toBeGreaterThan(0.5);
  const dot = (wx * litDir.x + wy * litDir.y) / Math.hypot(wx, wy);
  const angleErrDeg = Math.acos(Math.max(-1, Math.min(1, dot))) / DEG;
  console.log('Crescent S bright-limb angle error (deg):', angleErrDeg.toFixed(2));
  expect(angleErrDeg).toBeLessThan(12);

  await hideOverlays(page);
  await page.screenshot({ path: join(shots, 'm5-moon-crescent-s.png') });
});

test('2. Full Moon & Mare Crisium darker than neighbouring highland', async ({ page }) => {
  const iso = '2025-03-13T06:30:00Z';
  await openCenteredBody(page, Astronomy.Body.Moon, iso, DENVER, { fov: 1 });
  const moon = await page.evaluate(() => window.__wayfinder.body('moon'));
  const basis = await skyBasisOnScreen(page, Astronomy.Body.Moon, iso, DENVER);
  expect(moon).not.toBeNull();
  expect(moon.litFraction).toBeGreaterThan(0.95);

  // USGS Gazetteer Mare Crisium centre: lon 59.1 E, lat 16.2 N.
  const crisium = selenoToScreen(moon, basis, 59.1, 16.2);
  // Highland NE/N of Crisium (well clear of Crisium, Somniorum, Tranquillitatis, Fecunditatis, Marginis).
  const highland = selenoToScreen(moon, basis, 46.0, 29.0);
  // Also sample Mare Imbrium (-14.9, 34.7) vs Southern Highlands (10, -35).
  const imbrium = selenoToScreen(moon, basis, -14.9, 34.7);
  const southHigh = selenoToScreen(moon, basis, 10.0, -35.0);

  expect(crisium.dz).toBeGreaterThan(0.2);
  expect(highland.dz).toBeGreaterThan(0.2);

  const [cS, hS, iS, shS] = await page.evaluate(
    (pts) => pts.map((p) => window.__wayfinder.sample(p.x, p.y, 4)),
    [crisium, highland, imbrium, southHigh],
  );
  console.log('Full Moon samples:', {
    crisium: { x: crisium.x.toFixed(1), y: crisium.y.toFixed(1), lum: cS.lum.toFixed(4) },
    highland: { x: highland.x.toFixed(1), y: highland.y.toFixed(1), lum: hS.lum.toFixed(4) },
    imbrium: { lum: iS.lum.toFixed(4) },
    southHigh: { lum: shS.lum.toFixed(4) },
    ratioCrisium: (cS.lum / hS.lum).toFixed(3),
    ratioImbrium: (iS.lum / shS.lum).toFixed(3),
  });

  expect(cS.lum).toBeLessThan(hS.lum * 0.9);
  expect(iS.lum).toBeLessThan(shS.lum * 0.9);

  await hideOverlays(page);
  await page.screenshot({ path: join(shots, 'm5-moon-full.png') });
});

test('3. Moonlit night sky: equal altitude rises New/Crescent -> Quarter -> Full; below horizon adds 0', async ({ page }) => {
  // All three above-horizon instants have Moon altitude ~15.0 deg and Sun < -18 deg at Denver.
  const cases = [
    { name: 'below-horizon (new)', iso: '2025-02-28T10:53:00Z' },
    { name: 'crescent (~15°)', iso: '2025-03-03T03:01:00Z' },
    { name: 'quarter (~15°)', iso: '2025-03-07T07:47:00Z' },
    { name: 'full (~15°)', iso: '2025-03-13T11:39:00Z' },
  ];
  const results = [];
  for (const c of cases) {
    await open(page, {
      lat: DENVER.lat, lon: DENVER.lon, t: c.iso,
      az: 180, alt: 85, fov: 70, bortle: 3, stars: 0, milkyWay: 0, landscape: 0,
    });
    await waitFrames(page, 3);
    const info = await page.evaluate(() => ({
      light: window.__wayfinder.light(),
      state: window.__wayfinder.state(),
      zenithPx: window.__wayfinder.sample(window.innerWidth / 2, window.innerHeight / 2, 20).lum,
    }));
    expect(info.state.sunAltDeg).toBeLessThan(-18);
    results.push({ name: c.name, ...info.light, zenithPx: info.zenithPx, sunAlt: info.state.sunAltDeg });
  }
  console.log('Moonlight equal-alt comparison:', JSON.stringify(results, null, 2));

  const [below, crescent, quarter, full] = results;
  expect(below.moonZenith).toBe(0);
  expect(below.moonDrop).toBe(0);

  expect(crescent.moonZenith).toBeGreaterThan(below.moonZenith);
  expect(quarter.moonZenith).toBeGreaterThan(crescent.moonZenith);
  expect(full.moonZenith).toBeGreaterThan(quarter.moonZenith);

  expect(quarter.moonDrop).toBeGreaterThan(crescent.moonDrop);
  expect(full.moonDrop).toBeGreaterThan(quarter.moonDrop);

  // Rendered zenith pixels should also rise visibly from moonless -> quarter -> full.
  expect(full.zenithPx).toBeGreaterThan(quarter.zenithPx);
  expect(quarter.zenithPx).toBeGreaterThan(below.zenithPx);

  // Also test high full Moon (alt ~35 deg) stays below civil twilight S(-6) ~ 0.14.
  await open(page, {
    lat: DENVER.lat, lon: DENVER.lon, t: '2025-03-13T09:51:00Z',
    az: 180, alt: 85, fov: 70, bortle: 3, stars: 0, milkyWay: 0, landscape: 0,
  });
  const highFull = await page.evaluate(() => window.__wayfinder.light());
  console.log('High full Moon (alt 35°, Bortle 3):', highFull);
  expect(highFull.moonZenith).toBeGreaterThan(full.moonZenith);
  expect(highFull.moonDrop).toBeGreaterThan(1.0);
});

test('4. Total solar eclipse — 2024-04-08 Dallas: totality obscuration, twilight sky, corona', async ({ page }) => {
  // Check brightness 1 hour before totality as reference.
  const preIso = '2024-04-08T17:42:00Z';
  const preH = await openCenteredBody(page, Astronomy.Body.Sun, preIso, DALLAS, { fov: 3 });
  const preSky = await page.evaluate(() => {
    const s = window.__wayfinder.body('sun');
    return {
      light: window.__wayfinder.light(),
      skyLum: window.__wayfinder.sample(s.x + s.radiusPx * 2.5, s.y, 12).lum,
    };
  });

  // Peak totality at Dallas ~18:42:40 UTC.
  const totIso = '2024-04-08T18:42:40Z';
  await openCenteredBody(page, Astronomy.Body.Sun, totIso, DALLAS, { fov: 3 });
  const tot = await page.evaluate(() => {
    const s = window.__wayfinder.body('sun');
    const center = window.__wayfinder.sample(s.x, s.y, Math.max(2, s.radiusPx * 0.4));
    const corona = window.__wayfinder.sample(s.x + s.radiusPx * 1.18, s.y, 6);
    const outer = window.__wayfinder.sample(s.x + s.radiusPx * 3.2, s.y, 10);
    const sky = window.__wayfinder.sample(s.x + s.radiusPx * 4.5, s.y, 12);
    return { sun: s, light: window.__wayfinder.light(), center, corona, outer, sky };
  });
  console.log('Dallas eclipse:', {
    preAlt: preH.alt.toFixed(1),
    preLight: preSky.light,
    preSkyLum: preSky.skyLum.toFixed(4),
    totLight: tot.light,
    rPx: tot.sun.radiusPx.toFixed(1),
    center: tot.center.lum.toFixed(4),
    corona: tot.corona.lum.toFixed(4),
    outer: tot.outer.lum.toFixed(4),
    sky: tot.sky.lum.toFixed(4),
  });

  expect(tot.light.obscuration).toBeGreaterThan(0.995);
  expect(tot.light.equivalentSunAlt).toBeLessThan(-2);
  expect(tot.sky.lum).toBeLessThan(preSky.skyLum * 0.75);
  // Dark lunar silhouette inside corona, and brighter corona ring just outside the limb.
  expect(tot.corona.lum).toBeGreaterThan(tot.center.lum + 0.05);
  expect(tot.corona.lum).toBeGreaterThan(tot.sky.lum + 0.05);

  await hideOverlays(page);
  await page.screenshot({ path: join(shots, 'm5-solar-eclipse.png') });
});

test('5. Total lunar eclipse — 2025-03-14 06:58 UTC: dimmed and reddened inside umbra', async ({ page }) => {
  // Reference uneclipsed Full Moon the night before at similar high altitude.
  await openCenteredBody(page, Astronomy.Body.Moon, '2025-03-13T06:30:00Z', DENVER, { fov: 1 });
  const ref = await page.evaluate(() => {
    const m = window.__wayfinder.body('moon');
    return { ...window.__wayfinder.sample(m.x, m.y, m.radiusPx * 0.5), rPx: m.radiusPx, mag: m.mag };
  });

  // Total lunar eclipse mid-totality.
  await openCenteredBody(page, Astronomy.Body.Moon, '2025-03-14T06:58:00Z', DENVER, { fov: 1 });
  const ecl = await page.evaluate(() => {
    const m = window.__wayfinder.body('moon');
    return {
      ...window.__wayfinder.sample(m.x, m.y, m.radiusPx * 0.5),
      sky: window.__wayfinder.sample(m.x + m.radiusPx * 1.4, m.y, 10),
      rPx: m.radiusPx,
      mag: m.mag,
    };
  });
  console.log('Lunar eclipse vs full:', {
    ref: { lum: ref.lum.toFixed(4), r: ref.r.toFixed(4), g: ref.g.toFixed(4), b: ref.b.toFixed(4), rg: (ref.r / Math.max(ref.g, 1e-4)).toFixed(2), mag: ref.mag.toFixed(2) },
    ecl: { lum: ecl.lum.toFixed(4), r: ecl.r.toFixed(4), g: ecl.g.toFixed(4), b: ecl.b.toFixed(4), rg: (ecl.r / Math.max(ecl.g, 1e-4)).toFixed(2), rb: (ecl.r / Math.max(ecl.b, 1e-4)).toFixed(2), sky: ecl.sky.lum.toFixed(4), mag: ecl.mag.toFixed(2) },
  });

  expect(ecl.lum).toBeLessThan(ref.lum * 0.5);
  expect(ecl.lum).toBeGreaterThan(ecl.sky.lum);
  expect(ecl.r).toBeGreaterThan(ecl.g);
  expect(ecl.g).toBeGreaterThan(ecl.b);
  expect(ecl.r / Math.max(ecl.g, 1e-4)).toBeGreaterThan(1.3);
  expect(ecl.r / Math.max(ecl.g, 1e-4)).toBeGreaterThan((ref.r / Math.max(ref.g, 1e-4)) * 1.25);

  await hideOverlays(page);
  await page.screenshot({ path: join(shots, 'm5-lunar-eclipse.png') });
});

test('6a. Saturn near edge-on ring opening (March 2025)', async ({ page }) => {
  // 2025-03-23 ring plane crossing (|ring_tilt| ~ 0.01 deg). Disable atmosphere because Saturn is ~10 deg from Sun.
  await openCenteredBody(page, Astronomy.Body.Saturn, '2025-03-23T20:00:00Z', SYDNEY, { fov: 0.15, atmosphere: 0 });
  const sat = await page.evaluate(() => {
    const b = window.__wayfinder.body('saturn');
    const c = window.__wayfinder.sample(b.x, b.y, Math.max(2, b.radiusPx * 0.35));
    const bg = window.__wayfinder.sample(b.x, b.y - b.radiusPx * 2.5, 6);
    return { b, c, bg };
  });
  console.log('Saturn edge-on:', { rPx: sat.b.radiusPx.toFixed(1), centerLum: sat.c.lum.toFixed(4), bgLum: sat.bg.lum.toFixed(4) });
  expect(sat.b.radiusPx).toBeGreaterThan(10);
  expect(sat.c.lum).toBeGreaterThan(sat.bg.lum + 0.15);

  await hideOverlays(page);
  await page.screenshot({ path: join(shots, 'm5-saturn-edge.png') });
});

test('6b. Saturn wide ring opening (2032-01-15)', async ({ page }) => {
  await openCenteredBody(page, Astronomy.Body.Saturn, '2032-01-15T06:00:00Z', DENVER, { fov: 0.15 });
  const basis = await skyBasisOnScreen(page, Astronomy.Body.Saturn, '2032-01-15T06:00:00Z', DENVER);
  const sat = await page.evaluate((bInfo) => {
    const b = window.__wayfinder.body('saturn');
    const c = window.__wayfinder.sample(b.x, b.y, Math.max(2, b.radiusPx * 0.35));
    const bg = window.__wayfinder.sample(b.x + b.radiusPx * 3.0, b.y + b.radiusPx * 3.0, 6);
    // Sample ring ansa along equatorial plane perpendicular to north pole using exact parallactic basis.
    const pa = ((b.northPaDeg + 90) * Math.PI) / 180;
    const ex = Math.sin(pa) * bInfo.east.x + Math.cos(pa) * bInfo.north.x;
    const ey = Math.sin(pa) * bInfo.east.y + Math.cos(pa) * bInfo.north.y;
    const rLeft = window.__wayfinder.sample(b.x + ex * b.radiusPx * 1.7, b.y + ey * b.radiusPx * 1.7, 3);
    const rRight = window.__wayfinder.sample(b.x - ex * b.radiusPx * 1.7, b.y - ey * b.radiusPx * 1.7, 3);
    return { b, c, bg, rLeft, rRight };
  }, basis);
  console.log('Saturn wide:', {
    rPx: sat.b.radiusPx.toFixed(1),
    northPa: sat.b.northPaDeg.toFixed(1),
    center: sat.c.lum.toFixed(4),
    rLeft: sat.rLeft.lum.toFixed(4),
    rRight: sat.rRight.lum.toFixed(4),
    bg: sat.bg.lum.toFixed(4),
  });
  expect(sat.b.radiusPx).toBeGreaterThan(10);
  expect(sat.c.lum).toBeGreaterThan(sat.bg.lum + 0.15);
  expect(Math.max(sat.rLeft.lum, sat.rRight.lum)).toBeGreaterThan(sat.bg.lum + 0.1);

  await hideOverlays(page);
  await page.screenshot({ path: join(shots, 'm5-saturn-wide.png') });
});

test('7a. Jupiter & Galilean moons at fov 0.15', async ({ page }) => {
  await openCenteredBody(page, Astronomy.Body.Jupiter, '2026-01-10T06:00:00Z', DENVER, { fov: 0.15 });
  const data = await page.evaluate(() => {
    const j = window.__wayfinder.body('jupiter');
    const moons = ['io', 'europa', 'ganymede', 'callisto'].map((id) => {
      const m = window.__wayfinder.body(id);
      const s = m ? window.__wayfinder.sample(m.x, m.y, Math.max(2, m.radiusPx * 0.6)) : null;
      return { id, x: m?.x, y: m?.y, rPx: m?.radiusPx, mag: m?.mag, lum: s?.lum };
    });
    const center = window.__wayfinder.sample(j.x, j.y, Math.max(3, j.radiusPx * 0.35));
    const bg = window.__wayfinder.sample(j.x + j.radiusPx * 2.5, j.y - j.radiusPx * 2.5, 6);
    return { j, center, bg, moons };
  });
  console.log('Jupiter + moons:', JSON.stringify(data, null, 2));
  expect(data.j.radiusPx).toBeGreaterThan(25);
  expect(data.center.lum).toBeGreaterThan(data.bg.lum + 0.25);

  const visibleMoons = data.moons.filter((m) => m.lum > data.bg.lum + 0.05);
  expect(visibleMoons.length).toBeGreaterThanOrEqual(2);

  await hideOverlays(page);
  await page.screenshot({ path: join(shots, 'm5-jupiter.png') });
});

test('7b. Jupiter fov sweep 10 -> 0.1: point-to-disc cross-fade smoothness', async ({ page }) => {
  const iso = '2026-01-10T06:00:00Z';
  const h = bodyHor(Astronomy.Body.Jupiter, iso, DENVER);
  const fovs = [10, 6, 4, 2.5, 1.8, 1.2, 0.8, 0.5, 0.3, 0.15, 0.1];
  const samples = [];
  for (const fov of fovs) {
    await open(page, {
      lat: DENVER.lat, lon: DENVER.lon, t: iso, az: h.az, alt: h.alt, fov,
      stars: 0, milkyWay: 0, landscape: 0,
    });
    await waitFrames(page, 2);
    const s = await page.evaluate(() => {
      const b = window.__wayfinder.body('jupiter');
      const r = Math.max(6, Math.min(80, b.radiusPx * 1.4));
      const c = window.__wayfinder.sample(b.x, b.y, r);
      const peak = window.__wayfinder.sample(b.x, b.y, Math.max(2, b.radiusPx * 0.35)).lum;
      return { rPx: b.radiusPx, pw: b.pointWeight, discLum: peak, patchLum: c.lum };
    });
    samples.push({ fov, ...s });
  }
  console.log('Jupiter cross-fade sweep:', JSON.stringify(samples));
  // Verify pointWeight transitions monotonically from 1 (point) -> 0 (disc).
  expect(samples[0].pw).toBeGreaterThan(0.5);
  expect(samples[samples.length - 1].pw).toBe(0);
  for (let i = 1; i < samples.length; i++) {
    expect(samples[i].pw).toBeLessThanOrEqual(samples[i - 1].pw + 1e-4);
  }
  // Check peak/disc brightness never collapses to zero during cross-fade.
  for (const s of samples) {
    expect(s.discLum).toBeGreaterThan(0.15);
  }
});

test('8. Enlarge toggle, Zen mode hiding, palette slew without fov change, #info-zoom button', async ({ page }) => {
  await open(page, {
    lat: DENVER.lat, lon: DENVER.lon, t: '2026-01-10T06:00:00Z',
    az: 180, alt: 40, fov: 70, enlargeBodies: 1,
  });
  await waitFrames(page, 3);

  const note = page.locator('#enlarge-note');
  await expect(note).toBeVisible();
  await expect(note).toHaveText('Moon and planets enlarged 4×');

  // Verify Moon radiusPx with enlarge=1 is ~4x normal at the same fov (far from Sun).
  const enlargedMoon = await page.evaluate(() => window.__wayfinder.body('moon')?.radiusPx ?? 0);
  await page.locator('#open-layers').click();
  const box = page.locator('#layer-enlargeBodies');
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(note).toBeHidden();
  await waitFrames(page, 2);
  const normalMoon = await page.evaluate(() => window.__wayfinder.body('moon')?.radiusPx ?? 0);
  console.log('Moon radiusPx enlarge vs normal (fov 70):', {
    enlargedMoon: enlargedMoon.toFixed(2),
    normalMoon: normalMoon.toFixed(2),
    ratio: normalMoon > 0 ? (enlargedMoon / normalMoon).toFixed(2) : 'n/a',
  });
  expect(enlargedMoon).toBeGreaterThan(0);
  expect(normalMoon).toBeGreaterThan(0);
  expect(enlargedMoon / normalMoon).toBeCloseTo(4, 1);
  // Turn enlarge back on and close layers popover before testing Zen mode & palette.
  await box.check();
  await expect(note).toBeVisible();
  await page.keyboard.press('Escape');

  // Zen mode hides the note.
  await page.keyboard.press('h');
  await expect(note).toBeHidden();
  await page.keyboard.press('h');
  await expect(note).toBeVisible();

  // Open search palette, search Jupiter, pick it -> slews WITHOUT changing fov.
  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('Jupiter');
  await expect(page.locator('#palette-list li').first()).toContainText('Jupiter');
  await page.locator('#palette-list li').first().click();

  // Wait for camera slew to finish, then check fov is still 70 and Jupiter is near center.
  await expect.poll(() => page.evaluate(() => window.__wayfinder.state().fov)).toBeCloseTo(70, 1);
  await page.waitForTimeout(800);
  const afterSlew = await page.evaluate(() => ({
    fov: window.__wayfinder.state().fov,
    jupiter: window.__wayfinder.object('body', 'jupiter'),
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  expect(afterSlew.fov).toBeCloseTo(70, 1);
  expect(afterSlew.jupiter.onScreen).toBe(true);
  // Phone frames the selected body cleanly above the inspector bottom sheet rather than viewport center.
  const targetY = afterSlew.w < 600 ? afterSlew.h * 0.3 : afterSlew.h / 2;
  const tolPx = afterSlew.w < 600 ? 150 : 80;
  expect(Math.hypot(afterSlew.jupiter.x - afterSlew.w / 2, afterSlew.jupiter.y - targetY)).toBeLessThan(tolPx);

  // #info-zoom button should be visible when fov (70) > framingFov (0.15).
  const zoomBtn = page.locator('#info-zoom');
  await expect(zoomBtn).toBeVisible();
  await zoomBtn.click();
  await expect.poll(() => page.evaluate(() => window.__wayfinder.state().fov), { timeout: 5000 }).toBeLessThan(0.5);
});

test('9. Draw calls stay within budget and zero errors on rich night sky with planets and Moon', async ({ page }) => {
  await open(page, {
    lat: DENVER.lat, lon: DENVER.lon, t: '2026-01-10T06:00:00Z',
    az: 136, alt: 40, fov: 70,
  });
  await waitFrames(page, 4);
  const stats = await page.evaluate(() => window.__wayfinder.stats());
  const sceneCalls = stats.calls - (stats.passes - 1);
  console.log('M5 night stats:', stats, 'sceneCalls:', sceneCalls);
  expect(stats.calls).toBeGreaterThan(0);
  expect(stats.calls).toBeLessThanOrEqual(24);
  expect(sceneCalls).toBeLessThanOrEqual(12);
});
