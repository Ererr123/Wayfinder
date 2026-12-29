# M6 design: deep-sky objects

Ticket: `.claude/tickets/m6-deep-sky.md`. Needs M3b, M4 and M5 committed. Slice 7a of `m7-small-bodies-constellations.md` may ship before it; neither depends on the other.

**T** marks a hand-calculated display value that nobody has rendered. **M** marks a number or fact from memory: astro-data checks it against a source before use. Values quoted from OpenNGC were read from the fetched file.

## Design summary

About 150 objects from OpenNGC are packed offline into one small JSON file. Each is drawn as a smooth glow whose mean surface brightness comes from its catalog magnitude and size, against the same sky brightness the Moon and Bortle class already set. So most are nearly invisible at a naked-eye field, as in reality. Clusters glow only by the light of stars that are not being drawn. Outline symbols are an option, off by default.

## 1. Invariants

- Positions are J2000 (EQJ) unit vectors in `eqjGroup`, like stars. No proper motion.
- Position angle is measured from north through east: at `pos`, `east = normalize(z x pos)`, `north = pos x east`, long axis `= cos(PA) * north + sin(PA) * east`. In a north-up view east is on the **left**.
- Brightness `B` is in nanolamberts, surface brightness in V mag per square arcsec, both as in `astro/moonlight.js`.
- Catalog axes are full diameters in arcmin (but see section 2.4). Semi-axes in radians are used for drawing.
- A B magnitude is never labelled or used as V without the word "estimated".

## 2. Data

### 2.1 What the source contains

Checked in the fetched copies:

- All 110 Messier numbers are covered: 107 rows of `ongc.csv` have an `M` value, `M040` and `Mel022` (M45) are in the addendum, and `M102` is an addendum row of type `Dup` pointing to M101 ("Identification is controversial, here we take NED assumption").
- Separator `;`. Columns used: `Name, Type, RA, Dec, Const, MajAx, MinAx, PosAng, B-Mag, V-Mag, SurfBr, Hubble, Pax, M, NGC, IC, Identifiers, Common names, Sources`.
- `SurfBr` exists only for galaxies, and comparing it with the B magnitude and axes shows it is a B-band mean. It is not used; section 3 computes surface brightness for every type the same way.
- `Const` uses `Se1` and `Se2` for the two parts of Serpens. Both become `Ser`.
- Caldwell numbers are in `Identifiers` as `C 031`, or are the name itself in the addendum (`C014`).
- Many nebulae have no position angle (M42, M8, M16, NGC 7000, both Veil parts), and several objects have no magnitude (NGC 2237, NGC 4755, IC 2602, `C014`).

### 2.2 Bad magnitudes

Some V values cannot be right. NGC 253 has B 7.94 and V 11.11; M14 has B 9.55 and V 5.73; M15 has B 3.00 and V 6.30. The builder applies one rule:

```
V present, and B absent or -0.5 <= B-V <= 2.0      -> mag = V, band 'V'
V present, B-V outside that range                  -> the row must be in overrides.json, or the build fails
V absent, B present                                -> mag = B, band 'B'; drawing uses vEst = B - 0.8 for galaxies, B otherwise
neither                                            -> mag null: search, inspector and outline only
```

By my reading the rule flags NGC 253, 4565, 4945, 2070, M8, M14, M15, M17, M19, M20 and M26. There may be more.

It misses globular clusters with a wrong V and no B: M10 is listed at 4.98 and M12 at 6.07, against about 6.6 and 6.7 **M**. So **check every globular** against Harris, *Catalog of Milky Way Globular Clusters* (CDS VII/202 **M**).

`overrides.json` holds `{ id, field, value, reason, source, url, retrieved }`. No value goes in without a source that was opened. If none can be found, set the field to null.

### 2.3 The list

All Messier objects, plus these 42 ids, each seen in the file:

```
C014 NGC0869 NGC0884 NGC6960 NGC6992 NGC3372 NGC0253 NGC5139 ESO056-115 NGC0292
NGC0104 NGC7000 NGC2237 NGC7293 NGC4565 NGC0891 NGC7789 NGC0457 NGC6543 NGC2392
NGC5128 NGC4755 NGC3532 NGC6397 NGC2070 NGC7662 NGC3242 NGC6752 NGC7331 NGC4631
NGC7009 NGC6231 NGC2403 NGC1499 NGC2264 IC2602 IC2391 C041 Mel111 C099 B033 Cl399
```

