# M7 design: constellations, small bodies, meteor showers

Ticket: `.claude/tickets/m7-comets-meteors-constellations.md`. Each slice is its own commit.

| Slice | Needs | Status |
|---|---|---|
| **7a** figures, names, label layer | M3, M4 | Ship first. Independent of M5, M6 and the rest of M7 |
| **7b** boundaries | 7a | |
| **7c** comets and asteroids | M5, and M6's `surface-brightness.js` | |
| **7d** meteor showers | M5 | |
| **7e** satellites | | Sketch only (section 7); not recommended this cycle |

**T** marks a hand-calculated display value that nobody has rendered. **M** marks a number or fact from memory: astro-data checks it against a source before use.

## Design summary

All 88 figures come from Stellarium's western sky culture as chains of Hipparcos numbers, drawn as thin neutral lines that stop short of the stars. One label layer places every kind of sky label without overlap; M8 adds to it. Comets and asteroids use one universal-variable solver on JPL elements, and each element set carries a measured range of dates in which it can be trusted. Meteors are a sparse, seeded simulation scaled by catalog rates.

## 1. Invariants

- Everything is J2000 (EQJ) in `eqjGroup`. Figures join star indices, so they follow proper motion and precession without extra work.
- A perspective view from the centre of the sphere maps every great circle to a straight line. So a figure line needs no subdivision; a line along a parallel of declination does.
- `astro/`, `data/` and `objects/` stay free of `three` and the DOM.
- Nothing is fetched at run time except our own static files.

## 2. Slice 7a: constellation figures

### 2.1 Source, checked in the fetched copy

- `stel_index.json` has 88 entries with 88 distinct IAU codes, matching our `CONSTELLATIONS` after one correction: it writes `Tra` for `TrA`.
- `lines` is a list of chains. A chain may start with the string `"thin"` (Canis Major, Ursa Major): a secondary line, not a star.
- Serpens is one entry with two chains: the first (from HIP 77516) is Caput, the second (from HIP 92946) is Cauda.
- Figures share stars across borders: Pegasus uses HIP 677 (in And), Auriga uses HIP 25428 (in Tau).
- I looked up 40 of the less familiar HIP numbers in HYG: all present and brighter than 5.6. The rest are unchecked.
- It has English names ("Great Bear") and 74 asterisms. Asterisms are out of scope.
- The licence text reads exactly **"Text and data: CC BY-SA"**, with no version. Record it like that. Illustrations have another licence; copy none.

### 2.2 Build

`scripts/data/build_constellations.py`, offline and deterministic, reads `data/sources/stellarium/{index.json,description.md,SOURCE.json}` and `public/data/stars/`. `SOURCE.json` has the upstream commit, URL, SHA-256, date, and the licence sentence. Output: `public/data/constellations/figures.json` and `LICENSE.txt`, about 15 KB.

```js
{ format: 1, source: { name, url, commit, sha256, license: 'CC BY-SA (version not stated by the source)', attribution },
  figures: [{ con: 'Ori', english: 'Hunter',
              chains: [{ stars: [26727, 26311, 25930], secondary: false }],
              parts: null }] }        // Serpens: [{ name: 'Serpens Caput', chains: [0] }, { name: 'Serpens Cauda', chains: [1] }]
```

The build fails if: there are not 88 codes equal to the catalog's; a HIP number is not in the startup star file; or a chain has fewer than two stars. Do not drop a missing star silently. If one is only in the deep tier, report it.

Remove duplicate segments within a figure, in either direction.

Names come from our `data/constellations.js`, which has the correct "Boötes".

### 2.3 Drawing (`src/js/render/lines.js`)

`createConstellationLines` is replaced; `createEquator` stays. `src/js/data/constellation-lines.js` is deleted.

```js
export function createFigures(catalog, figures) // -> { object, moved(), setNightFade(f), setView(width, height, pixelRatio), highlight(con | null) }
```

