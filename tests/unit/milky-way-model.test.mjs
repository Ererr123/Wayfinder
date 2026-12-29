import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MILKY_WAY, MILKY_WAY_SCALE, milkyWayDensity } from '../../src/js/data/milky-way-model.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// EQJ -> GAL matrix from design section 6.1 (row-major, acting on EQJ column vectors).
const EQJ_TO_GAL = [
  -0.0548755604, -0.8734370902, -0.4838350155,
   0.4941094279, -0.4448296300,  0.7469822445,
  -0.8676661490, -0.1980763734,  0.4559837762,
];

function raDecToGal(raHours, decDeg) {
  const ra = raHours * 15 * DEG2RAD;
  const dec = decDeg * DEG2RAD;
  const cd = Math.cos(dec);
  const x = cd * Math.cos(ra);
  const y = cd * Math.sin(ra);
  const z = Math.sin(dec);

  const gx = EQJ_TO_GAL[0] * x + EQJ_TO_GAL[1] * y + EQJ_TO_GAL[2] * z;
  const gy = EQJ_TO_GAL[3] * x + EQJ_TO_GAL[4] * y + EQJ_TO_GAL[5] * z;
  const gz = EQJ_TO_GAL[6] * x + EQJ_TO_GAL[7] * y + EQJ_TO_GAL[8] * z;

  const l = ((Math.atan2(gy, gx) * RAD2DEG) % 360 + 360) % 360;
  const b = Math.asin(Math.max(-1, Math.min(1, gz))) * RAD2DEG;
  return [l, b];
}

function angularSeparationDeg(l1, b1, l2, b2) {
  const p1 = b1 * DEG2RAD;
  const p2 = b2 * DEG2RAD;
  const dl = (l1 - l2) * DEG2RAD;
  const cosAng = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
  return Math.acos(Math.max(-1, Math.min(1, cosAng))) * RAD2DEG;
}

function findByPrefix(list, prefix) {
  const hit = list.find((item) => item.name.includes(prefix));
  assert.ok(hit, `Missing table entry matching "${prefix}"`);
  return hit;
}

test('MILKY_WAY_SCALE is exported and not baked into milkyWayDensity', () => {
  assert.equal(MILKY_WAY_SCALE, 1.75);
  assert.ok(milkyWayDensity(1.5, -4) > 1.5, 'unnormalised Sagittarius peak should be ~1.73');
});

test('hand-calculated values match section 6.2 ordering and rift profile', () => {
  const sgr = milkyWayDensity(1.5, -4);
  const cyg = milkyWayDensity(71, 3);
  const anticentre = milkyWayDensity(180, 0);
  const riftCore = milkyWayDensity(30, 2.9);
  const riftAbove = milkyWayDensity(30, 9);
  const riftBelow = milkyWayDensity(30, -2.5);

  const near = (actual, expected, tol, label) =>
    assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ~${expected}, got ${actual.toFixed(4)}`);

  near(sgr, 1.73, 0.05, 'Sagittarius cloud (1.5, -4)');
  near(cyg, 0.55, 0.05, 'Cygnus cloud (71, 3)');
  near(anticentre, 0.13, 0.03, 'Anticentre (180, 0)');
  // The design first said 0.07, which left out the Aquila Rift and Serpens clouds in its own table.
  near(riftCore, 0.026, 0.005, 'Great Rift core (30, 2.9)');
  near(riftAbove, 0.17, 0.04, 'Above Great Rift (30, 9)');
  near(riftBelow, 0.44, 0.05, 'Below Great Rift (30, -2.5)');

  assert.ok(sgr > cyg && cyg > anticentre);
  assert.ok(riftCore < riftAbove && riftCore < riftBelow);
});

test('J2000 anchors agree with table coordinates within 1.5 deg', () => {
  const anchors = [
    { label: 'M24', ra: 18.28, dec: -18.5, entry: findByPrefix(MILKY_WAY.clouds, 'M24') },
    { label: 'M11', ra: 18.85, dec: -6.3, entry: findByPrefix(MILKY_WAY.clouds, 'M11') },
    { label: 'Eta Carinae', ra: 10.75, dec: -59.7, entry: findByPrefix(MILKY_WAY.clouds, 'Eta Carinae') },
    { label: 'NGC 7000', ra: 20.99, dec: 44.5, entry: findByPrefix(MILKY_WAY.clouds, 'North America Nebula') },
    { label: 'Coalsack', ra: 12.83, dec: -62.5, entry: findByPrefix(MILKY_WAY.dust.clouds, 'Coalsack') },
    { label: 'LMC', ra: 5.39, dec: -69.8, entry: findByPrefix(MILKY_WAY.magellanic, 'LMC body') },
    { label: 'SMC', ra: 0.88, dec: -72.8, entry: findByPrefix(MILKY_WAY.magellanic, 'SMC') },
  ];

  for (const { label, ra, dec, entry } of anchors) {
    const [gl, gb] = raDecToGal(ra, dec);
    const sep = angularSeparationDeg(gl, gb, entry.l, entry.b);
    assert.ok(
      sep <= 1.5,
      `${label}: expected within 1.5 deg, got ${sep.toFixed(3)} deg (computed ${gl.toFixed(2)}, ${gb.toFixed(2)} vs table ${entry.l}, ${entry.b})`,
    );
  }
});

test('poles are much fainter than the Sagittarius peak and longitude wraps seamlessly', () => {
  const sgr = milkyWayDensity(1.5, -4);
  const ngp = milkyWayDensity(0, 90);
  const sgp = milkyWayDensity(0, -90);
  assert.ok(ngp < 0.05 * sgr && sgp < 0.05 * sgr);
  assert.ok(Math.abs(milkyWayDensity(0, 2) - milkyWayDensity(360, 2)) < 1e-12);
  assert.ok(Math.abs(milkyWayDensity(-5, -3) - milkyWayDensity(355, -3)) < 1e-12);
});
