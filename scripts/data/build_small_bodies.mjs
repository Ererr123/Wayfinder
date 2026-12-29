// Writes public/data/small-bodies/elements.json from the stored JPL data. Offline and
// deterministic. It is JavaScript, unlike the other builders, so that each element set's validDays
// is measured with the very solver the app runs: the span around the epoch, in 30-day steps up to
// ten years, over which our position stays near Horizons as seen from Earth. Past validDays the app
// warns (10 arcmin), past shownDays it hides the body (1 degree).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as Astronomy from 'astronomy-engine';
import { elementsToEcliptic } from '../../src/js/astro/two-body.js';

const SOURCE_DIR = new URL('../../data/sources/small-bodies/', import.meta.url);
const OUT_DIR = new URL('../../public/data/small-bodies/', import.meta.url);
const J2000_JD = 2451545;
// Below 10 and 60 by a margin, because the error can peak between two 30-day reference rows.
const WARN_ARCMIN = 8.5;
const HIDE_ARCMIN = 55;
const MAX_DAYS = 3660;
const ARCMIN = Math.PI / 180 / 60;

export const readSource = (name) => JSON.parse(readFileSync(new URL(name, SOURCE_DIR), 'utf8'));

// Earth in the J2000 ecliptic, the frame of the elements.
function earthEcliptic(jdTdb) {
  const time = Astronomy.AstroTime.FromTerrestrialTime(jdTdb - J2000_JD);
  const v = Astronomy.RotateVector(Astronomy.Rotation_EQJ_ECL(), Astronomy.HelioVector(Astronomy.Body.Earth, time));
  return [v.x, v.y, v.z];
}

// Angle at the Earth between the two-body position of `set` and the reference row, in arcmin.
export function errorArcmin(set, [jd, x, y, z]) {
  const earth = earthEcliptic(jd);
  const ours = elementsToEcliptic(set, jd, [0, 0, 0]);
  const a = [ours[0] - earth[0], ours[1] - earth[1], ours[2] - earth[2]];
  const b = [x - earth[0], y - earth[1], z - earth[2]];
  return Math.atan2(
    Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]),
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  ) / ARCMIN;
}

export function spanDays(set, rows, limitArcmin) {
  const offset = (row) => Math.abs(row[0] - set.epochJd);
  const near = rows.filter((row) => offset(row) <= MAX_DAYS).sort((a, b) => offset(a) - offset(b));
  const failed = near.find((row) => errorArcmin(set, row) >= limitArcmin);
  // Rows on both sides of the epoch can share an offset, so stay strictly short of the failure.
  const held = near.filter((row) => !failed || offset(row) < offset(failed)).at(-1);
  return held ? Math.floor(offset(held)) : 0;
}

export function buildSmallBodies(
  horizons = readSource('horizons.json'),
  reference = readSource('reference.json'),
  magnitudes = readSource('magnitudes.json'),
) {
  const fitOf = (id) => {
    const fit = magnitudes.comets[id];
    return fit ? { source: magnitudes.source, ...fit } : null;
  };
  const bodies = horizons.bodies.map(({ id, name, type, H, G, M1, K1, sets }) => ({
    id, name, type, source: 'JPL Horizons and SBDB', retrieved: horizons.retrieved, H, G, M1, K1,
    fit: fitOf(id),
    sets: sets.map((set) => ({
      ...set,
      validDays: spanDays(set, reference.vectors[id], WARN_ARCMIN),
      shownDays: spanDays(set, reference.vectors[id], HIDE_ARCMIN),
    })),
  }));
  const header = { source: horizons.source, terms: horizons.terms, retrieved: horizons.retrieved };
  const body = bodies.map((b) => JSON.stringify(b)).join(',\n');
  return `{"format":1,"source":${JSON.stringify(header)},"bodies":[\n${body}\n]}\n`;
}

const LICENSE = `elements.json: orbits and brightness parameters of comets and asteroids

Source: NASA/JPL Solar System Dynamics, Small-Body Database and Horizons
https://ssd.jpl.nasa.gov/
Terms, from https://ssd.jpl.nasa.gov/faq.html: "No permissions are needed. The data provided on
this site are considered public domain." JPL asks for a citation; no endorsement is implied.

The "fit" entries (brightness of single comet apparitions) are from the Fachgruppe Kometen of the
VdS, analyses by A. Kammerer, https://fg-kometen.vdsastro.de/. Those pages state no terms of use;
only coefficients and single magnitudes are quoted.
`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync(fileURLToPath(OUT_DIR), { recursive: true });
  writeFileSync(new URL('elements.json', OUT_DIR), buildSmallBodies());
  writeFileSync(new URL('LICENSE.txt', OUT_DIR), LICENSE);
}