`M102` is not an object: it is an alias of M101, and choosing it says "M102 is taken to be M101". NGC 2244 and 2239 are aliases of NGC 2237.

### 2.4 Things to settle from the source

- **Cluster sizes.** The OpenNGC README says cluster `MajAx` comes from the MWSC column `central_radius`. Read `NGC_guide.txt` and MWSC: if the values are radii, not diameters, double them in the builder and say so. M13 is 16.5 in the file.
- **NGC 6960** has axes 210 x 160, which is the whole Veil loop, but the position of its western edge. Give it an override or `glow: 'none'`.
- **Magnitudes of nebulae with clusters** (M8, M16, M20) may be the cluster's. Where the source says so, use `glow: 'none'`.

### 2.5 Files

| Path | Content |
|---|---|
| `scripts/data/fetch_openngc.py` | Downloads the two CSV files, guide and licence at a **pinned commit**; writes the rows needed, unchanged, to `data/sources/openngc/rows.csv` with `LICENSE` and `SOURCE.json` (commit, URLs, SHA-256, date). Needs network; run once by hand. |
| `data/sources/openngc/selection.json`, `overrides.json` | The list above; the corrections |
| `scripts/data/build_deep_sky.py` | Offline, stdlib, deterministic. Also reads `data/hyg_v42.csv`. |
| `public/data/deep-sky/objects.json`, `LICENSE.txt` | Output, about 40 KB. CC BY-SA 4.0, kept apart from the code. |

```js
{ format: 1, source: { name, commit, sha256, license: 'CC BY-SA 4.0', url, attribution },
  objects: [{ id,                     // 'M31', else the OpenNGC name: 'NGC253', 'IC2602', 'C14'
    name,                             // common name or null
    aliases: [],                      // 'NGC 224', 'C 14', other names
    type, con, ra, dec,               // section 3.2; IAU abbreviation; hours and degrees, J2000
    maj, min, pa,                     // arcmin, arcmin, deg in [0,180); null if unknown
    mag, band, vEst,                  // band 'V' | 'B' | null; vEst drives the drawing
    rest,                             // clusters: [vRest at 6.5, vRest at 8.5], entries may be null
    distPc, glow }] }                 // glow 'disc' | 'none'
```

A missing `MinAx` means a circle: `min = maj`.

**Distance** is `1000 / Pax` for open clusters, associations and planetary nebulae with `Pax >= 0.5`, noted "from parallax". Everything else is null: the parallaxes listed for galaxies are noise (M81 has 0.1495), and those of globulars are too small to trust.

**`rest`** is the light a cluster has left after subtracting catalog stars within its radius: `-2.5 log10(10^(-0.4 V) - sum 10^(-0.4 m))` over HYG stars to 6.5 and to 8.5. If the difference is not positive, null. So the Beehive is a haze at a wide field and becomes its stars on zooming in, and the Pleiades should get no glow. A bright foreground star can spoil the sum; list the clusters that come out null and look at each.

**Validation.** Fail on NaN, `min > maj`, PA outside [0,180) after `mod 180`, a duplicate id, a missing Messier number, or a type not in the table. Compare `con` with `Astronomy.Constellation` in a unit test, with a reviewed exception list.

## 3. Brightness

### 3.1 `src/js/astro/surface-brightness.js` (pure)

```js
export function meanBrightnessNl(vMag, majArcmin, minArcmin)   // B averaged over the ellipse
export function glowLuminance(objectNl, skyNl, fovLimit)       // scene luminance to add
export function profileScale(type)                             // section 3.2, computed once
export function visibility(obj, env)                           // section 3.3
```

```
S     = V + 2.5 log10(pi/4 * maj * min * 3600)
B     = 34.08 * exp(20.7233 - 0.92104 * S)
skyNl = nightBrightness(nightLuminance) + moonNl               both from moonlight.js
glow  = 3 T * 10^(0.2 * (fovLimit - 6.5)) * 0.0105 * ( ((skyNl + B)/54)^0.51 - (skyNl/54)^0.51 )
```

