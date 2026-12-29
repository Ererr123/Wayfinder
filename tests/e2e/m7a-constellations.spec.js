// M7a / M7b end-to-end tests: constellation figures, pixel-gap lines, label layout,
// Serpens split labels, search & highlight, IAU boundaries, night vision, and proper motion.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, open, NIGHT } from './helpers.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const shots = join(root, 'tests', 'screenshots');

const SUMMER = '2026-07-15T05:30:00Z';
const NORTH_JUNE = '2026-06-15T06:00:00Z';
const SOUTH_SYDNEY = { lat: -33.87, lon: 151.21, t: '2026-04-15T12:00:00Z' };
const DENVER = { lat: 40, lon: -105 };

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

function findOverlaps(boxes) {
  const overlaps = [];
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    const ax2 = a.left + a.width;
    const ay2 = a.top + a.height;
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      const bx2 = b.left + b.width;
      const by2 = b.top + b.height;
      if (a.left < bx2 && b.left < ax2 && a.top < by2 && b.top < ay2) {
        overlaps.push({
          a: { text: a.text, kind: a.kind, left: +a.left.toFixed(1), top: +a.top.toFixed(1), w: +a.width.toFixed(1), h: +a.height.toFixed(1) },
          b: { text: b.text, kind: b.kind, left: +b.left.toFixed(1), top: +b.top.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) },
        });
      }
    }
  }
  return overlaps;
}

const TWELVE_VIEWS = [
  { name: 'N wide', ...DENVER, t: NIGHT, az: 0, alt: 35, fov: 80 },
  { name: 'N medium', ...DENVER, t: NIGHT, az: 0, alt: 45, fov: 45 },
  { name: 'E wide', ...DENVER, t: NIGHT, az: 90, alt: 35, fov: 80 },
  { name: 'E medium', ...DENVER, t: NIGHT, az: 90, alt: 45, fov: 45 },
  { name: 'S wide', ...DENVER, t: NIGHT, az: 180, alt: 35, fov: 80 },
  { name: 'S medium', ...DENVER, t: NIGHT, az: 180, alt: 45, fov: 45 },
  { name: 'W wide', ...DENVER, t: NIGHT, az: 270, alt: 35, fov: 80 },
  { name: 'W medium', ...DENVER, t: NIGHT, az: 270, alt: 45, fov: 45 },
  { name: 'Zoomed Orion', ...DENVER, t: NIGHT, az: 182.7, alt: 50.5, fov: 35 },
  { name: 'Zoomed Scorpius', lat: 25, lon: -105, t: SUMMER, az: 198, alt: 33.6, fov: 35 },
  { name: 'Zoomed Serpens Caput', ...DENVER, t: SUMMER, az: 235.6, alt: 44.3, fov: 35 },
  { name: 'Zoomed Serpens wide', ...DENVER, t: SUMMER, az: 206, alt: 45, fov: 80 },
];

test('1. Zero label overlap across 12 representative views', async ({ page }, testInfo) => {
  const report = [];
  const allOverlaps = [];
  for (const v of TWELVE_VIEWS) {
    await open(page, {
      lat: v.lat, lon: v.lon, t: v.t, az: v.az, alt: v.alt, fov: v.fov,
      constellationNames: 1, constellations: 1,
    });
    await waitFrames(page, 4);
    const labels = await page.evaluate(() => window.__wayfinder.labels());
    expect(labels.length, `${v.name} should show at least one label`).toBeGreaterThan(0);
    const overlaps = findOverlaps(labels);
    report.push(`${v.name}: ${labels.length} labels, ${overlaps.length} overlaps`);
    if (overlaps.length > 0) {
      allOverlaps.push({ view: v.name, overlaps });
    }
  }
  console.log(`[${testInfo.project.name}] Label counts:\n  ${report.join('\n  ')}`);
  expect(allOverlaps, `Overlapping labels on ${testInfo.project.name}`).toEqual([]);
});

