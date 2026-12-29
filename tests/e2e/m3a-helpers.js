import { expect } from './helpers.js';
import { openTime, field } from './ui.js';

export const sample = (page, x, y, r = 20) => page.evaluate(([x, y, r]) => window.__wayfinder.sample(x, y, r), [x, y, r]);

export async function skyAt(page, az, alt, r = 20) {
  const p = await page.evaluate(([az, alt]) => window.__wayfinder.project(az, alt), [az, alt]);
  expect(p.onScreen, `az ${az} alt ${alt} is off screen`).toBe(true);
  return sample(page, p.x, p.y, r);
}

// Changes the time the way a user does, without reloading. All instants share one LMT date.
export async function setTime(page, iso) {
  const lmt = new Date(Date.parse(iso) - 7 * 3600000).toISOString();
  await openTime(page);
  await field(page, 'hour').fill(lmt.slice(11, 13));
  await field(page, 'min').fill(lmt.slice(14, 16));
  await field(page, 'min').press('Enter');
  await expect.poll(() => page.evaluate(() => window.__wayfinder.state().utcMs)).toBe(Date.parse(iso));
  // sample() draws but does not advance the sky model; the next frames do.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

// Pixels that differ by more than `by` levels between two screenshots of the same page size.
export async function changed(page, a, b, by = 3) {
  return page.evaluate(async ([a, b, by]) => {
    const load = async (data) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    const [p, q] = [await load(a), await load(b)];
    let n = 0;
    for (let i = 0; i < p.length; i += 4) {
      if (Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2])) > by) n++;
    }
    return n;
  }, [a.toString('base64'), b.toString('base64'), by]);
}
