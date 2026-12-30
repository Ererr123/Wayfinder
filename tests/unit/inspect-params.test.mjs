import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_ENTER_FOV,
  autoEnterFovFor,
  buildInspectParams,
  hashSeed,
} from '../../src/js/astro/inspect-params.js';
import { bvToKelvin, spectralToBv, starRgb } from '../../src/js/astro/star-color.js';
import { BODIES } from '../../src/js/data/bodies.js';

const near = (a, b, tol = 1e-6, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);

test('hashSeed is deterministic and in [0, 1)', () => {
  const s1 = hashSeed('star:27989');
  const s2 = hashSeed('star:27989');
  const s3 = hashSeed('star:32349');
  assert.equal(s1, s2);
  assert.notEqual(s1, s3);
  for (const key of ['', 'a', 'M31', 'C/2023 A3', null, undefined]) {
    const h = hashSeed(key);
    assert.ok(h >= 0 && h < 1, `hashSeed(${String(key)}) = ${h}`);
  }
});

test('autoEnterFovFor scales and clamps within [MIN, MAX]', () => {
  assert.equal(autoEnterFovFor(null, 1), null);
  assert.equal(autoEnterFovFor({ kind: 'pin', id: 'p1' }, 1), null);
  assert.equal(autoEnterFovFor({ kind: 'body', id: 'jupiter' }, 0), null);
  assert.equal(autoEnterFovFor({ kind: 'body', id: 'jupiter' }, NaN), null);

  near(autoEnterFovFor({ kind: 'body', id: 'jupiter' }, 0.1), 0.1 * AUTO_ENTER_FOV.FACTOR);
  assert.equal(autoEnterFovFor({ kind: 'body', id: 'moon' }, 2.0), AUTO_ENTER_FOV.MAX);
  assert.equal(autoEnterFovFor({ kind: 'body', id: 'mercury' }, 0.001), AUTO_ENTER_FOV.MIN);
});

test('buildInspectParams returns null for missing selection or entries', () => {
  assert.equal(buildInspectParams(null), null);
  assert.equal(buildInspectParams({ kind: 'pin', id: '1' }), null);
  assert.equal(buildInspectParams({ kind: 'unknown', id: 'x' }), null);
  assert.equal(buildInspectParams({ kind: 'star', id: 1 }, { catalog: { getStar: () => null } }), null);
  assert.equal(buildInspectParams({ kind: 'body', id: 'mars' }, { ephemeris: { byId: () => null } }), null);
  assert.equal(buildInspectParams({ kind: 'smallbody', id: 'x' }, { smallBodies: { byId: () => null } }), null);
  assert.equal(buildInspectParams({ kind: 'dso', id: 'M31' }, { dsoEntry: null }), null);
});

test('star with known distance derives luminosity, radius, and Betelgeuse-style boiling cells', () => {
  const betelgeuse = {
    id: 27989,
    name: 'Betelgeuse',
    designation: 'α Ori',
    spect: 'M1-2Ia-ab',
    ci: 1.85,
    mag: 0.45,
    distPc: 152.7,
    absMag: -5.47,
    lum: 126000,
  };
  const res = buildInspectParams(
    { kind: 'star', id: 10 },
    { catalog: { getStar: () => betelgeuse } },
  );

  assert.equal(res.kind, 'star');
  assert.equal(res.title, 'Betelgeuse');
  assert.equal(res.model.type, 'star');
  assert.equal(res.model.spectralClass, 'M');
  assert.equal(res.model.lumClass, 'Ia');
  assert.equal(res.model.lumGroup, 'supergiant');
  assert.equal(res.model.bv, 1.85);
  assert.equal(res.model.bvDerived, false);
  near(res.model.tempK, bvToKelvin(1.85));
  assert.deepEqual(res.model.rgb, starRgb(1.85, 'M1-2Ia-ab', [0, 0, 0]));
  assert.equal(res.model.radiusEstimated, false);
  near(res.model.radiusSolar, Math.sqrt(126000) * (5778 / res.model.tempK) ** 2, 1e-6);
  assert.match(res.scaleNote, /Sun radius/);
  assert.ok(res.model.cellScale < 2.6, `cellScale=${res.model.cellScale}`);
  assert.equal(res.model.cellContrast, 0.55);
  assert.equal(res.model.coronaStrength, 0.85);
  assert.equal(res.model.limbDarkening, 0.65);
  assert.equal(res.model.seed, hashSeed('star:27989'));
});

