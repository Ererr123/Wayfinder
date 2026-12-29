import test from 'node:test';
import assert from 'node:assert/strict';
import { stumpff, perifocal, elementsToEcliptic, GAUSS_K } from '../../src/js/astro/two-body.js';

const near = (got, want, tol, what = '') =>
  assert.ok(Math.abs(got - want) <= tol, `${what} ${got} vs ${want}`);
const at = (q, e, dt) => perifocal(q, e, dt, [0, 0, 0]);
const TIMES = [-36525, -4000, -400, -30, -1, 0, 0.5, 12, 250, 3000, 36525];

test('Stumpff functions are continuous where the series takes over', () => {
  for (const z of [0.1, -0.1]) {
    const a = stumpff(z * (1 - 1e-12), []), b = stumpff(z * (1 + 1e-12), []);
    for (let i = 0; i < 4; i++) near(a[i], b[i], 1e-11);
  }
});

test('parabola: Barker equation', () => {
  for (const q of [0.05, 1, 4]) {
    for (const dt of TIMES) {
      const [x, y, r] = at(q, 1, dt);
      // tan(nu/2) = D, with D + D^3/3 = k dt / sqrt(2 q^3).
      const d = y / (r + x);
      near(d + d ** 3 / 3, (GAUSS_K * dt) / Math.sqrt(2 * q ** 3), 1e-9 * (1 + Math.abs(dt) / q), 'Barker');
    }
  }
});

test('ellipse: Kepler equation', () => {
  for (const e of [0, 0.5, 0.97]) {
    const q = 0.6, axis = q / (1 - e), n = GAUSS_K / axis ** 1.5;
    for (const dt of TIMES) {
      const [x, y, r] = at(q, e, dt);
      const ea = Math.atan2(y / (axis * Math.sqrt(1 - e * e)), x / axis + e);
      const miss = Math.atan2(Math.sin(ea - e * Math.sin(ea) - n * dt), Math.cos(ea - e * Math.sin(ea) - n * dt));
      near(miss, 0, 1e-8, `Kepler e=${e} dt=${dt}`);
      near(r, axis * (1 - e * Math.cos(ea)), 1e-9 * axis);
    }
  }
});

test('hyperbola: its Kepler equation', () => {
  const e = 1.5, q = 0.8, axis = q / (e - 1), n = GAUSS_K / axis ** 1.5;
  for (const dt of TIMES) {
    const [x, y, r] = at(q, e, dt);
    const h = Math.asinh(y / (axis * Math.sqrt(e * e - 1)));
    near(e * Math.sinh(h) - h, n * dt, 1e-8 * (1 + Math.abs(n * dt)), `dt=${dt}`);
    near(x, axis * (e - Math.cosh(h)), 1e-8 * Math.max(1, r));
  }
});

// The design asks for agreement within 1e-6 AU. No correct solver can do that: the orbits with
// e = 1 -+ 1e-8 really are 4e-6 to 3e-4 AU from the parabola after 100 years (q 5 to 0.05 AU).
const seam = (q, de) => {
  const p = at(q, 1, 36525);
  return Math.max(...[1 - de, 1 + de].map((e) => {
    const s = at(q, e, 36525);
    return Math.hypot(s[0] - p[0], s[1] - p[1]);
  }));
};

test('no seam at e = 1: the difference vanishes in proportion to e - 1', () => {
  for (const q of [0.05, 1, 5]) near(seam(q, 1e-8) / seam(q, 1e-10), 100, 0.5, `q=${q}`);
});

test('extreme orbits converge', () => {
  for (const [q, e, dt] of [[0.005, 1.2, 36525], [0.005, 0.99999, 36525], [30, 0.0001, 1e6], [0.01, 6, 1e5]]) {
    const [x, y, r] = at(q, e, dt);
    assert.ok(Number.isFinite(x + y + r), `${q} ${e}`);
    near(Math.hypot(x, y), r, 1e-7 * r);
    // The conic equation holds whatever the time.
    near(r + e * x, q * (1 + e), 1e-6 * r);
  }
});

test('orientation of the elements', () => {
  const set = { q: 1, e: 0, i: 90, node: 90, peri: 0, tpJd: 100 };
  const p = elementsToEcliptic(set, 100, [0, 0, 0]);
  near(p[0], 0, 1e-12);
  near(p[1], 1, 1e-12);
  const quarter = elementsToEcliptic(set, 100 + Math.PI / 2 / GAUSS_K, [0, 0, 0]);
  near(quarter[2], 1, 1e-9);
});
