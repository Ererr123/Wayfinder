// Sun, Moon, planets and Galilean moons as seen by one observer. The library is sampled on a
// coarse time grid and interpolated, so that an ordinary frame does no work beyond arithmetic.
// All vectors are J2000 equatorial (EQJ), like the stars.
// Against JPL Horizons (tests/fixtures/horizons.json) the worst position residual is 20 arcsec, for
// Saturn. It is the precision of the library's series, not a frame or aberration mix-up.
import * as Astronomy from 'astronomy-engine';
import { BODIES, KM_PER_AU } from '../data/bodies.js';
import { createTrack } from './track.js';

const RAD = Math.PI / 180;
const LIGHT_DAYS_PER_AU = KM_PER_AU / 299792.458 / 86400;

// The Moon moves about 0.6 arcsec per second; the grid keeps linear interpolation near 1 arcsec.
const FAST_STEP_MS = 600000;
const SLOW_STEP_MS = 3600000;

const BODIES_BY_ID = Object.fromEntries(BODIES.map((b) => [b.id, b]));
const ASTRO_BODY = {
  sun: 'Sun', moon: 'Moon', mercury: 'Mercury', venus: 'Venus', mars: 'Mars', jupiter: 'Jupiter',
  saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune', pluto: 'Pluto',
};

// A sample: topocentric vector (AU), pole, spin angle (deg, never wrapped) and magnitude.
const emptySample = () => ({
  pos: new Float64Array(3), pole: new Float64Array(3), spin: 0, mag: 0, geoKm: new Float64Array(3),
});

function sampleBody(out, id, time, observer) {
  const name = ASTRO_BODY[id];
  const { vec } = Astronomy.Equator(name, time, observer, false, true);
  out.pos[0] = vec.x;
  out.pos[1] = vec.y;
  out.pos[2] = vec.z;
  const distAu = Math.hypot(vec.x, vec.y, vec.z);
  // The visible face is the one the body had when the light left it.
  const axis = Astronomy.RotationAxis(name, time.AddDays(-distAu * LIGHT_DAYS_PER_AU));
  out.pole[0] = axis.north.x;
  out.pole[1] = axis.north.y;
  out.pole[2] = axis.north.z;
  out.spin = axis.spin;
  out.mag = Astronomy.Illumination(name, time).mag;
  if (id === 'sun' || id === 'moon') {
    const geo = Astronomy.GeoVector(name, time, true);
    out.geoKm[0] = geo.x * KM_PER_AU;
    out.geoKm[1] = geo.y * KM_PER_AU;
    out.geoKm[2] = geo.z * KM_PER_AU;
  }
}

// Jovicentric position of a Galilean moon when the light left the Jupiter system.
function sampleMoons(samples, time, jupiter) {
  const distAu = Math.hypot(jupiter.pos[0], jupiter.pos[1], jupiter.pos[2]);
  const moons = Astronomy.JupiterMoons(time.AddDays(-distAu * LIGHT_DAYS_PER_AU));
  for (const [id, sample] of samples) {
    const m = moons[id];
    sample.pos[0] = m.x;
    sample.pos[1] = m.y;
    sample.pos[2] = m.z;
  }
}

function lerp3(out, a, b, f) {
  out[0] = a[0] + (b[0] - a[0]) * f;
  out[1] = a[1] + (b[1] - a[1]) * f;
  out[2] = a[2] + (b[2] - a[2]) * f;
}

function normalize3(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  v[0] /= n;
  v[1] /= n;
  v[2] /= n;
  return n;
}

