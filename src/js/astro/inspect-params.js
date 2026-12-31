// Builds pure, structured 3D-inspection descriptors from Wayfinder's catalog, ephemeris,
// small-body, and deep-sky entries. Zero external dependencies; never fabricates unknown facts.
import { BODIES, SATURN_RINGS } from '../data/bodies.js';
import { EXOTIC_TYPE_LABELS } from '../data/exotics.js';
import { getClusterMembers, getStarNeighborhood, getStarNeighborhoodAtCoords } from '../data/neighborhood.js';
import {
  MOON_CATALOG_NOTES, SOLAR_SYSTEM_PLANETS, getPlanetMoons, hasRealMoons, lookupStarSystem,
} from '../data/systems.js';
import { bvToKelvin, spectralToBv, starRgb } from './star-color.js';
import { pcToLy } from './units.js';

const PLANET_DEFS = BODIES.filter((b) => b.id !== 'sun' && b.id !== 'moon');
const BODIES_BY_ID = new Map(BODIES.map((b) => [b.id, b]));
const SOLAR_TEMP_K = 5778;
const SUN_ABS_MAG = 4.85;
const FALLBACK_BV = 0.65;

const DSO_TYPE_NAMES = Object.freeze({
  spiral: 'Spiral galaxy',
  elliptical: 'Elliptical galaxy',
  lenticular: 'Lenticular galaxy',
  starcloud: 'Star cloud',
  globular: 'Globular cluster',
  open: 'Open cluster',
  nebula: 'Nebula',
  reflection: 'Reflection nebula',
  planetary: 'Planetary nebula',
  remnant: 'Supernova remnant',
  dark: 'Dark nebula',
  stars: 'Stars',
});

export const AUTO_ENTER_FOV = Object.freeze({
  FACTOR: 0.28,
  MIN: 0.0025,
  MAX: 0.08,
});

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// Deterministic FNV-1a 32-bit string hash normalized to [0, 1).
export function hashSeed(str) {
  const s = String(str ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x100000000;
}

// Tight zoom threshold (deg) below which scrolling further may auto-enter 3D orbit view.
export function autoEnterFovFor(selection, framingFov) {
  if (!selection || !selection.kind || selection.kind === 'pin') return null;
  if (!Number.isFinite(framingFov) || framingFov <= 0) return null;
  return clamp(framingFov * AUTO_ENTER_FOV.FACTOR, AUTO_ENTER_FOV.MIN, AUTO_ENTER_FOV.MAX);
}

function normVec3(v, fallback = [1, 0, 0]) {
  if (v && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])) {
    const len = Math.hypot(v[0], v[1], v[2]);
    if (len > 1e-12) return [v[0] / len, v[1] / len, v[2] / len];
  }
  return [fallback[0], fallback[1], fallback[2]];
}

// Returns a unit vector perpendicular to `against`, derived from `v` when non-parallel.
function orthogonalize(v, against) {
  const n = normVec3(against, [1, 0, 0]);
  if (v && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])) {
    const dot = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    const px = v[0] - dot * n[0];
    const py = v[1] - dot * n[1];
    const pz = v[2] - dot * n[2];
    const len = Math.hypot(px, py, pz);
    if (len > 1e-12) return [px / len, py / len, pz / len];
  }
  // Fallback perpendicular axis when velocity is missing or parallel to the Sun line.
  const ax = Math.abs(n[2]) < 0.9 ? 0 : 1;
  const az = Math.abs(n[2]) < 0.9 ? 1 : 0;
  const cx = n[1] * az;
  const cy = n[2] * ax - n[0] * az;
  const cz = -n[1] * ax;
  const len = Math.hypot(cx, cy, cz) || 1;
  return [cx / len, cy / len, cz / len];
}

const WHITE_DWARF_RE = /^D[ABCOQXZ]?/;
const WOLF_RAYET_RE = /^W[NCO]?/;
const MK_RE = /^(esd|usd|sd|[dgc])?([OBAFGKML])/;
const LUM_SUFFIX_RE = /(VII|VI|III|IV|II|Ia-ab|Ia-Iab|Iab|Ia|Ib|I|V)(?=$|[^A-Za-z])/;

function lumGroupFor(lumClass, prefix) {
  if (lumClass === 'D' || lumClass === 'VII') return 'white_dwarf';
  if (lumClass && /^I(?!V|I)/.test(lumClass)) return 'supergiant';
  if (lumClass === 'II' || lumClass === 'III') return 'giant';
  if (lumClass === 'IV' || lumClass === 'V' || lumClass === 'VI') return 'main_sequence';
  if (prefix === 'c') return 'supergiant';
  if (prefix === 'g') return 'giant';
  return 'main_sequence';
}

