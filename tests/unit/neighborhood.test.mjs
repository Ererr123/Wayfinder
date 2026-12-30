import test from 'node:test';
import assert from 'node:assert/strict';
import { getClusterMembers, getStarNeighborhood, getStarNeighborhoodAtCoords, getRealBackdropStars } from '../../src/js/data/neighborhood.js';
import { FAMOUS_BINARIES } from '../../src/js/data/systems.js';

function makeMockCatalog() {
  // Synthetic catalog shaped identically to star-catalog.js containing Pleiades + Rigel + Sun neighbors
  const rows = [
    { name: 'Rigel', hip: 24436, ra: 78.634, dec: -8.202, distPc: 264.6, mag: 0.18, spect: 'B8Ia', rgb: [0.7, 0.85, 1] },
    { name: 'Alnitak', hip: 26727, ra: 85.19, dec: -1.94, distPc: 225.0, mag: 1.74, spect: 'O9.5Ib', rgb: [0.65, 0.82, 1] },
    { name: 'Saiph', hip: 27366, ra: 86.939, dec: -9.67, distPc: 198.0, mag: 2.07, spect: 'B0.5Ia', rgb: [0.68, 0.84, 1] },
    { name: 'Alcyone', hip: 17702, ra: 56.871, dec: 24.105, distPc: 123.6, mag: 2.85, spect: 'B7IIIe', rgb: [0.74, 0.86, 1] },
    { name: 'Atlas', hip: 17847, ra: 57.291, dec: 24.053, distPc: 117.2, mag: 3.62, spect: 'B8III', rgb: [0.75, 0.87, 1] },
    { name: 'Electra', hip: 17499, ra: 56.219, dec: 24.113, distPc: 124.1, mag: 3.72, spect: 'B6IIIe', rgb: [0.73, 0.86, 1] },
    { name: 'Maia', hip: 17573, ra: 56.457, dec: 24.368, distPc: 117.5, mag: 3.87, spect: 'B8III', rgb: [0.75, 0.87, 1] },
    { name: 'Merope', hip: 17608, ra: 56.582, dec: 23.948, distPc: 116.6, mag: 4.14, spect: 'B6IVe', rgb: [0.73, 0.86, 1] },
    { name: 'Sirius', hip: 32349, ra: 101.287, dec: -16.716, distPc: 2.64, mag: -1.44, spect: 'A1V', rgb: [0.9, 0.94, 1] },
    { name: 'Procyon', hip: 37279, ra: 114.825, dec: 5.225, distPc: 3.51, mag: 0.4, spect: 'F5IV', rgb: [1, 0.96, 0.88] },
  ];
  const n = rows.length;
  const pos = new Float32Array(n * 3);
  const mag = new Float32Array(n);
  const rgb = new Float32Array(n * 3);
  rows.forEach((r, i) => {
    const rr = (r.ra * Math.PI) / 180;
    const dd = (r.dec * Math.PI) / 180;
    pos[i * 3] = Math.cos(dd) * Math.cos(rr);
    pos[i * 3 + 1] = Math.cos(dd) * Math.sin(rr);
    pos[i * 3 + 2] = Math.sin(dd);
    mag[i] = r.mag;
    rgb[i * 3] = r.rgb[0];
    rgb[i * 3 + 1] = r.rgb[1];
    rgb[i * 3 + 2] = r.rgb[2];
  });
  return {
    total: n,
    tiers: [{ offset: 0, count: n, pos, mag, rgb }],
    getStar: (i) => rows[i] ?? null,
  };
}

test('getClusterMembers resolves real named Pleiades stars in 3D space', () => {
  const cat = makeMockCatalog();
  const cluster = getClusterMembers({ id: 'M45', name: 'Pleiades', ra: 3.791278, dec: 24.10528, maj: 110, distPc: 135.8 }, cat);
  assert.ok(cluster);
  assert.equal(cluster.isPleiades, true);
  assert.equal(cluster.namedCount, 5);
  assert.ok(cluster.members.some((m) => m.name === 'Alcyone'));
  assert.ok(cluster.members.some((m) => m.name === 'Merope'));
  assert.ok(cluster.members.every((m) => Number.isFinite(m.posPc[0])));
});

test('getStarNeighborhood finds real neighbors around Rigel and Sun', () => {
  const cat = makeMockCatalog();
  const rigelNbr = getStarNeighborhood(0, cat);
  assert.ok(rigelNbr);
  assert.equal(rigelNbr.center.name, 'Rigel');
  assert.ok(rigelNbr.neighbors.some((n) => n.name === 'Alnitak'));
  assert.ok(rigelNbr.neighbors.some((n) => n.name === 'Saiph'));

  const sunNbr = getStarNeighborhood('sun', cat);
  assert.ok(sunNbr);
  assert.ok(sunNbr.neighbors.some((n) => n.name === 'Sirius'));
  assert.ok(sunNbr.neighbors.some((n) => n.name === 'Procyon'));

  const backdrop = getRealBackdropStars(cat, 100);
  assert.equal(backdrop.count, 10);
});

test('Rigel multiple star system is registered in FAMOUS_BINARIES', () => {
  const rigel = FAMOUS_BINARIES.find((b) => b.id === 'rigel');
  assert.ok(rigel);
  assert.ok(rigel.companions.some((c) => c.name === 'Rigel B'));
  assert.ok(rigel.companions.some((c) => c.name === 'Rigel C'));
});

test('getStarNeighborhoodAtCoords resolves real neighbors around non-HYG exoplanet hosts', () => {
  const cat = makeMockCatalog();
  const trappistNbr = getStarNeighborhoodAtCoords({
    name: 'TRAPPIST-1',
    raDeg: 346.622,
    decDeg: -5.041,
    distPc: 12.47,
    teff: 2566,
  }, cat);
  assert.ok(trappistNbr);
  assert.equal(trappistNbr.center.name, 'TRAPPIST-1');
  assert.ok(trappistNbr.neighbors.length > 0);
  assert.ok(trappistNbr.neighbors.some((n) => n.name === 'Sirius'));
  assert.ok(trappistNbr.neighbors.some((n) => n.name === 'Procyon'));

  assert.equal(getStarNeighborhoodAtCoords({ name: 'NoDist', raDeg: 10, decDeg: 20, distPc: null }, cat), null);
});
