import test from 'node:test';
import assert from 'node:assert/strict';
import * as Astronomy from 'astronomy-engine';
import { moonPhase } from '../../src/js/astro/moon-phase.js';

const quarters = () => {
  const list = [Astronomy.SearchMoonQuarter(new Date(Date.UTC(2025, 0, 1)))];
  while (list.length < 8) list.push(Astronomy.NextMoonQuarter(list.at(-1)));
  return list;
};
const NAMES = ['New Moon', 'First quarter', 'Full Moon', 'Last quarter'];
const AFTER = ['Waxing crescent', 'Waxing gibbous', 'Waning gibbous', 'Waning crescent'];
const HOUR = 3600000;

test('principal names within 12 h of the event, intermediate ones outside', () => {
  for (const { quarter, time } of quarters()) {
    const t = time.date.getTime();
    for (const h of [-11, 0, 11]) assert.equal(moonPhase(t + h * HOUR).name, NAMES[quarter]);
    assert.equal(moonPhase(t + 13 * HOUR).name, AFTER[quarter]);
    assert.equal(moonPhase(t - 13 * HOUR).name, AFTER[(quarter + 3) % 4]);
  }
});

test('age counts from the last new Moon', () => {
  const newMoon = quarters().find((q) => q.quarter === 0).time.date.getTime();
  assert.ok(Math.abs(moonPhase(newMoon + 5 * 86400000).ageDays - 5) < 0.01);
  assert.ok(moonPhase(newMoon - HOUR).ageDays > 29);
});