function parseSpectral(spect) {
  if (typeof spect !== 'string') return { spectralClass: null, lumClass: null, lumGroup: 'main_sequence' };
  const trimmed = spect.trim();
  if (!trimmed) return { spectralClass: null, lumClass: null, lumGroup: 'main_sequence' };

  if (WHITE_DWARF_RE.test(trimmed)) {
    return { spectralClass: 'D', lumClass: 'D', lumGroup: 'white_dwarf' };
  }
  if (WOLF_RAYET_RE.test(trimmed)) {
    return { spectralClass: 'W', lumClass: null, lumGroup: 'main_sequence' };
  }

  const m = MK_RE.exec(trimmed);
  if (!m) return { spectralClass: null, lumClass: null, lumGroup: 'main_sequence' };

  const prefix = m[1] || null;
  const spectralClass = m[2];
  const rest = trimmed.slice(m[0].length);
  const lm = LUM_SUFFIX_RE.exec(rest);
  let lumClass = lm ? lm[1] : null;
  if (lumClass && /^I(?!V|I)/.test(lumClass)) {
    if (lumClass.startsWith('Ia')) lumClass = 'Ia';
    else if (lumClass.startsWith('Ib')) lumClass = 'Ib';
    else lumClass = 'I';
  }
  return { spectralClass, lumClass, lumGroup: lumGroupFor(lumClass, prefix) };
}

const SUPERGIANT_RADIUS = { O: 35, B: 35, A: 80, F: 120, G: 200, K: 350, M: 700, L: 200, W: 5 };
const GIANT_RADIUS = { O: 12, B: 10, A: 4, F: 6, G: 10, K: 25, M: 60, L: 20, W: 3 };
const MAIN_SEQ_RADIUS = { O: 8, B: 3.5, A: 1.8, F: 1.3, G: 1.0, K: 0.75, M: 0.35, L: 0.12, W: 2.5 };

function estimateRadiusSolar(spectralClass, lumGroup) {
  if (lumGroup === 'white_dwarf' || spectralClass === 'D') return 0.012;
  const cls = spectralClass || 'G';
  if (lumGroup === 'supergiant') return SUPERGIANT_RADIUS[cls] ?? 200;
  if (lumGroup === 'giant') return GIANT_RADIUS[cls] ?? 10;
  return MAIN_SEQ_RADIUS[cls] ?? 1.0;
}

const BASE_SURFACE = {
  O: { cellScale: 9.2, cellContrast: 0.13, spotStrength: 0.03, coronaStrength: 0.68, limbDarkening: 0.34 },
  B: { cellScale: 8.8, cellContrast: 0.15, spotStrength: 0.03, coronaStrength: 0.64, limbDarkening: 0.36 },
  A: { cellScale: 8.2, cellContrast: 0.18, spotStrength: 0.06, coronaStrength: 0.56, limbDarkening: 0.42 },
  F: { cellScale: 6.8, cellContrast: 0.23, spotStrength: 0.12, coronaStrength: 0.50, limbDarkening: 0.49 },
  G: { cellScale: 5.5, cellContrast: 0.28, spotStrength: 0.22, coronaStrength: 0.45, limbDarkening: 0.55 },
  K: { cellScale: 4.2, cellContrast: 0.36, spotStrength: 0.36, coronaStrength: 0.52, limbDarkening: 0.61 },
  M: { cellScale: 3.4, cellContrast: 0.44, spotStrength: 0.44, coronaStrength: 0.60, limbDarkening: 0.65 },
  L: { cellScale: 3.0, cellContrast: 0.48, spotStrength: 0.48, coronaStrength: 0.42, limbDarkening: 0.68 },
  W: { cellScale: 7.5, cellContrast: 0.22, spotStrength: 0.05, coronaStrength: 0.90, limbDarkening: 0.32 },
  D: { cellScale: 10.5, cellContrast: 0.12, spotStrength: 0.02, coronaStrength: 0.32, limbDarkening: 0.38 },
};

function starSurfaceParams(spectralClass, lumGroup) {
  const base = BASE_SURFACE[spectralClass] || BASE_SURFACE.G;
  const isEvolvedCool =
    (spectralClass === 'M' || spectralClass === 'K') &&
    (lumGroup === 'supergiant' || lumGroup === 'giant');
  if (lumGroup === 'supergiant' && (spectralClass === 'M' || spectralClass === 'K')) {
    return {
      cellScale: spectralClass === 'M' ? 2.1 : 2.3,
      cellContrast: spectralClass === 'M' ? 0.55 : 0.48,
      spotStrength: 0.42,
      coronaStrength: spectralClass === 'M' ? 0.85 : 0.78,
      limbDarkening: spectralClass === 'M' ? 0.65 : 0.62,
    };
  }
  if (isEvolvedCool) {
    return {
      cellScale: spectralClass === 'M' ? 2.4 : 2.7,
      cellContrast: spectralClass === 'M' ? 0.48 : 0.40,
      spotStrength: 0.40,
      coronaStrength: 0.68,
      limbDarkening: base.limbDarkening,
    };
  }
  return { ...base };
}

function fmtInt(n) {
  return Math.round(n).toLocaleString('en-US');
}

function fmtSolar(x) {
  if (!Number.isFinite(x) || x <= 0) return '—';
  if (x >= 1000) return `${fmtInt(x)}`;
  if (x >= 10) return x.toFixed(0);
  if (x >= 0.1) return x.toFixed(2);
  if (x >= 0.01) return x.toFixed(3);
  return x.toExponential(1);
}

