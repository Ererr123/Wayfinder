import * as Astronomy from 'astronomy-engine';
import { applyMat3, eqdToWorld, mulMat3, DEG } from './frames.js';
import { yearsSinceJ2000 } from './time.js';

const J2000_MS = 946728000000; // 2000-01-01T12:00:00Z
const TICK_MS = 120000;
const SIDEREAL_RATE = 1.00273790935; // sidereal hours per hour

const wrap24 = (h) => ((h % 24) + 24) % 24;
const makeTime = (utcMs) => Astronomy.MakeTime((utcMs - J2000_MS) / 86400000);

export function lstHours(utcMs, lonDeg) {
  return wrap24(Astronomy.SiderealTime(makeTime(utcMs)) + lonDeg / 15);
}

export function eqjToEqd(utcMs, out9) {
  const time = makeTime(utcMs);
  const rot = Astronomy.Rotation_EQJ_EQD(time);
  // RotationMatrix.rot is [source][destination]. Rotating the basis vectors avoids
  // reading it directly: each image is a COLUMN of our row-major matrix.
  for (let col = 0; col < 3; col++) {
    const basis = new Astronomy.Vector(+(col === 0), +(col === 1), +(col === 2), time);
    const image = Astronomy.RotateVector(rot, basis);
    out9[col] = image.x;
    out9[col + 3] = image.y;
    out9[col + 6] = image.z;
  }
  return out9;
}

export function createSkyModel() {
  const state = {
    utcMs: NaN,
    latDeg: NaN,
    lonDeg: NaN,
    yearsSinceJ2000: 0,
    lstHours: 0,
    eqjToEqd: new Float64Array(9),
    eqdToWorld: new Float64Array(9),
    eqjToWorld: new Float64Array(9),
    sunEqd: new Float64Array(3),
    sunWorld: new Float64Array(3),
    sunAltDeg: 0,
  };
  let tickMs = NaN;
  let tickGst = 0;

  // Library calls allocate, so they run only every TICK_MS of sky time.
  function tick(utcMs, latDeg, lonDeg) {
    const time = makeTime(utcMs);
    eqjToEqd(utcMs, state.eqjToEqd);
    tickGst = Astronomy.SiderealTime(time);
    const observer = new Astronomy.Observer(latDeg, lonDeg, 0);
    const { x, y, z } = Astronomy.Equator(Astronomy.Body.Sun, time, observer, true, true).vec;
    const r = Math.hypot(x, y, z);
    state.sunEqd[0] = x / r;
    state.sunEqd[1] = y / r;
    state.sunEqd[2] = z / r;
    tickMs = utcMs;
  }

  function update(utcMs, latDeg, lonDeg) {
    if (utcMs === state.utcMs && latDeg === state.latDeg && lonDeg === state.lonDeg) return false;
    // Negated comparison so the first call (tickMs = NaN) also ticks.
    if (!(Math.abs(utcMs - tickMs) < TICK_MS)) tick(utcMs, latDeg, lonDeg);

    state.utcMs = utcMs;
    state.latDeg = latDeg;
    state.lonDeg = lonDeg;
    state.yearsSinceJ2000 = yearsSinceJ2000(utcMs);
    const gst = tickGst + ((utcMs - tickMs) / 3600000) * SIDEREAL_RATE;
    state.lstHours = wrap24(gst + lonDeg / 15);
    eqdToWorld(latDeg, state.lstHours, state.eqdToWorld);
    mulMat3(state.eqdToWorld, state.eqjToEqd, state.eqjToWorld);
    applyMat3(state.eqdToWorld, state.sunEqd, state.sunWorld);
    state.sunAltDeg = Math.asin(Math.max(-1, Math.min(1, state.sunWorld[1]))) / DEG;
    return true;
  }

  return { state, update };
}
