// Pure grid spacing levels and edge-crossing placement for sky coordinate grids: no three.js, no DOM.

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EDGE_SAMPLES = 48;

export const GRID_LEVELS = Object.freeze([ // vertical fov in degrees, line spacing in degrees
  Object.freeze({ minFov: 45, step: 15 }),
  Object.freeze({ minFov: 12, step: 5 }),
  Object.freeze({ minFov: 2.5, step: 1 }),
  Object.freeze({ minFov: 0, step: 0.25 }),
]);

// Edge walk order puts preferred label edges first so one-per-k keeps the best side.
const LON_EDGES = [0, 2, 3, 1]; // top, bottom, left, right
const LAT_EDGES = [3, 1, 0, 2]; // left, right, top, bottom

export function gridLevel(fovDeg, out = {}) {
  let i = GRID_LEVELS.length - 1;
  for (let j = 0; j < GRID_LEVELS.length; j++) {
    if (fovDeg >= GRID_LEVELS[j].minFov) {
      i = j;
      break;
    }
  }
  const level = GRID_LEVELS[i];
  out.step = level.step;
  if (i === 0) {
    out.coarse = level.step;
    out.fade = 1;
  } else {
    const upper = GRID_LEVELS[i - 1].minFov;
    const band = 0.2 * (upper - level.minFov);
    out.coarse = GRID_LEVELS[i - 1].step;
    out.fade = Math.min(1, Math.max(0, (upper - fovDeg) / band));
  }
  return out;
}

function sampleFrameCoord(x, y, view, toFrame, isLon) {
  const { basis, tanX, tanY, width, height } = view;
  const ndcX = (2 * x) / width - 1;
  const ndcY = 1 - (2 * y) / height;
  const sx = ndcX * tanX;
  const sy = ndcY * tanY;
  // Ray in world space: forward + ndc.x * tanX * right + ndc.y * tanY * up
  const wx = basis[6] + sx * basis[0] + sy * basis[3];
  const wy = basis[7] + sx * basis[1] + sy * basis[4];
  const wz = basis[8] + sx * basis[2] + sy * basis[5];
  const fx = toFrame[0] * wx + toFrame[1] * wy + toFrame[2] * wz;
  const fy = toFrame[3] * wx + toFrame[4] * wy + toFrame[5] * wz;
  const fz = toFrame[6] * wx + toFrame[7] * wy + toFrame[8] * wz;
  if (isLon) return Math.atan2(fy, fx) * RAD_TO_DEG;
  const len = Math.hypot(fx, fy, fz);
  return Math.asin(Math.max(-1, Math.min(1, fz / len))) * RAD_TO_DEG;
}

// Fraction of the way from A to B where the coordinate equals `target`. A straight line between
// samples can be over a pixel off near a pole, so false position narrows it down.
function crossingAt(ax, ay, av, bx, by, bv, target, view, toFrame, isLon) {
  let lo = 0, hi = 1, vLo = av, vHi = bv, t = 0;
  for (let i = 0; i < 6; i++) {
    t = lo + ((target - vLo) / (vHi - vLo)) * (hi - lo);
    let v = sampleFrameCoord(ax + t * (bx - ax), ay + t * (by - ay), view, toFrame, isLon);
    if (isLon) v += 360 * Math.round((target - v) / 360);
    if (Math.abs(v - target) < 1e-7) break;
    if ((v < target) === (vLo < target)) { lo = t; vLo = v; } else { hi = t; vHi = v; }
  }
  return Math.min(1, Math.max(0, t));
}

function canonicalLonK(k, step) {
  const perTurn = Math.round(360 / step);
  return ((k % perTurn) + perTurn) % perTurn;
}

function edgeEndpoints(edge, left, top, right, bottom) {
  if (edge === 0) return [left, top, right, top];
  if (edge === 1) return [right, top, right, bottom];
  if (edge === 2) return [left, bottom, right, bottom];
  return [left, top, left, bottom];
}

