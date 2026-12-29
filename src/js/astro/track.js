// A pair of samples bracketing the current time on a grid of `step` milliseconds, so that an
// ordinary frame only interpolates.
import * as Astronomy from 'astronomy-engine';

const J2000_MS = 946728000000;
const DAY_MS = 86400000;

export const makeTime = (utcMs) => Astronomy.MakeTime((utcMs - J2000_MS) / DAY_MS);

// lo and hi are Maps of id to makeSample(); sample(map, time, observer) fills one.
export function createTrack(ids, step, sample, makeSample) {
  let lo = new Map(ids.map((id) => [id, makeSample()]));
  let hi = new Map(ids.map((id) => [id, makeSample()]));
  let cell = NaN;
  const track = {
    get lo() { return lo; },
    get hi() { return hi; },
    fraction: 0,
    reset() { cell = NaN; },
    // Moving to a neighbouring cell reuses one end; a jump recomputes both.
    seek(utcMs, observer) {
      const k = Math.floor(utcMs / step);
      track.fraction = utcMs / step - k;
      if (k === cell) return;
      const at = (n) => makeTime(n * step);
      if (k === cell + 1) {
        [lo, hi] = [hi, lo];
        sample(hi, at(k + 1), observer);
      } else if (k === cell - 1) {
        [lo, hi] = [hi, lo];
        sample(lo, at(k), observer);
      } else {
        sample(lo, at(k), observer);
        sample(hi, at(k + 1), observer);
      }
      cell = k;
    },
  };
  return track;
}
