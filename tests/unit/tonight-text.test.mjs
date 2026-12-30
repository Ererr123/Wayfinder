import test from 'node:test';
import assert from 'node:assert/strict';
import { findNight, nightOf } from '../../src/js/astro/night.js';
import { lmtFields, lmtToUtcMs } from '../../src/js/astro/time.js';
import {
  compass, deepSkyEmpty, eclipseText, moonText, nightHeading, nightSentence, objectRow,
  PLANETS_EMPTY, showerText, SOLAR_WARNING, twilightRows,
} from '../../src/js/ui/tonight.js';

// UTC stands in for the reader's time mode.
const date = (ms) => lmtFields(ms, 0);
const time = (ms) => {
  const f = date(ms);
  return `${String(f.hour).padStart(2, '0')}:${String(f.min).padStart(2, '0')}`;
};
const at = (h, m = 0, day = 29) => Date.UTC(2026, 11, day, h, m);
const nightAt = (y, m, d, lat) => findNight(nightOf(lmtToUtcMs(y, m, d, 18, 0, 0), lat, 0), lat, 0);

test('heading gives both dates, across a month end too', () => {
  assert.equal(nightHeading({ day: 29, month: 12 }, { day: 30, month: 12 }), 'Tonight, 29 to 30 December');
  assert.equal(nightHeading({ day: 31, month: 12 }, { day: 1, month: 1 }), 'Tonight, 31 December to 1 January');
});

test('polar summer: one sentence and no twilight', () => {
  const night = nightAt(2027, 6, 21, 70);
  assert.equal(nightSentence(night), 'Does not get dark. The Sun stays up all night.');
  assert.deepEqual(twilightRows(night, time), []);
});

test('polar winter: the Sun does not rise, and only what happens is listed', () => {
  const night = nightAt(2027, 12, 21, 70);
  assert.equal(nightSentence(night), 'Sun does not rise.');
  const rows = twilightRows(night, time);
  assert.deepEqual(rows.map((r) => r.label), ['Civil twilight', 'Nautical twilight', 'Astronomical twilight']);
  for (const row of rows) assert.match(`${row.evening} ${row.morning}`, /^\d\d:\d\d \d\d:\d\d$/);
});

test('a night that never gets fully dark says how low the Sun goes', () => {
  const night = nightAt(2027, 6, 21, 57);
  assert.match(nightSentence(night), /^Does not get fully dark\. At its lowest the Sun is (9|10)° below/);
  assert.deepEqual(twilightRows(night, time).map((r) => r.label), ['Sunset and sunrise', 'Civil twilight']);
  assert.equal(nightSentence(nightAt(2027, 3, 21, 40)), null);
});

test('the Moon in each of its cases', () => {
  const moon = { phase: 'Waxing gibbous', litFraction: 0.784, riseMs: null, setMs: null, upAtFrom: false, upAtTo: false };
  const say = (patch) => moonText({ ...moon, ...patch }, time);
  assert.equal(say({ setMs: at(2, 10), upAtFrom: true }), 'Waxing gibbous, 78% lit. Up until 02:10.');
  assert.equal(say({ riseMs: at(22, 40), upAtTo: true }), 'Waxing gibbous, 78% lit. Rises 22:40.');
  assert.match(say({ riseMs: at(20), setMs: at(23) }), /Rises 20:00, sets 23:00\.$/);
  assert.match(say({ setMs: at(18), riseMs: at(6, 0, 30) }), /Up until 18:00, rises again 06:00\.$/);
  assert.match(say({ upAtFrom: true, upAtTo: true }), /Up all night\.$/);
  assert.match(say({}), /Below the horizon all night\.$/);
});

test('object rows: eight directions, rounded height, binoculars', () => {
  assert.deepEqual([0, 44, 46, 180, 337, 338, 359].map(compass),
    ['north', 'northeast', 'northeast', 'south', 'northwest', 'north', 'north']);
  const row = objectRow({ name: 'Uranus', bestMs: at(22, 40), altDeg: 60.6, azDeg: 182, aid: 'binoculars' }, time);
  assert.equal(row.spoken, 'Uranus, 22:40, 61° high, south, binoculars');
  assert.equal(objectRow({ name: 'Mars', bestMs: at(1), altDeg: 20, azDeg: 90, aid: 'eye' }, time).aid, null);
});

test('no planets, and moonlight hiding the deep sky', () => {
  assert.equal(PLANETS_EMPTY, 'No planets are above 10° tonight.');
  assert.equal(deepSkyEmpty('moon'), 'The Moon is too bright tonight.');
  assert.equal(deepSkyEmpty('twilight'), 'The sky does not get dark enough for these tonight.');
  assert.equal(deepSkyEmpty('nothing'), 'Nothing in the list is bright enough above 20° under this sky.');
});

test('a shower row is a sentence', () => {
  const row = { altDeg: 54.2, bestMs: at(4, 50, 30), peakMs: at(2, 0, 14), perHour: 39.6, moonLit: 0.78, moonUp: true };
  assert.equal(showerText(row, time, date),
    'Radiant 54° high at 04:50. Peak 14 December. About 40 per hour at best, estimate. Moon 78% lit and up.');
  assert.match(showerText({ ...row, perHour: 0.4, moonUp: false }, time, date),
    /Less than 1 per hour at best, estimate\. Moon below the horizon\.$/);
});

test('an eclipse below the horizon cannot be chosen, or is seen at another moment', () => {
  const lunar = {
    kind: 'total', peakMs: at(16, 52), beginMs: at(15), endMs: at(18, 30), magnitude: 1.25,
    bestMs: null, bestAt: null, bestMagnitude: null, visible: false,
  };
  const hidden = eclipseText('lunar', lunar, time, date);
  assert.equal(hidden.title, 'Total lunar eclipse, 29 December 2026');
  assert.deepEqual(hidden.lines, ['Not visible from here.']);
  assert.equal(hidden.bestMs, null);

  const late = eclipseText('lunar', {
    ...lunar, visible: true, bestMs: at(17, 44), bestAt: 'rise', bestMagnitude: 0.62,
  }, time, date);
  assert.equal(late.lines[1], 'The Moon is below the horizon at the peak; most is seen at moonrise, 17:44. '
    + 'Umbral magnitude 0.62 then, 1.25 at the peak.');
  assert.equal(late.warning, null);

  const solar = eclipseText('solar', {
    kind: 'partial', peakMs: at(7), beginMs: at(6), endMs: at(8), bestMs: at(8), obscuration: 0.55,
    bestAt: 'end', bestObscuration: 0.424, visible: true,
  }, time, date);
  assert.equal(solar.title, 'Partial solar eclipse, 29 December 2026');
  assert.match(solar.lines[0], /^From here: 42% of the Sun covered\. From 06:00 to 08:00/);
  assert.equal(solar.lines[1], 'The Sun is below the horizon at the peak; most is seen at 08:00. At the peak 55% is covered.');
  assert.equal(solar.warning, SOLAR_WARNING);
  assert.equal(solar.bestMs, at(8));
});