- One instanced quad per segment, one draw call. Instance data: `a`, `b` (EQJ), `gapA`, `gapB` (CSS px), `level`, figure index.
- The vertex shader projects both ends. If one is behind the camera (`w < 0.01`), move it along the segment to `w = 0.01`; if both are, collapse the quad.
- Then pull each end in along the screen line by its gap: `clamp(9 - 1.2 * mag, 4, 9)` px T, never more than 30 percent of the segment's length. The gap is in pixels, so it holds at any zoom.
- Width 1.1 CSS px with one pixel of soft edge. Additive, luminance 0.045 (as now) times `(0.97, 1.00, 1.04)`; secondary lines 0.6 of that; the highlighted figure 2.2 times T.
- Lines may cross other stars. That is normal on charts.

### 2.4 Object source (`src/js/objects/constellation-source.js`), kind `'constellation'`, id = IAU code

- **Search**: Latin name, code, genitive and English name, through `normalize` and `fuzzyScore` as in `body-source.js`. It replaces M4's `constellations` provider, which is deleted.
- **`position`**: the label point (section 3.3). Serpens uses Caput.
- **`rows`**: English name, abbreviation, genitive, brightest star (from the catalog).
- **`events`** returns null, so the inspector leaves out coordinates and rise and set: a constellation has no single position.
- **`notice`**: "Below the horizon" when every figure star is, "Partly below the horizon" when some are.
- **`marker: false`**, a new optional field: selecting highlights the figure and draws no ring. The renderer passes it on; `setSelection` calls `figures.highlight(id)` for a source that has a `highlight: true` field.
- No `pickables`: taps go to stars.

## 3. Label layer (built in 7a, used by M8)

One placement pass for all sky labels. No other code may position text on the sky.

### 3.1 `src/js/render/label-layout.js` (pure, no allocation after construction)

```js
export function createLabelLayout(capacity) // ->
{ begin(width, height),
  add(id, x, y, w, h, priority, anchors),   // CSS px; id is a small integer; anchors is an ANCHORS constant
  solve(),                                  // -> number placed
  placed(id), left(id), top(id) }
export const ANCHORS = { CENTRE, BESIDE }
```

1. Sort by priority; at equal priority, labels shown last time come first, then lower id.
2. For each, try its anchors in order, starting with the one used last time. `CENTRE`: centred, then 14 px above, then 14 px below. `BESIDE` (for a point): right, left, above, below, 8 px from the point.
3. Accept the first box that lies fully inside the view and overlaps no accepted box. A label not shown last time needs 6 px clearance; one already shown needs 0. This stops flicker.
4. If none fits, the label is not shown. It is never moved further or shrunk.

At most 60 labels are placed. A linear scan is enough at this size.

### 3.2 `src/js/render/labels.js`

```js
export function createLabelLayer(root) // -> { addSet(set), update(projector, view, dtMs), boxes() }
set = { kind, priority, anchors, count, text(i), className,
        position(i, out),                    // EQJ unit vector or null
        weight(i, view) }                    // opacity 0..1; 0 leaves it out
```

- Elements are plain `<div>`s in `#sky-labels`, created on first use, text by `textContent`, moved with `transform`. Night vision already covers that element. `aria-hidden="true"`: the same names are in search.
- Each label's size is measured once, when created, and again if the pixel ratio changes.
- `update` runs when the view changes, and otherwise at most every 100 ms while time runs. Placement and movement always happen together, so boxes cannot drift into each other.
- Labels fade in over 120 ms, and are removed at once.
- Nothing is placed below the horizon profile plus 1 degree.
- The N, E, S, W letters become the first set, with frame `world`. Keep `.cardinal[data-dir]`: tests use it.

| Set | Priority | Added in |
|---|---|---|
| Cardinal points | 100 | 7a |
| Selected object | 90 | M8 |
| Planets, Sun, Moon | 70 | M8 |
| Highlighted constellation | 60 | 7a |
| Constellation names | 40, minus 0 to 9 by figure size | 7a |
| Star names | 30, minus magnitude | M8 |
| Deep-sky names | 20 | M8 |
| Grid values | 10 | M8 |

### 3.3 Constellation names

- **Label point**: the normalised mean of the figure's stars. If it is more than 6 degrees from every figure star (Eridanus, Draco, Hydra), use the figure star nearest to it. Recompute in `moved()`.
- Serpens has two labels, "Serpens Caput" and "Serpens Cauda".
- Style: 12 px, sentence case, `--ink-muted`, opacity 0.7 T, no shadow or capitals.
- Opacity 1 from fov 90 to 25, falling to 0 at fov 12 T. The highlighted name always shows. Names fade with twilight like the lines.
- Settings: `lines` (exists) and `constellationNames`, default true, but false on first visit at widths up to 640 px. `main.js` picks that default; a URL or saved value wins.

