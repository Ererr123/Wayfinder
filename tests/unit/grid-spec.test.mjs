import test from 'node:test';
import assert from 'node:assert/strict';
import { GRID_LEVELS, edgeCrossings, gridLevel } from '../../src/js/render/grid-spec.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function basisFromAngles(azDeg, altDeg) {
  const az = azDeg * DEG_TO_RAD;
  const alt = altDeg * DEG_TO_RAD;
  // World: +X East, +Y Up, +Z South. Forward at az=0 looks North (-Z).
  const ca = Math.cos(alt);
  const sa = Math.sin(alt);
  const fwd = [Math.sin(az) * ca, sa, -Math.cos(az) * ca];
  const right = [Math.cos(az), 0, Math.sin(az)];
  const up = [-Math.sin(az) * sa, ca, Math.cos(az) * sa];
  return [...right, ...up, ...fwd];
}

function randomRotation(rng) {
  const u1 = rng();
  const u2 = rng() * 2 * Math.PI;
  const u3 = rng() * 2 * Math.PI;
  const s1 = Math.sqrt(1 - u1);
  const s2 = Math.sqrt(u1);
  const x = s1 * Math.sin(u2);
  const y = s1 * Math.cos(u2);
  const z = s2 * Math.sin(u3);
  const w = s2 * Math.cos(u3);
  return new Float64Array([
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ]);
}

function coordAt(x, y, view, toFrame, family) {
  const { basis, tanX, tanY, width, height } = view;
  const sx = ((2 * x) / width - 1) * tanX;
  const sy = (1 - (2 * y) / height) * tanY;
  const wx = basis[6] + sx * basis[0] + sy * basis[3];
  const wy = basis[7] + sx * basis[1] + sy * basis[4];
  const wz = basis[8] + sx * basis[2] + sy * basis[5];
  const fx = toFrame[0] * wx + toFrame[1] * wy + toFrame[2] * wz;
  const fy = toFrame[3] * wx + toFrame[4] * wy + toFrame[5] * wz;
  const fz = toFrame[6] * wx + toFrame[7] * wy + toFrame[8] * wz;
  if (family === 'lon') return Math.atan2(fy, fx) * RAD_TO_DEG;
  return Math.asin(Math.max(-1, Math.min(1, fz / Math.hypot(fx, fy, fz)))) * RAD_TO_DEG;
}

function angleDiff(a, b, family) {
  let d = a - b;
  if (family === 'lon') {
    d = ((d + 180) % 360 + 360) % 360 - 180;
  }
  return Math.abs(d);
}

// Minimum pixel distance from (x, y) to the exact line k*step measured on a local 1 px step.
function lineErrorPx(x, y, k, step, view, toFrame, family) {
  const target = k * step;
  const v = coordAt(x, y, view, toFrame, family);
  const err = angleDiff(v, target, family);
  const ddx = angleDiff(coordAt(x + 0.5, y, view, toFrame, family), coordAt(x - 0.5, y, view, toFrame, family), family);
  const ddy = angleDiff(coordAt(x, y + 0.5, view, toFrame, family), coordAt(x, y - 0.5, view, toFrame, family), family);
  const grad = Math.hypot(ddx, ddy);
  return grad > 0 ? err / grad : err;
}

// Dense brute-force scan along the inset rectangle to find every well-separated line crossing.
function bruteForceKeys(view, toFrame, family, step) {
  const { width, height, insets } = view;
  const left = insets.left;
  const right = width - insets.right;
  const top = insets.top;
  const bottom = height - insets.bottom;
  const edges = [
    [left, top, right, top],
    [right, top, right, bottom],
    [left, bottom, right, bottom],
    [left, top, left, bottom],
  ];
  const perTurn = Math.round(360 / step);
  const keys = new Set();
  for (const [x0, y0, x1, y1] of edges) {
    const steps = 600;
    let pv = coordAt(x0, y0, view, toFrame, family);
    for (let i = 1; i <= steps; i++) {
      const u = i / steps;
      const cv = coordAt(x0 + u * (x1 - x0), y0 + u * (y1 - y0), view, toFrame, family);
      if (family === 'lon') {
        let dv = cv - pv;
        if (dv > 180) dv -= 360;
        else if (dv < -180) dv += 360;
        const b0 = Math.floor(pv / step);
        const b1 = Math.floor((pv + dv) / step);
        if (Math.abs(b1 - b0) === 1) {
          const rawK = b1 > b0 ? b1 : b0;
          keys.add(((rawK % perTurn) + perTurn) % perTurn);
        }
      } else {
        const b0 = Math.floor(pv / step);
        const b1 = Math.floor(cv / step);
        if (Math.abs(b1 - b0) === 1) {
          const k = b1 > b0 ? b1 : b0;
          if (Math.abs(k * step) < 90 - 1e-9) keys.add(k);
        }
      }
      pv = cv;
    }
  }
  return keys;
}

