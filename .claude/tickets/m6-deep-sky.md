# M6: Deep-sky objects

**Goal:** The 110 Messier objects and about 40 NGC/Caldwell highlights can be found, seen at honest brightness, and read about.

**Why it matters:** These are what observers point binoculars and telescopes at.

**User story:** As an observer, I want to see which galaxies, nebulae and clusters are up and how hard they are, so that I can choose targets.

## Data policy
- **Proposed source:** OpenNGC (github.com/mattiaverga/OpenNGC), main file plus addendum, CC BY-SA 4.0 (licence from my knowledge; read it at fetch time). Vendor the needed rows at a pinned commit with licence and attribution.
- Positions, types, sizes, position angles and magnitudes come only from the vendored file. Distances, if added, need a named source per value.
- **No value is typed from memory**, including by agy. If no acceptably licensed source can be fetched, ship no object data: build the schema, builder, renderer and tests against a fixture used only by tests, mark M6 blocked in PROGRESS.md, and release nothing visible.

## Acceptance criteria
**Data**
1. A stdlib builder turns the vendored source into JSON deterministically, with source commit, hash and licence in the file.
2. All 110 Messier numbers are present exactly once (M102 and M40 treatment follows the source and is noted). The extra list is an explicit file of about 40 ids, including the Double Cluster, Veil, Eta Carinae, Sculptor Galaxy, Omega Centauri and both Magellanic Clouds. Any the source lacks is reported, not invented.
3. Each entry has name, designations, type, J2000 RA/Dec, constellation; magnitude, band, axes, PA and distance are null when unknown, and B magnitudes are never labelled V.
4. Spot checks of at least 15 objects against SIMBAD values, recorded with query date as fixtures: position within 1 arcmin (large nebulae may have listed exceptions).
5. `Astronomy.Constellation` of each position matches the listed constellation; every mismatch is on a reviewed exception list with a reason.
6. Ranges are validated: PA in [0,180), minor <= major, no NaN. The builder fails on violations.

**Rendering**
7. Each type has a procedural sprite: spiral or elliptical galaxy, emission, reflection, dark or planetary nebula, open or globular cluster, supernova remnant.
8. Drawn size equals catalog axes within 2 px at FOV 5; PA is measured north through east. A screenshot of M31 shows its long axis at the listed angle among the right stars.
9. Visibility uses integrated magnitude **and surface brightness** with Bortle, twilight, extinction, moonlight and FOV. M31 and M42 show at Bortle 3 wide field; M101 is much harder than a compact object of equal magnitude; nothing shows by day.
10. Clusters do not double-draw catalog stars: the Pleiades stay the real stars, plus at most a faint haze.
11. An optional indicator mode (off by default) outlines objects with small thin ellipses, including those below the limit.
12. Dense regions (Virgo, Sagittarius) add at most 3 draw calls and picking chooses the object nearest the pointer, stars taking priority on a direct hit.

**Interface**
13. Palette finds "M31", "M 31", "Messier 31", "NGC 224", "C14" and "Andromeda"; choosing one slews and sets a FOV that frames it.
14. Inspector uses the M5 object source: type, constellation, magnitude with band, angular size, distance (hidden if unknown), J2000 and of-date RA/Dec, Alt/Az, rise, transit, set, and a plain visibility line ("Binoculars", "Telescope", "Below the horizon") from a documented rule, labelled as an estimate.
15. Descriptions are one or two sentences written from stored fields or a cited note. No unsourced history or physics.
16. Attribution is visible in README and the About or help view. Works offline with zero console errors.

## Visual / anti-slop requirements
- Objects look like faint smudges, mostly grey, as to the eye and a small telescope. Colour is barely perceptible. No photographs.
- No labels at wide FOV except on selection; indicator ellipses are hairline and neutral.
- Screenshots: M31, M42, M13, M45, a Virgo field, wide view at Bortle 2 and 7.

## Helium offload candidates
- Pure data: the builder and its tests (give agy the source file, never ask it for values).
- Pure maths: surface brightness and visibility function, PA-to-screen angle, tests.

## Dependencies / risks
- Needs M5's object-source interface, M3 limits and M4 UI. Data work can start now.
- CC BY-SA share-alike applies to the derived data file; keep it separate and labelled.
- Source gaps (nebula magnitudes, diffuse sizes) are common: decide how an object with no magnitude is shown (indicator and search only is recommended).

## Out of scope
- Photographic imagery, the full NGC/IC, observing lists, star-hopping.

## Handoff to `architect`
1. Fetch and vendoring step, and the schema.
2. Surface-brightness visibility model and its thresholds.
3. Sprite technique, orientation math and batching.
