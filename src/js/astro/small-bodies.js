// Comets and asteroids as seen by one observer, from stored element sets (two-body.js). Sampled on
// an hourly grid like the planets. pos, toSun, helio and vel are J2000 equatorial (EQJ).
import * as Astronomy from 'astronomy-engine';
import { KM_PER_AU } from '../data/bodies.js';
import { createTrack } from './track.js';
import { elementsToEcliptic } from './two-body.js';

const STEP_MS = 3600000;
const J2000_JD = 2451545;
const RAD = Math.PI / 180;
const LIGHT_DAYS_PER_AU = KM_PER_AU / 299792.458 / 86400;

export function nearestSet(sets, jdTdb) {
  let best = sets[0];
  for (const set of sets) {
    if (Math.abs(set.epochJd - jdTdb) < Math.abs(best.epochJd - jdTdb)) best = set;
  }
  return best;
}

export function validity(set, jdTdb) {
  const age = Math.abs(jdTdb - set.epochJd);
  // Both spans are measured against Horizons by the builder.
  if (age <= set.validDays) return 'ok';
  return age <= set.shownDays ? 'approximate' : 'none';
}

// The published laws do not quite meet where one hands over to the next, so they are cross-faded
// over this many days on each side.
const BLEND_DAYS = 5;

// The law fitted to observations of one apparition. Outside the observed span the first and last
// segments carry on, which brightnessUncertain() announces.
function fittedMagnitude(fit, sunAu, distAu, jd, tpJd) {
  const t = jd - tpJd;
  if (!fit) return null;
  const { segments } = fit;
  const of = ([, m0, k]) => m0 + 5 * Math.log10(distAu) + k * Math.log10(sunAu);
  const law = () => {
    let i = segments.findIndex(([until]) => t <= until + BLEND_DAYS);
    if (i < 0 || i === segments.length - 1) return of(segments.at(-1));
    const w = (t - segments[i][0] + BLEND_DAYS) / (2 * BLEND_DAYS);
    return w <= 0 ? of(segments[i]) : of(segments[i]) * (1 - w) + of(segments[i + 1]) * w;
  };
  const s = fit.scattering;
  if (!s || t <= s.fromDays || t >= s.toDays) return law();
  // Straight lines between the observed points, joined to the law at both ends.
  const points = [[tpJd + s.fromDays, law()], ...s.observed, [tpJd + s.toDays, law()]];
  const i = points.findIndex(([at]) => at >= jd);
  const [[a, ma], [b, mb]] = [points[i - 1], points[i]];
  return ma + ((mb - ma) * (jd - a)) / (b - a);
}

// True when a comet's magnitude rests on JPL's general parameters, which can be many magnitudes
// out for a bright apparition.
export function brightnessUncertain(body, jd, tpJd) {
  return body.type === 'comet' && !(body.fit && jd - tpJd >= body.fit.from && jd - tpJd <= body.fit.to);
}

// Total magnitude of a comet, H-G system of an asteroid; laws as in the Horizons manual. The
// constants of the two phase functions are those of Lagerkvist and Williams (1987). Null when the
// body has no published parameters. jd and tpJd select a comet's fitted law.
export function magnitudeOf(body, sunAu, distAu, phaseDeg, jd = NaN, tpJd = NaN) {
  if (body.type === 'comet') {
    const fitted = Number.isNaN(jd - tpJd) ? null : fittedMagnitude(body.fit, sunAu, distAu, jd, tpJd);
    if (fitted !== null) return fitted;
    if (body.M1 === null || body.K1 === null) return null;
    return body.M1 + 5 * Math.log10(distAu) + body.K1 * Math.log10(sunAu);
  }
  if (body.H === null || body.G === null) return null;
  const t = Math.tan((phaseDeg * RAD) / 2);
  const phi1 = Math.exp(-3.332 * t ** 0.631);
  const phi2 = Math.exp(-1.862 * t ** 1.218);
  return body.H + 5 * Math.log10(sunAu * distAu) - 2.5 * Math.log10((1 - body.G) * phi1 + body.G * phi2);
}

const eclipticToEqj = Astronomy.Rotation_ECL_EQJ().rot;
const E = [0, 0, 0];

// Heliocentric EQJ position, AU.
function helioEqj(set, jdTdb, out) {
  elementsToEcliptic(set, jdTdb, E);
  // The library's matrices are indexed [column][row].
  for (let r = 0; r < 3; r++) {
    out[r] = eclipticToEqj[0][r] * E[0] + eclipticToEqj[1][r] * E[1] + eclipticToEqj[2][r] * E[2];
  }
  return out;
}