test('star missing distance and ci estimates radius honestly and leaves unknown facts as —', () => {
  const faint = {
    id: 999999,
    name: null,
    designation: 'HD 12345',
    spect: 'B8V',
    ci: null,
    mag: 7.5,
    distPc: null,
    absMag: null,
    lum: null,
  };
  const res = buildInspectParams(
    { kind: 'star', id: 42 },
    { catalog: { getStar: () => faint } },
  );

  assert.equal(res.title, 'HD 12345');
  assert.equal(res.model.spectralClass, 'B');
  assert.equal(res.model.lumClass, 'V');
  assert.equal(res.model.bvDerived, true);
  near(res.model.bv, spectralToBv('B8V'));
  assert.equal(res.model.lumSolar, null);
  assert.equal(res.model.radiusEstimated, true);
  assert.equal(res.scaleNote, 'Size estimated from spectral class');
  assert.ok(res.model.cellScale > 8);
  assert.equal(res.model.spotStrength, 0.03);

  const byLabel = Object.fromEntries(res.facts.map((f) => [f.label, f.value]));
  assert.equal(byLabel.Distance, '—');
  assert.equal(byLabel.Luminosity, '—');
  assert.equal(byLabel.Radius, '—');

  // When both ci and spect are missing, Temperature fact must not be fabricated.
  const bare = buildInspectParams(
    { kind: 'star', id: 43 },
    { catalog: { getStar: () => ({ id: 43, mag: null, ci: null, spect: null, distPc: null }) } },
  );
  const bareFacts = Object.fromEntries(bare.facts.map((f) => [f.label, f.value]));
  assert.equal(bareFacts.Temperature, '—');
  assert.equal(bareFacts['Spectral type'], '—');
  assert.equal(bareFacts.Magnitude, '—');
  assert.equal(bare.model.bv, 0.65);
});

test('white dwarf spectral class D is recognized', () => {
  const wd = { id: 500, name: 'Sirius B', spect: 'DA2', ci: -0.03, mag: 8.44, distPc: 2.64 };
  const res = buildInspectParams({ kind: 'star', id: 500 }, { catalog: { getStar: () => wd } });
  assert.equal(res.model.spectralClass, 'D');
  assert.equal(res.model.lumGroup, 'white_dwarf');
  assert.equal(res.model.radiusEstimated, false);
  assert.ok(res.model.radiusSolar < 0.05);
});

test('sun lands on Solar System orrery and exposes star globe with exact solar constants', () => {
  const res = buildInspectParams(
    { kind: 'body', id: 'sun' },
    { ephemeris: { byId: () => ({ id: 'sun', name: 'Sun', distAu: 1.0, mag: -26.74 }) } },
  );
  assert.equal(res.kind, 'body');
  assert.equal(res.model.type, 'system');
  assert.equal(res.model.isSolarSystem, true);
  assert.equal(res.model.planets.length, 9);
  const starView = res.views.find((v) => v.id === 'globe');
  assert.ok(starView);
  assert.equal(starView.model.type, 'star');
  assert.equal(starView.model.tempK, 5778);
  assert.equal(starView.model.radiusSolar, 1);
  assert.equal(starView.model.spectralClass, 'G');
  assert.equal(starView.model.cellScale, 5.8);
  assert.equal(starView.model.coronaStrength, 0.55);
  assert.equal(res.facts.length, 5);
});