test('2. Orion pixel-gap lines (>= 3.5 px) and screenshot', async ({ page }, testInfo) => {
  await open(page, {
    ...DENVER, t: NIGHT, az: 182.7, alt: 50.5, fov: 40,
    constellations: 1, constellationNames: 1, landscape: 0,
  });
  await waitFrames(page, 4);

  const data = await page.evaluate(() => {
    const segs = window.__wayfinder.figure('Ori');
    const stars = {
      Betelgeuse: window.__wayfinder.star('Betelgeuse'),
      Rigel: window.__wayfinder.star('Rigel'),
      Bellatrix: window.__wayfinder.star('Bellatrix'),
    };
    return { segs, stars };
  });

  expect(data.segs.length).toBeGreaterThan(10);
  const shortGaps = [];
  let minGap = Infinity;
  let maxGap = -Infinity;
  for (const s of data.segs) {
    minGap = Math.min(minGap, s.gapA, s.gapB);
    maxGap = Math.max(maxGap, s.gapA, s.gapB);
    if (s.gapA < 3.5 || s.gapB < 3.5) {
      shortGaps.push({
        starA: s.starA, starB: s.starB,
        segLen: +Math.hypot(s.x2 - s.x1, s.y2 - s.y1).toFixed(2),
        gapA: +s.gapA.toFixed(2), gapB: +s.gapB.toFixed(2),
      });
    }
  }

  console.log(`[${testInfo.project.name}] Ori segments=${data.segs.length}, gap range=[${minGap.toFixed(2)}, ${maxGap.toFixed(2)}] px, short(<3.5)=${shortGaps.length}`);
  if (shortGaps.length) console.log('Short gaps:', JSON.stringify(shortGaps));
  expect(shortGaps, 'All Orion segments at fov=40 should have >= 3.5 px gap').toEqual([]);

  // Check named bright stars match segment start/end gaps.
  const hipByName = { Betelgeuse: 27989, Rigel: 24436, Bellatrix: 25336 };
  for (const [name, hip] of Object.entries(hipByName)) {
    const st = data.stars[name];
    expect(st, `${name} should exist`).not.toBeNull();
    const matching = data.segs.filter((s) => s.starA === hip || s.starB === hip);
    expect(matching.length, `${name} should connect to Ori segments`).toBeGreaterThan(0);
    for (const s of matching) {
      const dist = s.starA === hip
        ? Math.hypot(s.x1 - st.x, s.y1 - st.y)
        : Math.hypot(s.x2 - st.x, s.y2 - st.y);
      const expectedGap = s.starA === hip ? s.gapA : s.gapB;
      expect(dist).toBeGreaterThanOrEqual(3.5);
      expect(Math.abs(dist - expectedGap)).toBeLessThan(0.5);
    }
  }

  if (testInfo.project.name === 'desktop') {
    await page.screenshot({ path: join(shots, 'm7a-orion.png') });
  }
});

test('3. Dense northern, southern, and Serpens split-label sky screenshots', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop screenshots');

  // Northern wide sky: Ursa Major, Cassiopeia, Cepheus, Draco.
  await open(page, {
    ...DENVER, t: NORTH_JUNE, az: 0, alt: 45, fov: 85,
    constellations: 1, constellationNames: 1,
  });
  await waitFrames(page, 4);
  const northLabels = await page.evaluate(() => window.__wayfinder.labels().filter((l) => l.kind === 'constellation').map((l) => l.text));
  console.log('North wide labels:', northLabels);
  await page.screenshot({ path: join(shots, 'm7a-north-wide.png') });
  for (const expected of ['Ursa Major', 'Cassiopeia', 'Cepheus', 'Draco']) {
    expect(northLabels.some((t) => t.toUpperCase() === expected.toUpperCase()), `North wide should show ${expected}`).toBe(true);
  }

  // Southern wide sky: Crux, Centaurus, Carina.
  await open(page, {
    ...SOUTH_SYDNEY, az: 170, alt: 58, fov: 80,
    constellations: 1, constellationNames: 1,
  });
  await waitFrames(page, 4);
  const southLabels = await page.evaluate(() => window.__wayfinder.labels().filter((l) => l.kind === 'constellation').map((l) => l.text));
  console.log('South wide labels:', southLabels);
  await page.screenshot({ path: join(shots, 'm7a-south-wide.png') });
  for (const expected of ['Crux', 'Centaurus', 'Carina']) {
    expect(southLabels.some((t) => t.toUpperCase() === expected.toUpperCase()), `South wide should show ${expected}`).toBe(true);
  }

  // Summer wide sky showing both Serpens Caput and Serpens Cauda.
  await open(page, {
    ...DENVER, t: SUMMER, az: 206, alt: 45, fov: 80,
    constellations: 1, constellationNames: 1,
  });
  await waitFrames(page, 4);
  const serpensLabels = await page.evaluate(() => window.__wayfinder.labels().filter((l) => l.kind === 'constellation').map((l) => l.text));
  console.log('Serpens wide labels:', serpensLabels);
  await page.screenshot({ path: join(shots, 'm7a-serpens.png') });
  expect(serpensLabels.some((t) => t.toUpperCase() === 'SERPENS CAPUT'), 'Should show Serpens Caput').toBe(true);
  expect(serpensLabels.some((t) => t.toUpperCase() === 'SERPENS CAUDA'), 'Should show Serpens Cauda').toBe(true);
});

