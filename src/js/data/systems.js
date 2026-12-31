// Real astronomical system hierarchies: Solar System planets, extended planetary moons,
// famous binary/multiple star systems, and lazy loader for NASA Exoplanet Archive confirmed systems.
// Every body is real. Where a value is not known it stays null and is not shown; positions on the
// orbits, the tilts of minor moons' orbits and everything marked `noOrbit` are only drawn so.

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

// ── Extended real planetary moons (semi-major axis in host equatorial radii, visually spaced) ──
export const PLANET_MOONS = Object.freeze({
  earth: Object.freeze([
    { id: 'moon', name: 'Moon', orbitRadiiHost: 3.2, radiusKm: 1737.4, periodDays: 27.32, color: 0xbcb8b0, angleRad: 0.6 },
  ]),
  mars: Object.freeze([
    { id: 'phobos', name: 'Phobos', orbitRadiiHost: 1.65, radiusKm: 11.27, periodDays: 0.319, color: 0x9b8e82, angleRad: 0.8 },
    { id: 'deimos', name: 'Deimos', orbitRadiiHost: 2.35, radiusKm: 6.2, periodDays: 1.263, color: 0xb4a798, angleRad: 3.4 },
  ]),
  jupiter: Object.freeze([
    { id: 'metis', name: 'Metis', orbitRadiiHost: 1.48, radiusKm: 21.5, periodDays: 0.295, color: 0x9a8f85, angleRad: 2.9 },
    { id: 'amalthea', name: 'Amalthea', orbitRadiiHost: 1.72, radiusKm: 83.5, periodDays: 0.498, color: 0xb87664, angleRad: 4.8 },
    { id: 'io', name: 'Io', orbitRadiiHost: 2.15, radiusKm: 1821.6, periodDays: 1.769, color: 0xe6cf7c, angleRad: 0.4 },
    { id: 'europa', name: 'Europa', orbitRadiiHost: 2.68, radiusKm: 1560.8, periodDays: 3.551, color: 0xdfd8cc, angleRad: 2.1 },
    { id: 'ganymede', name: 'Ganymede', orbitRadiiHost: 3.35, radiusKm: 2634.1, periodDays: 7.155, color: 0xb7aa98, angleRad: 3.8 },
    { id: 'callisto', name: 'Callisto', orbitRadiiHost: 4.10, radiusKm: 2410.3, periodDays: 16.689, color: 0x8d8278, angleRad: 5.2 },
    { id: 'himalia', name: 'Himalia', orbitRadiiHost: 5.15, radiusKm: 69.8, periodDays: 250.56, color: 0x888480, angleRad: 1.2 },
  ]),
  saturn: Object.freeze([
    { id: 'pan', name: 'Pan', orbitRadiiHost: 2.22, radiusKm: 14.1, periodDays: 0.575, color: 0xd0c6b8, angleRad: 3.2 },
    { id: 'janus', name: 'Janus', orbitRadiiHost: 2.52, radiusKm: 89.5, periodDays: 0.695, color: 0xb8b2a8, angleRad: 5.0 },
    { id: 'mimas', name: 'Mimas', orbitRadiiHost: 2.86, radiusKm: 198.2, periodDays: 0.942, color: 0xd6d2cc, angleRad: 1.9 },
    { id: 'enceladus', name: 'Enceladus', orbitRadiiHost: 3.24, radiusKm: 252.1, periodDays: 1.370, color: 0xeaf0f4, angleRad: 0.7 },
    { id: 'tethys', name: 'Tethys', orbitRadiiHost: 3.66, radiusKm: 531.1, periodDays: 1.888, color: 0xdad6d0, angleRad: 4.4 },
    { id: 'dione', name: 'Dione', orbitRadiiHost: 4.10, radiusKm: 561.4, periodDays: 2.737, color: 0xcfcac4, angleRad: 2.6 },
    { id: 'rhea', name: 'Rhea', orbitRadiiHost: 4.60, radiusKm: 763.8, periodDays: 4.518, color: 0xc4c0ba, angleRad: 5.6 },
    { id: 'titan', name: 'Titan', orbitRadiiHost: 5.35, radiusKm: 2574.7, periodDays: 15.945, color: 0xdfb164, angleRad: 3.8 },
    { id: 'hyperion', name: 'Hyperion', orbitRadiiHost: 6.00, radiusKm: 135.0, periodDays: 21.277, color: 0xb8a288, angleRad: 1.3 },
    { id: 'iapetus', name: 'Iapetus', orbitRadiiHost: 6.75, radiusKm: 734.5, periodDays: 79.321, color: 0xa2907c, angleRad: 5.1 },
    { id: 'phoebe', name: 'Phoebe', orbitRadiiHost: 7.55, radiusKm: 106.5, periodDays: -550.31, color: 0x766e66, angleRad: 2.2 },
  ]),
  uranus: Object.freeze([
    { id: 'puck', name: 'Puck', orbitRadiiHost: 1.75, radiusKm: 81.0, periodDays: 0.762, color: 0x9b9894, angleRad: 2.8 },
    { id: 'miranda', name: 'Miranda', orbitRadiiHost: 2.15, radiusKm: 235.8, periodDays: 1.413, color: 0xc8c4be, angleRad: 0.6 },
    { id: 'ariel', name: 'Ariel', orbitRadiiHost: 2.65, radiusKm: 578.9, periodDays: 2.520, color: 0xd0ccc6, angleRad: 4.3 },
    { id: 'umbriel', name: 'Umbriel', orbitRadiiHost: 3.18, radiusKm: 584.7, periodDays: 4.144, color: 0x8a8682, angleRad: 1.8 },
    { id: 'titania', name: 'Titania', orbitRadiiHost: 3.78, radiusKm: 788.4, periodDays: 8.706, color: 0xc4beb6, angleRad: 5.3 },
    { id: 'oberon', name: 'Oberon', orbitRadiiHost: 4.45, radiusKm: 761.4, periodDays: 13.463, color: 0xaca096, angleRad: 3.4 },
  ]),
  neptune: Object.freeze([
    { id: 'larissa', name: 'Larissa', orbitRadiiHost: 1.82, radiusKm: 97.0, periodDays: 0.555, color: 0x9c9894, angleRad: 3.7 },
    { id: 'proteus', name: 'Proteus', orbitRadiiHost: 2.25, radiusKm: 210.0, periodDays: 1.122, color: 0x989490, angleRad: 1.4 },
    { id: 'triton', name: 'Triton', orbitRadiiHost: 2.95, radiusKm: 1353.4, periodDays: -5.877, color: 0xd0c2be, angleRad: 0.4 },
    { id: 'nereid', name: 'Nereid', orbitRadiiHost: 4.05, radiusKm: 170.0, periodDays: 360.13, color: 0xaca6a0, angleRad: 4.9 },
  ]),
  pluto: Object.freeze([
    { id: 'charon', name: 'Charon', orbitRadiiHost: 2.30, radiusKm: 606.0, periodDays: 6.387, color: 0xa89f96, angleRad: 1.1 },
    { id: 'styx', name: 'Styx', orbitRadiiHost: 2.85, radiusKm: 8.0, periodDays: 20.16, color: 0xbcb8b2, angleRad: 3.0 },
    { id: 'nix', name: 'Nix', orbitRadiiHost: 3.35, radiusKm: 25.0, periodDays: 24.85, color: 0xcbc4bc, angleRad: 4.7 },
    { id: 'kerberos', name: 'Kerberos', orbitRadiiHost: 3.85, radiusKm: 9.5, periodDays: 32.17, color: 0x9b958e, angleRad: 0.2 },
    { id: 'hydra', name: 'Hydra', orbitRadiiHost: 4.35, radiusKm: 27.5, periodDays: 38.20, color: 0xd4d0ca, angleRad: 2.4 },
  ]),
});