This is the display curve M5 uses for moonlight, so an object loses contrast under a bright sky without a separate rule. The zoom factor reaches 2.5 at fov 12. It is a concession: a telescope makes a nebula larger, never brighter per unit area. Say so in the code.

By hand, M31 (V 3.44, 178' x 70') averages 41 nL. At Bortle 3 and a wide field that adds 0.008 on average and 0.040 at the centre, to a sky of 0.0145. At Bortle 7 the centre adds 0.018 to 0.046.

Multiply by extinction per channel at the object's altitude and by M3's Milky Way twilight term `1 - smoothstep(-18, -10, sunAlt)`.

### 3.2 Types and profiles

`rho` is elliptical radius, 1 at the catalog edge. The drawn profile is `scale * shape(rho) * edge(rho)`, where `edge = 1 - smoothstep(0.85, 1, rho)`, or `(0.8, 1)` for planetaries and remnants.

`profileScale` integrates `2 rho * shape * edge` from 0 to 1 numerically and returns the inverse, so the mean over the ellipse is 1 and flux is right whatever the shape. Do not type the scales in by hand; the last column only says what to expect. Shape constants are **T**.

| `type` | OpenNGC | `shape(rho)` | Centre, about |
|---|---|---|---|
| `spiral` | `G`, Hubble S, SB, I | `exp(-3.2 rho)` | 6.5 |
| `elliptical` | `G`, Hubble E, S0 | `1 / (1 + (rho/0.12)^2)` | 17 |
| `globular` | `GCl` | `(1 + (rho/0.2)^2)^-1.5` | 16 |
| `open` | `OCl`, `*Ass`, `Cl+N` without nebula axes | `exp(-2 rho^2)`, flux from `rest` | 2.5 |
| `nebula` | `HII`, `Neb`, `EmN`, `Cl+N` | `exp(-2 rho^2)` | 2.5 |
| `reflection` | `RfN` | as nebula | 2.5 |
| `planetary`, `remnant` | `PN`, `SNR` | 1 | 1.2 |
| `dark` | `DrkN` | no glow | |
| `stars` | `**`, `Other` (M40, M73) | no glow: the stars are drawn already | |

A galaxy without a Hubble type counts as `spiral`. No arms, rings, dust lanes or knots: the catalog does not contain them.

**Colour** is nearly grey, unit luminance: ellipticals and globulars `(1.05, 1.00, 0.92)`, spirals and reflection `(0.98, 1.00, 1.05)`, emission and planetary `(0.97, 1.01, 1.00)` **T**.

**No position angle, unequal axes**: draw a circle of the same area, and the inspector says "orientation not listed".

**Already drawn by the Milky Way model** (`data/milky-way-model.js`): both Magellanic Clouds, M24 and the Coalsack. They have `glow: 'none'`, or they would be drawn twice.

### 3.3 Visibility line

An estimate, and labelled as one.

```
C       = B / skyNl
effMag  = V + extinction + max(0, 5 log10(0.1 / C))            the last term: too little contrast
limit   = nelm - moonDrop + D(sunAlt) - 1                      1 mag for being extended
gain    = 5 log10(aperture mm / 7)                             50 mm: 4.3, 200 mm: 7.3
```

First match wins: below the horizon -> "Below the horizon"; `effMag <= limit` -> "Naked eye"; `<= limit + 4.3` -> "Binoculars"; `<= limit + 7.3` -> "Small telescope"; otherwise "Not visible now". An object without `vEst` has no line.

By hand near the zenith, no Moon:

| | V | Mean nL | Bortle 3 (102 nL) | Bortle 7 (977 nL) |
|---|---|---|---|---|
| M31 | 3.44 | 41 | 3.4: naked eye | 5.3: binoculars |
| M33 | 5.79 | 26 | 5.8: naked eye, just | 8.7: small telescope |
| M101 | 7.90 | 15 | 7.9: binoculars | 11.9: not visible now |

## 4. Drawing (`src/js/render/deep-sky.js`)

```js
export function createDeepSky(objects) // -> { objects: Object3D[], setSky({ skyNl, twilight, air }), setView(fov, height, fovLimit),
                                       //      setSettings({ glow, outlines }), setPixelRatio(r), measure(id, out) }
```

