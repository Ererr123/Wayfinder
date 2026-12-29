// Startup failures: one plain message, nothing else on screen.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, query } from './helpers.js';

const shots = fileURLToPath(new URL('../screenshots', import.meta.url));

const noWebGl = () => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(type, ...args) {
    return String(type).startsWith('webgl') ? null : real.call(this, type, ...args);
  };
};

for (const [name, breakIt] of [
  ['blocked core.bin', (page) => page.route('**/stars/core.bin', (r) => r.abort())],
  ['manifest 500', (page) => page.route('**/stars/manifest.json', (r) => r.fulfill({ status: 500, body: '' }))],
  ['no WebGL', (page) => page.addInitScript(noWebGl)],
]) {
  test(`${name} shows the failure message and hides everything else`, async ({ page, net }, info) => {
    await breakIt(page);
    await page.goto(query());
    const alert = page.getByRole('alert');
    await expect(alert).toHaveText('Wayfinder could not start. Reload the page, or check that WebGL is enabled.');
    for (const id of ['#search-wrap', '#info-panel', '#location-panel', '#hints']) {
      await expect(page.locator(id), id).toBeHidden();
    }
    const box = await alert.boundingBox();
    const size = page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    if (name === 'blocked core.bin') await page.screenshot({ path: join(shots, `${info.project.name}-fatal.png`) });
    // The app logs the cause on purpose; a page error would still be a bug.
    expect(net.errors.filter((e) => e.startsWith('pageerror'))).toEqual([]);
    net.errors.length = 0;
  });
}

test('a healthy start shows no failure message', async ({ page }) => {
  await page.goto(query());
  await page.waitForFunction(() => window.__wayfinder);
  await expect(page.locator('#fatal')).toBeHidden();
});