function angleBetween(a, b) {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

// Columns: prime meridian, 90 deg east, north pole (IAU cartographic convention).
function orientation(out, pole, spinDeg) {
  const n = Math.hypot(pole[0], pole[1], pole[2]) || 1;
  const nx = pole[0] / n, ny = pole[1] / n, nz = pole[2] / n;
  // Q is the ascending node of the body's equator, at right ascension ra + 90 deg.
  const h = Math.hypot(nx, ny);
  const qx = h > 0 ? -ny / h : 0;
  const qy = h > 0 ? nx / h : 1;
  const c = Math.cos(spinDeg * RAD), s = Math.sin(spinDeg * RAD);
  // N x Q, with Q in the equator of the frame.
  const px = -nz * qy, py = nz * qx, pz = nx * qy - ny * qx;
  const xx = c * qx + s * px, xy = c * qy + s * py, xz = s * pz;
  out[0] = xx;
  out[3] = xy;
  out[6] = xz;
  out[1] = ny * xz - nz * xy;
  out[4] = nz * xx - nx * xz;
  out[7] = nx * xy - ny * xx;
  out[2] = nx;
  out[5] = ny;
  out[8] = nz;
}

function record(body) {
  return {
    id: body.id,
    name: body.name,
    parent: body.parent,
    pos: new Float64Array(3),
    distAu: 0,
    radiusKm: body.eqKm,
    polarRatio: body.polarKm / body.eqKm,
    angRadius: 0,
    mag: 0,
    phaseAngleDeg: 0,
    litFraction: 1,
    elongationDeg: 0,
    toSun: new Float64Array(3),
    bodyToEqj: new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
    ringTiltDeg: null,
    hidden: false,
    eclipsed: false,
    bv: body.bv,
  };
}

export function createEphemeris() {
  const bodies = BODIES.map(record);
  const index = new Map(bodies.map((b) => [b.id, b]));
  const primary = BODIES.filter((b) => !b.parent).map((b) => b.id);
  const galilean = BODIES.filter((b) => b.parent).map((b) => b.id);
  const fastIds = ['sun', 'moon'];
  const slowIds = primary.filter((id) => !fastIds.includes(id));

  const sampleAll = (samples, time, observer) => {
    for (const [id, s] of samples) if (ASTRO_BODY[id]) sampleBody(s, id, time, observer);
  };
  const fast = createTrack(fastIds, FAST_STEP_MS, sampleAll, emptySample);
  const slow = createTrack([...slowIds, ...galilean], SLOW_STEP_MS, (samples, time, observer) => {
    sampleAll(samples, time, observer);
    sampleMoons([...samples].filter(([id]) => !ASTRO_BODY[id]), time, samples.get('jupiter'));
  }, emptySample);

  // Topocentric vectors in AU at the current instant, one per body.
  const vectors = new Map(bodies.map((b) => [b.id, new Float64Array(3)]));
  const sunVec = vectors.get('sun');
  const sunGeoKm = new Float64Array(3);
  const moonGeoKm = new Float64Array(3);
  const pole = new Float64Array(3);
  const offset = new Float64Array(3);
  let observer = null;
  let lastMs = NaN;
  let lastLat = NaN;
  let lastLon = NaN;

  function place(b, v) {
    b.pos[0] = v[0];
    b.pos[1] = v[1];
    b.pos[2] = v[2];
    b.distAu = normalize3(b.pos);
    b.angRadius = Math.asin(Math.min(1, b.radiusKm / (b.distAu * KM_PER_AU)));
    b.toSun[0] = sunVec[0] - v[0];
    b.toSun[1] = sunVec[1] - v[1];
    b.toSun[2] = sunVec[2] - v[2];
    if (b.id === 'sun') {
      b.toSun[0] = -b.pos[0];
      b.toSun[1] = -b.pos[1];
      b.toSun[2] = -b.pos[2];
      b.phaseAngleDeg = 0;
      b.litFraction = 1;
      b.elongationDeg = 0;
      return;
    }
    normalize3(b.toSun);
    // Phase angle is Sun-body-observer; the direction to the observer is -pos.
    const cosPhase = -(b.toSun[0] * b.pos[0] + b.toSun[1] * b.pos[1] + b.toSun[2] * b.pos[2]);
    b.phaseAngleDeg = Math.acos(Math.max(-1, Math.min(1, cosPhase))) / RAD;
    b.litFraction = (1 + cosPhase) / 2;
    b.elongationDeg = angleBetween(v, sunVec) / RAD;
  }

  function placePrimary(track, id) {
    const b = index.get(id);
    const lo = track.lo.get(id), hi = track.hi.get(id), f = track.fraction;
    const v = vectors.get(id);
    lerp3(v, lo.pos, hi.pos, f);
    place(b, v);
    b.mag = lo.mag + (hi.mag - lo.mag) * f;
    lerp3(pole, lo.pole, hi.pole, f);
    orientation(b.bodyToEqj, pole, lo.spin + (hi.spin - lo.spin) * f);
  }

  // A moon is hidden when it is beyond Jupiter and inside Jupiter's flattened outline.
  function isHidden(moon, jupiter) {
    if (moon.distAu <= jupiter.distAu) return false;
    const m = jupiter.bodyToEqj;
    const axisDot = m[2] * jupiter.pos[0] + m[5] * jupiter.pos[1] + m[8] * jupiter.pos[2];
    // Pole projected on the sky.
    let ux = m[2] - axisDot * jupiter.pos[0];
    let uy = m[5] - axisDot * jupiter.pos[1];
    let uz = m[8] - axisDot * jupiter.pos[2];
    const n = Math.hypot(ux, uy, uz) || 1;
    ux /= n;
    uy /= n;
    uz /= n;
    const dx = moon.pos[0] - jupiter.pos[0];
    const dy = moon.pos[1] - jupiter.pos[1];
    const dz = moon.pos[2] - jupiter.pos[2];
    const along = dx * ux + dy * uy + dz * uz;
    const across = Math.max(0, dx * dx + dy * dy + dz * dz - along * along);
    const ratio = jupiter.polarRatio;
    const polar = jupiter.angRadius * Math.sqrt(axisDot * axisDot + ratio * ratio * (1 - axisDot * axisDot));
    return across / jupiter.angRadius ** 2 + (along * along) / polar ** 2 < 1;
  }

  // A moon is eclipsed when it is beyond Jupiter from the Sun and its centre is inside Jupiter's
  // flattened outline as the Sun sees it: the middle of the fade, with the penumbra ignored.
  // `rel` is the moon's offset from Jupiter in AU.
  function isEclipsed(rel, jupiter) {
    const jv = vectors.get('jupiter');
    let sx = jv[0] - sunVec[0], sy = jv[1] - sunVec[1], sz = jv[2] - sunVec[2];
    const d = Math.hypot(sx, sy, sz) || 1;
    sx /= d;
    sy /= d;
    sz /= d;
    const behind = rel[0] * sx + rel[1] * sy + rel[2] * sz;
    if (behind <= 0) return false;
    const m = jupiter.bodyToEqj;
    const axisDot = m[2] * sx + m[5] * sy + m[8] * sz;
    const n = Math.sqrt(Math.max(0, 1 - axisDot * axisDot)) || 1;
    const along = (rel[0] * m[2] + rel[1] * m[5] + rel[2] * m[8] - behind * axisDot) / n;
    const across = Math.max(0, rel[0] ** 2 + rel[1] ** 2 + rel[2] ** 2 - behind ** 2 - along ** 2);
    const equatorial = jupiter.radiusKm / KM_PER_AU;
    const ratio = jupiter.polarRatio;
    const polar = equatorial * Math.sqrt(axisDot * axisDot + ratio * ratio * (1 - axisDot * axisDot));
    return across / equatorial ** 2 + (along * along) / polar ** 2 < 1;
  }

  function placeMoon(id) {
    const b = index.get(id);
    const jupiter = index.get('jupiter');
    lerp3(offset, slow.lo.get(id).pos, slow.hi.get(id).pos, slow.fraction);
    const jv = vectors.get('jupiter');
    const v = vectors.get(id);
    v[0] = jv[0] + offset[0];
    v[1] = jv[1] + offset[1];
    v[2] = jv[2] + offset[2];
    place(b, v);
    const sunDist = Math.hypot(sunVec[0] - v[0], sunVec[1] - v[1], sunVec[2] - v[2]);
    const { magV10, magPhase: [c1, c2] } = BODIES_BY_ID[id];
    b.mag = magV10 + 5 * Math.log10(sunDist * b.distAu) + b.phaseAngleDeg * (c1 + c2 * b.phaseAngleDeg);
    // Tidally locked and drawn plain: Jupiter's orientation is close enough.
    b.bodyToEqj.set(jupiter.bodyToEqj);
    b.hidden = isHidden(b, jupiter);
    b.eclipsed = isEclipsed(offset, jupiter);
  }

  return {
    bodies,
    byId: (id) => index.get(id) ?? null,
    sunGeoKm,
    moonGeoKm,

    // True when the records changed, that is when the time or the observer differ from last call.
    update(utcMs, latDeg, lonDeg) {
      const moved = latDeg !== lastLat || lonDeg !== lastLon;
      if (!moved && utcMs === lastMs) return false;
      if (moved) {
        observer = new Astronomy.Observer(latDeg, lonDeg, 0);
        fast.reset();
        slow.reset();
        lastLat = latDeg;
        lastLon = lonDeg;
      }
      lastMs = utcMs;
      fast.seek(utcMs, observer);
      slow.seek(utcMs, observer);
      lerp3(sunGeoKm, fast.lo.get('sun').geoKm, fast.hi.get('sun').geoKm, fast.fraction);
      lerp3(moonGeoKm, fast.lo.get('moon').geoKm, fast.hi.get('moon').geoKm, fast.fraction);
      // The Sun comes first: every other body's phase needs it.
      for (let i = 0; i < fastIds.length; i++) placePrimary(fast, fastIds[i]);
      for (let i = 0; i < slowIds.length; i++) placePrimary(slow, slowIds[i]);
      for (let i = 0; i < galilean.length; i++) placeMoon(galilean[i]);
      const saturn = index.get('saturn');
      const m = saturn.bodyToEqj;
      // Planetocentric latitude of the observer, positive when the north face of the rings shows.
      saturn.ringTiltDeg = Math.asin(-(m[2] * saturn.pos[0] + m[5] * saturn.pos[1] + m[8] * saturn.pos[2])) / RAD;
      return true;
    },
  };
}
