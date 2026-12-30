import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  FAMOUS_BINARIES,
  PLANET_MOONS,
  SOLAR_SYSTEM_PLANETS,
  getPlanetMoons,
  hasRealMoons,
  lookupStarSystem,
  moonFacts,
} from '../../src/js/data/systems.js';
import { buildInspectParams } from '../../src/js/astro/inspect-params.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('exoplanets.json contains full real NASA Exoplanet Archive snapshot', () => {
  const raw = JSON.parse(readFileSync(join(ROOT, 'public/data/systems/exoplanets.json'), 'utf8'));
  assert.ok(raw.hostCount >= 4000, `expected >=4000 hosts, got ${raw.hostCount}`);
  assert.ok(raw.planetCount >= 5500, `expected >=5500 planets, got ${raw.planetCount}`);
  assert.ok(raw.matchedHyghosts >= 500, `expected >=500 HYG matches, got ${raw.matchedHyghosts}`);
  const trappist = raw.hosts.find((h) => h.n === 'TRAPPIST-1');
  assert.ok(trappist, 'TRAPPIST-1 present');
  assert.equal(trappist.p.length, 7);
  assert.ok(Number.isFinite(trappist.d) && trappist.d > 10 && trappist.d < 15, `TRAPPIST-1 distPc=${trappist.d}`);

  const dso = JSON.parse(readFileSync(join(ROOT, 'public/data/deep-sky/objects.json'), 'utf8'));
  const byId = new Map(dso.objects.map((o) => [o.id, o]));
  assert.equal(byId.get('M31').distPc, 778000);
  assert.equal(byId.get('M42').distPc, 412);
  assert.ok(byId.get('M13').distPc > 6000);
  assert.ok(byId.get('NGC869').distPc > 1800);

  const moons = JSON.parse(readFileSync(join(ROOT, 'public/data/systems/moons.json'), 'utf8'));
  assert.ok(moons.totalMoons >= 400, `expected >=400 moons, got ${moons.totalMoons}`);
  assert.ok(moons.counts.jupiter >= 100, `expected >=100 Jupiter moons, got ${moons.counts.jupiter}`);
  assert.ok(moons.counts.saturn >= 250, `expected >=250 Saturn moons, got ${moons.counts.saturn}`);
  assert.ok(moons.counts.uranus >= 25, `expected >=25 Uranus moons, got ${moons.counts.uranus}`);
  assert.ok(moons.counts.neptune >= 16, `expected >=16 Neptune moons, got ${moons.counts.neptune}`);
  assert.equal(moons.counts.pluto, 5);

  // Kepler's third law finds a value read from the wrong column. GM in km^3/s^2 (JPL).
  const GM = { earth: 398600, mars: 42828, jupiter: 126686534, saturn: 37931187, uranus: 5793939, neptune: 6836529, pluto: 975 };
  for (const [planet, rows] of Object.entries(moons.planets)) {
    for (const m of rows) {
      const days = (2 * Math.PI * Math.sqrt(m.a ** 3 / GM[planet])) / 86400;
      assert.ok(Math.abs(Math.abs(m.p) / days - 1) < 0.06, `${planet} ${m.n}: ${m.p} d, expected about ${days.toFixed(2)}`);
    }
  }
});

test('a moon card leaves out what is not known', () => {
  const labels = (m) => moonFacts(m).map((f) => f.label);
  assert.deepEqual(labels({ radiusKm: null, periodDays: null, smaKm: 117059 }), ['Semi-major axis']);
  assert.deepEqual(labels({ radiusKm: 33, periodDays: 0.295 }), ['Diameter', 'Orbital period']);
});

test('famous binaries and planetary moons are populated with real data', () => {
  assert.ok(FAMOUS_BINARIES.length >= 8);
  assert.equal(SOLAR_SYSTEM_PLANETS.length, 9);
  assert.ok(hasRealMoons('saturn'));
  assert.equal(PLANET_MOONS.saturn.length, 11);
  assert.ok(getPlanetMoons('saturn').some((m) => m.id === 'titan'));
  assert.ok(getPlanetMoons('saturn').some((m) => m.id === 'mimas'));
  assert.ok(getPlanetMoons('saturn').some((m) => m.id === 'tethys'));
  assert.ok(getPlanetMoons('saturn').some((m) => m.id === 'dione'));
  assert.ok(getPlanetMoons('saturn').some((m) => m.id === 'hyperion'));
  assert.ok(getPlanetMoons('saturn').some((m) => m.id === 'phoebe' && m.periodDays < 0));
  assert.equal(PLANET_MOONS.uranus.length, 6);
  assert.equal(PLANET_MOONS.neptune.length, 4);
  assert.ok(getPlanetMoons('neptune').some((m) => m.id === 'triton' && m.periodDays < 0));
  assert.equal(PLANET_MOONS.pluto.length, 5);
  assert.ok(getPlanetMoons('pluto').some((m) => m.id === 'charon'));
  assert.ok(getPlanetMoons('mars').some((m) => m.id === 'phobos'));
  assert.equal(PLANET_MOONS.jupiter.length, 7);

  const sirius = lookupStarSystem({ hip: 32349, name: 'Sirius' });
  assert.ok(sirius && sirius.companions[0].name === 'Sirius B');

  const alphaCen = lookupStarSystem({ hip: 71683, name: 'Rigil Kentaurus' });
  assert.ok(alphaCen && alphaCen.companions.length === 2);
});

test('solitary stars show honest empty catalog note with zero simulated planets', () => {
  const params = buildInspectParams(
    { kind: 'star', id: 99999 },
    {
      catalog: {
        getStar: () => ({ id: 99999, hip: null, hd: null, name: 'Fake Lonely', mag: 8.1, ci: 0.65, spect: 'G2V', distPc: 50 }),
      },
    },
  );
  assert.equal(params.model.type, 'star');
  assert.equal(params.views, undefined);
  assert.match(params.catalogNote, /No confirmed exoplanets or companions/i);
});