## 4. Slice 7b: boundaries

### 4.1 Source

**Shipped**: the `edges` block of the Stellarium "western" sky culture (781 edges marked `B1875`, type `IAU`, after E. Delporte, *Délimitation scientifique des constellations*, 1930), licensed CC BY-SA with no version stated. Each edge reads, for example:

```
001:002 M+ 22:52:00 +34:30:00 22:52:00 +52:30:00 AND LAC
```

`M` runs along a meridian, `P` along a parallel. The last two fields are the neighbours; Serpens is `SER1` and `SER2`.

**Why not CDS VI/49** (Davenhall and Leggett 1989), the first choice: VizieR data are free "in a scientific context", commercial use "is subject to rules depending of the origin", and no redistribution licence is stated. CDS itself did not answer, so mirrors were read. The Stellarium edges were compared with VI/49 on 2026-12-29 and matched: the same 781 edges, corners within 2 seconds. No VI/49 file or copy of its values is in the repository; `build_boundaries.py` takes the path of `constbnd.dat` as an optional argument to repeat the comparison.

The builder also checks that each constellation's edges close. `data/sources/boundaries/SOURCE.json` records the comparison. The J2000 corner test of section 4.3 is dropped with the file; the random-star comparison with astronomy-engine covers the conversion.

### 4.2 Conversion

`scripts/data/build_boundaries.py` writes `public/data/constellations/boundaries.json`: `edges: [[ra1, dec1, ra2, dec2, conA, conB], ...]` in B1875 hours and degrees, unsubdivided, each edge once.

```js
// src/js/data/boundary-geometry.js (pure)
export function boundarySegments(edges, b1875ToJ2000, maxErrorDeg = 0.01) // -> Float32Array, 6 per segment, EQJ
export function constellationAt(edges, raHours1875, decDeg1875)           // for the test
// src/js/astro/b1875.js
export function b1875ToJ2000()       // row-major 9
```

- A meridian edge is a great circle: one segment.
- A parallel is a small circle. Split it so that the chord stays within `maxErrorDeg`: with `d` the declination, a step of `a` radians along the arc leaves it by about `a^2 / 8 * tan(d)`.
- **Precession**: use the library, `Rotation_EQJ_EQD` at `new AstroTime(-45655.74141261017)`, transposed. That is the constant astronomy-engine uses in `Constellation()`.
- Because our matrix and the test's come from the same place, the test cannot find an error in it. So also compare ten converted corners with VI/49's J2000 values, within 0.02 degrees. (Dropped: see 4.1.)
- Draw with the 7a line shader, gaps 0, luminance 0.022 T: one more draw call. Setting `boundaries`, default false.

## 5. Slice 7c: comets and asteroids

### 5.1 Data

`scripts/data/fetch_small_bodies.py`, run by hand, writes `public/data/small-bodies/elements.json` and test fixtures. JPL data, public domain.

- **Identity and brightness**: SBDB with `full-prec=1&phys-par=1`. The sample fetched has no physical parameters because it was asked for without `phys-par`.
- **Elements**: SBDB gives one set per body, and its epoch may be old: **1P/Halley's is JD 2439875.5, January 1968**. So also take osculating elements from Horizons (`EPHEM_TYPE=ELEMENTS`) at chosen dates, and store several sets per body.

| Bodies | Sets |
|---|---|
| Ceres, Pallas, Juno, Vesta | every 2 years, 2000 to 2050 |
| 2P, 12P, 67P | at each perihelion from 1990 to 2040 |
| 1P | perihelia of 1910, 1986 and 2061 |
| C/1995 O1, C/2020 F3, C/2023 A3 | at perihelion |

```js
{ id, name, type: 'asteroid' | 'comet', source, retrieved,
  H, G,                                       // asteroids
  M1, K1,                                     // comets, total magnitude; null if not given
  sets: [{ epochJd, e, q, i, node, peri, tpJd, validDays }] }   // AU, deg (J2000 ecliptic), TDB
```

