// One-off: measures the blank-frame numbers quoted in smoke.spec.js.
import { chromium } from '@playwright/test';
const base = process.argv[2];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [w, h] of [[1440, 900], [390, 844]]) {
  for (const empty of [false, true]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    if (empty) await page.route('**/named-stars.json', (r) => r.fulfill({ json: { format: 1, columns: ['name', 'ra', 'dec', 'mag', 'dist_pc', 'spect', 'hip'], rows: [] } }));
    await page.goto(`${base}/?lat=40&lon=-105&t=2026-12-16T07:00:00Z&test=1&az=180&alt=25&fov=70`);
    await page.waitForFunction(() => window.__wayfinder);
    await page.evaluate(() => window.__wayfinder.ready);
    console.log(w, h, empty ? 'no stars' : 'stars', JSON.stringify(await page.evaluate(() => [window.__wayfinder.luminance(), window.__wayfinder.stats(), window.__wayfinder.timing()])));
    await page.close();
  }
}
await browser.close();
