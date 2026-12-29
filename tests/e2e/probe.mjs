// One-off: measures the blank-frame numbers quoted in smoke.spec.js.
// Usage: node tests/e2e/probe.mjs <base url>   (E2E_SOFTWARE=1 for SwiftShader)
import { chromium } from '@playwright/test';
import { starlessCore } from './data.js';

const base = process.argv[2];
const args = process.env.E2E_SOFTWARE === '1'
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
  : ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])];
const browser = await chromium.launch({ args });
for (const [w, h] of [[1440, 900], [390, 844]]) {
  for (const empty of [false, true]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    if (empty) await page.route('**/stars/core.bin', (r) => r.fulfill({ body: starlessCore() }));
    await page.goto(`${base}/?lat=40&lon=-105&t=2026-12-16T07:00:00Z&test=1&az=180&alt=25&fov=70`);
    await page.waitForFunction(() => window.__wayfinder);
    await page.evaluate(() => window.__wayfinder.ready);
    console.log(w, h, empty ? 'no stars' : 'stars', JSON.stringify(await page.evaluate(() => [window.__wayfinder.luminance(), window.__wayfinder.stats(), window.__wayfinder.timing()])));
    await page.close();
  }
}
await browser.close();