**`validDays`** is measured, not guessed: the script steps away from each epoch in 30-day steps to 10 years, compares our two-body position with Horizons, and stores the last offset where the error is under 10 arcmin. The app uses the set nearest in time. Outside `validDays` the notice says "Approximate: orbit data are for <month year>". Beyond 5 times that, `position` is null and the notice says "No reliable orbit for this date".

### 5.2 Solver (`src/js/astro/two-body.js`, pure)

```js
export function stumpff(z, out)                                 // c0..c3
export function perifocal(q, e, dtDays, out)                    // [x, y, r], AU
export function elementsToEcliptic(set, jdTdb, out)             // heliocentric J2000 ecliptic, AU
```

One formula for every eccentricity. With `mu = k^2`, `a = mu (1 - e) / q`, `c_n = c_n(a s^2)`:

```
t - T = q s + mu e s^3 c3            solve for s; the derivative is r, always positive
r     = q + mu e s^2 c2
x     = q - mu s^2 c2
y     = s c1 sqrt(mu q (1 + e))
```

- `k = 0.01720209895` **M**.
- For `e < 1` first reduce `t - T` to within half a period. Skip this when the period exceeds 10^6 days.
- Newton from the parabolic solution with the same `q`, kept inside a bracket and bisecting when a step leaves it. At most 50 iterations.
- For `|z| < 0.1` use the series for `c2`, `c3`; elsewhere the trigonometric or hyperbolic forms.

### 5.3 Ephemeris (`src/js/astro/small-bodies.js`)

`createSmallBodies(data)` -> `{ bodies, byId, update(utcMs, lat, lon) }`, with records like M5's and the same grid sampler at 3600 s. Move `createTrack` out of `ephemeris.js` into `astro/track.js` and share it.

- Helio position from the solver, ecliptic to EQJ by `Rotation_ECL_EQJ`, minus Earth from `HelioVector`, minus `ObserverVector(time, observer, false)`.
- Light time: two iterations. For aberration, take Earth at the emission time as well, as the library's `GeoVector` does. The planets then carry the same correction.
- **Comets**: `m = M1 + 5 log10(delta) + K1 log10(r)`. **Asteroids**: the IAU H, G system. Take both formulas and the constants from the Horizons manual **M**.

### 5.4 Drawing

- A comet's or asteroid's point goes into M5's planet points: no new draw call. The inspector's magnitude row has the note "prediction".
- **Coma**: added to M6's glow instances, profile proportional to `1/rho`, flux from the total magnitude, diameter 100,000 km **T**. So a faint comet is invisible for the same reason a faint galaxy is. The row says "Coma size: illustrative".
- **Tails**: one mesh, one draw call, rebuilt when the sampler moves on. Directions are physical, lengths are not.
  - Ion: a straight line from the nucleus along the Sun-to-comet vector **in space**, then projected.
  - Dust: points released `tau` days ago, displaced by `0.5 g tau^2` away from the Sun and `g w tau^3 / 3` against the motion, with `g = 0.5 T * mu / r^2` and `w` the orbital angular speed. This curves by itself.
  - Length: ion `0.1 AU / r`, dust `tau` to 40 days T. The tails share 40 percent of the coma's light T, spread over their area by the same brightness formula, so they vanish when the comet is faint.
  - Colours nearly grey: ion `(0.94, 1.00, 1.08)`, dust `(1.06, 1.00, 0.90)`.
- Selecting shows "Tail length is illustrative."

`objects/small-body-source.js`, kind `'smallbody'`: rows for magnitude, distance from Earth and Sun, elongation, perihelion date (`instant`), element date and source.

## 6. Slice 7d: meteor showers

### 6.1 Data

`src/js/data/showers.js`: Quadrantids, Lyrids, Eta Aquariids, Perseids, Draconids, Orionids, Leonids, Geminids, Ursids. **Every value comes from the working list in the IMO Meteor Shower Calendar**, with its year and URL. It has not been fetched. I give no values, on purpose. If the calendar or its terms cannot be read, 7d is blocked.

```js
{ code, name, start, peak, end,        // solar longitude, deg, J2000
  ra, dec, dRa, dDec,                  // radiant at peak, deg, and drift per deg of solar longitude
  speedKmS, r, zhr, variable }         // r: population index; variable: rate differs from year to year
```

### 6.2 Maths (`src/js/astro/meteors.js`, pure)

