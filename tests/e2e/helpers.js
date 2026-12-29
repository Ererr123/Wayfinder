import { test as base, expect } from '@playwright/test';
import * as Astronomy from 'astronomy-engine';

export { expect };

export const NIGHT = '2026-12-16T07:00:00Z';
export const TWILIGHT = '2026-12-15T23:55:00Z';
export const DAY = '2026-12-15T19:00:00Z';
export const SITE = { lat: 40, lon: -105 };
export const DEG = Math.PI / 180;

// J2000 hours/degrees, typed here so the oracle does not read the app's catalog.
export const STARS = {
  Betelgeuse: [5.919529, 7.407063],
  Rigel: [5.242298, -8.201640],
  Bellatrix: [5.418851, 6.349702],
  Sirius: [6.752481, -16.716116],
  Capella: [5.278155, 45.997991],
  Aldebaran: [4.598677, 16.509301],
};

// Every test: record errors and requests, and never let a request leave the machine.
export const test = base.extend({
  net: [async ({ page }, use) => {
    const net = { errors: [], requests: [], ignored: new Set(), nominatim: null, ipapi: null };
    page.on('pageerror', (e) => net.errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      // Chromium reports each aborted or non-2xx request; ignore only those URLs.
      if (net.ignored.has(m.location().url)) return;
      net.errors.push(`console: ${m.text()} @ ${m.location().url}`);
    });
    page.on('request', (r) => net.requests.push(r.url()));
    await page.route((url) => url.protocol.startsWith('http') && url.hostname !== '127.0.0.1', async (route) => {
      const url = route.request().url();
      const { hostname } = new URL(url);
      const stub = hostname === 'nominatim.openstreetmap.org' ? net.nominatim
        : hostname === 'ipapi.co' ? net.ipapi : null;
      if (stub) return stub(route, net);
      net.ignored.add(url);
      return route.abort();
    });
    await use(net);
    expect(net.errors, 'page errors and console errors').toEqual([]);
  }, { auto: true }],
});

export function query(extra = {}) {
  return '/?' + new URLSearchParams({ ...SITE, t: NIGHT, test: '1', az: 180, alt: 25, fov: 70, ...extra });
}

export async function ready(page) {
  await page.waitForFunction(() => window.__wayfinder);
  await page.evaluate(() => window.__wayfinder.ready);
}

export async function open(page, extra) {
  await page.goto(query(extra));
  await ready(page);
}

export const state = (page) => page.evaluate(() => window.__wayfinder.state());
export const star = (page, name) => page.evaluate((n) => window.__wayfinder.star(n), name);

// ---- Independent oracle: astronomy-engine horizontal frame plus a pinhole camera ----
export function horizontal(name, iso = NIGHT, site = SITE) {
  const [ra, dec] = Array.isArray(name) ? name : STARS[name]; // or [raHours, decDeg]
  const time = Astronomy.MakeTime(new Date(iso));
  const obs = new Astronomy.Observer(site.lat, site.lon, 0);
  const v = new Astronomy.Vector(
    Math.cos(dec * DEG) * Math.cos(ra * 15 * DEG),
    Math.cos(dec * DEG) * Math.sin(ra * 15 * DEG),
    Math.sin(dec * DEG), time);
  // HOR axes are x north, y west, z zenith.
  const h = Astronomy.RotateVector(Astronomy.Rotation_EQJ_HOR(time, obs), v);
  return { az: (Math.atan2(-h.y, h.x) / DEG + 360) % 360, alt: Math.asin(h.z) / DEG };
}

export function pinhole(obj, view, size) {
  const a = obj.alt * DEG, a0 = view.alt * DEG, d = (obj.az - view.az) * DEG;
  const x = Math.cos(a) * Math.sin(d);
  const y = Math.sin(a) * Math.cos(a0) - Math.cos(a) * Math.cos(d) * Math.sin(a0);
  const z = Math.sin(a) * Math.sin(a0) + Math.cos(a) * Math.cos(d) * Math.cos(a0);
  const f = size.height / 2 / Math.tan((view.fov * DEG) / 2);
  return { x: size.width / 2 + (f * x) / z, y: size.height / 2 - (f * y) / z, z };
}

// ---- Pixels actually on screen ----
export async function hideOverlays(page) {
  await page.addStyleTag({ content: '#ui,#sky-labels{visibility:hidden!important}' });
}

// Decodes a screenshot inside the page and runs fn over its pixels (device px).
export async function onPixels(page, fn, arg) {
  const png = (await page.screenshot()).toString('base64');
  return page.evaluate(async ([data, source, a]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height);
    return (0, eval)(`(${source})`)(px, a);
  }, [png, fn.toString(), arg]);
}

// Peak luminance (0..255) within r CSS px of each point.
export function peaks(page, points, r = 2) {
  return onPixels(page, ({ data, width }, { points, r }) => {
    const ratio = width / window.innerWidth;
    return points.map(({ x, y }) => {
      let best = 0;
      for (let dy = -r * ratio; dy <= r * ratio; dy++) {
        for (let dx = -r * ratio; dx <= r * ratio; dx++) {
          const i = 4 * (Math.round(y * ratio + dy) * width + Math.round(x * ratio + dx));
          best = Math.max(best, 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
        }
      }
      return best;
    });
  }, { points, r });
}

// A device that cannot fix its position, which (unlike a refusal) is what leads to the IP locator.
export const noDeviceFix = () => {
  navigator.geolocation.getCurrentPosition = (ok, fail) => setTimeout(() => fail({ code: 2 }), 0);
};
