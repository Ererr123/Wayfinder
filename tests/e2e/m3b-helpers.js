// Where things are, from astronomy-engine alone: the app's galactic transform is under test.
import * as Astronomy from 'astronomy-engine';
import { expect, DEG, horizontal } from './helpers.js';

export const SOUTH = { lat: -30, lon: -70 };
export const TROPIC = { lat: 10, lon: -70 };
const START = Date.parse('2026-06-15T04:40:00Z');

export function galactic(l, b) {
  const v = new Astronomy.Vector(Math.cos(b * DEG) * Math.cos(l * DEG), Math.cos(b * DEG) * Math.sin(l * DEG),
    Math.sin(b * DEG), Astronomy.MakeTime(new Date(START)));
  const q = Astronomy.EquatorFromVector(Astronomy.RotateVector(Astronomy.Rotation_GAL_EQJ(), v));
  return [q.ra, q.dec];
}

export function sunAltitude(iso, site) {
  const obs = new Astronomy.Observer(site.lat, site.lon, 0);
  const eq = Astronomy.Equator(Astronomy.Body.Sun, new Date(iso), obs, true, true);
  return Astronomy.Horizon(new Date(iso), obs, eq.ra, eq.dec).altitude;
}

const stamp = (ms) => new Date(ms).toISOString().replace('.000', '');

// The dark instant nearest START at which (l, b) stands at `alt`, so targets compare like for like.
export function when(l, b, alt, site) {
  const radec = galactic(l, b);
  for (let m = 0; m < 1440 * 250; m += 3) {
    for (const sign of [1, -1]) {
      const iso = stamp(START + sign * m * 60000);
      const o = horizontal(radec, iso, site);
      if (Math.abs(o.alt - alt) < 0.6 && sunAltitude(iso, site) < -18) return { iso, ...o };
    }
  }
  throw new Error(`(${l}, ${b}) is never at alt ${alt}`);
}

// First instant on the evening of 2026-06-14 (local) with the Sun down to `alt`.
export function eveningAt(alt, site = SOUTH) {
  let t = Date.parse('2026-06-14T18:00:00Z');
  while (sunAltitude(stamp(t), site) > alt) t += 60000;
  return stamp(t);
}

export const view = (site, t, az, alt, extra = {}) => ({
  lat: site.lat, lon: site.lon, t, az, alt, fov: 40, stars: 0, lines: 0, bortle: 1, ...extra,
});

// Screen positions of galactic points in the open view.
export function locate(page, points) {
  return page.evaluate((list) => list.map(([ra, dec]) => window.__wayfinder.radec(ra, dec)), points.map(([l, b]) => galactic(l, b)));
}

// Displayed luminance at galactic points; every one must be on screen.
export async function lumAt(page, points, r = 20) {
  const at = await locate(page, points);
  at.forEach((p, i) => expect(p.onScreen, `${points[i]} is off screen`).toBe(true));
  return page.evaluate(([at, r]) => at.map((p) => window.__wayfinder.sample(p.x, p.y, r).lum), [at, r]);
}

export const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
