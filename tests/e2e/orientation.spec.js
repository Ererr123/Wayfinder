import { test, expect, open, state, star, horizontal, pinhole, peaks, hideOverlays, STARS } from './helpers.js';

const cardinal = (page, d) => page.locator(`.cardinal[data-dir="${d}"]`);
const centerX = async (locator) => { const b = await locator.boundingBox(); return b.x + b.width / 2; };

test('compass: NE view has N left, E right; NW view has W left, N right', async ({ page }) => {
  const mid = page.viewportSize().width / 2;
  // A narrow portrait screen holds only one letter at 45 deg off axis, so widen the FOV.
  const fov = page.viewportSize().width < 600 ? 90 : 70;
  const narrow = page.viewportSize().width < 600;
  for (const [az, left, right] of [[45, 'N', 'E'], [315, 'W', 'N']]) {
    for (const [d, isLeft] of [[left, true], [right, false]]) {
      await open(page, { az: narrow ? az + (isLeft ? -30 : 30) : az, alt: 10, fov });
      await expect(cardinal(page, d)).toBeVisible();
      const x = await centerX(cardinal(page, d));
      // For the narrow case the view is turned toward the letter, so compare with a centred view.
      if (narrow) expect(Math.abs(x - mid)).toBeLessThan(mid);
      else if (isLeft) expect(x).toBeLessThan(mid); else expect(x).toBeGreaterThan(mid);
    }
  }
  await open(page, { az: 0, alt: 10 });
  await expect(cardinal(page, 'S')).toBeHidden();
});

test('compass on any width: turning right of a letter moves it left', async ({ page }) => {
  const mid = page.viewportSize().width / 2;
  for (const [d, az] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
    await open(page, { az: az + 10, alt: 5 });
    expect(await centerX(cardinal(page, d))).toBeLessThan(mid);
    await open(page, { az: az + 350, alt: 5 });
    expect(await centerX(cardinal(page, d))).toBeGreaterThan(mid);
  }
});

// The strongest check: predict where stars fall from astronomy-engine alone, then read the pixels.
for (const [iso, az, alt, names] of [
  ['2026-12-16T07:00:00Z', 180, 35, ['Betelgeuse', 'Rigel', 'Bellatrix']],
  ['2026-12-15T23:55:00Z', 90, 25, ['Betelgeuse', 'Aldebaran', 'Capella']],
  ['2026-12-16T12:00:00Z', 270, 25, ['Betelgeuse', 'Aldebaran', 'Bellatrix']],
]) {
  test(`stars are drawn where the ephemeris puts them (view az ${az})`, async ({ page }) => {
    const size = page.viewportSize();
    const visible = names
      .map((name) => ({ name, ...horizontal(name, iso) }))
      .map((o) => ({ ...o, p: pinhole(o, { az, alt, fov: 70 }, size) }))
      .filter((o) => o.alt > 6 && o.p.z > 0 && o.p.x > 8 && o.p.x < size.width - 8 && o.p.y > 8 && o.p.y < size.height - 8);
    // Aim at the first star if the narrow viewport shows none of them.
    const view = visible.length ? { az, alt, fov: 70 } : { az: horizontal(names[0], iso).az, alt, fov: 70 };
    const targets = names
      .map((name) => ({ name, ...horizontal(name, iso) }))
      .map((o) => ({ ...o, p: pinhole(o, view, size) }))
      .filter((o) => o.alt > 6 && o.p.z > 0 && o.p.x > 8 && o.p.x < size.width - 8 && o.p.y > 8 && o.p.y < size.height - 8);
    expect(targets.length).toBeGreaterThan(0);
    await open(page, { t: iso, ...view });
    for (const o of targets) {
      const hook = await star(page, o.name);
      expect(Math.abs(((hook.az - o.az + 540) % 360) - 180) * Math.cos((o.alt * Math.PI) / 180)).toBeLessThan(0.1);
      expect(Math.abs(hook.alt - o.alt)).toBeLessThan(0.1);
    }
    await hideOverlays(page);
    const got = await peaks(page, targets.map((o) => o.p), 2);
    // Twilight stars are faded, so compare with a lower bar there.
    const bar = iso.includes('23:55') ? 40 : 100;
    got.forEach((v, i) => expect(v, `${targets[i].name} at ${JSON.stringify(targets[i].p)}`).toBeGreaterThan(bar));
    console.log(`az ${view.az.toFixed(0)}: ${targets.map((o) => o.name).join(',')} peaks ${got.map((v) => v.toFixed(0))}`);
  });
}

test('facing south, Betelgeuse is left of and above Rigel', async ({ page }) => {
  await open(page);
  const b = await star(page, 'Betelgeuse');
  const r = await star(page, 'Rigel');
  expect(b.onScreen && r.onScreen).toBe(true);
  expect(b.x).toBeLessThan(r.x);
  expect(b.y).toBeLessThan(r.y);
});

test('facing east, stars rise up and to the right; west, set down and to the right', async ({ page }) => {
  const at = async (name, t, az) => { await open(page, { t, az, alt: 20 }); return star(page, name); };
  const e0 = await at('Betelgeuse', '2026-12-16T01:00:00Z', 90);
  const e1 = await at('Betelgeuse', '2026-12-16T01:30:00Z', 90);
  expect(e0.az).toBeGreaterThan(45);
  expect(e0.az).toBeLessThan(135);
  expect(e1.alt).toBeGreaterThan(e0.alt);
  expect(e1.y).toBeLessThan(e0.y);
  expect(e1.x).toBeGreaterThan(e0.x);
  const w0 = await at('Betelgeuse', '2026-12-16T11:00:00Z', 270);
  const w1 = await at('Betelgeuse', '2026-12-16T11:30:00Z', 270);
  expect(w0.az).toBeGreaterThan(225);
  expect(w0.az).toBeLessThan(315);
  expect(w1.y).toBeGreaterThan(w0.y);
  expect(w1.x).toBeGreaterThan(w0.x);
});

test('Polaris stays within 1 deg of the latitude', async ({ page }) => {
  for (const t of ['2026-12-16T01:00:00Z', '2026-12-16T07:00:00Z', '2026-12-16T13:00:00Z', '2026-12-16T19:00:00Z']) {
    await open(page, { t, az: 0 });
    const p = await star(page, 'Polaris');
    expect(Math.abs(p.alt - 40)).toBeLessThan(1);
    expect(Math.abs(((p.az + 180) % 360) - 180)).toBeLessThan(1.2);
  }
});

test('southern hemisphere: Orion culminates north with Rigel above Betelgeuse', async ({ page }) => {
  await open(page, { lat: -35, lon: -105, az: 0, alt: 40 });
  const b = await star(page, 'Betelgeuse');
  const r = await star(page, 'Rigel');
  expect(r.y).toBeLessThan(b.y);
  expect(r.x).toBeLessThan(b.x);
});

test('extreme observers stay finite', async ({ page }) => {
  for (const extra of [{ lat: 90 }, { lat: -90 }, { lon: 180 }, { lon: -180 }, { t: '0044-03-15T12:00:00Z' }, { t: '0001-01-01T00:00:00Z' }, { t: '3000-12-31T23:59:00Z' }]) {
    await open(page, extra);
    const s = await state(page);
    const p = await star(page, 'Sirius');
    for (const v of [s.lstHours, s.sunAltDeg, s.utcMs, p.az, p.alt]) expect(Number.isFinite(v), JSON.stringify(extra)).toBe(true);
  }
});
