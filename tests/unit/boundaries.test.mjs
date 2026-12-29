import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as Astronomy from 'astronomy-engine';
import { b1875ToJ2000 } from '../../src/js/astro/b1875.js';
import { boundarySegments, constellationAt } from '../../src/js/data/boundary-geometry.js';
import { loadStarCatalog } from '../../src/js/data/star-catalog.js';

const RAD = Math.PI / 180;
const read = (path) => readFile(new URL(`../../public/${path}`, import.meta.url));
const { edges } = JSON.parse(await read('data/constellations/boundaries.json'));
const toJ2000 = b1875ToJ2000();

const unit = (raHours, decDeg) => {
  const a = raHours * 15 * RAD, d = decDeg * RAD;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
};
const apart = (a, b) => Math.atan2(
  Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]),
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
) / RAD;
// J2000 to B1875 by the transpose.
const to1875 = (v) => {
  const x = [0, 1, 2].map((j) => toJ2000[j] * v[0] + toJ2000[3 + j] * v[1] + toJ2000[6 + j] * v[2]);
  return [(Math.atan2(x[1], x[0]) / (15 * RAD) + 24) % 24, Math.asin(Math.max(-1, Math.min(1, x[2]))) / RAD];
};
const eastward = (a, b) => (((b - a) % 24) + 24) % 24;

function degreesToNearestEdge(ra, dec) {
  let best = 180;
  for (const [ra1, dec1, ra2, dec2] of edges) {
    if (dec1 === dec2 && eastward(ra1, ra) <= eastward(ra1, ra2)) best = Math.min(best, Math.abs(dec - dec1));
    else if (ra1 === ra2 && dec >= Math.min(dec1, dec2) && dec <= Math.max(dec1, dec2)) {
      best = Math.min(best, Math.abs(((ra - ra1 + 36) % 24) - 12) * 15 * Math.cos(dec * RAD));
    } else best = Math.min(best, apart(unit(ra, dec), unit(ra1, dec1)), apart(unit(ra, dec), unit(ra2, dec2)));
  }
  return best;
}

test('the poles and a known point', () => {
  assert.equal(constellationAt(edges, 0, 89.9), 'UMi');
  assert.equal(constellationAt(edges, 12, -89.9), 'Oct');
  assert.equal(constellationAt(edges, 5.5, 0), 'Ori');
});

test('random catalog stars agree with astronomy-engine', async () => {
  const fetchFn = async (url) => {
    const file = await read(url.slice(2));
    return { ok: true, json: async () => JSON.parse(file), arrayBuffer: async () => new Uint8Array(file).buffer };
  };
  const catalog = await loadStarCatalog({ baseUrl: './', fetchFn });
  await catalog.loadDeep();
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let checked = 0;
  const wrong = [];
  while (checked < 5000) {
    const star = catalog.getStar(Math.floor(random() * catalog.total));
    const [ra, dec] = to1875(unit(star.raHours, star.decDeg));
    // The library's table is rounded, so a star on the line may go either way.
    if (degreesToNearestEdge(ra, dec) < 0.05) continue;
    checked++;
    const ours = constellationAt(edges, ra, dec);
    const theirs = Astronomy.Constellation(star.raHours, star.decDeg).symbol;
    if (ours !== theirs) wrong.push(`${star.index}: ${ours} / ${theirs}`);
  }
  assert.deepEqual(wrong, []);
});

test('chords stay within 0.01 deg of their parallel', () => {
  for (const edge of edges.filter((e) => e[1] === e[3])) {
    const [ra1, dec, ra2] = edge;
    const s = boundarySegments([edge], [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    for (let i = 0; i < s.length; i += 6) {
      const mid = [0, 1, 2].map((k) => (s[i + k] + s[i + 3 + k]) / 2);
      const midDec = Math.atan2(mid[2], Math.hypot(mid[0], mid[1])) / RAD;
      // Float32 vertices cost a few 1e-6 deg.
      assert.ok(Math.abs(midDec - dec) < 0.0101, `${ra1}-${ra2} at ${dec}: ${midDec}`);
    }
  }
});
