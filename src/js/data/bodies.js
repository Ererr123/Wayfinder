// Physical constants of the drawn Solar System bodies. Sources were read on 2026-12-29.
//
// Radii, km (equatorial, polar):
//   https://nssdc.gsfc.nasa.gov/planetary/factsheet/  (moonfact.html ... plutofact.html, sunfact.html)
//   https://ssd.jpl.nasa.gov/sats/phys_par/            (mean radii of the Galilean moons)
//   The Moon is drawn as a sphere of its volumetric mean radius, 1737.4 km.
// B-V:
//   planets  https://arxiv.org/pdf/1609.05048  Table 3 (Mallama et al. 2017), B minus V
//   Sun      https://en.wikipedia.org/wiki/Color_index  (0.656)
//   Moon     https://arxiv.org/pdf/1401.1994   sunlit side, 0.90
//   Pluto    https://www.boulder.swri.edu/~buie/biblio/pub072.html  (Buie et al. 2010, 0.954)
//   Io, Europa, Ganymede, Callisto: UNCONFIRMED, from memory, no source; they only tint the point.
// V(1,0) of the Galilean moons: the physical header of each Horizons object,
//   https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='501'&MAKE_EPHEM=NO  (501 to 504)
// magPhase [c1, c2]: c1 alpha + c2 alpha^2 magnitudes, alpha the phase angle in degrees. Our least
//   squares fit to Horizons APmag (geocentre, every 5 days of 2030 and 2031, alpha up to 11 deg,
//   residual under 0.001 mag); retrieved 2026-12-29.
// disc (display luminance) and minnaert (limb darkening exponent) are artistic starting values.

const body = (id, name, eqKm, polarKm, bv, extra = {}) => Object.freeze({
  id, name, eqKm, polarKm, bv, parent: null, disc: null, minnaert: null, magV10: null, magPhase: null, ...extra,
});
const moonOfJupiter = (id, name, radiusKm, bv, magV10, c1, c2) => body(id, name, radiusKm, radiusKm, bv, {
  parent: 'jupiter', magV10, magPhase: Object.freeze([c1, c2]),
});

export const KM_PER_AU = 149597870.7;

// The order is part of the ephemeris interface.
export const BODIES = Object.freeze([
  body('sun', 'Sun', 695700, 695700, 0.656),
  body('moon', 'Moon', 1737.4, 1737.4, 0.90),
  body('mercury', 'Mercury', 2440.5, 2438.3, 0.97, { disc: 0.50, minnaert: 0.6 }),
  body('venus', 'Venus', 6051.8, 6051.8, 0.70, { disc: 1.10, minnaert: 0.9 }),
  body('mars', 'Mars', 3396.2, 3376.2, 1.36, { disc: 0.55, minnaert: 0.7 }),
  body('jupiter', 'Jupiter', 71492, 66854, 0.86, { disc: 0.75, minnaert: 0.95 }),
  body('saturn', 'Saturn', 60268, 54364, 1.07, { disc: 0.60, minnaert: 0.95 }),
  body('uranus', 'Uranus', 25559, 24973, 0.50, { disc: 0.45, minnaert: 0.95 }),
  body('neptune', 'Neptune', 24764, 24341, 0.39, { disc: 0.40, minnaert: 0.95 }),
  body('pluto', 'Pluto', 1188.3, 1188.3, 0.95, { disc: 0.30, minnaert: 0.6 }),
  // The B-V of these four (1.17, 0.87, 0.83, 0.86) is UNCONFIRMED.
  moonOfJupiter('io', 'Io', 1821.49, 1.17, -1.68, 0.046, -0.000997),
  moonOfJupiter('europa', 'Europa', 1560.8, 0.87, -1.41, 0.0312, -0.001249),
  moonOfJupiter('ganymede', 'Ganymede', 2631.2, 0.83, -2.09, 0.0323, -0.000657),
  moonOfJupiter('callisto', 'Callisto', 2410.3, 0.86, -1.05, 0.078, -0.00274),
]);

// Ring edges, km from Saturn's centre: https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html
// opacity and brightness are artistic starting values.
export const SATURN_RINGS = Object.freeze([
  Object.freeze({ name: 'C', innerKm: 74658, outerKm: 91975, opacity: 0.12, brightness: 0.2 }),
  Object.freeze({ name: 'B', innerKm: 91975, outerKm: 117507, opacity: 0.95, brightness: 1.0 }),
  Object.freeze({ name: 'Cassini Division', innerKm: 117507, outerKm: 122340, opacity: 0.08, brightness: 0.2 }),
  Object.freeze({ name: 'A', innerKm: 122340, outerKm: 136780, opacity: 0.65, brightness: 0.7 }),
]);
