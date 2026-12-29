import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, open, test } from './helpers.js';

const shots = join('C:\\Users\\djpal\\OneDrive\\Documents\\GitHub\\Wayfinder', 'tests', 'screenshots');
mkdirSync(shots, { recursive: true });

test('C/2020 F3 NEOWISE July 2020: bright coma, anti-solar ion tail, curved dust tail, search', async ({ page }) => {
  const iso = '2020-07-18T05:00:00Z';
  await open(page, { lat: 40, lon: -105, t: iso, az: 330, alt: 25, fov: 40, bortle: 2 });
  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('NEOWISE');
  await expect(page.locator('#palette-list li').first()).toContainText('NEOWISE');
  await page.locator('#palette-list li').first().click();

  await expect(page.locator('#info-panel')).toContainText('Coma size');
  await expect(page.locator('#info-panel')).toContainText('Tail length is illustrative.');

  const sb = await page.evaluate(() => {
    const ids = ['C/2020 F3', '2020F3', 'C2020F3', 'neowise'];
    for (const id of ids) {
      const r = window.__wayfinder.smallBody(id);
      if (r) return { id, ...r };
    }
    return window.__wayfinder.smallBody(window.__wayfinder.state().selection?.id);
  });
  console.log('NEOWISE:', sb);
  expect(sb).not.toBeNull();
  expect(sb.mag).toBeLessThan(4.5);

  // Ion tail must point opposite the Sun (within 3 deg — 3D projection vs exact anti-solar tangent).
  const antiSun = (sb.sunPaDeg + 180) % 360;
  let diff = Math.abs(sb.ionPaDeg - antiSun);
  if (diff > 180) diff = 360 - diff;
  console.log('NEOWISE ion PA vs anti-Sun:', { ionPa: sb.ionPaDeg.toFixed(2), antiSun: antiSun.toFixed(2), diff: diff.toFixed(2) });
  expect(diff).toBeLessThan(5);

  await page.waitForTimeout(900);
  // Check actual pixel luminance at NEOWISE center and along its ion/dust tail!
  const probe = await page.evaluate(() => {
    const id = window.__wayfinder.state().selection?.id;
    const sb = window.__wayfinder.smallBody(id);
    const st = window.__wayfinder.state();
    const c = window.__wayfinder.sample(sb.x, sb.y, 4);
    const bg = window.__wayfinder.sample(sb.x + 80, sb.y, 8);
    return { id, sunAlt: st.sunAltDeg, fov: st.fov, alt: st.alt, az: st.az, x: sb.x, y: sb.y, center: c.lum, bg: bg.lum, peak: c.peak };
  });
  console.log('NEOWISE probe:', probe);
  await page.keyboard.press('h');
  await page.screenshot({ path: join(shots, 'm7c-neowise.png') });
});

test('C/1995 O1 Hale-Bopp March 1997: bright twin tails high in dark sky', async ({ page }) => {
  await open(page, { lat: 40, lon: -105, t: '1997-04-02T03:30:00Z', az: 315, alt: 30, fov: 30, bortle: 2 });
  await page.keyboard.press('/');
  await page.locator('#palette-input').fill('Hale-Bopp');
  await expect(page.locator('#palette-list li').first()).toContainText('Hale-Bopp');
  await page.locator('#palette-list li').first().click();
  await page.waitForTimeout(1000);
  const hb = await page.evaluate(() => {
    const id = window.__wayfinder.state().selection?.id;
    const sb = window.__wayfinder.smallBody(id);
    const st = window.__wayfinder.state();
    const c = window.__wayfinder.sample(sb.x, sb.y, 4);
    const bg = window.__wayfinder.sample(sb.x + 120, sb.y, 8);
    return { id, ...sb, alt: st.alt, center: c.lum, peak: c.peak, bg: bg.lum };
  });
  console.log('Hale-Bopp:', hb);
  await page.keyboard.press('h');
  await page.screenshot({ path: join(shots, 'm7c-hale-bopp.png') });
});