function fmtDistanceLy(distPc) {
  if (!Number.isFinite(distPc) || distPc <= 0) return '—';
  const ly = pcToLy(distPc);
  if (ly >= 1000) return `${fmtInt(ly)} ly`;
  if (ly >= 10) return `${ly.toFixed(1)} ly`;
  return `${ly.toFixed(2)} ly`;
}

function fmtRadiusScale(radiusSolar) {
  if (radiusSolar >= 10) return `~${fmtInt(radiusSolar)}× Sun radius`;
  if (radiusSolar >= 1) return `~${radiusSolar.toFixed(1)}× Sun radius`;
  if (radiusSolar >= 0.05) return `~${radiusSolar.toFixed(2)}× Sun radius`;
  return `~${radiusSolar.toFixed(3)}× Sun radius`;
}

function buildStarParams(selection, catalog) {
  const star = catalog?.getStar?.(selection.id);
  if (!star) return null;

  const hasCi = Number.isFinite(star.ci);
  const specBv = spectralToBv(star.spect);
  const bvKnown = hasCi || specBv !== null;
  const bv = hasCi ? star.ci : (specBv ?? FALLBACK_BV);
  const bvDerived = !hasCi;
  const tempK = bvToKelvin(bv);
  const rgb = starRgb(hasCi ? star.ci : null, star.spect, [1, 1, 1]);

  const { spectralClass, lumClass, lumGroup } = parseSpectral(star.spect);

  const distKnown = Number.isFinite(star.distPc) && star.distPc > 0;
  let lumSolar = null;
  if (Number.isFinite(star.lum) && star.lum > 0) {
    lumSolar = star.lum;
  } else {
    const absMag = Number.isFinite(star.absMag)
      ? star.absMag
      : (distKnown && Number.isFinite(star.mag)
        ? star.mag - 5 * Math.log10(star.distPc / 10)
        : null);
    if (absMag !== null) lumSolar = 10 ** (0.4 * (SUN_ABS_MAG - absMag));
  }

  let radiusSolar;
  let radiusEstimated;
  if (bvKnown && lumSolar !== null && Number.isFinite(tempK) && tempK > 0) {
    radiusSolar = Math.sqrt(lumSolar) * (SOLAR_TEMP_K / tempK) ** 2;
    radiusEstimated = false;
  } else {
    radiusSolar = estimateRadiusSolar(spectralClass, lumGroup);
    radiusEstimated = true;
  }

  const scaleNote = radiusEstimated
    ? (spectralClass ? 'Size estimated from spectral class' : 'Illustrative size (no distance or spectral class)')
    : fmtRadiusScale(radiusSolar);

  const surface = starSurfaceParams(spectralClass, lumGroup);
  const starId = star.id ?? selection.id;
  const title = star.name || star.designation || `Star ${starId}`;
  const subParts = [];
  if (star.name && star.designation) subParts.push(star.designation);
  if (star.spect) subParts.push(star.spect);
  else subParts.push('Star');
  const subtitle = subParts.join(' · ');

  const facts = [
    { label: 'Spectral type', value: star.spect || '—' },
    { label: 'Temperature', value: bvKnown ? `~${fmtInt(tempK)} K` : '—' },
    { label: 'Magnitude', value: Number.isFinite(star.mag) ? star.mag.toFixed(2) : '—' },
    { label: 'Distance', value: fmtDistanceLy(star.distPc) },
    { label: 'Luminosity', value: lumSolar !== null ? `${fmtSolar(lumSolar)} L☉` : '—' },
    { label: 'Radius', value: !radiusEstimated ? `${fmtSolar(radiusSolar)} R☉` : '—' },
  ];

  const sys = lookupStarSystem(star);
  const nbr = distKnown ? getStarNeighborhood(selection.id, catalog) : null;
  const spaceModel = nbr ? { type: 'neighborhood', mode: 'space', id: `star:${selection.id}`, ...nbr } : null;
  const starModel = {
    type: 'star',
    starId,
    spectralClass,
    lumClass,
    lumGroup,
    bv,
    bvDerived,
    tempK,
    tempDerived: true,
    rgb,
    lumSolar,
    radiusSolar,
    radiusEstimated,
    ...surface,
    seed: hashSeed(`star:${starId}`),
  };

  if (sys) {
    const exoCount = sys.exoplanets.length;
    const compCount = sys.companions.length;
    const sysFacts = [...facts];
    if (exoCount > 0) sysFacts.push({ label: 'Confirmed planets', value: String(exoCount) });
    if (compCount > 0) sysFacts.push({ label: 'Companions', value: String(compCount) });
    const sysModel = {
      type: 'system',
      mode: 'star-system',
      id: `star:${starId}`,
      hostName: title,
      hostSubtitle: subtitle,
      hostFacts: facts,
      hostTempK: tempK,
      starRgb: rgb,
      lumSolar: sys.exoHost?.lumSolar ?? lumSolar,
      planets: sys.exoplanets,
      companions: sys.companions,
      isSolarSystem: false,
    };
    const countLabel = [
      exoCount > 0 ? `${exoCount} confirmed planet${exoCount === 1 ? '' : 's'}` : null,
      compCount > 0 ? `${compCount} companion${compCount === 1 ? '' : 's'}` : null,
    ].filter(Boolean).join(' · ');
    const views = [
      { id: 'system', label: 'System', model: sysModel },
      { id: 'globe', label: 'Star', model: starModel },
      ...(spaceModel ? [{ id: 'space', label: 'Space', model: spaceModel }] : []),
    ];
    return {
      kind: 'star',
      id: selection.id,
      title,
      subtitle,
      facts: sysFacts,
      scaleNote: `${countLabel} · Orbit distances log-scaled; sizes exaggerated`,
      defaultView: 'system',
      views,
      model: sysModel,
    };
  }

  if (spaceModel) {
    return {
      kind: 'star',
      id: selection.id,
      title,
      subtitle,
      facts,
      scaleNote,
      catalogNote: 'No confirmed exoplanets or companions in catalog.',
      defaultView: 'globe',
      views: [
        { id: 'globe', label: 'Star', model: starModel },
        { id: 'space', label: 'Space', model: spaceModel },
      ],
      model: starModel,
    };
  }

  return {
    kind: 'star',
    id: selection.id,
    title,
    subtitle,
    facts,
    scaleNote,
    catalogNote: 'No confirmed exoplanets or companions in catalog.',
    model: starModel,
  };
}

