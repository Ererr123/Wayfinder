import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Astronomy from 'astronomy-engine';
import { eclipseSteps } from '../../src/js/astro/eclipse-search.js';

const nasa = JSON.parse(readFileSync(new URL('../fixtures/eclipses.json', import.meta.url), 'utf8'));
const MINUTE_MS = 60000;

function find(utcMs, latDeg, lonDeg) {
  let found = null;
  for (const step of eclipseSteps(utcMs, latDeg, lonDeg)) if (step) found = step.value;
  return found;
}
const off = (got, want) => Math.abs(got - Date.parse(want)) / MINUTE_MS;

test('solar eclipses match NASA', () => {
  for (const c of nasa.solar) {
    const { solar } = find(Date.parse(c.from), c.latDeg, c.lonDeg);
    assert.equal(solar.kind, c.kind, c.what);
    assert.ok(off(solar.peakMs, c.peak) <= 2, `${c.what}: ${off(solar.peakMs, c.peak)} min`);
    assert.ok(solar.beginMs < solar.peakMs && solar.peakMs < solar.endMs);
    if (c.kind === 'total') assert.equal(solar.obscuration, 1);
    else assert.ok(solar.obscuration > 0 && solar.obscuration < 1, c.what);
    // Less of the disc's area is covered than of its diameter.
    if (c.magnitude) assert.ok(solar.obscuration < c.magnitude);
  }
});

test('lunar eclipses match NASA, and one below the horizon says so', () => {
  for (const c of nasa.lunar) {
    const { lunar } = find(Date.parse(c.from), c.latDeg, c.lonDeg);
    assert.equal(lunar.kind, c.kind, c.what);
    assert.ok(off(lunar.peakMs, c.peak) <= 2, `${c.what}: ${off(lunar.peakMs, c.peak)} min`);
    const duration = (lunar.endMs - lunar.beginMs) / MINUTE_MS;
    assert.ok(Math.abs(duration - c.durationMin) <= 6, `${c.what}: ${duration} min`);
    assert.equal(lunar.visible, c.visible, c.what);
    assert.equal(lunar.bestMs === null, !c.visible);
  }
});

test('an eclipse in progress is found, a finished one is passed over', () => {
  const during = find(Date.parse('2027-08-02T11:00:00Z'), 25.638, 32.980).solar;
  assert.ok(off(during.peakMs, '2027-08-02T10:06:00Z') <= 2);
  const after = find(during.endMs + MINUTE_MS, 25.638, 32.980).solar;
  assert.ok(after.peakMs > during.endMs);
});

test('the stepped search finds what the library finds', () => {
  for (const [latDeg, lonDeg] of [[40, 0], [-35, 150], [70, 20], [89, 0]]) {
    const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
    let utcMs = Date.UTC(2027, 0, 1);
    for (let i = 0; i < 12; i++) {
      const { solar, lunar } = find(utcMs, latDeg, lonDeg);
      let direct = Astronomy.SearchLocalSolarEclipse(new Date(utcMs - 86400000), observer);
      while (direct.partial_end.time.date.getTime() < utcMs) direct = Astronomy.NextLocalSolarEclipse(direct.peak.time, observer);
      assert.ok(Math.abs(solar.peakMs - direct.peak.time.date.getTime()) < 2000, `${latDeg} solar ${i}`);
      let moon = Astronomy.SearchLunarEclipse(new Date(utcMs - 86400000));
      while (moon.peak.date.getTime() + moon.sd_penum * MINUTE_MS < utcMs) moon = Astronomy.NextLunarEclipse(moon.peak);
      assert.ok(Math.abs(lunar.peakMs - moon.peak.date.getTime()) < 2000, `${latDeg} lunar ${i}`);
      utcMs = solar.endMs + MINUTE_MS;
    }
  }
});

test('nothing is listed after the year 3000', () => {
  assert.deepEqual(find(Date.UTC(3001, 0, 1), 40, 0), { lunar: null, solar: null });
});
