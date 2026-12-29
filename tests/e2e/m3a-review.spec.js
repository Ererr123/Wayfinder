// Regressions found in review of M3a.
import { test, expect, open, DEG } from './helpers.js';
import { sample } from './m3a-helpers.js';
import { sun, sunAt } from './sky.js';
import { rows } from './data.js';

const SUN_RADIUS = 0.266; // deg

for (const fov of [70, 20]) {
  test(`the Sun's disc is never darker than the sky beside it (fov ${fov})`, async ({ page }) => {
    const bad = [];
    for (const alt of [0.4, 1, 2, 3, 5, 10, 26]) {
      const iso = sunAt(alt);
      const at = sun(iso);
      await open(page, { t: iso, az: at.az, alt: at.alt, fov, stars: 0, lines: 0, landscape: 0 });
      const { width, height } = page.viewportSize();
      const radius = (height / 2 / Math.tan((fov / 2) * DEG)) * Math.tan(SUN_RADIUS * DEG);
      const disc = (await sample(page, width / 2, height / 2, Math.max(1, radius * 0.4))).lum;
      const around = Math.max(radius * 1.5, radius + 2.5);
      let beside = 0;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        beside = Math.max(beside, (await sample(page, width / 2 + around * Math.cos(a), height / 2 + around * Math.sin(a), 1)).lum);
      }
      if (disc < beside - 1 / 255) bad.push({ alt, disc: Math.round(disc * 255), beside: Math.round(beside * 255) });
    }
    console.log('Sun fov', fov, 'darker than surroundings', JSON.stringify(bad));
    expect(bad).toEqual([]);
  });
}

const names = rows('core').filter((s) => s.name).map((s) => s.name);

// Every named star that stands clearly above its surroundings must answer to the pointer.
function deadStars(page) {
  return page.evaluate((names) => {
    const w = window.__wayfinder;
    const seen = [], dead = [];
    for (const name of names) {
      const p = w.star(name);
      if (!p?.onScreen) continue;
      const peak = w.sample(p.x, p.y, 2).peak;
      const around = [[18, 0], [-18, 0], [0, 18], [0, -18]].map(([x, y]) => w.sample(p.x + x, p.y + y, 3).lum).sort((a, b) => a - b);
      const contrast = peak - (around[1] + around[2]) / 2;
      if (contrast < 0.1) continue;
      seen.push(name);
      if (w.pickAt(p.x, p.y) === null) dead.push(`${name} +${Math.round(contrast * 255)}`);
    }
    return { seen, dead };
  }, names);
}

// Landscape off: the edge of a tree beside an undrawn star would count as contrast.
for (const [label, extra] of [['magnitudeLimit=2', { magnitudeLimit: 2 }], ['bortle 9', { bortle: 9 }]]) {
  test(`every visibly drawn named star can be picked (${label})`, async ({ page }) => {
    const seen = new Set(), dead = new Set();
    for (const az of [0, 90, 165, 270]) {
      await open(page, { az, alt: 40, fov: 90, lines: 0, landscape: 0, ...extra });
      const r = await deadStars(page);
      r.seen.forEach((n) => seen.add(n));
      r.dead.forEach((n) => dead.add(n));
    }
    expect(seen.size).toBeGreaterThan(4);
    console.log(label, 'checked', seen.size, 'dead', [...dead].join(', ') || 'none');
    expect([...dead]).toEqual([]);
  });
}