function buildBodyParams(selection, ephemeris, catalog = null, smallBodyElements = null) {
  if (selection.id === 'earth') {
    const earthModel = {
      type: 'body',
      bodyId: 'earth',
      kindIndex: 2,
      eqKm: 6378.137,
      polarRatio: 0.9966,
      toSun: [0.65, 0.25, 0.72],
      bodyToEqj: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      hasRings: false,
      ringTiltDeg: 23.44,
      moons: [],
      isMoon: false,
      seed: hashSeed('body:earth'),
    };
    const moonsModel = {
      type: 'system',
      mode: 'planet-moons',
      bodyId: 'earth',
      hostName: 'Earth',
      bodyModel: earthModel,
      moons: getPlanetMoons('earth'),
    };
    return {
      kind: 'body',
      id: 'earth',
      title: 'Earth',
      subtitle: 'Terrestrial planet',
      facts: [
        { label: 'Diameter', value: '12,756 km' },
        { label: 'Atmosphere', value: 'N₂ / O₂' },
        { label: 'Moons', value: '1 (Moon)' },
      ],
      scaleNote: '2K CC BY 4.0 day map, night city lights, cloud deck & ocean glint',
      defaultView: 'globe',
      views: [
        { id: 'globe', label: 'Globe', model: earthModel },
        { id: 'moons', label: 'Moons', model: moonsModel },
      ],
      model: earthModel,
    };
  }
  const b = ephemeris?.byId?.(selection.id);
  if (!b) return null;

  const id = selection.id;
  const def = BODIES_BY_ID.get(id) || null;
  const eqKm = def?.eqKm ?? (Number.isFinite(b.radiusKm) ? b.radiusKm : null);
  const diamStr = eqKm !== null ? `${fmtInt(eqKm * 2)} km` : '—';
  const distStr = Number.isFinite(b.distAu) && b.distAu > 0 ? `${b.distAu.toFixed(3)} AU` : '—';
  const magStr = Number.isFinite(b.mag) ? b.mag.toFixed(2) : '—';

  if (id === 'sun') {
    const bv = def?.bv ?? 0.656;
    const rgb = starRgb(bv, 'G2V', [1, 1, 1]);
    const sunFacts = [
      { label: 'Diameter', value: diamStr },
      { label: 'Distance', value: distStr },
      { label: 'Magnitude', value: magStr },
      { label: 'Type', value: 'G2V main-sequence star' },
    ];
    const starModel = {
      type: 'star',
      starId: 'sun',
      spectralClass: 'G',
      lumClass: 'V',
      lumGroup: 'main_sequence',
      bv,
      bvDerived: false,
      tempK: SOLAR_TEMP_K,
      tempDerived: false,
      rgb,
      lumSolar: 1,
      radiusSolar: 1,
      radiusEstimated: false,
      cellScale: 5.8,
      cellContrast: 0.28,
      spotStrength: 0.22,
      coronaStrength: 0.55,
      limbDarkening: 0.55,
      seed: hashSeed('body:sun'),
    };
    const solarSysModel = {
      type: 'system',
      mode: 'star-system',
      id: 'body:sun',
      hostName: 'Sun',
      hostSubtitle: 'G2V · Solar System',
      hostFacts: sunFacts,
      hostTempK: SOLAR_TEMP_K,
      starRgb: [1.0, 0.90, 0.68],
      lumSolar: 1,
      planets: SOLAR_SYSTEM_PLANETS,
      companions: [],
      smallBodies: Array.isArray(smallBodyElements) ? smallBodyElements : [],
      isSolarSystem: true,
    };
    const sunNbr = catalog ? getStarNeighborhood('sun', catalog) : null;
    const sunSpaceModel = sunNbr ? { type: 'neighborhood', mode: 'space', id: 'body:sun', ...sunNbr } : null;
    return {
      kind: 'body',
      id: 'sun',
      title: 'Sun',
      subtitle: 'G2V · Star',
      facts: [...sunFacts, { label: 'Planets', value: '8 + Pluto' }],
      scaleNote: `1× Sun radius (${diamStr}) · Orbit distances log-scaled`,
      defaultView: 'system',
      views: [
        { id: 'system', label: 'System', model: solarSysModel },
        { id: 'globe', label: 'Star', model: starModel },
        ...(sunSpaceModel ? [{ id: 'space', label: 'Space', model: sunSpaceModel }] : []),
      ],
      model: solarSysModel,
    };
  }

  const kindIndex = PLANET_DEFS.findIndex((p) => p.id === id);
  const polarRatio = Number.isFinite(b.polarRatio)
    ? b.polarRatio
    : (def ? def.polarKm / def.eqKm : 1);
  const toSunEqj = normVec3(b.toSun, [1, 0, 0]);
  const bodyToEqj = b.bodyToEqj && b.bodyToEqj.length === 9
    ? Array.from(b.bodyToEqj)
    : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  // Rotate EQJ toSun into the upright body-fixed Three.js frame (body Z -> +Y, body Y -> -Z).
  const m = bodyToEqj;
  const bsx = m[0] * toSunEqj[0] + m[3] * toSunEqj[1] + m[6] * toSunEqj[2];
  const bsy = m[1] * toSunEqj[0] + m[4] * toSunEqj[1] + m[7] * toSunEqj[2];
  const bsz = m[2] * toSunEqj[0] + m[5] * toSunEqj[1] + m[8] * toSunEqj[2];
  const toSun = normVec3([bsx, bsz, -bsy], [0.6, 0.25, 0.75]);
  const hasRings = id === 'saturn';
  const ringTiltDeg = Number.isFinite(b.ringTiltDeg) ? b.ringTiltDeg : null;
  const isMoon = Boolean(b.parent ?? def?.parent) || id === 'moon';
  const moonOrbits = { io: 1.85, europa: 2.38, ganymede: 3.05, callisto: 3.85 };
  const moonAngles = { io: 0.4, europa: 2.1, ganymede: 3.8, callisto: 5.2 };
  const moonColors = { io: 0xe6cf7c, europa: 0xdfd8cc, ganymede: 0xb7aa98, callisto: 0x8d8278 };
  const moons = id === 'jupiter'
    ? BODIES.filter((mDef) => mDef.parent === 'jupiter').map((mDef) => ({
      id: mDef.id,
      name: mDef.name,
      eqKm: mDef.eqKm,
      bv: mDef.bv,
      orbitRadius: moonOrbits[mDef.id] ?? 2.5,
      radiusRatio: eqKm ? Math.max(0.024, (mDef.eqKm / eqKm) * 1.45) : 0.04,
      angleRad: moonAngles[mDef.id] ?? 0,
      color: moonColors[mDef.id] ?? 0xc8c0b4,
    }))
    : [];

  const title = b.name || def?.name || id;
  const subtitle = isMoon
    ? (id === 'moon' ? 'Natural satellite of Earth' : 'Galilean moon of Jupiter')
    : (id === 'pluto' ? 'Dwarf planet' : 'Planet');

  const facts = [
    { label: 'Diameter', value: diamStr },
    { label: 'Distance', value: distStr },
    { label: 'Magnitude', value: magStr },
    {
      label: 'Lit fraction',
      value: Number.isFinite(b.litFraction) ? `${Math.round(b.litFraction * 100)}%` : '—',
    },
  ];
  if (hasRings && ringTiltDeg !== null) {
    facts.push({ label: 'Ring tilt', value: `${ringTiltDeg.toFixed(1)}°` });
  }

  const ringOuterKm = hasRings ? SATURN_RINGS[SATURN_RINGS.length - 1].outerKm * 2 : null;
  const scaleNote = eqKm !== null
    ? (hasRings
      ? `Diameter ${diamStr} · rings ${fmtInt(ringOuterKm)} km across`
      : `Diameter ${diamStr}`)
    : 'Scaled 3D globe';

  const bodyModel = {
    type: 'body',
    bodyId: id,
    kindIndex,
    eqKm,
    polarRatio,
    toSun,
    bodyToEqj,
    hasRings,
    ringTiltDeg,
    moons,
    isMoon,
    seed: hashSeed(`body:${id}`),
  };

  if (hasRealMoons(id)) {
    const moonCatalog = getPlanetMoons(id);
    const moonsModel = {
      type: 'system',
      mode: 'planet-moons',
      bodyId: id,
      hostName: title,
      bodyModel,
      moons: moonCatalog,
    };
    return {
      kind: 'body',
      id,
      title,
      subtitle,
      facts: [...facts, { label: 'Catalog moons', value: String(moonCatalog.length) }],
      scaleNote,
      catalogNote: MOON_CATALOG_NOTES[id] ?? null,
      defaultView: 'globe',
      views: [
        { id: 'globe', label: 'Globe', model: bodyModel },
        { id: 'moons', label: 'Moons', model: moonsModel },
      ],
      model: bodyModel,
    };
  }

  return {
    kind: 'body',
    id,
    title,
    subtitle,
    facts,
    scaleNote,
    model: bodyModel,
  };
}