```js
export function solarLongitude(sunEqj)                  // J2000, deg, from the geocentric Sun vector
export function nextLongitude(targetDeg, utcMs, sunAt)  // utcMs when it is next reached
export function shownZhr(shower, lonDeg)
export function hourlyRate(zhr, r, radiantAltDeg, limit) // zhr * sin(alt) * r^(limit - 6.5); 0 below the horizon
export function createMeteorField({ seed, capacity })   // -> { step(dtMs, rates, out), count }
```

- Solar longitude in the IMO calendar is J2000. `SearchSunLongitude` is of date and is wrong here.
- `shownZhr` falls exponentially from the peak to 1 at each end of the window. It is a model and the interface says so.
- `limit` is `min(6.5, nelm - moonDrop) + D(sunAlt)`, so moonlight and twilight cut the rate.
- The field draws arrival times as a Poisson process over the whole visible hemisphere, not only the part on screen. Each meteor starts at a random point, moves directly away from the radiant at `speed * sin(distance from radiant) * sin(altitude) / 100 km` radians per second, lasts 0.3 to 0.9 s T, and has a magnitude drawn from `r`.
- Its own seeded generator. `Math.random` is not used.

### 6.3 Drawing and interface

- `render/meteors.js`: 12 instanced streaks, one draw call, not drawn when empty. White with a faint fade along the trail; the peak follows `starPeak` of the magnitude.
- None when: `|rate| > 1` or paused, reduced motion, `test=1` (unless the test steps the field itself), radiant below the horizon, or the setting `meteors` (default true) is off.
- `objects/shower-source.js`, kind `'shower'`: `position` is the drifted radiant while active, else null. Rows: active or not, next peak (`instant`), rate at best (`number`, note "varies" where true), rate expected now (note "estimate"), speed, Moon ("82% lit, above the horizon"). Notice when active: "Meteors shown are simulated."

## 7. Slice 7e: satellites (sketch)

Not recommended this cycle. Positions need SGP4. `satellite.js` would be a new runtime dependency, which is ruled out, and a verified port is a large task. A snapshot of elements is stale after about two weeks, so an offline app would mostly show "elements too old".

If it is ever built: `astro/sgp4.js` checked against the published test vectors; a dated CelesTrak snapshot; `satellite-source.js` returning a null position and a notice after 14 days; sunlit or shadowed from M5's `earthShadow` geometry; off by default; one draw call.

## 8. Shared contract changes

1. Sources may have `marker: false` and `highlight: true` (7a).
2. `data/credits.js` exports `CREDITS = [{ name, by, license, url }]`; the help view and README list it (7a, unless M6 is first).
3. Settings: `constellationNames`, `boundaries`, `meteors`, each with a row in `LAYERS`.
4. Test hook: `labels()` -> `[{ kind, text, left, top, width, height }]`; `figure(con)` -> projected segments after the gaps; `smallBody(id)` -> `{ x, y, mag, distAu, ionPaDeg, dustPaDeg, sunPaDeg }`; `meteors()` -> `{ rate, count }`.

## 9. File ownership

Paths are under `src/js/` unless they start with `scripts/`, `data/sources/`, `public/` or `tests/`.

| Slice | astro-data | renderer | ui |
|---|---|---|---|
| 7a | `scripts/data/build_constellations.py`; `data/sources/stellarium/**`; `public/data/constellations/**`; `objects/constellation-source.js`; `tests/data/test_build_constellations.py`; `tests/unit/{figures,constellation-source,catalog}.test.mjs` | `render/{lines,labels,label-layout,cardinals,selection-marker,sky-renderer}.js`; `main.js`; `test-hook.js`; `state/**`; `tests/unit/{label-layout,state}.test.mjs`; deletes `data/constellation-lines.js` | `ui/**`; `data/credits.js`; `src/css/style.css`; `README.md` |
| 7b | `scripts/data/build_boundaries.py`; `data/sources/boundaries/**`; `public/data/constellations/boundaries.json`; `data/boundary-geometry.js`; `astro/b1875.js`; their tests | `render/{lines,sky-renderer}.js`; `main.js`; `state/**` | `ui/layers.js`; `README.md` |
| 7c | `scripts/data/fetch_small_bodies.py`; `public/data/small-bodies/**`; `astro/{two-body,small-bodies,track,ephemeris}.js`; `objects/small-body-source.js`; their tests and fixtures | `render/**`; `main.js`; `test-hook.js` | `data/credits.js`; `README.md` |
| 7d | `data/showers.js`; `astro/meteors.js`; `objects/shower-source.js`; their tests | `render/{meteors,sky-renderer}.js`; `main.js`; `test-hook.js`; `state/**` | `ui/layers.js`; `README.md` |