test('4. Search & highlight: "Orion", "Ori", and "Great Bear"', async ({ page }, testInfo) => {
  await open(page, {
    ...DENVER, t: NIGHT, az: 0, alt: 45, fov: 70,
    constellations: 1, constellationNames: 1,
  });
  await waitFrames(page, 4);

  const cases = [
    { query: 'Orion', id: 'Ori', name: 'Orion', detail: 'Hunter', abbr: 'Ori' },
    { query: 'Ori', id: 'Ori', name: 'Orion', detail: 'Hunter', abbr: 'Ori' },
    { query: 'Great Bear', id: 'UMa', name: 'Ursa Major', detail: 'Great Bear', abbr: 'UMa' },
  ];

  const rankIssues = [];
  for (const c of cases) {
    if (await page.locator('#info-panel').isVisible()) {
      await page.locator('#info-close').click();
      await expect(page.locator('#info-panel')).toBeHidden();
    }

    await page.keyboard.press('/');
    const input = page.locator('#palette-input');
    await expect(input).toBeVisible();
    await input.fill(c.query);
    await expect(page.locator('#palette-list li').first()).toBeVisible();
    // Wait briefly for async search results to settle.
    await page.waitForTimeout(150);
    const items = await page.locator('#palette-list li').allInnerTexts();
    const matchIdx = items.findIndex((t) => t.includes(c.name) && t.includes(c.detail));
    console.log(`[${testInfo.project.name}] Query "${c.query}" results (matchIdx=${matchIdx}):`, items.slice(0, 5));
    expect(matchIdx, `Query "${c.query}" should include constellation ${c.name}`).toBeGreaterThanOrEqual(0);
    if (matchIdx !== 0) {
      rankIssues.push(`Query "${c.query}" ranked "${items[0].replace(/\s+/g, ' ')}" #1 instead of ${c.name} (#${matchIdx + 1})`);
    }
    await page.locator('#palette-list li').nth(matchIdx).click();

    // Inspector opens with constellation details, hiding Position and Rise/Set.
    const panel = page.locator('#info-panel');
    await expect(panel).toBeVisible();
    await expect(page.locator('#star-name')).toHaveText(c.name);
    await expect(panel.locator('[data-row="Abbreviation"] dd')).toHaveText(c.abbr);
    await expect(panel.locator('[data-row="RA (J2000)"]')).toHaveCount(0);
    await expect(panel.locator('[data-row="Dec (J2000)"]')).toHaveCount(0);
    await expect(panel.locator('[data-row="Altitude"]')).toHaveCount(0);
    await expect(panel.locator('[data-row="Azimuth"]')).toHaveCount(0);
    await expect(panel.locator('section', { hasText: 'Position' })).toBeHidden();
    await expect(panel.locator('section', { hasText: 'Rise and set' })).toBeHidden();

    // Wait for slew to settle.
    await page.waitForTimeout(900);
    await waitFrames(page, 4);

    // Check object slewed on screen and verify no marker ring around the constellation mean point.
    const check = await page.evaluate((id) => {
      const obj = window.__wayfinder.object('constellation', id);
      const w = window.innerWidth;
      const h = window.innerHeight;
      // Sample 12 points around the 22 px diameter selection marker ring (radius ~9.5 CSS px).
      const ringLums = [];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ringLums.push(window.__wayfinder.sample(obj.x + Math.cos(a) * 9.5, obj.y + Math.sin(a) * 9.5, 1).lum);
      }
      ringLums.sort((x, y) => x - y);
      const medianRingLum = ringLums[Math.floor(ringLums.length / 2)];
      return {
        onScreen: obj.onScreen,
        x: obj.x, y: obj.y, w, h,
        dx: Math.abs(obj.x - w / 2),
        dy: Math.abs(obj.y - (w < 600 ? h * 0.3 : h / 2)),
        medianRingLum,
      };
    }, c.id);

    console.log(`[${testInfo.project.name}] Search "${c.query}" -> ${c.id}:`, {
      onScreen: check.onScreen,
      offset: `(${check.dx.toFixed(1)}, ${check.dy.toFixed(1)})`,
      medianRingLum: check.medianRingLum.toFixed(4),
    });
    expect(check.onScreen, `${c.id} should be on screen after search`).toBe(true);
    expect(check.medianRingLum, 'No bright selection marker ring should draw on a constellation').toBeLessThan(0.25);
  }

  // Verify highlight genuinely brightens the figure line pixels (Orion already visible in sky).
  await open(page, {
    ...DENVER, t: NIGHT, az: 182.7, alt: 50.5, fov: 40,
    constellations: 1, constellationNames: 0, stars: 0, milkyWay: 0, landscape: 0,
  });
  await waitFrames(page, 4);
  const baseLine = await page.evaluate(() => {
    const segs = window.__wayfinder.figure('Ori');
    // Pick longest segment midpoint for clean line sample away from stars.
    let best = segs[0];
    let bestLen = 0;
    for (const s of segs) {
      if (s.secondary) continue;
      const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      if (len > bestLen) { bestLen = len; best = s; }
    }
    const mx = (best.x1 + best.x2) / 2;
    const my = (best.y1 + best.y2) / 2;
    return { mx, my, lum: window.__wayfinder.sample(mx, my, 1.5).lum };
  });

  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('Orion');
  await page.locator('#palette-list li').first().click();
  await page.waitForTimeout(800);
  await waitFrames(page, 4);

  const hiLine = await page.evaluate(() => {
    const segs = window.__wayfinder.figure('Ori');
    let best = segs[0];
    let bestLen = 0;
    for (const s of segs) {
      if (s.secondary) continue;
      const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      if (len > bestLen) { bestLen = len; best = s; }
    }
    const mx = (best.x1 + best.x2) / 2;
    const my = (best.y1 + best.y2) / 2;
    return { mx, my, lum: window.__wayfinder.sample(mx, my, 1.5).lum };
  });

  console.log(`[${testInfo.project.name}] Ori highlight line lum: base=${baseLine.lum.toFixed(4)} -> highlighted=${hiLine.lum.toFixed(4)}`);
  expect(hiLine.lum).toBeGreaterThan(baseLine.lum * 1.25);
  expect(rankIssues, 'Constellation queries should rank constellation #1').toEqual([]);
});