| Draw call | Content |
|---|---|
| Glow | One instanced quad, additive, layer `DEEP_SKY`. Instance data: `pos`, semi-axes, PA, mean nL, type |
| Point | Small objects as one `Points` with M3's star shader compiled `STEADY` (from M5) |
| Outline | One instanced quad; not drawn when the option is off |

- **Small objects.** With `r` the geometric-mean radius in CSS px, the glow has weight `smoothstep(1.5, 4, r)` and the point one minus that. The point uses `vEst` as a star's magnitude and obeys `drawnMagLimit` with extinction. So a compact planetary shows as a faint star and M101, of similar magnitude, does not.
- The glow needs no magnitude limit: the formula makes it vanish.
- `rest` is interpolated in brightness between its two values as `fovLimit` goes from 6.5 to 8.5; null counts as zero light.
- Quads are on the tangent plane, sized 1.05 times the ellipse. The largest drawn object is about 3 degrees, so this is accurate.
- The Moon's disc hides them through the same uniform as stars (M5 section 4.1).
- Instance data is written once. Only uniforms change per frame.

**Outlines** (`settings.deepSkyOutlines`): 1 CSS px, luminance 0.045 T, neutral, on the catalog ellipse with a minimum semi-axis of 6 px. Chart convention: plain ellipse for galaxies and nebulae, dashed circle for open clusters, circle with a cross for globulars. Drawn for objects with `effMag <= limit + 7.3`, for any object over 12 px, and for the selected one; those without a magnitude count as visible. Hidden with the other annotations in zen mode.

## 5. Object source and search

### 5.1 `src/js/objects/deep-sky-source.js`, kind `'dso'`

`createDeepSkySource(load)` where `load()` returns the parsed file. `main.js` starts it after the first frame. `search` waits for it; every other method returns null or an empty list until then. If it fails, search still answers from the other sources.

- **Search** (`data/dso-designation.js`, pure): `parseDso(query)` accepts `m31`, `m 31`, `messier 31`, `ngc224`, `ngc 0224`, `ic 2602`, `c14`, `caldwell 14`, case-insensitive. A match scores 1. Names score as in `body-source.js`, with `fuzzyScore` capped at 0.7. `C14` returns the Double Cluster first, then its two clusters.
- **Rows**: type (`text`), magnitude (note "V", or "B, blue light"), size (`size`, note "orientation not listed" where true), distance (`parsecs`, note "from parallax"), visibility (`text`, note "estimate"). Type is a plain phrase: "Spiral galaxy", "Globular cluster".
- `title.also` lists the other designations. No prose descriptions: the rows say all the data supports.
- `framingFov(id)`: `clamp(6 * maj / 60, 0.5, 40)` degrees; 2 if the size is unknown.
- `frameOnChoice: true`. See section 5.2.
- `pickables()`: `radius` is the semi-minor axis, `priority` 6 T, `mag = max(4, effMag)`, or 4 if outlined. Refilled when the light or observer changes, not every frame.

### 5.2 Changes to shared contracts

1. **Row type `size`**: value `[majArcmin, minArcmin]`, shown as `3.0° x 1.2°`, `16.5'` or `42"`.
2. **`frameOnChoice`** on a source: choosing a result also zooms to `framingFov`, if the current field is wider. M5's rule stands for every source without it.
3. **`camera.slewTo(az, alt, { screenY, fov })`** eases `fov` with the direction.
4. **`pick`** caps `radiusPx` at 24. Otherwise M31 would take every tap meant for M32, which lies inside it.
5. **Settings** `deepSky: true`, `deepSkyOutlines: false`, with rows in `LAYERS`: "Deep-sky objects", "Deep-sky outlines".
6. **Credits**: one line in `data/credits.js` (created by slice 7a or M6, whichever is first), shown in help.

Labels appear only for the selected object, through the label layer of `m7-small-bodies-constellations.md` section 3 if that exists. M6 does not build one.

## 6. File ownership