const emptySample = () => ({
  pos: new Float64Array(3), helio: new Float64Array(3), vel: new Float64Array(3),
  earth: new Float64Array(3),
});

function sampleBody(out, body, time, observer) {
  const jd = J2000_JD + time.tt;
  const set = nearestSet(body.sets, jd);
  const site = Astronomy.ObserverVector(time, observer, false);
  let lightDays = 0;
  // Earth is taken at the emission time too, which gives the aberration the planets carry.
  for (let i = 0; i < 3; i++) {
    const then = time.AddDays(-lightDays);
    const earth = Astronomy.HelioVector(Astronomy.Body.Earth, then);
    helioEqj(set, jd - lightDays, out.helio);
    out.pos[0] = out.helio[0] - earth.x - site.x;
    out.pos[1] = out.helio[1] - earth.y - site.y;
    out.pos[2] = out.helio[2] - earth.z - site.z;
    out.earth[0] = earth.x;
    out.earth[1] = earth.y;
    out.earth[2] = earth.z;
    lightDays = Math.hypot(out.pos[0], out.pos[1], out.pos[2]) * LIGHT_DAYS_PER_AU;
  }
  const a = helioEqj(set, jd - 0.5, [0, 0, 0]);
  const b = helioEqj(set, jd + 0.5, [0, 0, 0]);
  for (let k = 0; k < 3; k++) out.vel[k] = b[k] - a[k];
}

function lerp3(out, a, b, f) {
  for (let k = 0; k < 3; k++) out[k] = a[k] + (b[k] - a[k]) * f;
  return out;
}

const record = (body) => ({
  id: body.id,
  name: body.name,
  type: body.type,
  pos: new Float64Array(3),
  helio: new Float64Array(3),
  vel: new Float64Array(3),
  toSun: new Float64Array(3),
  distAu: 0,
  sunDistAu: 0,
  mag: null,
  uncertain: false,
  elongationDeg: 0,
  phaseAngleDeg: 0,
  validity: 'none',
  set: body.sets[0],
});

const angle = (cos) => Math.acos(Math.max(-1, Math.min(1, cos))) / RAD;

export function createSmallBodies(data) {
  const bodies = data.bodies.map(record);
  const index = new Map(bodies.map((b) => [b.id, b]));
  const sources = new Map(data.bodies.map((b) => [b.id, b]));
  const track = createTrack(data.bodies.map((b) => b.id), STEP_MS, (samples, time, observer) => {
    for (const [id, s] of samples) sampleBody(s, sources.get(id), time, observer);
  }, emptySample);
  const earth = new Float64Array(3);
  let observer = null;
  let lastLat = NaN;
  let lastLon = NaN;

  function place(b, utcMs) {
    const lo = track.lo.get(b.id), hi = track.hi.get(b.id), f = track.fraction;
    lerp3(b.pos, lo.pos, hi.pos, f);
    lerp3(b.helio, lo.helio, hi.helio, f);
    lerp3(b.vel, lo.vel, hi.vel, f);
    lerp3(earth, lo.earth, hi.earth, f);
    b.distAu = Math.hypot(...b.pos);
    b.sunDistAu = Math.hypot(...b.helio);
    for (let k = 0; k < 3; k++) {
      b.pos[k] /= b.distAu;
      b.toSun[k] = -b.helio[k] / b.sunDistAu;
    }
    const { pos, toSun } = b;
    b.phaseAngleDeg = angle(-(toSun[0] * pos[0] + toSun[1] * pos[1] + toSun[2] * pos[2]));
    b.elongationDeg = angle(-(earth[0] * pos[0] + earth[1] * pos[1] + earth[2] * pos[2]) / Math.hypot(...earth));
    const source = sources.get(b.id);
    // J2000 days in UT stand in for TDB: a minute in spans of months does not matter.
    const jd = J2000_JD + (utcMs - 946728000000) / 86400000;
    b.set = nearestSet(source.sets, jd);
    b.validity = validity(b.set, jd);
    b.mag = magnitudeOf(source, b.sunDistAu, b.distAu, b.phaseAngleDeg, jd, b.set.tpJd);
    b.uncertain = brightnessUncertain(source, jd, b.set.tpJd);
  }

  return {
    bodies,
    byId: (id) => index.get(id) ?? null,
    update(utcMs, latDeg, lonDeg) {
      if (latDeg !== lastLat || lonDeg !== lastLon) {
        observer = new Astronomy.Observer(latDeg, lonDeg, 0);
        lastLat = latDeg;
        lastLon = lonDeg;
        track.reset();
      }
      track.seek(utcMs, observer);
      for (const b of bodies) place(b, utcMs);
    },
  };
}
