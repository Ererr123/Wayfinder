import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTwilightCurve, skyRadiance, sunTransmittance } from '../../src/js/astro/atmosphere.js';
import { SUN_DIAMETER_DEG, sunLight, sunSky } from '../../src/js/render/sun-light.js';
import { toDisplay } from '../../src/js/render/tone-map.js';

const curve = buildTwilightCurve();
const RADIUS = SUN_DIAMETER_DEG / 2;
const shown = (c) => {
  const d = toDisplay(c, [0, 0, 0]);
  return 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2];
};
const light = (alt) => {
  const disc = [0, 0, 0];
  const glare = [0, 0, 0];
  const halo = { hue: [0, 0, 0], glow: 0, dim: 0 };
  sunLight(sunTransmittance(alt, [0, 0, 0]), alt, disc, glare, halo);
  return { disc, glare, halo };
};
// Brightest of eight directions, `r` degrees from the Sun's centre.
function ring(alt, r, { disc, glare, halo }) {
  let best = 0;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const az = (r * Math.cos(a)) / Math.cos((alt * Math.PI) / 180);
    const sky = skyRadiance(alt + r * Math.sin(a), az, alt, curve, [0, 0, 0]);
    best = Math.max(best, shown(sunSky(sky, r - RADIUS, disc, glare, halo, [0, 0, 0])));
  }
  return best;
}

test('the disc is never darker than the sky just outside its limb', () => {
  for (let alt = 0.5; alt <= 60; alt += 0.25) {
    const sun = light(alt);
    for (const gap of [0.05, 0.15, 0.25]) { // degrees beyond the limb, narrow to wide zoom
      const beside = ring(alt, RADIUS + gap, sun);
      assert.ok(shown(sun.disc) >= beside - 1 / 255, `alt ${alt} gap ${gap}: ${shown(sun.disc)} < ${beside}`);
    }
  }
});

test('brightness steps down from the disc to 1.5 radii to 4 radii', () => {
  for (const alt of [1, 3, 8, 26]) {
    const sun = light(alt);
    const disc = shown(sun.disc), near = ring(alt, 1.5 * RADIUS, sun), far = ring(alt, 4 * RADIUS, sun);
    assert.ok(disc > near && near > far, `alt ${alt}: ${disc} ${near} ${far}`);
  }
});

test('a low Sun shows warm white, never greenish, and deep gold on the horizon', () => {
  for (const [alt, want] of [[0, [255, 214, 125]], [1, [255, 238, 190]], [3, [255, 246, 215]], [8, [255, 250, 232]]]) {
    const got = toDisplay(light(alt).disc, [0, 0, 0]).map((v) => Math.round(v * 255));
    got.forEach((v, c) => assert.ok(Math.abs(v - want[c]) <= 1, `alt ${alt}: ${got}`));
  }
  for (let alt = 0; alt <= 20; alt += 0.25) {
    const [r, g, b] = toDisplay(light(alt).disc, [0, 0, 0]);
    assert.ok(r >= g && g >= b, `alt ${alt}: ${r} ${g} ${b}`);
  }
});

test('noon is plain glare, and twilight below -1.5 deg has no glow or dimming', () => {
  const noon = light(30);
  assert.equal(noon.halo.glow, 0);
  assert.equal(noon.halo.dim, 0);
  assert.equal(Math.max(...noon.glare), 1);
  assert.equal(Math.max(...noon.disc), 40);
  assert.equal(light(-2).halo.glow, 0);
  assert.equal(light(-2).halo.dim, 0);
});
