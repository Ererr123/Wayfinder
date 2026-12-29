// Next rise, transit and set of a moving body, solved by the library. Same result shape as
// riseTransitSet. Rise and set use the upper limb for the Sun and Moon, with standard refraction.
import * as Astronomy from 'astronomy-engine';

const J2000_MS = 946728000000;
const DAY_MS = 86400000;
const LIMIT_DAYS = 2;
const RISE_ALT_DEG = -34 / 60;

const toMs = (time) => (time ? Math.round(J2000_MS + time.ut * DAY_MS) : null);

// name is a library body name. A moon of Jupiter passes 'Jupiter'.
export function bodyEvents(name, { utcMs, latDeg, lonDeg }) {
  const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
  const start = Astronomy.MakeTime((utcMs - J2000_MS) / DAY_MS);
  const rise = Astronomy.SearchRiseSet(name, observer, +1, start, LIMIT_DAYS);
  const set = Astronomy.SearchRiseSet(name, observer, -1, start, LIMIT_DAYS);
  const transit = Astronomy.SearchHourAngle(name, observer, 0, start, +1);
  const eq = Astronomy.Equator(name, transit.time, observer, true, true);
  // Without refraction, to agree with the transit altitude given for stars.
  const transitAltDeg = Astronomy.Horizon(transit.time, observer, eq.ra, eq.dec).altitude;

  let kind = 'rises';
  if (!rise && !set) kind = transitAltDeg > RISE_ALT_DEG ? 'circumpolar' : 'never';
  return {
    kind,
    riseMs: toMs(rise),
    transitMs: kind === 'never' ? null : toMs(transit.time),
    setMs: toMs(set),
    transitAltDeg,
  };
}
