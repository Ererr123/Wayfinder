// A totally eclipsed Moon must not wash out the sky: tonight, deep-sky objects and showers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Astronomy from 'astronomy-engine';
import { eclipseFactorAt } from '../../src/js/astro/eclipse.js';
import { findNight, nightOf } from '../../src/js/astro/night.js';
import { createSkyModel } from '../../src/js/astro/sky-model.js';
import { sampleSteps } from '../../src/js/astro/tonight.js';
import { createDeepSkySource } from '../../src/js/objects/deep-sky-source.js';
import { createShowerSource } from '../../src/js/objects/shower-source.js';

// The total eclipse of 2028-12-31, greatest near 16:52 UT, high in the night sky at 90 east
// while the Quadrantids are active. By 20:30 the Moon is out of the shadow.
const SITE = { latDeg: 40, lonDeg: 90 };
const TOTAL = Date.parse('2028-12-31T16:50:00Z');
const AFTER = Date.parse('2028-12-31T20:30:00Z');
const BORTLE = 2;

function envAt(utcMs, extra) {
  const sky = createSkyModel();
  sky.update(utcMs, SITE.latDeg, SITE.lonDeg);
  return { utcMs, ...SITE, sky: sky.state, bortle: BORTLE, ...extra };
}

test('the eclipse factor of an instant', () => {
  assert.ok(eclipseFactorAt(Astronomy.MakeTime(new Date(TOTAL))) < 0.001);
  assert.equal(eclipseFactorAt(Astronomy.MakeTime(new Date(AFTER))), 1);
});

test('tonight samples are dark during totality', () => {
  const night = findNight(nightOf(TOTAL, SITE.latDeg, SITE.lonDeg), SITE.latDeg, SITE.lonDeg);
  const steps = sampleSteps(night, SITE.latDeg, SITE.lonDeg, BORTLE);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const at = (ms) => step.value.find((s) => Math.abs(s.utcMs - ms) <= 300000);
  assert.ok(at(TOTAL).moonAltDeg > 30);
  assert.ok(at(TOTAL).moonLoss < 0.05, String(at(TOTAL).moonLoss));
  assert.ok(at(AFTER).moonLoss > 1, String(at(AFTER).moonLoss));
});

test('the shower limit recovers during totality', () => {
  const source = createShowerSource();
  const limit = (ms) => source.rates(envAt(ms))[0].limit;
  assert.ok(limit(TOTAL) - limit(AFTER) > 1, `${limit(TOTAL)} ${limit(AFTER)}`);
});

test('deep-sky visibility takes the factor, given or worked out', async () => {
  const file = JSON.parse(readFileSync(new URL('../../public/data/deep-sky/objects.json', import.meta.url), 'utf8'));
  const source = createDeepSkySource(() => file);
  await source.ready();
  const ids = source.all().map((e) => e.id);
  const verdicts = (moon) => {
    const env = envAt(TOTAL, { moon });
    return ids.map((id) => source.rows(id, env).find((r) => r.label === 'Visibility')?.value);
  };
  const full = { altDeg: 60, phaseAngleDeg: 1 };
  const moonless = verdicts(null);
  assert.deepEqual(verdicts({ ...full, eclipseFactor: 1e-4 }), moonless);
  assert.deepEqual(verdicts(full), moonless);
  assert.notDeepEqual(verdicts({ ...full, eclipseFactor: 1 }), moonless);
});
