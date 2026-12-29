// The ecliptic as drawn: its pole of date, and where the Sun is at the start of each month. Pure.
import * as Astronomy from 'astronomy-engine';
import { lmtToUtcMs } from './time.js';

const J2000_MS = 946728000000;
const DAY_MS = 86400000;

const makeTime = (utcMs) => Astronomy.MakeTime((utcMs - J2000_MS) / DAY_MS);

// North pole of the ecliptic of date as a unit vector in EQD.
export function eclipticPole(utcMs, out) {
  const time = makeTime(utcMs);
  const image = Astronomy.RotateVector(Astronomy.Rotation_ECT_EQD(time), new Astronomy.Vector(0, 0, 1, time));
  out[0] = image.x;
  out[1] = image.y;
  out[2] = image.z;
  return out;
}

// The Sun's apparent longitude in degrees at 0h LMT on the first of each month of an LMT year.
export function monthLongitudes(year, lonDeg, out) {
  for (let month = 1; month <= 12; month++) {
    out[month - 1] = Astronomy.SunPosition(makeTime(lmtToUtcMs(year, month, 1, 0, 0, lonDeg))).elon;
  }
  return out;
}