test('gridLevel steps divide the one above and cover the full fov range', () => {
  for (let i = 1; i < GRID_LEVELS.length; i++) {
    const ratio = GRID_LEVELS[i - 1].step / GRID_LEVELS[i].step;
    assert.equal(ratio, Math.round(ratio));
  }
  const out = {};
  gridLevel(90, out);
  assert.deepEqual(out, { step: 15, coarse: 15, fade: 1 });
  gridLevel(0.5, out);
  assert.deepEqual(out, { step: 0.25, coarse: 1, fade: 1 });
});

test('gridLevel fade is continuous across every level boundary', () => {
  const out = {};
  for (let i = 1; i < GRID_LEVELS.length; i++) {
    const upper = GRID_LEVELS[i - 1].minFov;
    const band = 0.2 * (upper - GRID_LEVELS[i].minFov);

    // Just entering the finer level: new lines start at 0, coarse equals previous step.
    gridLevel(upper - 1e-6, out);
    assert.equal(out.coarse, GRID_LEVELS[i - 1].step);
    assert.ok(out.fade < 1e-4, `expected fade near 0 at upper=${upper}, got ${out.fade}`);

    // Midpoint of fade band.
    gridLevel(upper - 0.5 * band, out);
    assert.ok(Math.abs(out.fade - 0.5) < 1e-9);

    // Past fade band: fully opaque before reaching the next level.
    gridLevel(upper - band, out);
    assert.equal(out.fade, 1);

    // Small steps across the band stay monotonic (start just below upper, inside level i).
    let prev = -1;
    for (let j = 0; j <= 20; j++) {
      const t = j === 0 ? 1e-6 : j / 20;
      gridLevel(upper - t * band, out);
      assert.ok(out.fade >= prev);
      prev = out.fade;
    }
  }
});

test('edgeCrossings matches brute-force scan across 200 seeded views', () => {
  const rng = makeRng(20261229);
  const out = new Float64Array(400);
  const eps = 1e-6;

  for (let v = 0; v < 200; v++) {
    const width = 390 + Math.floor(rng() * 1200);
    const height = 500 + Math.floor(rng() * 500);
    const fov = 1 + rng() * 90;
    const tanY = Math.tan((fov * 0.5) * DEG_TO_RAD);
    const tanX = tanY * (width / height);
    const view = {
      basis: basisFromAngles(rng() * 360, -89 + rng() * 178),
      tanX,
      tanY,
      width,
      height,
      insets: { top: 64, right: 12, bottom: 68, left: 12 },
    };
    const toFrame = randomRotation(rng);
    const level = gridLevel(fov, {});
    const family = v % 2 === 0 ? 'lon' : 'lat';
    const quota = 6 + (v % 10);
    const spec = { family, step: level.step, coarse: level.coarse, quota };

    const count = edgeCrossings(view, toFrame, spec, out);
    assert.ok(count <= quota, `view ${v}: count ${count} exceeded quota ${quota}`);

    const brute = bruteForceKeys(view, toFrame, family, level.step);
    const seen = new Set();
    const { left, right, top, bottom } = {
      left: view.insets.left,
      right: width - view.insets.right,
      top: view.insets.top,
      bottom: height - view.insets.bottom,
    };

    for (let i = 0; i < count; i++) {
      const x = out[i * 4];
      const y = out[i * 4 + 1];
      const k = out[i * 4 + 2];
      const edge = out[i * 4 + 3];

      assert.ok(x >= left - eps && x <= right + eps, `view ${v}: x=${x} out of [${left}, ${right}]`);
      assert.ok(y >= top - eps && y <= bottom + eps, `view ${v}: y=${y} out of [${top}, ${bottom}]`);
      assert.ok(!seen.has(k), `view ${v}: duplicate k=${k}`);
      seen.add(k);

      const errPx = lineErrorPx(x, y, k, level.step, view, toFrame, family);
      assert.ok(errPx <= 1.0, `view ${v} (${family} step=${level.step} k=${k} edge=${edge}): error ${errPx.toFixed(3)} px > 1 px`);

      // When not thinned, edge crossings must appear in the brute-force scan.
      // Closed latitude circles (pole inside view) intentionally cross no edge.
      if (count < quota && family === 'lon') {
        assert.ok(brute.has(k), `view ${v}: unexpected lon k=${k}`);
      }
    }
  }
});