function addClosedLatCircles(view, toFrame, spec, bounds, seen, candidates) {
  const { basis, tanX, tanY, width, height } = view;
  const { left, top, right, bottom } = bounds;
  const { step } = spec;

  // Frame "right" vector: used to march straight right from the pole on screen.
  const rx = toFrame[0] * basis[0] + toFrame[1] * basis[1] + toFrame[2] * basis[2];
  const ry = toFrame[3] * basis[0] + toFrame[4] * basis[1] + toFrame[5] * basis[2];
  const rz = toFrame[6] * basis[0] + toFrame[7] * basis[1] + toFrame[8] * basis[2];
  const rPerp = Math.hypot(rx, ry);

  for (let s = 1; s >= -1; s -= 2) {
    // Third row of toFrame is the frame north pole in world space (matrices are orthogonal).
    const px = s * toFrame[6];
    const py = s * toFrame[7];
    const pz = s * toFrame[8];
    const cz = px * basis[6] + py * basis[7] + pz * basis[8];
    if (cz <= 0) continue;

    const poleNdcX = (px * basis[0] + py * basis[1] + pz * basis[2]) / (cz * tanX);
    const poleNdcY = (px * basis[3] + py * basis[4] + pz * basis[5]) / (cz * tanY);
    const sx = (poleNdcX + 1) * 0.5 * width;
    const sy = (1 - poleNdcY) * 0.5 * height;
    if (sx < left || sx > right || sy < top || sy > bottom) continue;

    const a = 1 / cz;
    const maxK = Math.floor(90 / step);
    for (let m = maxK; m >= 1; m--) {
      const k = s * m;
      const lat = k * step;
      if (Math.abs(lat) >= 90 - 1e-9 || seen.has(k)) continue;
      // Polar angle theta = 90 - |lat|: ray(t) = ray(0) + t * right meets the circle when
      // t = a * sin(theta) / (cos(theta) * rPerp - s * rz * sin(theta)) > 0.
      const theta = (90 - Math.abs(lat)) * DEG_TO_RAD;
      const sn = Math.sin(theta);
      const cs = Math.cos(theta);
      const denom = cs * rPerp - s * rz * sn;
      if (denom <= 1e-12) continue;
      const t = (a * sn) / denom;
      const x = sx + (t * width) / (2 * tanX);
      if (x > right) continue;
      seen.add(k);
      candidates.push({ x, y: sy, k, edge: 1 });
    }
  }
}

export function edgeCrossings(view, toFrame, spec, out) {
  const { width, height, insets } = view;
  const maxOut = Math.floor(out.length / 4);
  if (maxOut <= 0 || spec.quota <= 0) return 0;

  const left = insets.left;
  const right = width - insets.right;
  const top = insets.top;
  const bottom = height - insets.bottom;
  if (right <= left || bottom <= top) return 0;

  const isLon = spec.family === 'lon';
  const step = spec.step;
  const edgeOrder = isLon ? LON_EDGES : LAT_EDGES;
  const seen = new Set();
  const candidates = [];

  for (let e = 0; e < edgeOrder.length; e++) {
    const edge = edgeOrder[e];
    const [x0, y0, x1, y1] = edgeEndpoints(edge, left, top, right, bottom);
    let prevX = x0;
    let prevY = y0;
    let prevV = sampleFrameCoord(prevX, prevY, view, toFrame, isLon);

    for (let i = 1; i < EDGE_SAMPLES; i++) {
      const u = i / (EDGE_SAMPLES - 1);
      const curX = x0 + u * (x1 - x0);
      const curY = y0 + u * (y1 - y0);
      const curV = sampleFrameCoord(curX, curY, view, toFrame, isLon);

      if (isLon) {
        let dv = curV - prevV;
        if (dv > 180) dv -= 360;
        else if (dv < -180) dv += 360;
        const unwrapped = prevV + dv;
        const b0 = Math.floor(prevV / step);
        const b1 = Math.floor(unwrapped / step);
        if (Math.abs(b1 - b0) === 1) {
          const rawK = b1 > b0 ? b1 : b0;
          const k = canonicalLonK(rawK, step);
          if (!seen.has(k)) {
            const t = crossingAt(prevX, prevY, prevV, curX, curY, unwrapped, rawK * step, view, toFrame, true);
            seen.add(k);
            candidates.push({
              x: prevX + t * (curX - prevX),
              y: prevY + t * (curY - prevY),
              k,
              edge,
            });
          }
        }
      } else {
        const b0 = Math.floor(prevV / step);
        const b1 = Math.floor(curV / step);
        if (Math.abs(b1 - b0) === 1) {
          const k = b1 > b0 ? b1 : b0;
          if (Math.abs(k * step) < 90 - 1e-9 && !seen.has(k)) {
            const t = crossingAt(prevX, prevY, prevV, curX, curY, curV, k * step, view, toFrame, false);
            seen.add(k);
            candidates.push({
              x: prevX + t * (curX - prevX),
              y: prevY + t * (curY - prevY),
              k,
              edge,
            });
          }
        }
      }

      prevX = curX;
      prevY = curY;
      prevV = curV;
    }
  }

  if (!isLon) {
    addClosedLatCircles(view, toFrame, spec, { left, top, right, bottom }, seen, candidates);
  }

  // Thin solely by divisibility of k so chosen lines stay stable during a pan.
  let chosen = candidates;
  if (chosen.length > spec.quota) {
    let m = Math.max(1, Math.round(spec.coarse / step));
    while (chosen.length > spec.quota && m < 1e6) {
      chosen = candidates.filter((c) => c.k % m === 0);
      m *= 2;
    }
  }

  const count = Math.min(chosen.length, maxOut);
  for (let i = 0; i < count; i++) {
    const c = chosen[i];
    const base = i * 4;
    out[base] = c.x;
    out[base + 1] = c.y;
    out[base + 2] = c.k;
    out[base + 3] = c.edge;
  }
  return count;
}