test('planets, Saturn rings, Jupiter moons, and Earth Moon map correctly', () => {
  const saturnDef = BODIES.find((b) => b.id === 'saturn');
  const saturn = buildInspectParams(
    { kind: 'body', id: 'saturn' },
    {
      ephemeris: {
        byId: () => ({
          id: 'saturn',
          name: 'Saturn',
          parent: null,
          distAu: 9.5,
          mag: 0.6,
          litFraction: 0.99,
          polarRatio: saturnDef.polarKm / saturnDef.eqKm,
          toSun: [3, 4, 0],
          bodyToEqj: new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
          ringTiltDeg: 14.2,
        }),
      },
    },
  );
  assert.equal(saturn.model.type, 'body');
  assert.equal(saturn.model.kindIndex, 4);
  assert.equal(saturn.model.hasRings, true);
  assert.equal(saturn.model.ringTiltDeg, 14.2);
  assert.equal(saturn.model.isMoon, false);
  near(saturn.model.toSun[0], 0.6);
  near(saturn.model.toSun[1], 0);
  near(saturn.model.toSun[2], -0.8);
  assert.ok(saturn.facts.some((f) => f.label === 'Ring tilt'));

  const jupiter = buildInspectParams(
    { kind: 'body', id: 'jupiter' },
    {
      ephemeris: {
        byId: () => ({
          id: 'jupiter', name: 'Jupiter', parent: null, distAu: 5.2, mag: -2.5,
          toSun: [1, 0, 0], bodyToEqj: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        }),
      },
    },
  );
  assert.equal(jupiter.model.kindIndex, 3);
  assert.deepEqual(jupiter.model.moons.map((m) => m.id), ['io', 'europa', 'ganymede', 'callisto']);

  const moon = buildInspectParams(
    { kind: 'body', id: 'moon' },
    {
      ephemeris: {
        byId: () => ({ id: 'moon', name: 'Moon', parent: null, distAu: 0.00257, mag: -12.1, toSun: [0, 1, 0] }),
      },
    },
  );
  assert.equal(moon.model.isMoon, true);
  assert.equal(moon.model.kindIndex, -1);

  const io = buildInspectParams(
    { kind: 'body', id: 'io' },
    { ephemeris: { byId: () => ({ id: 'io', name: 'Io', parent: 'jupiter', toSun: [1, 0, 0] }) } },
  );
  assert.equal(io.model.isMoon, true);
  assert.equal(io.model.kindIndex, 8);
});

test('smallbody orthogonalizes velocityHint and computes comet activity', () => {
  const comet = buildInspectParams(
    { kind: 'smallbody', id: 'C/2023 A3' },
    {
      smallBodies: {
        byId: () => ({
          id: 'C/2023 A3',
          name: 'Tsuchinshan–ATLAS',
          type: 'comet',
          sunDistAu: 0.5,
          distAu: 0.7,
          mag: 1.5,
          phaseAngleDeg: 110,
          toSun: [1, 0, 0],
          vel: [0.5, 0.5, 0],
        }),
      },
    },
  );
  assert.equal(comet.model.type, 'smallbody');
  assert.equal(comet.model.isComet, true);
  near(comet.model.activity, 2.2); // 1 / max(0.25, 0.25) = 4 clamped to 2.2
  const dot = comet.model.velocityHint.reduce((s, v, i) => s + v * comet.model.toSun[i], 0);
  near(dot, 0, 1e-9, 'velocityHint must be perpendicular to toSun');
  near(Math.hypot(...comet.model.velocityHint), 1, 1e-9);

  // Parallel velocity still yields a valid perpendicular unit vector.
  const asteroid = buildInspectParams(
    { kind: 'smallbody', id: 'ceres' },
    {
      smallBodies: {
        byId: () => ({
          id: 'ceres', name: 'Ceres', type: 'asteroid', sunDistAu: 2.77,
          toSun: [0, 0, 1], vel: [0, 0, 2],
        }),
      },
    },
  );
  assert.equal(asteroid.model.isComet, false);
  assert.equal(asteroid.model.activity, 0);
  const dot2 = asteroid.model.velocityHint.reduce((s, v, i) => s + v * asteroid.model.toSun[i], 0);
  near(dot2, 0, 1e-9);
  near(Math.hypot(...asteroid.model.velocityHint), 1, 1e-9);
});

test('dso descriptor clamps axisRatio and preserves deterministic seed', () => {
  const m31 = buildInspectParams(
    { kind: 'dso', id: 'M31' },
    {
      dsoEntry: {
        id: 'M31',
        name: 'Andromeda Galaxy',
        type: 'spiral',
        con: 'And',
        maj: 177.83,
        min: 69.66,
        pa: 35,
        mag: 3.44,
        distPc: 765000,
      },
    },
  );
  assert.equal(m31.title, 'Andromeda Galaxy');
  assert.equal(m31.model.type, 'dso');
  assert.equal(m31.model.dsoType, 'spiral');
  near(m31.model.axisRatio, 69.66 / 177.83, 1e-6);
  assert.equal(m31.model.paDeg, 35);
  assert.equal(m31.model.seed, hashSeed('dso:M31'));

  const edgeOn = buildInspectParams(
    { kind: 'dso', id: 'NGC4565' },
    { dsoEntry: { id: 'NGC4565', type: 'spiral', maj: 100, min: 1, pa: null, mag: null, distPc: null } },
  );
  assert.equal(edgeOn.model.axisRatio, 0.12);
  assert.equal(edgeOn.model.paDeg, 0);
  const facts = Object.fromEntries(edgeOn.facts.map((f) => [f.label, f.value]));
  assert.equal(facts.Distance, '—');
  assert.equal(facts.Magnitude, '—');
});
