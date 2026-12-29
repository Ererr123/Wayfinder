# M2 design: offline HYG v4.2 star catalog

Ticket: `.claude/tickets/m2-star-catalog.md`. Builds on `.claude/designs/m1-foundation.md`, whose frame and unit invariants (section 1) apply unchanged.

## Design summary

A stdlib Python builder packs HYG into two fixed-point columnar binaries with one shared layout, plus a small JSON file for sparse text fields. The browser loads 9,026 stars at startup and 52,837 more on first zoom. `StarCatalog` keeps its M1 shape, so the change is contained in `data/`, `astro/`, the star shader, search and the inspector.

## 1. Frame and unit invariants

- Stored positions are HYG RA/Dec: J2000 equator, epoch J2000.
- Order: proper motion in EQJ, then `eqjToEqd`, then `eqdToWorld`. Proper motion changes the vertex buffer (rarely); the other two stay GPU matrices.
- `pmra` already includes cos(Dec). Evidence: the CSV gives Polaris (Dec 89.26) 44.22 mas/yr, the known Hipparcos mu-alpha-star value; without the factor it would be near 3,400.
- Distances are parsecs on disk. Light-years, absolute magnitude and luminosity are derived in one place (section 4.1).
- Star RGB is **linear** sRGB, largest channel 1. The shader encodes for output, which M3's HDR pipeline needs.

## 2. Tiers

A strict partition of HYG minus Sol (`id` 0):

| Segment | Rule | Count | File |
|---|---|---|---|
| `core` | mag <= 6.5 | 8,920 | `core.bin`, first rows |
| `named` | mag > 6.5 and has a proper name | 106 (59 up to mag 8.5, 47 fainter) | `core.bin`, after core |
| `deep` | 6.5 < mag <= 8.5, no proper name | 52,837 | `deep.bin` |

Total 61,863. Tests must count these independently from the CSV, not only compare with this table.