export const MOON_CATALOG_NOTES = Object.freeze({
  earth: 'Earth\'s sole natural satellite.',
  mars: 'Both known Martian moons.',
  jupiter: 'All confirmed Jovian moons. Distances and periods are published; tilts and positions are illustrative.',
  saturn: 'All confirmed Saturnian moons. Distances and periods are published; tilts and positions are illustrative.',
  uranus: 'All confirmed Uranian moons. Distances and periods are published; tilts and positions are illustrative.',
  neptune: 'All confirmed Neptunian moons. Distances and periods are published; tilts and positions are illustrative.',
  pluto: 'All 5 known moons of Pluto.',
});

// ── Famous real binary / multiple star systems ───────────────────────────────
// noOrbit: no orbit has been measured. Its smaAu, ecc and periodDays only place it in the drawing.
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
        orbit3d: { inclDeg: 136.3, nodeDeg: 45.4, omegaDeg: 149.2, t0Year: 1994.57 },
        rgb: [0.80, 0.88, 1.0],
      },
    ],
  },
  {
    id: 'alphacen',
    name: 'Alpha Centauri',
    hips: [71683, 71681],
    names: ['rigilkentaurus', 'toliman', 'alphacentauri'],
    source: 'Pourbaix & Boffin (2016) / Akeson et al. (2021)',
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
        // Pourbaix & Boffin (2016, A&A 586, A90): i=79.32°, Ω≈204.85°, ω≈232.3°, T0≈1955.66
        orbit3d: { inclDeg: 79.32, nodeDeg: 204.85, omegaDeg: 232.3, t0Year: 1955.66 },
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
        massSolar: 0.592,
        radSolar: 0.0123,
        smaAu: 15.0,
        ecc: 0.407,
        periodDays: 40.84 * 365.25,
        // Bond et al. (2015, ApJ 813, 106); ω is secondary (supersedes Girard et al. 2000: i=31.1°, Ω=100.7°, ω=269.8°, T0=1967.74)
        orbit3d: { inclDeg: 31.41, nodeDeg: 100.68, omegaDeg: 89.23, t0Year: 1968.08 },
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
        noOrbit: true,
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
        noOrbit: true,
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
        noOrbit: true,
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
        noOrbit: true,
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
        orbitNote: 'Preliminary HST fit (Evans et al. 2018, ApJ 863, 187): i ≈ 146.2° ± 10.9°, Ω ≈ 191.4° ± 4.9°; full 3D orbit omitted pending tighter constraints.',
        rgb: [1.0, 0.96, 0.86],
      },
      {
        name: 'Polaris B',
        noOrbit: true,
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
        noOrbit: true,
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
        noOrbit: true,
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
        noOrbit: true,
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
        noOrbit: true,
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
    distPc: Number.isFinite(h.d) && h.d > 0 ? h.d : null,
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

let moonsPromise = null;
let moonsData = null;
const fullMoonsByParent = new Map();

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}

