# M2: Offline HYG v4.2 star catalog pipeline

**Goal:** A Python builder turns `data/hyg_v42.csv` into compact binary and JSON files, so the app shows the naked-eye sky with honest distances, colours and positions without ever shipping the CSV.

**Why it matters:** The app keeps only named stars out of about 120k rows, splits CSV on commas, labels parsecs as light-years and colours stars by spectral letter only.

**User story:** As an observer, I want every naked-eye star in its true place and colour with correct data, so that the sky is recognisable and the numbers can be checked against references.

## Data facts (checked in the CSV)
- `ra` is in hours, `dec` in degrees (J2000); `dist` is in **parsecs**; `pmra`/`pmdec` are mas/yr.
- 10,225 rows have `dist` = 100000, the "unknown" sentinel.
- Row id 0 is Sol and must be excluded (the Sun is computed live).
- Barnard's Star has `pmdec` = 9999.99 (true value about +10,330): the source looks capped. Count such rows and report them; do not invent replacements.
- Proper name "Graffias" is attached to Xi Sco (mag 4.84), not Beta Sco, so the current Scorpius line goes to the wrong star.

## Acceptance criteria
**Builder**
1. `python scripts/data/build_stars.py` uses only the standard library and `csv.DictReader`, reads `data/hyg_v42.csv`, and writes to `public/data/stars/`. It exits non-zero on a missing required column.
2. Two runs give byte-identical output. Outputs are committed.
3. Tiers: `core` holds every star with mag <= 6.5; `deep` holds 6.5 < mag <= 8.5. Their counts equal an independent count in a test, with no duplicates and no Sol.
4. A manifest records format version, byte layout, endianness, counts per tier, source file SHA-256, epoch J2000 and HYG attribution/licence.
5. Binary records hold at least RA, Dec, mag, B-V (with a "missing" marker), pmRA, pmDec. No NaN or Infinity; RA in [0,24), Dec in [-90,90].
6. JSON metadata keeps, where present: id, HIP, HD, HR, proper, `bf`, `bayer`, `flam`, `con`, `dist_pc`, `dist_ly`, mag, absmag, `lum`, `spect`, `ci`, `pmra`, `pmdec`, `rv`, `var`, `var_min`, `var_max`. Absent values are null or omitted, never 0.
7. Size budget: initial load (core binary plus whatever JSON is needed for first paint and search) <= 1.5 MB uncompressed; deep tier <= 2.5 MB.

**Accuracy (unit tests)**
8. `dist_ly = dist_pc * 3.261563777`: Sirius 8.60, Vega 25.04, Polaris 432.6 (+/- 0.1); Betelgeuse 498 (+/- 1).
9. `dist >= 100000` gives null distance and no derived absmag or luminosity; the UI reads "Distance unknown".
10. B-V to Kelvin uses a cited formula (Ballesteros 2012) with input clamped to [-0.4, 2.0]: B-V 0.656 gives 5750 +/- 100 K; 1.50 gives less than 4000 K; -0.001 gives 9500-10500 K.
11. Kelvin to RGB is one documented function: red/blue ratio rises steadily as temperature falls. Rigel renders blue-white, Betelgeuse orange. Missing B-V falls back to spectral class, then neutral white.
12. Proper motion: `propagate(star, epoch)` treats `pmra` as already including cos(Dec) (confirm against HYG docs). Arcturus moves 0.633 +/- 0.005 deg in 1,000 years, toward smaller RA and Dec. At J2000 the output equals the input. A test near the pole (Polaris) stays finite for +/- 3,000 years.
13. Proper motion is applied before precession, using the same epoch as the sky, and recomputed only when the epoch moves by at least one year.

**App integration (after M1 is committed)**
14. At startup the browser requests only the manifest, core binary and core/search JSON. The deep tier is requested only when FOV first drops below a documented threshold, once per session. No `.csv` request ever.
15. The interim `named-stars.json`, its script and its loader are deleted.
16. Clicking any core star shows: best designation (proper, else Bayer/Flamsteed, else HIP/HD), constellation, mag, B-V, spectral type, distance in ly with pc, J2000 RA/Dec (labelled J2000). Rows with no data are hidden, not filled.
17. Search matches proper name, Bayer/Flamsteed, and `HIP n` / `HD n`, returning at most 8 results in under 50 ms.
18. Every constellation line endpoint resolves (keyed by HIP, not proper name); a test fails on any unresolved one. Scorpius uses Beta Sco.
19. Core stars are ready within 2 s on the local preview; the M1 smoke tests still pass with zero console errors.

## Visual / anti-slop requirements
- About 9,000 stars must not look like noise: size or opacity falls continuously with magnitude down to 6.5 (no clamp where mag 4.3 and 6.5 look identical). Screenshot at 1440x900 facing south: Orion or the Summer Triangle is identifiable at a glance.
- Colour is subtle, never saturated primaries.
- Counter shows the loaded count plainly or is removed. No loading theatrics; no new panels.
- Names appear only on selection or search. Data numerals are tabular.

## What the browser loads
- **End of M1:** `data/named-stars.json` only.
- **M2:** `data/stars/` manifest + core at startup; deep on demand. The CSV is a build input only.

## Helium offload candidates
- `build_stars.py` to a fixed schema.
- Python unit tests for AC 3, 5, 8-10.
- B-V to RGB reference table and its tests.

## Dependencies / risks
- Depends on M1 for `public/`, the build, test runner, and the corrected precession and handedness. The builder and its tests can start now.
- `catalog.js` `radec2xyz` and the inspector are shared with M1: integrate after M1, not in parallel.
- Full metadata for 9,000 stars as verbose JSON can exceed AC 7; use a columnar or split layout.
- Picking and search must stay responsive with about 100x more stars.

## Out of scope
- HDR star shader, halos, spikes, twinkling, extinction (M3).
- Command palette, fuzzy search, inspector drawer (M4).
- All 88 constellations (M7); deep-sky objects (M6).
- Variable-star animation, radial-velocity perspective motion, stars fainter than 8.5.

## Handoff to `architect`
1. Binary layout (interleaved or columnar; Float32 or quantised) and JSON schema, meeting AC 7.
2. Module that owns loading, B-V colour and proper motion, importable under Node; who computes colour (builder or runtime). One implementation only.
3. Invariants: J2000 is the stored frame; apply proper motion, then precession, then the horizon matrix.
4. Deep-tier FOV threshold and how picking covers both tiers.
5. How constellation lines are keyed (HIP recommended).