qa writes `tests/e2e/m7*-*.spec.js` after each slice. In 7a, `catalog.test.mjs` line 5 imports the deleted file; astro-data moves that test to `figures.test.mjs`.

## 10. Verification plan

```
python scripts/data/build_constellations.py      (twice: byte-identical)
npm run test:all
```

**7a**
- 88 figures; every HIP resolves; each star's catalog constellation equals the figure's, or is on a reviewed list.
- `label-layout`: 200 random labels, 1,000 seeds: no two placed boxes overlap, all inside the view, the highest priority always placed. The same input twice gives the same result. A label that moves 0.5 px per step does not alternate between shown and hidden.
- End to end: `labels()` boxes never overlap, over 40 views (8 azimuths, 5 fields) at 1440x900 and 390x844, and while panning.
- Orion at fov 40: each segment from `figure('Ori')` ends at least 4 px from its star.
- Choosing "Orion", "Ori" and "Great Bear" from search slews and highlights. Both Serpens labels appear in a wide summer view.
- Year 1 and year 3000: Ursa Major's lines still end beside its stars.
- `stats().calls` unchanged from before 7a.
- Screenshots: dense northern and southern sky, names on and off, mobile, zen mode, night vision. Look at them.

**7b**: AC 4 with 1,000 seeded points; the corner check in 4.2; a screenshot near each pole.

**7c**
- Barker's equation at `e = 1`; Kepler's equation at `e = 0, 0.5, 0.97`; the hyperbolic form at 1.5. Near `e = 1` the distance from the parabola shrinks in proportion to `e - 1`; a fixed 1e-6 AU is impossible, because the true orbits differ by up to 3e-4 AU after 100 years.
- Horizons fixtures: within 2 arcmin at each epoch; the edge of `validDays` under 10 arcmin.
- Ion tail within 2 degrees of the anti-solar angle on screen.
- C/2020 F3 in July 2020 visible at Bortle 3; 67P at a poor apparition not visible.

**7d**: next peaks against the calendar's own dates, within an hour; the seeded field's rate within 20 percent over 200 simulated hours; streak directions pass within 1 degree of the radiant; no streaks in each excluded state.

## 11. Helium offload plan

No npm packages needed.
1. **`label-layout`** (7a): the module and its test, from section 3.1.
2. **`two-body`** (7c): the module and its test, from section 5.2. Report a mismatch; do not adjust the formulas.

## 12. Edge cases and risks

- **CC BY-SA without a version** is unusual. Keep the figures in their own file with the exact wording, and mention it in PROGRESS.md.
- **Label measuring** forces layout. Create at most 20 new labels per frame.
- **Long labels on narrow screens** ("Camelopardalis") may never fit beside others. Accepted: search finds it.
- **High time rates**: at 10000x labels jump. Above 1000x, hide constellation names.
- **Boundary edges through 0h**: a parallel edge may run from 23:20 to 00:00. Follow increasing right ascension.
- **Polar edges**: `tan(d)` is large near the pole, and Ursa Minor's border reaches 88 degrees. Use more steps, not a special case.
- **Comets near the Sun** have large magnitude errors and are drowned in twilight. Leave them to the twilight rules.
- **Halley between apparitions** has no valid set. That is correct behaviour, not a bug.

## 13. Changes from the ticket and brief

1. **Figures** come from Stellarium's data under CC BY-SA, as decided. The ticket had ruled it out as GPL.
2. **Boundaries were in the fetched file after all.** VI/49 stays primary. (Superseded: see 4.1.)
3. **Elements** come from Horizons as well as SBDB, because SBDB's Halley set is from 1968. Pallas, Juno and Vesta are added.
4. **AC 9**, the live fetch button, is dropped: the app is offline at run time, and the script updates the data.
5. **7e** is not built.