export function loadMoonsCatalog(baseUrl = '/') {
  if (moonsData) return Promise.resolve(moonsData);
  moonsPromise ??= fetch(`${baseUrl}data/systems/moons.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`Moons catalog request failed: ${r.status}`);
      return r.json();
    })
    .then((raw) => {
      fullMoonsByParent.clear();
      const planets = raw.planets ?? {};
      for (const [parentId, rows] of Object.entries(planets)) {
        const curated = new Map((PLANET_MOONS[parentId] ?? []).map((m) => [m.id, m]));
        const majors = rows.filter((r) => r.m === 1 || curated.has(r.id));
        const minors = rows.filter((r) => r.m !== 1 && !curated.has(r.id));
        const maxMajorA = majors.reduce((acc, r) => Math.max(acc, r.a ?? 0), 1);
        const minMinorA = minors.reduce((acc, r) => Math.min(acc, r.a ?? 1e12), 1e12);
        const maxMinorA = minors.reduce((acc, r) => Math.max(acc, r.a ?? 0), minMinorA + 1);
        const majorSpan = Math.max(
          ...(PLANET_MOONS[parentId] ?? []).map((m) => m.orbitRadiiHost ?? 2.5),
          3.8,
        );

        const list = rows.map((row) => {
          const cur = curated.get(row.id);
          const isMajor = Boolean(cur || row.m === 1);
          const h = hashStr(`${parentId}:${row.id}`);
          const h2 = hashStr(`${row.id}:inc`);
          const isRetro = (row.p ?? 1) < 0;

          let orbitRadiiHost;
          let inclRad = 0;
          if (cur) {
            orbitRadiiHost = cur.orbitRadiiHost;
            inclRad = row.id === 'phoebe' ? 0.32 : (row.id === 'triton' ? 0.36 : 0);
          } else if (isMajor) {
            const logRatio = Math.log10(Math.max(10, row.a)) / Math.log10(Math.max(100, maxMajorA));
            orbitRadiiHost = 1.9 + logRatio * (majorSpan - 1.9);
            inclRad = isRetro ? 0.25 : 0.04;
          } else {
            // Irregular outer moonlets sit cleanly outside the major moon plane in the order of their real distances.
            const t = Math.log10(Math.max(1, row.a / Math.max(1, minMinorA)))
              / Math.max(0.2, Math.log10(Math.max(10, maxMinorA / Math.max(1, minMinorA))));
            orbitRadiiHost = majorSpan + 1.0 + t * (parentId === 'saturn' ? 6.8 : 5.4);
            // The source has no tilts, so these are made up from the name, only to spread the drawing.
            inclRad = (h2 * 2 - 1) * (isRetro ? 0.78 : 0.48);
          }

          return {
            id: row.id,
            name: row.n,
            orbitRadiiHost,
            radiusKm: cur?.radiusKm ?? row.r ?? null,
            radiusEstimated: cur ? false : Boolean(row.rEst),
            smaKm: row.a ?? null,
            periodDays: cur?.periodDays ?? row.p ?? null,
            discYear: row.y ?? null,
            numeral: row.num ?? null,
            color: cur?.color ?? (isRetro ? 0x7c8698 : (h > 0.5 ? 0x9b968e : 0x868c96)),
            angleRad: cur?.angleRad ?? (h * Math.PI * 2),
            inclRad,
            ascNodeRad: h2 * Math.PI * 2,
            isMajor,
          };
        });
        fullMoonsByParent.set(parentId, list);
      }
      moonsData = raw;
      return raw;
    })
    .catch((err) => {
      moonsPromise = null;
      throw err;
    });
  return moonsPromise;
}

export function hasRealMoons(bodyId) {
  return Boolean((fullMoonsByParent.get(bodyId) ?? PLANET_MOONS[bodyId])?.length);
}

export function getPlanetMoons(bodyId) {
  return fullMoonsByParent.get(bodyId) ?? PLANET_MOONS[bodyId] ?? [];
}

export function getAllLoadedMoons() {
  const out = [];
  if (fullMoonsByParent.size > 0) {
    for (const [parentId, list] of fullMoonsByParent) {
      for (const m of list) out.push({ parentId, moon: m });
    }
    return out;
  }
  for (const [parentId, list] of Object.entries(PLANET_MOONS)) {
    for (const m of list) out.push({ parentId, moon: m });
  }
  return out;
}

// The rows of a moon's card. What the source does not give is left out.
export function moonFacts(m) {
  const facts = [];
  if (Number.isFinite(m.radiusKm)) {
    const d = m.radiusKm * 2;
    const formatted = `${d >= 20 ? Math.round(d).toLocaleString('en-US') : d.toFixed(1)} km`;
    facts.push({ label: 'Diameter', value: m.radiusEstimated ? `~${formatted} (est.)` : formatted });
  }
  if (Number.isFinite(m.periodDays)) {
    const days = Math.abs(m.periodDays);
    facts.push({ label: 'Orbital period', value: `${days.toFixed(days >= 100 ? 1 : 2)} d${m.periodDays < 0 ? ' (retrograde)' : ''}` });
  }
  if (Number.isFinite(m.smaKm)) facts.push({ label: 'Semi-major axis', value: `${Math.round(m.smaKm).toLocaleString('en-US')} km` });
  if (m.discYear) facts.push({ label: 'Discovered', value: String(m.discYear) });
  if (m.numeral) facts.push({ label: 'Designation', value: m.numeral });
  return facts;
}