| Agent | Files (under `src/js/` unless noted) |
|---|---|
| astro-data | `scripts/data/{fetch_openngc,build_deep_sky}.py`; `data/sources/openngc/**` (repo root); `public/data/deep-sky/**`; `astro/surface-brightness.js`; `data/dso-designation.js`; `objects/deep-sky-source.js`; `tests/data/test_build_deep_sky.py`; `tests/unit/{surface-brightness,dso-designation,deep-sky-source,deep-sky-data}.test.mjs`; `tests/fixtures/simbad-dso.json` |
| renderer | `render/{deep-sky,sky-renderer,picking,camera-controller}.js`; `main.js`; `test-hook.js`; `state/**`; `tests/unit/{picking,state}.test.mjs` |
| ui | `ui/**`; `data/credits.js`; `src/css/style.css`; `README.md` |
| qa, after all | `tests/e2e/m6-*.spec.js` |

The renderer can start on a five-object fixture in its test; it does not wait for the data. The GLSL profiles take their constants from `surface-brightness.js` through `render/glsl.js`.

**Test hook**: `dso(id)` -> `{ x, y, az, alt, majorPx, minorPx, paScreenDeg, meanLuminance, pointWeight, effMag, visibility } | null`. `paScreenDeg` is counted anticlockwise from screen up.

## 7. Verification plan

```
python scripts/data/fetch_openngc.py          (once, by hand; needs network)
python scripts/data/build_deep_sky.py         (twice: the output must be byte-identical)
npm run test:all
```

**Unit and data**
- Exactly 109 Messier objects plus the M102 alias; every id in the list present or reported.
- 15 objects within 1 arcmin of SIMBAD positions, with the query and date in the fixture. SIMBAD is one of OpenNGC's own sources, so this tests our parsing, not the catalog.
- Each scaled profile has a mean of 1 within 1 percent, integrated by a different method from the module's own.
- The luminances for M31 in section 3.1 within 10 percent, and every verdict in the table of section 3.3 except M33 at Bortle 3, which sits on the line.
- `glowLuminance` falls with Bortle class and moonlight, and is 0 for `B = 0`.
- Search: every form in AC 13, plus "NGC 0224" and "m102".

**End to end**
- M31, M42 and M13 at fov 5, outlines on: `majorPx` within 2 px of catalog size. M31's long axis lies 35 degrees from the direction of celestial north, measured towards celestial east; get both directions from `radec()` points 1 degree away. **This catches a mirrored angle; do not weaken it.**
- Bortle 3, no Moon, fov 60: `sample()` at M31 is brighter than sky 5 degrees away; at Bortle 8 the difference is clearly smaller; at sunset it is zero.
- M101 against a planetary of similar magnitude, at fov 20.
- M45 with the layer on and off: no difference beyond noise.
- Taps: on M32, on M31's centre, and on a star inside M44.
- `stats().calls` rises by at most 3. Virgo and Sagittarius at fov 10: frame time within 1 ms of the layer turned off, on the real GPU.
- Screenshots listed in the ticket, with outlines off and on. Look at them.

## 8. Helium offload plan

1. **`dso-builder`**: `build_deep_sky.py` and its test, given the vendored rows. The brief must say: never supply a missing value.
2. **`dso-maths`**: `surface-brightness.js`, `dso-designation.js` and tests. Do not change a constant to pass a test; report the mismatch.

## 9. Edge cases and risks

- **Data quality is the main risk.** The B-V rule catches some errors, not all. An object whose drawn brightness looks wrong should be checked at the source, not tuned.
- **Below 8-bit steps.** The faintest glows are under one display level. M3's dithering must stay on.
- **Large nebulae** (NGC 7000, NGC 1499) have quoted magnitudes that overstate what is seen. If one looks bright on the page, the magnitude is suspect; use `glow: 'none'`.
- **Zero-size or missing axes**: point only.
- **Poles**: `east` is undefined at exactly +/-90 degrees. No listed object is there; guard the division anyway.
- **Zoom limits**: fov 0.1 on M31 fills the screen with an even glow. Accepted.

## 10. Changes from the ticket

1. **AC 7**: types differ by brightness profile, colour and outline symbol, not by drawn arms or shells, following the coordinator's "no invented detail". Dark nebulae, M40 and M73 have no glow.
2. **AC 8** is measured on the outline, since a glow has no edge.
3. **AC 9**: a glow has no visibility threshold; thresholds apply to points, outlines and the text estimate.
4. **AC 15**: no written descriptions.