test('5. IAU Boundaries (?boundaries=1) at North Celestial Pole and draw-call delta <= +1', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop screenshot and draw-call comparison');

  const baseView = { lat: 45, lon: -105, t: NIGHT, az: 0, alt: 45, fov: 60, constellations: 1, constellationNames: 1 };

  await open(page, { ...baseView, boundaries: 0 });
  await waitFrames(page, 4);
  const statsOff = await page.evaluate(() => window.__wayfinder.stats());

  await open(page, { ...baseView, boundaries: 1 });
  await waitFrames(page, 4);
  const statsOn = await page.evaluate(() => window.__wayfinder.stats());

  const delta = statsOn.calls - statsOff.calls;
  console.log(`Boundaries draw calls: off=${statsOff.calls}, on=${statsOn.calls}, delta=${delta}`);
  expect(delta).toBeLessThanOrEqual(1);
  expect(delta).toBeGreaterThanOrEqual(0);

  await page.screenshot({ path: join(shots, 'm7b-boundaries-pole.png') });
});

test('6. Names off (?constellationNames=0), Zen mode (h), and Night vision (r)', async ({ page }, testInfo) => {
  await open(page, {
    ...DENVER, t: NIGHT, az: 182.7, alt: 50.5, fov: 50,
    constellations: 1, constellationNames: 0,
  });
  await waitFrames(page, 4);
  const offLabels = await page.evaluate(() => window.__wayfinder.labels().filter((l) => l.kind === 'constellation'));
  expect(offLabels.length, 'constellationNames=0 should hide all constellation labels').toBe(0);

  // Turn constellation names on via open param and test Zen mode + Night vision.
  await open(page, {
    ...DENVER, t: NIGHT, az: 182.7, alt: 50.5, fov: 50,
    constellations: 1, constellationNames: 1,
  });
  await waitFrames(page, 4);
  const onLabels = await page.evaluate(() => window.__wayfinder.labels().filter((l) => l.kind === 'constellation'));
  expect(onLabels.length).toBeGreaterThan(0);

  // Zen mode hides UI and #sky-labels.
  await page.keyboard.press('h');
  await expect(page.locator('html')).toHaveAttribute('data-zen', '');
  const zenVisibility = await page.evaluate(() => ({
    ui: getComputedStyle(document.getElementById('ui')).visibility,
    labels: getComputedStyle(document.getElementById('sky-labels')).visibility,
  }));
  expect(zenVisibility.ui).toBe('hidden');
  expect(zenVisibility.labels).toBe('hidden');

  await page.keyboard.press('h');
  await expect(page.locator('html')).not.toHaveAttribute('data-zen', '');
  const restoredVisibility = await page.evaluate(() => ({
    ui: getComputedStyle(document.getElementById('ui')).visibility,
    labels: getComputedStyle(document.getElementById('sky-labels')).visibility,
  }));
  expect(restoredVisibility.ui).toBe('visible');
  expect(restoredVisibility.labels).toBe('visible');

  // Night vision (r).
  await page.keyboard.press('r');
  await expect(page.locator('html')).toHaveAttribute('data-night', '');
  const nightState = await page.evaluate(() => window.__wayfinder.state().settings.nightVision);
  expect(nightState).toBe(true);
  await waitFrames(page, 4);

  if (testInfo.project.name === 'desktop') {
    await page.screenshot({ path: join(shots, 'm7a-night-vision.png') });
  }
});