function buildSmallBodyParams(selection, smallBodies) {
  const b = smallBodies?.byId?.(selection.id);
  if (!b) return null;

  const isComet = b.type === 'comet';
  const sunDistAu = Number.isFinite(b.sunDistAu) && b.sunDistAu > 0 ? b.sunDistAu : null;
  const toSun = normVec3(b.toSun, [1, 0, 0]);
  const velocityHint = orthogonalize(b.vel, toSun);
  const activity = isComet
    ? clamp(1 / Math.max(0.25, (sunDistAu ?? 1) ** 2), 0.15, 2.2)
    : 0;
  const bodyId = b.id ?? selection.id;
  const seed = hashSeed(`smallbody:${bodyId}`);

  const facts = [
    { label: 'Type', value: isComet ? 'Comet' : 'Asteroid' },
    { label: 'Sun distance', value: sunDistAu !== null ? `${sunDistAu.toFixed(3)} AU` : '—' },
    {
      label: 'Earth distance',
      value: Number.isFinite(b.distAu) && b.distAu > 0 ? `${b.distAu.toFixed(3)} AU` : '—',
    },
    { label: 'Magnitude', value: Number.isFinite(b.mag) ? b.mag.toFixed(2) : '—' },
    {
      label: 'Phase angle',
      value: Number.isFinite(b.phaseAngleDeg) ? `${b.phaseAngleDeg.toFixed(1)}°` : '—',
    },
  ];

  return {
    kind: 'smallbody',
    id: bodyId,
    title: b.name || bodyId,
    subtitle: isComet ? 'Comet' : 'Asteroid',
    facts,
    scaleNote: isComet
      ? 'Procedural nucleus and tail scaled for visibility'
      : String(bodyId).toLowerCase() === 'ceres'
        ? "The surface is an artist's invention, not a map of Ceres"
        : 'Procedural asteroid shape; not resolved from Earth',
    model: {
      type: 'smallbody',
      bodyId,
      isComet,
      sunDistAu,
      toSun,
      velocityHint,
      activity,
      seed,
    },
  };
}

