// Albedo features of the near side. Degrees; longitude east, latitude north, selenographic.
// Positions and extents: USGS Gazetteer of Planetary Nomenclature, centre-point shapefile,
//   https://asc-planetarynames-data.s3.us-west-2.amazonaws.com/MOON_nomenclature_center_pts.zip
// read 2026-12-29 (copied in tests/fixtures/moon-features.json). a and b are the east-west and
// north-south half extents of the Gazetteer's bounding box, in degrees of arc on the surface.
// Albedo values, ray lengths and the three ellipses standing for Oceanus Procellarum are artistic
// and UNCONFIRMED: no source was used for them.

// Artistic, UNCONFIRMED.
export const HIGHLAND_ALBEDO = 1;
export const MARE_ALBEDO = 0.55;

const mare = (name, lon, lat, a, b) => Object.freeze({ name, lon, lat, a, b });
// Rays (reach in rayDeg, and any direction drawn) are artistic, UNCONFIRMED.
const spot = (name, lon, lat, radius, effect, rayDeg = 0) => Object.freeze({ name, lon, lat, radius, effect, rayDeg });

export const MARIA = Object.freeze([
  mare('Mare Imbrium', -14.9, 34.7, 19.3, 18.1),
  mare('Mare Serenitatis', 18.4, 27.3, 10.4, 10.8),
  mare('Mare Tranquillitatis', 30.8, 8.3, 14.1, 11.7),
  mare('Mare Crisium', 59.1, 16.2, 9.1, 7.4),
  mare('Mare Fecunditatis', 53.7, -7.8, 11.2, 13.9),
  mare('Mare Nectaris', 34.6, -15.2, 5.3, 5.6),
  mare('Mare Nubium', -17.3, -20.6, 11.2, 9.3),
  mare('Mare Humorum', -38.6, -24.5, 6.9, 6.3),
  mare('Mare Cognitum', -22.3, -10.5, 5.7, 4.0),
  mare('Mare Insularum', -30.6, 7.8, 8.4, 8.5),
  mare('Mare Vaporum', 4.1, 13.2, 4.5, 3.8),
  mare('Sinus Medii', 1.0, 1.6, 4.5, 3.3),
  mare('Mare Frigoris', -0.0, 57.6, 21.8, 7.7),
  mare('Sinus Iridum', -31.7, 45.0, 3.7, 3.7),
  mare('Sinus Roris', -50.9, 50.3, 3.2, 2.4),
  mare('Lacus Somniorum', 30.8, 37.6, 6.8, 4.1),
  mare('Mare Humboldtianum', 81.5, 56.9, 3.8, 3.2),
  mare('Mare Marginis', 86.5, 12.7, 6.0, 4.4),
  mare('Mare Smythii', 87.0, -1.7, 5.9, 6.0),
  mare('Mare Undarum', 68.7, 7.5, 3.6, 3.3),
  mare('Mare Orientale', -94.7, -19.9, 4.8, 4.6),
  // Procellarum outline: hand-drawn, artistic, UNCONFIRMED.
  mare('Oceanus Procellarum', -57, 33, 11, 12),
  mare('Oceanus Procellarum', -55, 14, 14, 13),
  mare('Oceanus Procellarum', -47, -2, 13, 9),
]);

export const SMALL_FEATURES = Object.freeze([
  spot('Tycho', -11.2, -43.3, 1.4, 'rays', 40),
  spot('Copernicus', -20.1, 9.6, 1.6, 'rays', 12),
  spot('Kepler', -38.0, 8.1, 0.5, 'rays', 8),
  spot('Aristarchus', -47.5, 23.7, 0.7, 'brightest'),
  spot('Proclus', 46.9, 16.1, 0.4, 'bright'),
  spot('Langrenus', 61.0, -8.9, 2.2, 'slightly bright'),
  spot('Plato', -9.4, 51.6, 1.7, 'dark'),
  spot('Grimaldi', -68.4, -5.4, 2.9, 'dark'),
]);
