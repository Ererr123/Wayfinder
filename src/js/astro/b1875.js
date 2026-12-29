// The frame of the IAU constellation boundaries, B1875. The matrix is that of the true equator and
// equinox of date (nutation included), as astronomy-engine uses it in Constellation().
import * as Astronomy from 'astronomy-engine';

// UT days from J2000 that astronomy-engine uses for B1875 in Constellation().
const B1875_UT = -45655.74141261017;

// Row-major 9, taking a B1875 vector to J2000.
export function b1875ToJ2000() {
  const { rot } = Astronomy.Rotation_EQJ_EQD(new Astronomy.AstroTime(B1875_UT));
  // The library indexes [source][destination], so read this way it is already the inverse.
  return Float64Array.from([0, 1, 2].flatMap((i) => [rot[i][0], rot[i][1], rot[i][2]]));
}