function buildDsoParams(selection, dsoEntry, catalog = null) {
  if (!dsoEntry) return null;

  const id = dsoEntry.id ?? selection.id;
  const dsoType = dsoEntry.type || 'nebula';
  const typeName = DSO_TYPE_NAMES[dsoType] || 'Deep-sky object';
  const majArcmin = Number.isFinite(dsoEntry.maj) && dsoEntry.maj > 0 ? dsoEntry.maj : null;
  const minArcmin = Number.isFinite(dsoEntry.min) && dsoEntry.min > 0 ? dsoEntry.min : majArcmin;
  const axisRatio = majArcmin !== null && minArcmin !== null
    ? clamp(minArcmin / majArcmin, 0.12, 1.0)
    : 1.0;
  const paDeg = Number.isFinite(dsoEntry.pa) ? dsoEntry.pa : 0;
  const distPc = Number.isFinite(dsoEntry.distPc) && dsoEntry.distPc > 0 ? dsoEntry.distPc : null;
  const mag = Number.isFinite(dsoEntry.mag) ? dsoEntry.mag : null;

  const sizeStr = majArcmin !== null
    ? (minArcmin !== null && Math.abs(majArcmin - minArcmin) > 1e-6
      ? `${majArcmin.toFixed(1)}′ × ${minArcmin.toFixed(1)}′`
      : `${majArcmin.toFixed(1)}′`)
    : '—';

  const title = dsoEntry.name || id;
  const subtitle = dsoEntry.name
    ? `${id} · ${typeName}`
    : (dsoEntry.con ? `${typeName} · ${dsoEntry.con}` : typeName);

  const facts = [
    { label: 'Type', value: typeName },
    { label: 'Constellation', value: dsoEntry.con || '—' },
    { label: 'Magnitude', value: mag !== null ? mag.toFixed(2) : '—' },
    { label: 'Angular size', value: sizeStr },
    { label: 'Distance', value: fmtDistanceLy(distPc) },
  ];

  // For real open clusters (e.g., M45 Pleiades!), use ACTUAL named HYG catalog stars in 3D space!
  const cluster = (dsoType === 'open' || dsoType === 'starcloud' || id === 'M45') && catalog
    ? getClusterMembers(dsoEntry, catalog)
    : null;
  if (cluster && cluster.members.length >= 4) {
    const clusterModel = {
      type: 'neighborhood',
      mode: 'cluster',
      ...cluster,
    };
    const dsoFacts = [
      ...facts,
      { label: 'Catalog stars', value: String(cluster.members.length) },
      ...(cluster.namedCount > 0 ? [{ label: 'Named stars', value: String(cluster.namedCount) }] : []),
    ];
    return {
      kind: 'dso',
      id,
      title,
      subtitle,
      facts: dsoFacts,
      scaleNote: cluster.isPleiades
        ? 'Real HYG v4.2 Pleiades stars in 3D · Click any star to inspect'
        : `Real HYG v4.2 cluster members (${cluster.members.length} stars) · Click to inspect`,
      model: clusterModel,
    };
  }

  return {
    kind: 'dso',
    id,
    title,
    subtitle,
    facts,
    scaleNote: majArcmin !== null ? `Schematic 3D model · ${sizeStr}` : 'Schematic 3D model',
    model: {
      type: 'dso',
      dsoType,
      id,
      majArcmin,
      minArcmin,
      axisRatio,
      paDeg,
      distPc,
      mag,
      seed: hashSeed(`dso:${id}`),
    },
  };
}

