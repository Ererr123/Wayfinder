// The Moon's age and the name of its phase, from the library's phase events.
import * as Astronomy from 'astronomy-engine';

const J2000_MS = 946728000000;
const DAY_MS = 86400000;
const NAMED_WITHIN_DAYS = 0.5;

const PRINCIPAL = ['New Moon', 'First quarter', 'Full Moon', 'Last quarter'];
const BETWEEN = ['Waxing crescent', 'Waxing gibbous', 'Waning gibbous', 'Waning crescent'];

export function moonPhase(utcMs) {
  const time = Astronomy.MakeTime((utcMs - J2000_MS) / DAY_MS);
  // Ecliptic longitude of the Moon minus the Sun's, 0 at new Moon.
  const elongationDeg = Astronomy.MoonPhase(time);
  const lastNew = Astronomy.SearchMoonPhase(0, time, -35);
  const quarter = Math.round(elongationDeg / 90) % 4;
  const event = Astronomy.SearchMoonPhase(quarter * 90, time.AddDays(-2), 5);
  const principal = event !== null && Math.abs(event.ut - time.ut) <= NAMED_WITHIN_DAYS;
  return {
    name: principal ? PRINCIPAL[quarter] : BETWEEN[Math.floor(elongationDeg / 90) % 4],
    ageDays: time.ut - lastNew.ut,
    elongationDeg,
  };
}
