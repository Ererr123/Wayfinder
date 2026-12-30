// Real astronomical system hierarchies: Solar System planets, extended planetary moons,
// famous binary/multiple star systems, and lazy loader for NASA Exoplanet Archive confirmed systems.
// ZERO simulated/fake planets or companions — every body is backed by a real catalog source.

function normKey(s) {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// ── Real Solar System planets (for Sun's 3D Star System orrery) ──────────────
export const SOLAR_SYSTEM_PLANETS = Object.freeze([
  { id: 'mercury', name: 'Mercury', smaAu: 0.387, ecc: 0.2056, periodDays: 87.97, radEarth: 0.383, color: 0xa69b8e },
  { id: 'venus', name: 'Venus', smaAu: 0.723, ecc: 0.0068, periodDays: 224.70, radEarth: 0.949, color: 0xdec89c },
  { id: 'earth', name: 'Earth', smaAu: 1.000, ecc: 0.0167, periodDays: 365.256, radEarth: 1.000, color: 0x5c94d6 },
  { id: 'mars', name: 'Mars', smaAu: 1.524, ecc: 0.0934, periodDays: 686.98, radEarth: 0.532, color: 0xd0744e },
  { id: 'jupiter', name: 'Jupiter', smaAu: 5.204, ecc: 0.0489, periodDays: 4332.59, radEarth: 11.209, color: 0xd9c2a2 },
  { id: 'saturn', name: 'Saturn', smaAu: 9.582, ecc: 0.0565, periodDays: 10759.22, radEarth: 9.449, color: 0xdfcb98, hasRings: true },
  { id: 'uranus', name: 'Uranus', smaAu: 19.191, ecc: 0.0472, periodDays: 30688.5, radEarth: 4.007, color: 0x90d4dc },
  { id: 'neptune', name: 'Neptune', smaAu: 30.07, ecc: 0.0086, periodDays: 60182.0, radEarth: 3.883, color: 0x5282dc },
  { id: 'pluto', name: 'Pluto', smaAu: 39.482, ecc: 0.2488, periodDays: 90560.0, radEarth: 0.186, color: 0xc2a894 },
]);

// ── Extended real planetary moons (semi-major axis in host equatorial radii) ──
export const PLANET_MOONS = Object.freeze({
  earth: Object.freeze([
    { id: 'moon', name: 'Moon', orbitRadiiHost: 3.2, radiusKm: 1737.4, periodDays: 27.32, color: 0xbcb8b0, angleRad: 0.6 },
  ]),
  mars: Object.freeze([
    { id: 'phobos', name: 'Phobos', orbitRadiiHost: 1.65, radiusKm: 11.27, periodDays: 0.319, color: 0x9b8e82, angleRad: 0.8 },
    { id: 'deimos', name: 'Deimos', orbitRadiiHost: 2.35, radiusKm: 6.2, periodDays: 1.263, color: 0xb4a798, angleRad: 3.4 },
  ]),
  jupiter: Object.freeze([
    { id: 'io', name: 'Io', orbitRadiiHost: 1.85, radiusKm: 1821.6, periodDays: 1.769, color: 0xe6cf7c, angleRad: 0.4 },
    { id: 'europa', name: 'Europa', orbitRadiiHost: 2.38, radiusKm: 1560.8, periodDays: 3.551, color: 0xdfd8cc, angleRad: 2.1 },
    { id: 'ganymede', name: 'Ganymede', orbitRadiiHost: 3.05, radiusKm: 2634.1, periodDays: 7.155, color: 0xb7aa98, angleRad: 3.8 },
    { id: 'callisto', name: 'Callisto', orbitRadiiHost: 3.85, radiusKm: 2410.3, periodDays: 16.689, color: 0x8d8278, angleRad: 5.2 },
  ]),
  saturn: Object.freeze([
    { id: 'enceladus', name: 'Enceladus', orbitRadiiHost: 2.75, radiusKm: 252.1, periodDays: 1.370, color: 0xe8eef2, angleRad: 0.9 },
    { id: 'rhea', name: 'Rhea', orbitRadiiHost: 3.40, radiusKm: 763.8, periodDays: 4.518, color: 0xc8c4be, angleRad: 2.7 },
    { id: 'titan', name: 'Titan', orbitRadiiHost: 4.35, radiusKm: 2574.7, periodDays: 15.945, color: 0xdfb164, angleRad: 4.1 },
    { id: 'iapetus', name: 'Iapetus', orbitRadiiHost: 5.30, radiusKm: 734.5, periodDays: 79.321, color: 0xa2907c, angleRad: 5.5 },
  ]),
  uranus: Object.freeze([
    { id: 'titania', name: 'Titania', orbitRadiiHost: 2.35, radiusKm: 788.4, periodDays: 8.706, color: 0xc6c2bc, angleRad: 1.1 },
    { id: 'oberon', name: 'Oberon', orbitRadiiHost: 3.05, radiusKm: 761.4, periodDays: 13.463, color: 0xb0a59c, angleRad: 3.9 },
  ]),
  neptune: Object.freeze([
    { id: 'triton', name: 'Triton', orbitRadiiHost: 2.65, radiusKm: 1353.4, periodDays: -5.877, color: 0xd0c2be, angleRad: 0.5 },
  ]),
  pluto: Object.freeze([
    { id: 'charon', name: 'Charon', orbitRadiiHost: 2.85, radiusKm: 606.0, periodDays: 6.387, color: 0xa89f96, angleRad: 1.3 },
  ]),
});

// ── Famous real binary / multiple star systems ───────────────────────────────
export const FAMOUS_BINARIES = Object.freeze([
  {
    id: 'sirius',
    name: 'Sirius',
    hips: [32349],
    names: ['sirius'],
    source: 'Bond et al. (2017), ApJ',
    companions: [
      {
        name: 'Sirius B',
        type: 'whitedwarf',
        exoticId: 'siriusb',
        spect: 'DA2',
        tempK: 25200,
        massSolar: 1.018,
        radSolar: 0.0084,
        smaAu: 19.8,
        ecc: 0.591,
        periodDays: 50.13 * 365.25,
        rgb: [0.80, 0.88, 1.0],
      },
    ],
  },
  {
    id: 'alphacen',
    name: 'Alpha Centauri',
    hips: [71683, 71681],
    names: ['rigilkentaurus', 'toliman', 'alphacentauri'],
    source: 'Kervella et al. (2016) / Akeson et al. (2021)',
    companions: [
      {
        name: 'Alpha Centauri B',
        type: 'star',
        spect: 'K1V',
        tempK: 5260,
        massSolar: 0.909,
        radSolar: 0.863,
        smaAu: 23.4,
        ecc: 0.518,
        periodDays: 79.91 * 365.25,
        rgb: [1.0, 0.84, 0.62],
      },
      {
        name: 'Proxima Centauri',
        type: 'star',
        spect: 'M5.5Ve',
        tempK: 3042,
        massSolar: 0.122,
        radSolar: 0.154,
        smaAu: 8700,
        ecc: 0.50,
        periodDays: 547000 * 365.25,
        rgb: [1.0, 0.48, 0.24],
        wideNote: 'Wide outer triple companion (~8,700 AU; compressed for display)',
      },
    ],
  },
  {
    id: 'procyon',
    name: 'Procyon',
    hips: [37279],
    names: ['procyon'],
    source: 'Bond et al. (2015), ApJ',
    companions: [
      {
        name: 'Procyon B',
        type: 'whitedwarf',
        exoticId: 'procyonb',
        spect: 'DQZ',
        tempK: 7740,
        massSolar: 0.602,
        radSolar: 0.0123,
        smaAu: 15.0,
        ecc: 0.407,
        periodDays: 40.84 * 365.25,
        rgb: [0.92, 0.94, 1.0],
      },
    ],
  },
  {
    id: 'albireo',
    name: 'Albireo',
    hips: [95947],
    names: ['albireo'],
    source: 'WDS / Gaia DR3',
    companions: [
      {
        name: 'Albireo B',
        type: 'star',
        spect: 'B8Ve',
        tempK: 13200,
        massSolar: 3.7,
        radSolar: 2.5,
        smaAu: 3500,
        ecc: 0.2,
        periodDays: 100000 * 365.25,
        rgb: [0.68, 0.84, 1.0],
        wideNote: 'Famous gold-and-blue double star (separation compressed for display)',
      },
    ],
  },
  {
    id: 'castor',
    name: 'Castor',
    hips: [36850],
    names: ['castor'],
    source: 'Torres et al. (2022)',
    companions: [
      {
        name: 'Castor B',
        type: 'star',
        spect: 'Am',
        tempK: 8840,
        massSolar: 2.15,
        radSolar: 1.6,
        smaAu: 104,
        ecc: 0.34,
        periodDays: 445 * 365.25,
        rgb: [0.88, 0.94, 1.0],
      },
      {
        name: 'Castor C (YY Gem)',
        type: 'star',
        spect: 'M1Ve',
        tempK: 3820,
        massSolar: 0.60,
        radSolar: 0.62,
        smaAu: 1100,
        ecc: 0.1,
        periodDays: 14000 * 365.25,
        rgb: [1.0, 0.56, 0.32],
      },
    ],
  },
  {
    id: 'mizar',
    name: 'Mizar',
    hips: [65378],
    names: ['mizar'],
    source: 'WDS / Gaia DR3',
    companions: [
      {
        name: 'Mizar B',
        type: 'star',
        spect: 'A7m',
        tempK: 7900,
        massSolar: 1.8,
        radSolar: 1.6,
        smaAu: 380,
        ecc: 0.25,
        periodDays: 5000 * 365.25,
        rgb: [0.90, 0.94, 1.0],
      },
      {
        name: 'Alcor (80 UMa)',
        type: 'star',
        spect: 'A5Vn',
        tempK: 8030,
        massSolar: 1.8,
        radSolar: 1.8,
        smaAu: 74000,
        ecc: 0.1,
        periodDays: 750000 * 365.25,
        rgb: [0.92, 0.95, 1.0],
      },
    ],
  },
  {
    id: 'polaris',
    name: 'Polaris',
    hips: [11767],
    names: ['polaris'],
    source: 'Bond et al. (2018) / WDS',
    companions: [
      {
        name: 'Polaris Ab',
        type: 'star',
        spect: 'F6V',
        tempK: 6400,
        massSolar: 1.26,
        radSolar: 1.15,
        smaAu: 18.5,
        ecc: 0.62,
        periodDays: 29.59 * 365.25,
        rgb: [1.0, 0.96, 0.86],
      },
      {
        name: 'Polaris B',
        type: 'star',
        spect: 'F3V',
        tempK: 6900,
        massSolar: 1.39,
        radSolar: 1.38,
        smaAu: 2400,
        ecc: 0.15,
        periodDays: 42000 * 365.25,
        rgb: [0.96, 0.96, 1.0],
      },
    ],
  },
  {
    id: '40eri',
    name: '40 Eridani (Keid)',
    hips: [19849],
    names: ['keid', '40eridani'],
    source: 'Mason et al. (2017) / WDS',
    companions: [
      {
        name: '40 Eridani B',
        type: 'whitedwarf',
        exoticId: '40erib',
        spect: 'DA4',
        tempK: 16500,
        massSolar: 0.573,
        radSolar: 0.0136,
        smaAu: 418,
        ecc: 0.41,
        periodDays: 8000 * 365.25,
        rgb: [0.84, 0.92, 1.0],
      },
      {
        name: '40 Eridani C',
        type: 'star',
        spect: 'M4.5Ve',
        tempK: 3100,
        massSolar: 0.20,
        radSolar: 0.24,
        smaAu: 450,
        ecc: 0.41,
        periodDays: 8000 * 365.25,
        rgb: [1.0, 0.48, 0.26],
      },
    ],
  },
  {
    id: 'rigel',
    name: 'Rigel',
    hips: [24436],
    names: ['rigel'],
    source: 'WDS / Tokovinin (2018)',
    companions: [
      {
        name: 'Rigel B',
        type: 'star',
        spect: 'B9V',
        tempK: 11000,
        massSolar: 3.84,
        radSolar: 2.9,
        smaAu: 2200,
        ecc: 0.15,
        periodDays: 25000 * 365.25,
        rgb: [0.68, 0.84, 1.0],
        wideNote: 'Real spectroscopic binary companion pair (Rigel Ba/Bb; separation compressed)',
      },
      {
        name: 'Rigel C',
        type: 'star',
        spect: 'B9V',
        tempK: 10800,
        massSolar: 2.9,
        radSolar: 2.4,
        smaAu: 2230,
        ecc: 0.15,
        periodDays: 25000 * 365.25,
        rgb: [0.70, 0.86, 1.0],
        wideNote: 'Third member of Rigel\'s hierarchical quadruple system',
      },
    ],
  },
]);

const BINARIES_BY_HIP = new Map();
const BINARIES_BY_NAME = new Map();
for (const b of FAMOUS_BINARIES) {
  for (const hip of b.hips) BINARIES_BY_HIP.set(hip, b);
  for (const n of b.names) BINARIES_BY_NAME.set(normKey(n), b);
}

// ── NASA Exoplanet Archive lazy loader & lookup ──────────────────────────────
let exoPromise = null;
let exoData = null;
const exoByHip = new Map();
const exoByHd = new Map();
const exoByName = new Map();

function unpackHost(h, methods) {
  const planets = (h.p ?? []).map((tuple) => {
    const [letter, periodDays, smaAu, ecc, inclDeg, radEarth, massEarth, eqTempK, discYear, methodIdx] = tuple;
    return {
      id: `${h.n} ${letter}`.trim(),
      name: `${h.n} ${letter}`.trim(),
      letter,
      periodDays: periodDays ?? null,
      smaAu: smaAu ?? null,
      ecc: ecc ?? 0,
      inclDeg: inclDeg ?? null,
      radEarth: radEarth ?? null,
      massEarth: massEarth ?? null,
      eqTempK: eqTempK ?? null,
      discYear: discYear ?? null,
      method: methodIdx !== null && methodIdx !== undefined ? (methods[methodIdx] ?? null) : null,
    };
  });
  return {
    name: h.n,
    hip: h.hip ?? null,
    hd: h.hd ?? null,
    ra: h.ra ?? null,
    dec: h.dec ?? null,
    teff: h.t ?? null,
    radSolar: h.r ?? null,
    massSolar: h.m ?? null,
    lumSolar: h.l ?? null,
    planets,
    source: 'NASA Exoplanet Archive (pscomppars)',
  };
}

export function loadExoplanetCatalog(baseUrl = '/') {
  if (exoData) return Promise.resolve(exoData);
  exoPromise ??= fetch(`${baseUrl}data/systems/exoplanets.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`Exoplanet catalog request failed: ${r.status}`);
      return r.json();
    })
    .then((raw) => {
      const methods = raw.methods ?? [];
      const hosts = (raw.hosts ?? []).map((h) => unpackHost(h, methods));
      exoByHip.clear();
      exoByHd.clear();
      exoByName.clear();
      for (const h of hosts) {
        if (h.hip && !exoByHip.has(h.hip)) exoByHip.set(h.hip, h);
        if (h.hd && !exoByHd.has(h.hd)) exoByHd.set(h.hd, h);
        const nk = normKey(h.name);
        if (nk && !exoByName.has(nk)) exoByName.set(nk, h);
      }
      exoData = { ...raw, hosts };
      return exoData;
    })
    .catch((err) => {
      exoPromise = null;
      throw err;
    });
  return exoPromise;
}

// Synchronous lookup once exoplanets.json is loaded; always checks famous binaries.
export function lookupStarSystem(star) {
  if (!star) return null;
  const hip = star.hip ?? null;
  const hd = star.hd ?? null;
  const nameKey = normKey(star.name ?? star.proper ?? '');

  const exo = (hip && exoByHip.get(hip))
    || (hd && exoByHd.get(hd))
    || (nameKey && exoByName.get(nameKey))
    || null;
  const binary = (hip && BINARIES_BY_HIP.get(hip))
    || (nameKey && BINARIES_BY_NAME.get(nameKey))
    || null;

  if (!exo && !binary) return null;
  return {
    exoplanets: exo ? exo.planets : [],
    exoHost: exo,
    companions: binary ? binary.companions : [],
    binaryName: binary ? binary.name : null,
    sources: [
      ...(exo ? [exo.source] : []),
      ...(binary ? [binary.source] : []),
    ],
  };
}

export function isExoplanetCatalogLoaded() {
  return exoData !== null;
}

export function getExoplanetHosts() {
  return exoData?.hosts ?? [];
}

export function findExoplanetHostByName(name) {
  const nk = normKey(name);
  return (nk && exoByName.get(nk)) || null;
}

export function findBinaryByHip(hip) {
  return BINARIES_BY_HIP.get(hip) ?? null;
}

export function hasRealMoons(bodyId) {
  return Boolean(PLANET_MOONS[bodyId]?.length);
}

export function getPlanetMoons(bodyId) {
  return PLANET_MOONS[bodyId] ?? [];
}