function fmtMassSolar(m) {
  if (!Number.isFinite(m) || m <= 0) return '—';
  if (m >= 1e9) return `${(m / 1e9).toFixed(2)}B M☉`;
  if (m >= 1e6) return `${(m / 1e6).toFixed(2)}M M☉`;
  if (m >= 100) return `${fmtInt(m)} M☉`;
  return `${m.toFixed(m >= 10 ? 1 : 2)} M☉`;
}

function fmtExoticDistLy(ly) {
  if (!Number.isFinite(ly) || ly <= 0) return '—';
  if (ly >= 1e9) return `${(ly / 1e9).toFixed(2)}B ly`;
  if (ly >= 1e6) return `${(ly / 1e6).toFixed(1)}M ly`;
  if (ly >= 1000) return `${fmtInt(ly)} ly`;
  return `${ly.toFixed(1)} ly`;
}

function buildExoticParams(selection, exoticEntry) {
  if (!exoticEntry) return null;
  const id = exoticEntry.id ?? selection.id;
  const exoticType = exoticEntry.type || 'blackhole';
  const typeLabel = EXOTIC_TYPE_LABELS[exoticType] || 'Compact object';
  const facts = [{ label: 'Type', value: typeLabel }];
  if (Number.isFinite(exoticEntry.massSolar)) {
    facts.push({ label: 'Mass', value: fmtMassSolar(exoticEntry.massSolar) });
  }
  if (Number.isFinite(exoticEntry.redshift)) {
    facts.push({ label: 'Redshift', value: `z = ${exoticEntry.redshift.toFixed(3)}` });
  }
  if (Number.isFinite(exoticEntry.periodMs)) {
    const p = exoticEntry.periodMs >= 1000
      ? `${(exoticEntry.periodMs / 1000).toFixed(2)} s`
      : `${exoticEntry.periodMs.toFixed(1)} ms`;
    facts.push({ label: 'Spin period', value: p });
  }
  if (Number.isFinite(exoticEntry.tempK)) {
    facts.push({ label: 'Temperature', value: `${fmtInt(exoticEntry.tempK)} K` });
  }
  if (Number.isFinite(exoticEntry.distLy)) {
    facts.push({ label: 'Distance', value: fmtExoticDistLy(exoticEntry.distLy) });
  }
  if (Number.isFinite(exoticEntry.mag)) {
    facts.push({ label: 'Magnitude', value: exoticEntry.mag.toFixed(2) });
  }

  return {
    kind: 'exotic',
    id,
    title: exoticEntry.name || id,
    subtitle: exoticEntry.con ? `${typeLabel} · ${exoticEntry.con}` : typeLabel,
    facts,
    scaleNote: exoticEntry.summary || `Illustrative 3D ${typeLabel.toLowerCase()} model`,
    model: {
      type: 'exotic',
      exoticType,
      id,
      hasJets: Boolean(exoticEntry.hasJets),
      tempK: Number.isFinite(exoticEntry.tempK) ? exoticEntry.tempK : null,
      periodMs: Number.isFinite(exoticEntry.periodMs) ? exoticEntry.periodMs : null,
      massSolar: Number.isFinite(exoticEntry.massSolar) ? exoticEntry.massSolar : null,
      seed: hashSeed(`exotic:${id}`),
    },
  };
}

