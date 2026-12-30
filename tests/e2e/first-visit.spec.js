// The test mode builds everything before the first frame, so these open the page without it.
import { test, expect, query } from './helpers.js';

test('paused and zoomed in, a planet turns from a point into a disc by itself', async ({ page }) => {
  const url = query({ rate: 0, az: 160.457, alt: 64.43, fov: 0.05, t: '2027-02-20T06:00:00Z', lat: 40, lon: -105 });
  await page.goto(url.replace('test=1', 'test=0'));
  const { width, height } = page.viewportSize();
  // Away from the middle, where a point of light would not reach. No input: that would ask for a frame.
  const clip = { x: Math.round(width / 2) - 20, y: Math.round(height * 0.5) - 60, width: 40, height: 15 };
  const bright = async () => {
    const png = (await page.screenshot({ clip })).toString('base64');
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i];
      return sum / (data.length / 4);
    }, png);
  };
  await expect.poll(bright, { timeout: 30000 }).toBeGreaterThan(60);
});