test('edgeCrossings places closed latitude circles to the right of a visible pole', () => {
  // Looking straight up at the frame north pole (identity frame, camera at +Y up => az=0, alt=90).
  const toFrame = new Float64Array([
    1, 0, 0,
    0, 0, -1,
    0, 1, 0,
  ]);
  const width = 800;
  const height = 800;
  const fov = 40;
  const tanY = Math.tan((fov * 0.5) * DEG_TO_RAD);
  const view = {
    basis: basisFromAngles(0, 90),
    tanX: tanY,
    tanY,
    width,
    height,
    insets: { top: 40, right: 40, bottom: 40, left: 40 },
  };
  const out = new Float64Array(100);
  const count = edgeCrossings(view, toFrame, { family: 'lat', step: 5, coarse: 15, quota: 12 }, out);
  assert.ok(count >= 3);
  let closed = 0;
  for (let i = 0; i < count; i++) {
    const x = out[i * 4];
    const y = out[i * 4 + 1];
    const k = out[i * 4 + 2];
    const lat = k * 5;
    if (lat >= 75) {
      // Inset half-width is ~18.1 deg, so lat >= 75 deg is completely closed inside the view.
      closed++;
      assert.ok(x > width / 2, `expected closed circle lat=${lat} right of pole, got x=${x}`);
      assert.ok(Math.abs(y - height / 2) < 1e-6);
      assert.ok(lineErrorPx(x, y, k, 5, view, toFrame, 'lat') < 0.01);
    } else {
      assert.ok(lineErrorPx(x, y, k, 5, view, toFrame, 'lat') < 1.0);
    }
  }
  assert.equal(closed, 3);
});

test('edgeCrossings keeps the same k values while panning by 0.1 degree', () => {
  const toFrame = new Float64Array([
    0, 0, -1,
    1, 0, 0,
    0, 1, 0,
  ]);
  const width = 1280;
  const height = 720;
  const fov = 50;
  const tanY = Math.tan((fov * 0.5) * DEG_TO_RAD);
  const tanX = tanY * (width / height);
  const insets = { top: 64, right: 12, bottom: 68, left: 12 };
  const outA = new Float64Array(200);
  const outB = new Float64Array(200);

  for (const family of ['lon', 'lat']) {
    const spec = { family, step: 15, coarse: 15, quota: 4 };
    const viewA = { basis: basisFromAngles(37, 22), tanX, tanY, width, height, insets };
    const viewB = { basis: basisFromAngles(37.1, 22), tanX, tanY, width, height, insets };
    const nA = edgeCrossings(viewA, toFrame, spec, outA);
    const nB = edgeCrossings(viewB, toFrame, spec, outB);
    const keysA = [];
    const keysB = [];
    for (let i = 0; i < nA; i++) keysA.push(outA[i * 4 + 2]);
    for (let i = 0; i < nB; i++) keysB.push(outB[i * 4 + 2]);
    keysA.sort((a, b) => a - b);
    keysB.sort((a, b) => a - b);
    assert.deepEqual(keysA, keysB);
  }
});