The 47 faint named stars (Proxima, Barnard's Star and others) are therefore searchable and selectable at startup. They are drawn only when the magnitude limit reaches them, or when selected, where the ring marks the spot.

A star's **global index** is its row in `core.bin`, or `9026 + row` in `deep.bin`. Rows are sorted by `(mag, id)` within each segment, so indices are stable for a given catalog build.

## 3. Files in `public/data/stars/`

### 3.1 Binary layout, `core.bin` and `deep.bin`

No header. Little-endian. Columnar: each column is contiguous, `n` rows, in this order. 40 bytes per star.

| Column | Type | Offset | Unit | Missing |
|---|---|---|---|---|
| `ra` | uint32 | 0 | 1e-6 hour | never |
| `dec` | int32 | 4n | 1e-6 deg | never |
| `pmra` | int32 | 8n | 0.01 mas/yr | 0 |
| `pmdec` | int32 | 12n | 0.01 mas/yr | 0 |
| `dist` | uint32 | 16n | 1e-4 pc | 0xFFFFFFFF |
| `id` | uint32 | 20n | HYG id | never |
| `hip` | uint32 | 24n | HIP number | 0 |
| `hd` | uint32 | 28n | HD number | 0 |
| `mag` | int16 | 32n | 0.001 mag | never |
| `ci` | int16 | 34n | 0.001 B-V | -32768 |
| `spect` | uint16 | 36n | index into the file's spectral table | 0xFFFF |
| `con` | uint8 | 38n | index into `constellations` | 0xFF |
| `flags` | uint8 | 39n | bit 0: proper motion capped at source | 0 |

All columns are naturally aligned, so typed-array views work with no copy. Sizes: `core.bin` 361,040 bytes, `deep.bin` 2,113,480 bytes.

- Quantise with `round()`. Most values are exact; a few rows at the end of the CSV have 8-decimal RA, where the error is below 0.01 arcsec.
- If RA rounds to 24,000,000, store 0. Any other out-of-range value, NaN or Infinity is a build error naming the row id.
- `flags` bit 0 is set when `|pmra|` or `|pmdec|` >= 9999.99. One row qualifies (Barnard's Star). Store the source value and report the count; do not substitute the literature value.
- `ci`, `hip`, `hd` blank means missing.

### 3.2 `core-meta.json`

Sparse text and numbers for the 9,026 startup rows. Sparse columns are `[rowIndex, value]` pairs in ascending row order.

```json
{
  "format": 1,
  "spect": ["A0m...", "B8Ia"],
  "proper": [[0, "Sirius"]],
  "bayer":  [[0, "Alp"]],
  "flam":   [[0, 9]],
  "gl":     [[0, "Gl 244A"]],
  "hr":     [[0, 2491]],
  "rv":     [[0, -9.4]],
  "var":    [[34, "Alp", 0.281, 0.571]]
}
```

- `var` rows are `[row, designation, brightestMag, faintestMag]`, numbers null when blank. HYG's own `var_min` / `var_max` labels follow brightness, not magnitude: for Betelgeuse `var_min` is 0.571 and `var_max` 0.281. The builder sorts the pair numerically so this cannot be misread.
- `rv` exactly 0.0 is omitted: HYG writes 0.0 for unknown (420 rows in core, and most recently named exoplanet hosts).
- `proper` keeps its diacritics.

`deep-meta.json`: `{ "format": 1, "spect": [...] }`. Loaded together with `deep.bin`.

### 3.3 `manifest.json`

```json
{
  "format": 1,
  "epoch": "J2000.0",
  "frame": "equatorial J2000, HYG RA/Dec",
  "endianness": "little",
  "recordBytes": 40,
  "columns": [{"name": "ra", "type": "uint32", "scale": 1e-6, "unit": "hour", "missing": null}],
  "constellations": ["And", "Ant"],
  "files": {
    "core": {"bin": "core.bin", "meta": "core-meta.json", "bytes": 361040, "segments": {"core": 8920, "named": 106}},
    "deep": {"bin": "deep.bin", "meta": "deep-meta.json", "bytes": 2113480, "segments": {"deep": 52837}}
  },
  "magLimits": {"core": 6.5, "deep": 8.5},
  "report": {"pmCapped": 1, "distUnknown": 0, "ciMissing": 0},
  "source": {"file": "data/hyg_v42.csv", "sha256Lf": "...", "rows": 119626,
             "name": "HYG Database v4.2", "attribution": "...", "license": "...", "url": "..."}
}
```

- `columns` lists all 13. The loader checks `format`, `recordBytes` and byte lengths, and throws a clear error on mismatch. It does not interpret the column list at runtime.
- `sha256Lf` is taken after replacing CRLF with LF, so it does not depend on Git line-ending settings. The working copy has CRLF.
- `constellations` is the sorted list of 88 abbreviations. A build error if it is not 88, or if any packed row lacks one.
- Licence: HYG is published by David Nash (astronexus) under Creative Commons Attribution-ShareAlike. The exact version could not be confirmed from the repo. The owner checks the upstream README before writing it, and says "version not confirmed" in the README credit if there is no network.
- No timestamps, so builds are reproducible.

JSON output: UTF-8, `ensure_ascii=False`, compact separators, LF.

### 3.4 Builder API

`scripts/data/build_stars.py`, stdlib only:

```python
def build(csv_path: Path, out_dir: Path) -> dict   ## writes five files, returns the manifest dict
def main() -> int                                  ## defaults: data/hyg_v42.csv -> public/data/stars
```

`ValueError` for a missing column; `main` prints it and returns 1. Open the CSV with `newline=''`, `encoding='utf-8'`. Write columns with `array` or `struct` with explicit little-endian order. Required columns: `id hip hd hr gl proper ra dec dist pmra pmdec rv mag spect ci bayer flam con var var_min var_max`.

## 4. Module contracts

### 4.1 `src/js/data/`

```js
// star-format.js (pure)
export function decodeTier(arrayBuffer, n)   // -> { ra, dec, pmra, ... } typed-array views; throws on wrong length
export function deriveAbsMag(mag, distPc)    // mag - 5 log10(distPc / 10); null in -> null
export function deriveLum(absMag)            // 10 ** (0.4 * (4.85 - absMag)); null in -> null

// designation.js (pure)
export function designation({ proper, bayer, flam, con, gl, hip, hd, id }) // best label
export function bayerFlamsteed({ bayer, flam, con })                       // 'α Ori', 'β¹ Sco', '58 Ori' or null
export function searchKeys({ proper, bayer, flam, con })                   // normalised strings
export function normalize(s)                 // NFD, strip combining marks, lower case, collapse spaces

// star-search.js (pure)
export function createStarSearch(entries)    // -> { query(text, limit) }

// star-catalog.js: same loadStarCatalog signature and StarCatalog shape as M1, plus
loadDeep()        // Promise<StarTier>; one shared promise, cleared if it rejects
deepState         // 'idle' | 'loading' | 'ready' | 'failed'
```

- Startup requests: manifest first, then `core.bin` and `core-meta.json` in parallel.
- `tiers[0]` covers both startup segments; `tiers[1]` is appended by `loadDeep()`, already propagated to the current epoch. `total` updates.
- Label order: proper, Bayer, Flamsteed, HIP, HD, Gliese, then `HYG <id>` (69 stars up to mag 8.5 have neither HIP nor HD).
- `bayer` in HYG looks like `Alp`, `Bet-1`. Map the 24 abbreviations to Greek letters and a `-n` suffix to a superscript. Unknown text passes through unchanged.
- `getStar(index)` builds the full M1 record plus `hr, gl, bayer, flam, ci, tempK, absMag, lum, pmRa, pmDec, pmCapped, rv, variable: {designation, bright, faint} | null`. It decodes on demand; do not build 9,026 objects at load.
- `setEpoch(years)`: returns false if within 1 year of the last applied epoch. Otherwise it rewrites `pos` in every tier and returns true.

**Search.** Keys: proper name, `alp ori`, `alpha ori`, `α ori`, `58 ori`, and for `Bet-1` both `bet1` and `bet`. Rank exact, then prefix, then word prefix, then substring; ties by magnitude. Folding matters: "monch" must find "Mönch". `hip n` and `hd n` scan the integer columns, which takes well under a millisecond. If such a query misses and deep is `idle`, `ui/search.js` calls `loadDeep()` and repeats the query when it resolves, if the input has not changed.

### 4.2 `src/js/astro/` (pure)

```js
// proper-motion.js
export function propagate(star, yearsSinceJ2000)      // star = {raHours, decDeg, pmRa, pmDec} (mas/yr) -> {raHours, decDeg}
export function propagateTier(cols, n, years, outPos) // writes EQJ unit vectors, no allocation per star

// star-color.js, replaces the M1 contents
export function bvToKelvin(bv)                        // Ballesteros 2012
export function kelvinToLinearRgb(k, out)
export function spectralToBv(spect)                   // number or null
export function starRgb(ci, spect, out)               // ci -> spectral type -> neutral white
```

**Proper motion.** Work with vectors, so the pole needs no special case:

```
p = (cos d cos a, cos d sin a, sin d)
e = (-sin a, cos a, 0)                       direction of increasing RA
n = (-sin d cos a, -sin d sin a, cos d)      direction of increasing Dec
p(t) = normalize(p + t * (pmRa * e + pmDec * n))     pm in rad/yr
```

`propagate` returns its input exactly at 0 years. Radial motion is ignored, as the ticket says.

**Colour.** One implementation, at runtime. The builder stores only B-V.
- `T = 4600 * (1 / (0.92 bv + 1.7) + 1 / (0.92 bv + 0.62))`, with `bv` clamped to [-0.4, 2.0].
- Kelvin to chromaticity: the cubic Planckian-locus approximation of Kim et al. (2002), valid 1667 to 25000 K, then xyY to linear sRGB (D65), clip negatives, divide by the largest channel.

```
u = 1000 / T
x (T <= 4000) = -0.2661239 u^3 - 0.2343589 u^2 + 0.8776956 u + 0.179910
x (T >  4000) = -3.0258469 u^3 + 2.1070379 u^2 + 0.2226347 u + 0.240390
y (T <= 2222) = -1.1063814 x^3 - 1.34811020 x^2 + 2.18555832 x - 0.20219683
y (T <= 4000) = -0.9549476 x^3 - 1.37418593 x^2 + 2.09137015 x - 0.16748867
y (T >  4000) =  3.0817580 x^3 - 5.87338670 x^2 + 3.75112997 x - 0.37001483
```

- Spectral fallback: typical main-sequence B-V, linear between points: O5 -0.33, B0 -0.30, B5 -0.17, A0 -0.02, A5 0.15, F0 0.30, F5 0.44, G0 0.58, G5 0.68, K0 0.81, K5 1.15, M0 1.40, M5 1.64. The first O/B/A/F/G/K/M letter and its digit (default 5) are used, after skipping prefixes such as `sd`. Anything else returns null.

### 4.3 `src/js/render/`

```js
// mag-limit.js (pure)
export const DEEP_TIER_FOV_DEG = 45;
export function magLimit(fovDeg)   // 6.5 at fov >= 40, 8.5 at fov <= 12, linear in ln(fov) between
```

- `main.js` calls `catalog.loadDeep()` the first time fov drops below 45, slightly before the limit starts to rise at 40, so the stars are there when needed. On success it calls `view.addTier(tier)`. On failure it stays quiet and retries at the next crossing.
- `addTier` creates a second `Points`, one more draw call. Use the same material instance for both tiers so M3 swaps one shader.
- `starsMoved()` marks both position buffers and rebuilds the constellation line positions.
- Picking passes `magLimit(fov)` and scans both tiers. It never selects a star that is not drawn. Selection survives tier loading because indices are global.
- Expected draw calls: 8.

**Star size and opacity** (starting values; tune from screenshots, M3 replaces the shader). With `d = uMagLimit - mag`:
- `d < 0`: not drawn (move the vertex outside clip space).
- opacity `clamp(0.08 + 0.46 d, 0, 1)`
- size in CSS px `1.6 + 0.8 * max(d - 2, 0)`, times the pixel ratio.

Either opacity or size changes at every magnitude, so 4.3 and 6.5 never look alike. Desaturate towards white by a constant `STAR_SATURATION` of about 0.75. Finish with `#include <colorspace_fragment>`, since colours are now linear. Additive blending. Cardinal labels, horizon and lines must stay readable above the field.

### 4.4 `src/js/ui/`

Inspector rows, each hidden when its value is null: designation (second line, when the title is a proper name), constellation, magnitude, B-V, spectral type, distance, RA (J2000), Dec (J2000).
- Distance: `8.60 ly (2.64 pc)`. Three significant figures from 100 ly up, since the parallax rarely supports more. Unknown reads "Distance unknown" and is not hidden.
- `font-variant-numeric: tabular-nums` on values.
- `#counter` is removed, with its CSS and any code that writes it.

Search shows the label and magnitude, and the Bayer or Flamsteed name after a proper name when there is one.

## 5. File ownership

**Phase 1, may run alongside M1** (touches no `src/`): astro-data owns `scripts/data/build_stars.py`, `tests/data/test_build_stars.py`, `public/data/stars/**`.

**Phase 2, only after M1 is committed, parallel:**

| Agent | Create or edit | Delete |
|---|---|---|
| astro-data | `src/js/data/{star-format,designation,star-search,star-catalog}.js`; `src/js/astro/{proper-motion,star-color}.js`; `tests/unit/{star-format,designation,star-search,catalog,proper-motion,star-color}.test.mjs` | `scripts/data/build_named_stars.py`, `tests/data/test_named_stars.py`, `public/data/named-stars.json` |
| renderer | `src/js/render/{stars,lines,sky-renderer,picking,mag-limit}.js`; `src/js/main.js`; `src/js/test-hook.js`; `tests/unit/{picking,mag-limit}.test.mjs` | |
| ui | `src/js/ui/{search,inspector}.js`; `index.html`; `src/css/style.css`; `README.md` (HYG credit, rebuild command) | |

`src/js/data/constellation-lines.js` is already keyed by HIP and is not edited.

**Phase 3: qa** owns `tests/e2e/**`.

## 6. Test-hook additions

M1's hook keeps `version: 1` and gains:

```js
catalog()    // { core: 8920, named: 106, deep: 0 | 52837, deepState, epochYears }
pickAt(x, y) // star label that a click there would select, or null; changes nothing
```

`star(name)` keeps working. URL parameters are unchanged; `fov=10` is enough to trigger the deep tier.

## 7. Verification plan

```
python scripts/data/build_stars.py
git diff --exit-code -- public/data/stars          (after the first commit: rebuild is identical)
npm run test:data
npm test
npm run test:e2e
git grep -n "named-stars" -- src scripts tests public   (expect no output)
```

**Python:** two temp builds byte-identical; segment counts equal an independent count over the CSV; ids unique, no id 0; segment rules hold row by row; column ranges; 88 constellations; `pmCapped` 1; removing a required column raises. For every core row with a distance, derived absolute magnitude is within 0.01 of the CSV `absmag`, and luminosity within 1 percent of `lum`. That justifies not shipping those fields. Startup files total <= 1.5 MB, deep files <= 2.5 MB.

**Node**, reading the committed files from disk:
- Ticket AC 8, 10, 11 (ratio monotonic over 2000 to 25000 K) and 12. Betelgeuse comes from B-V 1.5, Rigel from -0.03.
- A star with unknown distance has null `distPc`, `distLy`, `absMag`, `lum`.
- All constellation HIPs resolve inside the `core` segment.
- `propagateTier` agrees with `propagate`. All 61,863 stars finite at -2000 and +1000 years.
- Search: "sirius", "betelgeuse", "alpha ori", "α ori", "58 ori", "hip 32349", "hd 48915", "monch", "proxima" each return the right first hit. At most 8 results. The slowest is under 50 ms.
- Graffias still resolves to Xi Sco, and "bet sco" to Acrab.

**End to end:**
- Startup requests are exactly manifest, `core.bin`, `core-meta.json`. Loading at fov 70 and then wheeling below 45 requests the deep files once; zooming out and in does not repeat it.
- `timing().catalogReadyMs < 2000` at the preview server.
- M1's `dist/` size check changes: 2.5 MB for `deep.bin`, 2 MB for everything else.
- Click Sirius: distance shows `8.60 ly (2.64 pc)`. Search "Proxima", which may be below the horizon: the inspector still fills in.
- Screenshots at 1440x900, from M1's fixed states: Night S (Orion identifiable at a glance), Night N, plus fov 10 on Orion's belt with the deep tier ready, and Night S at 390x844. Look at them.

## 8. Helium offload plan

Neither task needs npm packages. If offloaded, astro-data does not write those files.

**Task 1, `build-stars`.** Create `scripts/data/build_stars.py` and `tests/data/test_build_stars.py` to sections 2 and 3 and the Python list in section 7. Python 3.14 stdlib only, `##` comments that say why. The sandbox can run only `python -m unittest`, so tests must call `build()` into a temp directory, building once in `setUpClass`. Do not commit generated files; they are regenerated locally with the command above, since a text patch is a poor carrier for binaries. Paste sections 2 and 3 into the brief verbatim.

**Task 2, `star-color`.** Rewrite `src/js/astro/star-color.js` and create `tests/unit/star-color.test.mjs` to section 4.2, with no imports. Keep no M1 exports. Tests: B-V 0.656 gives 5750 +/- 100 K, 1.50 below 4000 K, -0.001 between 9500 and 10500 K; clamping at both ends; red/blue ratio never increases as temperature rises; no channel negative or above 1; `starRgb(null, 'M2Ib')` is redder than `starRgb(null, 'B8Ia')`; `starRgb(null, null)` is `[1, 1, 1]`. Start only after M1 is committed. Run `node --test tests/unit/star-color.test.mjs`.

## 9. Edge cases and risks

- **Duplicate components.** Double stars appear as separate rows at almost the same place. They stay separate; picking prefers the brighter one.
- **`indexOfHip`**: build one `Map` over the startup rows. If two rows share a HIP, keep the brighter.
- **Sentinel leak.** HYG also computed `absmag` and `lum` from the fake 100000 pc. Deriving them from a null distance removes that whole class of error.
- **Barnard's Star** moves about 3 percent too slowly because the source value is capped. Known, flagged, not patched.
- **Endianness.** Typed-array views assume a little-endian host, true of every platform that runs WebGL2 browsers.
- **Column order drift.** Python writes the layout and JS reads it, from two copies of the table. The manifest check plus the Node test for Sirius, Vega and a deep star read from the real files catches a mismatch.
- **Epoch jumps.** Holding an arrow key on the year re-propagates 61,863 stars per step. Expect a few milliseconds; measure it before optimising.
- **Visual noise.** 9,000 stars can swamp the figures. Judge the Night S screenshot, not the test result.

## 10. Changes from the ticket

1. **AC 3:** the 59 named stars between mag 6.5 and 8.5 sit in the startup file, not `deep`. Otherwise they would be unsearchable until zoom, or stored twice. The union still matches the ticket's counts.
2. **AC 6:** `absmag`, `lum`, `dist_ly` and `bf` are not stored. The first three derive from stored values, verified against the CSV; `bf` repeats `bayer`, `flam` and `con`. All remain available on the star record.
3. **AC 6:** `rv` of exactly 0.0 is treated as unknown.
4. **AC 14:** an explicit `HIP n` or `HD n` search that finds nothing at startup also loads the deep tier. Saying "not found" about a star the app has would be wrong.
5. **M1 AC 11:** the 2 MB file cap rises to 2.5 MB for `deep.bin`, which is the budget this ticket already sets.
