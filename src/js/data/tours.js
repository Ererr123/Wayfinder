// Curated interactive guided tours for Wayfinder.
// Every stop references a real verified Wayfinder object token (body:, star:hip, dso:, exosystem:)
// and an existing 3D inspector mode ('body', 'star', 'dso', 'system', 'planet-moons', 'cluster').

export const TOURS = Object.freeze([
  Object.freeze({
    id: 'tonights-highlights',
    title: "Tonight's Highlights",
    description: 'A quick sweep across five iconic sky landmarks from Earth’s Moon to our nearest giant spiral galaxy.',
    durationMin: 4,
    stops: Object.freeze([
      Object.freeze({
        id: 'moon',
        title: 'The Moon',
        token: 'body:moon',
        selection: Object.freeze({ kind: 'body', id: 'moon' }),
        fovDeg: 2.2,
        mode3d: 'body',
        fact: '384,400 km mean distance',
        summary: 'Earth’s sole natural satellite keeps one hemisphere locked toward us while sunlight sweeps across its basalt maria and highland craters.',
      }),
      Object.freeze({
        id: 'jupiter',
        title: 'Jupiter',
        token: 'body:jupiter',
        selection: Object.freeze({ kind: 'body', id: 'jupiter' }),
        fovDeg: 0.4,
        mode3d: 'planet-moons',
        fact: '11.2 R⊕ · 4 Galilean moons',
        summary: 'The largest planet in the Solar System spins every 9.9 hours, stretching ammonia cloud bands across a hydrogen-helium globe orbited by Io, Europa, Ganymede, and Callisto.',
      }),
      Object.freeze({
        id: 'saturn',
        title: 'Saturn',
        token: 'body:saturn',
        selection: Object.freeze({ kind: 'body', id: 'saturn' }),
        fovDeg: 0.35,
        mode3d: 'planet-moons',
        fact: '9.5 AU · water-ice ring system',
        summary: 'Saturn’s wide rings span 282,000 km yet are typically only tens of metres thick, parted by the Cassini Division and sculpted by icy shepherd moons.',
      }),
      Object.freeze({
        id: 'pleiades',
        title: 'Pleiades (M45)',
        token: 'dso:M45',
        selection: Object.freeze({ kind: 'dso', id: 'M45' }),
        fovDeg: 3.5,
        mode3d: 'cluster',
        fact: '~444 ly · open star cluster',
        summary: 'A young cluster of hot blue-white B-type stars drifting through faint dusty reflection nebulosity in Taurus, easily resolved to the naked eye.',
      }),
      Object.freeze({
        id: 'andromeda',
        title: 'Andromeda Galaxy (M31)',
        token: 'dso:M31',
        selection: Object.freeze({ kind: 'dso', id: 'M31' }),
        fovDeg: 4.5,
        mode3d: 'dso',
        fact: '~2.54 Mly · spiral galaxy',
        summary: 'The nearest major spiral galaxy to the Milky Way spans more than 3° across dark skies—roughly six full Moons wide—containing on the order of a trillion stars.',
      }),
    ]),
  }),

  Object.freeze({
    id: 'orion-star-factory',
    title: 'Orion Star Factory',
    description: 'Inside the Orion Molecular Cloud Complex, where gravity collapses gas into massive stars and sculpts glowing nebulae.',
    durationMin: 4,
    stops: Object.freeze([
      Object.freeze({
        id: 'm42',
        title: 'Orion Nebula (M42)',
        token: 'dso:M42',
        selection: Object.freeze({ kind: 'dso', id: 'M42' }),
        fovDeg: 1.8,
        mode3d: 'dso',
        fact: '~1,340 ly · H II region',
        summary: 'The closest region of massive star formation to Earth. Ultraviolet light from the young Trapezium stars ionises surrounding hydrogen gas into a luminous cavern.',
      }),
      Object.freeze({
        id: 'm43',
        title: "De Mairan's Nebula (M43)",
        token: 'dso:M43',
        selection: Object.freeze({ kind: 'dso', id: 'M43' }),
        fovDeg: 0.9,
        mode3d: 'dso',
        fact: '~1,340 ly · emission/reflection',
        summary: 'Separated from the main Orion Nebula by a dense lane of interstellar dust, M43 is illuminated from within by the young variable star NU Orionis.',
      }),
      Object.freeze({
        id: 'b33',
        title: 'Horsehead Nebula (B33)',
        token: 'dso:B33',
        selection: Object.freeze({ kind: 'dso', id: 'B33' }),
        fovDeg: 0.75,
        mode3d: 'dso',
        fact: '~1,370 ly · dark nebula',
        summary: 'A cold, opaque pillar of molecular gas and dust silhouetted against the glowing red H-alpha curtain of IC 434 just south of Orion’s eastern belt star, Alnitak.',
      }),
      Object.freeze({
        id: 'm78',
        title: 'M78',
        token: 'dso:M78',
        selection: Object.freeze({ kind: 'dso', id: 'M78' }),
        fovDeg: 1.0,
        mode3d: 'dso',
        fact: '~1,300 ly · reflection nebula',
        summary: 'Unlike emission nebulae, M78 shines by starlight scattered off tiny interstellar dust grains, giving the brightest reflection nebula in the sky its soft blue tint.',
      }),
      Object.freeze({
        id: 'betelgeuse',
        title: 'Betelgeuse (α Ori)',
        token: 'star:hip27989',
        selection: null,
        fovDeg: 12.0,
        mode3d: 'star',
        fact: 'M1–2 Ia-ab · red supergiant',
        summary: 'An evolved red supergiant hundreds of times wider than the Sun. Its outer convective cells pulse slowly and will eventually end in a core-collapse supernova.',
      }),
    ]),
  }),

  Object.freeze({
    id: 'nearest-exoplanets',
    title: 'Nearest Exoplanets',
    description: 'Confirmed planetary systems right in our solar neighbourhood, from the closest star to a compact seven-planet resonant chain.',
    durationMin: 4,
    stops: Object.freeze([
      Object.freeze({
        id: 'proxima',
        title: 'Proxima Centauri',
        token: 'star:hip70890',
        selection: null,
        fovDeg: 8.0,
        mode3d: 'system',
        fact: '4.24 ly · 2 confirmed planets',
        summary: 'The nearest star to the Sun is a cool M-dwarf hosting Proxima b inside its temperate zone and the sub-Earth Proxima d on a tight 5.1-day orbit.',
      }),
      Object.freeze({
        id: 'barnard',
        title: "Barnard's Star",
        token: 'star:hip87937',
        selection: null,
        fovDeg: 8.0,
        mode3d: 'system',
        fact: '5.96 ly · 4 confirmed planets',
        summary: 'Famous for having the largest proper motion of any star in Earth’s sky, this nearby red dwarf hosts a compact family of sub-Earth planets.',
      }),
      Object.freeze({
        id: 'eps-eri',
        title: 'Epsilon Eridani (Ran)',
        token: 'star:hip16537',
        selection: null,
        fovDeg: 10.0,
        mode3d: 'system',
        fact: '10.4 ly · K2V orange dwarf',
        summary: 'A young Sun-like analogue surrounded by debris belts and a cold Jupiter-mass planet, offering a window into the early Solar System.',
      }),
      Object.freeze({
        id: 'tau-ceti',
        title: 'Tau Ceti',
        token: 'star:hip8102',
        selection: null,
        fovDeg: 10.0,
        mode3d: 'system',
        fact: '11.8 ly · G8V yellow dwarf',
        summary: 'One of the closest single Sun-like stars to Earth, orbited by multiple super-Earth candidates inside a broad outer ring of icy dust.',
      }),
      Object.freeze({
        id: 'trappist-1',
        title: 'TRAPPIST-1',
        token: 'exosystem:TRAPPIST-1',
        selection: Object.freeze({ kind: 'exosystem', id: 'TRAPPIST-1' }),
        fovDeg: 4.0,
        mode3d: 'system',
        fact: '40.5 ly · 7 Earth-sized worlds',
        summary: 'Seven rocky planets packed closer to their ultra-cool dwarf star than Mercury orbits the Sun, linked in orbital resonances with several in the temperate zone.',
      }),
    ]),
  }),

  Object.freeze({
    id: 'outer-moon-families',
    title: 'Outer Moon Families',
    description: 'Explore the major regular satellites and distant irregular moon swarms of the giant planets and Pluto.',
    durationMin: 4,
    stops: Object.freeze([
      Object.freeze({
        id: 'jupiter-moons',
        title: 'Jupiter System',
        token: 'body:jupiter',
        selection: Object.freeze({ kind: 'body', id: 'jupiter' }),
        fovDeg: 0.45,
        mode3d: 'planet-moons',
        fact: 'Io · Europa · Ganymede · Callisto',
        summary: 'Laplace orbital resonances between Io, Europa, and Ganymede drive tidal heating—fuelling Io’s volcanoes and maintaining Europa’s subsurface ocean.',
      }),
      Object.freeze({
        id: 'saturn-moons',
        title: 'Saturn System',
        token: 'body:saturn',
        selection: Object.freeze({ kind: 'body', id: 'saturn' }),
        fovDeg: 0.45,
        mode3d: 'planet-moons',
        fact: 'Titan · Enceladus · Iapetus',
        summary: 'Titan carries a thick nitrogen atmosphere and liquid hydrocarbon lakes, while tiny Enceladus vents water-ice plumes straight into Saturn’s E ring.',
      }),
      Object.freeze({
        id: 'uranus-moons',
        title: 'Uranus System',
        token: 'body:uranus',
        selection: Object.freeze({ kind: 'body', id: 'uranus' }),
        fovDeg: 0.25,
        mode3d: 'planet-moons',
        fact: '98° axial tilt · 5 major moons',
        summary: 'Miranda, Ariel, Umbriel, Titania, and Oberon orbit almost edge-on to the ecliptic, matching Uranus’s extreme sideways axial tilt.',
      }),
      Object.freeze({
        id: 'neptune-moons',
        title: 'Neptune System',
        token: 'body:neptune',
        selection: Object.freeze({ kind: 'body', id: 'neptune' }),
        fovDeg: 0.25,
        mode3d: 'planet-moons',
        fact: 'Triton · retrograde capture',
        summary: 'Neptune’s largest moon, Triton, orbits backwards relative to the planet’s spin—strong evidence it is a captured Kuiper Belt world.',
      }),
      Object.freeze({
        id: 'pluto-moons',
        title: 'Pluto System',
        token: 'body:pluto',
        selection: Object.freeze({ kind: 'body', id: 'pluto' }),
        fovDeg: 0.2,
        mode3d: 'planet-moons',
        fact: 'Charon · Styx · Nix · Kerberos · Hydra',
        summary: 'Pluto and Charon form a tidally locked double dwarf planet orbiting a shared barycentre outside Pluto’s surface, encircled by four small outer moons.',
      }),
    ]),
  }),
]);

export const TOUR_IDS = Object.freeze(TOURS.map((t) => t.id));

const BY_ID = new Map(TOURS.map((t) => [t.id, t]));

export function getTour(id) {
  return BY_ID.get(id) ?? null;
}

export function getTourStop(tourId, index) {
  const tour = getTour(tourId);
  if (!tour || !Number.isInteger(index)) return null;
  return tour.stops[index] ?? null;
}