test('7. Year 1 and Year 3000: Ursa Major lines stay connected to propagated stars', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop check');

  const dipperStars = [
    { name: 'Alkaid', hip: 67301 },
    { name: 'Mizar', hip: 65378 },
    { name: 'Alioth', hip: 62956 },
    { name: 'Megrez', hip: 59774 },
    { name: 'Dubhe', hip: 54061 },
    { name: 'Merak', hip: 53910 },
    { name: 'Phecda', hip: 58001 },
  ];

  const epochs = [
    { label: 'Year 1', t: '0001-04-15T06:00:00Z', expectedEpoch: -1999, az: 345.8, alt: 78.6 },
    { label: 'Year 3000', t: '3000-04-15T06:00:00Z', expectedEpoch: 1000, az: 344.3, alt: 78.5 },
  ];

  const starAnglesByEpoch = [];

  for (const ep of epochs) {
    await open(page, {
      lat: 45, lon: -105, t: ep.t, az: ep.az, alt: ep.alt, fov: 45,
      constellations: 1, constellationNames: 1, landscape: 0,
    });
    await waitFrames(page, 4);

    const res = await page.evaluate((stars) => {
      const cat = window.__wayfinder.catalog();
      const segs = window.__wayfinder.figure('UMa');
      const locs = {};
      for (const s of stars) locs[s.hip] = window.__wayfinder.star(s.name);
      return { epochYears: cat.epochYears, segs, locs };
    }, dipperStars);

    expect(Math.abs(res.epochYears - ep.expectedEpoch)).toBeLessThan(2);
    expect(res.segs.length).toBeGreaterThan(10);

    let maxErrPx = 0;
    let checked = 0;
    for (const st of dipperStars) {
      const loc = res.locs[st.hip];
      expect(loc, `${ep.label}: ${st.name} should resolve`).not.toBeNull();
      const matching = res.segs.filter((s) => s.starA === st.hip || s.starB === st.hip);
      expect(matching.length, `${ep.label}: ${st.name} should have figure segments`).toBeGreaterThan(0);
      for (const s of matching) {
        const dx = s.x2 - s.x1;
        const dy = s.y2 - s.y1;
        const len = Math.hypot(dx, dy);
        if (len < 1e-3) continue;
        const ux = dx / len;
        const uy = dy / len;
        const ax = s.x1 - ux * s.gapA;
        const ay = s.y1 - uy * s.gapA;
        const bx = s.x2 + ux * s.gapB;
        const by = s.y2 + uy * s.gapB;
        const err = s.starA === st.hip
          ? Math.hypot(ax - loc.x, ay - loc.y)
          : Math.hypot(bx - loc.x, by - loc.y);
        maxErrPx = Math.max(maxErrPx, err);
        checked++;
        expect(err, `${ep.label} ${st.name} line anchor error`).toBeLessThan(1.0);
      }
    }

    // Store angular separation between Dubhe (54061) and Alkaid (67301) to prove proper motion shifted shape.
    const dubhe = res.locs[54061];
    const alkaid = res.locs[67301];
    starAnglesByEpoch.push({
      label: ep.label,
      epochYears: res.epochYears,
      checked,
      maxErrPx,
      dipperSpanPx: Math.hypot(dubhe.x - alkaid.x, dubhe.y - alkaid.y),
    });
  }

  console.log('UMa proper motion check:', JSON.stringify(starAnglesByEpoch));
  // Verify proper motion actually changed the projected span over 3000 years (same fov=45).
  const spanDelta = Math.abs(starAnglesByEpoch[1].dipperSpanPx - starAnglesByEpoch[0].dipperSpanPx);
  expect(spanDelta, 'Dubhe-Alkaid span should shift over 3000 years of proper motion').toBeGreaterThan(1.0);
});