function buildExoSystemParams(selection, exoHost, catalog = null) {
  if (!exoHost) return null;
  const tempK = Number.isFinite(exoHost.teff) ? exoHost.teff : 5400;
  const bv = clamp(4600 / Math.max(2000, tempK) - 0.1, -0.3, 2.0);
  const rgb = starRgb(bv, null, [1, 0.92, 0.78]);
  const facts = [
    { label: 'Confirmed planets', value: String(exoHost.planets.length) },
  ];
  if (Number.isFinite(exoHost.distPc) && exoHost.distPc > 0) {
    facts.push({ label: 'Distance', value: fmtDistanceLy(exoHost.distPc) });
  }
  if (Number.isFinite(exoHost.teff)) facts.push({ label: 'Star temp.', value: `${fmtInt(exoHost.teff)} K` });
  if (Number.isFinite(exoHost.radSolar)) facts.push({ label: 'Star radius', value: `${exoHost.radSolar.toFixed(2)} R☉` });
  if (Number.isFinite(exoHost.massSolar)) facts.push({ label: 'Star mass', value: `${exoHost.massSolar.toFixed(2)} M☉` });
  if (Number.isFinite(exoHost.lumSolar)) facts.push({ label: 'Luminosity', value: `${fmtSolar(exoHost.lumSolar)} L☉` });

  const sysModel = {
    type: 'system',
    mode: 'star-system',
    id: `exo:${exoHost.name}`,
    hostName: exoHost.name,
    hostSubtitle: 'NASA Exoplanet Archive host star',
    hostFacts: facts,
    hostTempK: tempK,
    starRgb: rgb,
    lumSolar: exoHost.lumSolar,
    planets: exoHost.planets,
    companions: [],
    isSolarSystem: false,
  };
  const starModel = {
    type: 'star',
    starId: exoHost.name,
    spectralClass: tempK < 3900 ? 'M' : tempK < 5200 ? 'K' : tempK < 6000 ? 'G' : tempK < 7500 ? 'F' : 'A',
    tempK,
    rgb,
    cellScale: tempK < 4000 ? 3.2 : 5.6,
    cellContrast: tempK < 4000 ? 0.44 : 0.28,
    spotStrength: 0.28,
    coronaStrength: 0.52,
    limbDarkening: 0.58,
    seed: hashSeed(`exo:${exoHost.name}`),
  };
  let spaceCatalogIdx = exoHost.hip ? (catalog?.indexOfHip?.(exoHost.hip) ?? -1) : -1;
  if (spaceCatalogIdx < 0) spaceCatalogIdx = catalog?.indexOfName?.(exoHost.name) ?? -1;
  const nbr = spaceCatalogIdx >= 0
    ? getStarNeighborhood(spaceCatalogIdx, catalog)
    : getStarNeighborhoodAtCoords({
      name: exoHost.name,
      raDeg: exoHost.ra,
      decDeg: exoHost.dec,
      distPc: exoHost.distPc,
      teff: tempK,
      rgb,
    }, catalog);
  const spaceModel = nbr ? { type: 'neighborhood', mode: 'space', id: `exo:${exoHost.name}`, ...nbr } : null;
  return {
    kind: 'exosystem',
    id: exoHost.name,
    title: exoHost.name,
    subtitle: `Exoplanet system · ${exoHost.planets.length} confirmed`,
    facts,
    scaleNote: 'Click or zoom into any planet to inspect · Orbit distances log-scaled',
    defaultView: 'system',
    views: [
      { id: 'system', label: 'System', model: sysModel },
      { id: 'globe', label: 'Star', model: starModel },
      ...(spaceModel ? [{ id: 'space', label: 'Space', model: spaceModel }] : []),
    ],
    model: sysModel,
  };
}

function buildDetailWorldParams(selection) {
  const idLower = String(selection.id ?? '').toLowerCase();
  const realMapNotes = {
    titan: 'NASA/JPL/SSI Cassini VIMS global surface mosaic beneath procedural methane haze',
    enceladus: 'NASA/JPL/SSI Cassini global mosaic (PIA14937)',
    mimas: 'NASA/JPL/SSI Cassini global map (PIA17214)',
    charon: 'NASA/JHUAPL/SwRI New Horizons global map (PIA19866)',
  };
  return {
    kind: 'detail-world',
    id: selection.id,
    title: selection.title ?? selection.id,
    subtitle: selection.subtitle ?? 'Catalog world',
    facts: selection.facts ?? [],
    scaleNote: selection.worldKind === 'exoplanet'
      ? 'Procedural PBR model driven by NASA Exoplanet Archive parameters'
      : (realMapNotes[idLower] ?? 'Procedural 3D globe driven by planetary satellite morphology'),
    model: {
      type: 'detail-world',
      id: selection.id,
      kind: selection.worldKind ?? 'moon',
      color: selection.color,
      eqTempK: selection.eqTempK,
      radEarth: selection.radEarth,
    },
  };
}

function buildDetailStarParams(selection) {
  const tempK = selection.tempK ?? 5800;
  return {
    kind: 'detail-star',
    id: selection.id,
    title: selection.title ?? selection.id,
    subtitle: selection.subtitle ?? 'Companion star',
    facts: selection.facts ?? [],
    scaleNote: 'Illustrative 3D stellar photosphere driven by spectral parameters',
    model: {
      type: 'star',
      starId: selection.id,
      tempK,
      rgb: selection.rgb ?? [0.85, 0.90, 1.0],
      cellScale: tempK < 4000 ? 3.2 : 6.0,
      cellContrast: tempK < 4000 ? 0.44 : 0.30,
      spotStrength: 0.25,
      coronaStrength: 0.55,
      limbDarkening: 0.56,
      seed: hashSeed(`comp:${selection.id}`),
    },
  };
}

export function buildInspectParams(selection, { catalog, ephemeris, smallBodies, smallBodyElements, dsoEntry, exoticEntry, exoHost } = {}) {
  if (!selection || !selection.kind) return null;
  switch (selection.kind) {
    case 'star':
      return buildStarParams(selection, catalog);
    case 'body':
      return buildBodyParams(selection, ephemeris, catalog, smallBodyElements);
    case 'smallbody':
      return buildSmallBodyParams(selection, smallBodies);
    case 'dso':
      return buildDsoParams(selection, dsoEntry, catalog);
    case 'exotic':
      return buildExoticParams(selection, exoticEntry);
    case 'exosystem':
      return buildExoSystemParams(selection, exoHost, catalog);
    case 'detail-world':
      return buildDetailWorldParams(selection);
    case 'detail-star':
      return buildDetailStarParams(selection);
    default:
      return null;
  }
}
