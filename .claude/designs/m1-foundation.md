# M1 design: foundation, offline build, coordinate fix, cleanup

Ticket: `.claude/tickets/m1-foundation.md`. Follow-on: `.claude/designs/m2-star-catalog.md`.

## Design summary

`main.js` becomes a thin composition root over `astro/` (pure maths), `data/`, `state/`, `render/` and `ui/`. All astronomy uses one right-handed equatorial frame; one proper rotation takes it to a right-handed East-Up-South world. Star buffers stay in J2000 and precession is applied as a GPU matrix, so nothing rewrites vertex data when time changes. Vite serves and bundles from the repo root, and the 4.5M-blade ground becomes one mesh.

## 1. Frame and unit invariants

Every agent codes to this section. If code and this section disagree, the code is wrong.

### 1.1 Equatorial frames: EQJ (J2000 mean) and EQD (true equator and equinox of date)

Standard right-handed axes, identical to astronomy-engine's vectors:
- `x` to RA 0h, `y` to RA 6h, `z` to the north celestial pole.
- `(x, y, z) = (cos d cos a, cos d sin a, sin d)`.

The old `radec2xyz` frame `(cos d cos a, sin d, cos d sin a)` swaps two axes and is LEFT-handed. That swap, followed by treating the result as a Three.js frame, is the source of the mirrored sky. It is deleted, not wrapped.

### 1.2 World frame

Right-handed, observer at the origin: **+X East, +Y Up, +Z South** (so North is -Z).

- Direction: `dir(az, alt) = (cos alt sin az, sin alt, -cos alt cos az)`
- Inverse: `az = atan2(x, -z)` normalised to [0, 360), `alt = asin(clamp(y))`
- Azimuth is compass azimuth everywhere in public APIs: N=0, E=90, S=180, W=270, degrees.
- Handedness check: facing North, forward `(0,0,-1)` x up `(0,1,0)` = `(1,0,0)` = East, on the right.

### 1.3 EQD to world

With `t` = local apparent sidereal time as an angle, `p` = latitude, acting on column vectors:

```
        | -sin t         cos t         0      |
S(p,t)= |  cos p cos t   cos p sin t   sin p  |
        |  sin p cos t   sin p sin t  -cos p  |
```

`det S = +1` and `S S^T = I`; both are unit-tested. Rows are East, Up, South.

Full chain for a catalog star: `world = S(p,t) * PN * v_EQJ`, where `PN` is precession-nutation EQJ to EQD.
Order is fixed: proper motion (M2), then `PN`, then `S`.

### 1.4 Precession: use the library, delete `precessMatrix`

`precessMatrix` is deleted. `PN` comes from `Astronomy.Rotation_EQJ_EQD(time)`, which pairs correctly with `Astronomy.SiderealTime` (apparent sidereal time, true equinox) and with the of-date body positions M5 needs.

**Trap:** astronomy-engine's `RotationMatrix.rot` is indexed `[source][destination]`, the transpose of the usual reading. Copying it as rows re-creates the inverse bug. Build the matrix by calling `RotateVector` on the three unit basis vectors; the results are the COLUMNS.

Because the app now uses the library, comparing it with the library proves nothing. Tests use two independent oracles (section 7).

### 1.5 Camera, drag, fly-to

- `camera.rotation.order = 'YXZ'`; `camera.rotation.set(alt, -az, 0)` in radians. No `lookAt`, no allocation, no pole singularity.
- Drag: `degPerPx = fov / canvasCssHeight`. For pointer delta `(dx, dy)`, y down:
  `az -= dx * degPerPx / max(cos alt, 0.2)`; `alt += dy * degPerPx`. The sky follows the pointer on both axes.
- Limits: alt [-10, 90], vertical FOV [10, 90], az wrapped to [0, 360).
- Fly-to: `setView({az, alt})` with the target's `worldToAzAlt`. No conversion anywhere else.
- Initial view: az 180, alt 25, fov 70.

### 1.6 Units and time

- RA hours [0, 24); Dec, az, alt, lat, lon degrees; East longitude positive. Radians only inside functions.
- Distance is parsecs in data. `LY_PER_PC = 3.261563777`. Unknown is `null`, never 0 or 100000.
- The time instant is `utcMs`, a JS epoch millisecond number. It is treated as UT1. Dates are proleptic Gregorian.
- User-visible time is LMT: `utcMs + round(lon * 4) * 60000`. Sidereal time uses exact `lon / 15`.
- Matrices from `astro/` are row-major `Float64Array(9)` acting on columns. `render/` converts with `Matrix4.set(...)`, which also takes row-major arguments.
- Altitudes are geometric (airless). Refraction is a later milestone.

### 1.7 Validity over year 1 to 3000

| Quantity | Expected behaviour |
|---|---|
| Precession-nutation | IAU 2006 polynomial in the library. At the ends of the range it should differ from IAU 1976 by arcseconds, well below a pixel at fov 10. The unit test enforces 0.02 deg |
| Sidereal time | Same model family, same expectation |
| Delta T | Extrapolated outside the observed era: about 3 h at year 1, and uncertain by a large fraction of an hour by 3000. Stars and horizon are unaffected; Sun shifts by arcminutes at most. It matters for the Moon and eclipses in M5 |
| Old Meeus Sun | Stated good only for a few centuries, so it is replaced by `Equator(Body.Sun, ...)` |
| Proper motion | Not applied in M1. Affects a few fast stars; M2 fixes it |
| Calendar | Proleptic Gregorian, so pre-1582 dates differ from historical Julian dates. M4 may label this |

These are expectations, except where a test in section 7 checks them.

## 2. Architecture

```
index.html -> src/js/main.js (composition root, no maths, no DOM building)
   state/store.js  <-- ui/* and url-state write; everyone may subscribe
   state/clock.js  --> utcMs()
        | each frame
   astro/sky-model.js .update(utcMs, lat, lon) -> matrices, LST, Sun
        |
   render/sky-renderer.js .applySky(state) ; .render()
   data/star-catalog.js -> StarCatalog, used by render (buffers) and ui (search, records)
```

Import rules:
- `astro/`, `data/`, `state/`: no `three`, no DOM, no `import.meta.env`; must import under Node. Only `astro/sky-model.js` imports `astronomy-engine`.
- `render/horizon-profile.js` and `render/picking.js` are also pure.
- `ui/` never imports `three` or `render/`. `render/` never imports `ui/`. `main.js` connects them.

Frame loop in `main.js`:

```js
function frame() {
  requestAnimationFrame(frame);
  const utc = clock.utcMs(), s = store.get();
  if (sky.update(utc, s.lat, s.lon)) view.applySky(sky.state);
  if (catalog.setEpoch(sky.state.yearsSinceJ2000)) view.starsMoved();
  view.render();
}
```

No object, array or closure is created per frame. A full ephemeris tick may allocate (section 4.3).

## 3. Build and file layout

- Vite root is the repo root. `index.html` lives at the repo root and loads `/src/js/main.js` and `/src/css/style.css`.
- `src/Wayfinder.html` is **deleted**, not kept as a redirect. README gives the new command.
- Static data is in root `public/data/`, fetched as `import.meta.env.BASE_URL + 'data/...'`. `main.js` passes the base URL into the loader.

`package.json`: `"private": true`, `"type": "module"`, exact pins, no `^` or `~`. Dependencies `three` 0.188.0, `astronomy-engine` 2.1.19. Dev: the current `vite` 8.x release, `@playwright/test` 1.65.1.

| Script | Command |
|---|---|
| `dev` | `vite` |
| `build` | `vite build` |
| `preview` | `vite preview --port 4173 --strictPort` |
| `test` | `node --test "tests/unit/**/*.test.mjs"` |
| `test:data` | `python -m unittest discover -s tests/data -p "test_*.py"` |
| `test:e2e` | `npm run build && playwright test -c tests/e2e/playwright.config.js` |

`vite.config.js`: `base: './'`, `build: { target: 'es2022', sourcemap: false }`, and `server.watch.ignored` covering `**/data/**`, `**/.claude/**`, `**/tests/**`. Do not let that pattern hide `public/data` or `src/js/data`: use absolute paths.

`.gitattributes` (new): `*.bin binary` and `public/data/** -text`, so generated files keep identical bytes on Windows checkouts. Do not add a rule for `data/hyg_v42.csv`.

`.gitignore`: add `test-results/` and `playwright-report/`.

## 4. Module contracts

`Vec3` means any indexable length-3 array. `out` parameters are written and returned.

### 4.1 `src/js/astro/frames.js` (no imports)

```js
export const DEG;                                        // pi / 180
export function raDecToVec(raHours, decDeg, out)         // equatorial unit vector
export function vecToRaDec(v, out)                       // out = [raHours, decDeg]
export function azAltToWorld(azDeg, altDeg, out)
export function worldToAzAlt(v, out)                     // out = [azDeg, altDeg]
export function eqdToWorld(latDeg, lstHours, out9)       // S in section 1.3
export function mulMat3(a, b, out9)                      // a*b, row-major; out must not alias
export function applyMat3(m, v, out)                     // out may alias v
```

### 4.2 `src/js/astro/time.js` and `units.js` (no imports)

```js
export const LY_PER_PC = 3.261563777;                    // units.js
export function pcToLy(pc)                               // units.js; null -> null

export function lmtFields(utcMs, lonDeg)                 // {year, month 1-12, day, hour, min, sec}
export function lmtToUtcMs(year, month, day, hour, min, lonDeg)   // month 1-12, seconds 0
export function daysInMonth(year, month)                 // correct for years < 100
export function stepLmtField(utcMs, lonDeg, field, dir)  // 'year'|'month'|'day'; clamps day to month length
export function minuteCarryDelta(prevHHMM, nextHHMM)     // minutes; keeps the +/-59 and midnight-wrap rules
export function clampUtcMs(utcMs, lonDeg = 0)            // LMT year stays in 1..3000
export function formatLmtTime(fields)                    // 'h:mm:ss AM', as fmt12h today
export function julianDate(utcMs)
export function yearsSinceJ2000(utcMs)                   // Julian years
```

Use `setUTCFullYear` for every constructed date; `new Date(y, ...)` maps years 0-99 to 1900s and reads the browser timezone.

### 4.3 `src/js/astro/sky-model.js`

```js
import * as Astronomy from 'astronomy-engine';
export function lstHours(utcMs, lonDeg)                  // apparent, [0, 24)
export function eqjToEqd(utcMs, out9)
export function createSkyModel() // -> { state, update(utcMs, latDeg, lonDeg): boolean }
```

`state` is one object mutated in place:
`{ utcMs, latDeg, lonDeg, yearsSinceJ2000, lstHours, eqjToEqd, eqdToWorld, eqjToWorld, sunEqd: Float64Array(3), sunWorld: Float64Array(3), sunAltDeg }`.

- `update` returns false and does nothing when all three inputs are unchanged.
- Full tick (library calls, may allocate): first call, or `|utcMs - lastTickMs| >= 120000`. It refreshes `eqjToEqd`, apparent GST and the Sun (`Equator(Body.Sun, time, observer, true, true).vec`, normalised).
- Between ticks: GST advances linearly at 1.00273790935 sidereal hours per hour, and only plain arithmetic runs.
- Build `time` from a number, `MakeTime((utcMs - 946728000000) / 86400000)`, days from J2000 UT.

First step for the owner: confirm the namespace import works under both Node 24 and Vite. If Node exposes only a default export, handle it in this file alone.

### 4.4 `src/js/state/`

```js
// store.js
createStore(initial) // -> { get(), set(patch), subscribe(keys: string[], fn(state, changedKeys)) -> unsubscribe }
// State shape:
{ lat, lon,
  locationSource: 'default'|'url'|'gps'|'ip'|'search'|'manual',
  time: { anchorUtcMs, anchorRealMs, rate },     // replaced, never mutated
  selection: null | { kind: 'star', index } }    // M5-M7 add kinds

// clock.js
createClock(store, realNow = Date.now) // -> { utcMs(), isLive(), goLive(), setUtc(utcMs, rate = 0), setRate(rate) }

// url-state.js
parseUrlState(searchString) // -> { lat, lon, utcMs, rate, az, alt, fov, test }; absent or invalid -> undefined
```

- `set` notifies only when a listed key changed by `Object.is`. Notification is synchronous.
- `utcMs() = clampUtcMs(anchorUtcMs + (realNow() - anchorRealMs) * rate, lon)`. `goLive()` anchors both to real time with rate 1.
- `setRate` re-anchors first so the instant does not jump.
- Camera view is not in the store; it changes at pointer rate and belongs to the renderer.
- Default observer: lat 40, lon = `-new Date().getTimezoneOffset() / 4`, source `'default'`. This replaces the idle auto-spin with a real sky that needs no network.

### 4.5 `src/js/data/`

```js
// star-catalog.js
export async function loadStarCatalog({ baseUrl, fetchFn = fetch }) // -> StarCatalog
```

`StarCatalog` keeps this shape in M2, so consumers do not change:

```js
{
  tiers: StarTier[],                  // M1: one tier
  total,                              // stars loaded now
  getStar(index),                     // StarRecord | null (index is global across tiers)
  indexOfHip(hip),                    // -1 if absent
  indexOfName(name),                  // exact proper name, -1 if absent
  search(query, limit = 8),           // [{ index, label, mag }]
  positionOf(index, out),             // EQJ unit vector at the current epoch
  setEpoch(yearsSinceJ2000),          // boolean "positions changed"; M1 always returns false
}
StarTier   = { name, offset, count, pos: Float32Array(3n), mag: Float32Array(n), rgb: Float32Array(3n) }
StarRecord = { index, name, designation, con, hip, hd, raHours, decDeg, mag, ci, spect, distPc, distLy, ... }
```

Missing values are `null`. M1 fills what the interim JSON has. `pos` holds unit vectors (no 500-unit radius).

```js
// constellation-lines.js  (keyed by HIP from M1, so M2 need not touch it)
export const CONSTELLATION_LINES = [{ name, lines: [[hipA, hipB], ...] }];
```

Transcribe the present figures. HIP numbers read from the CSV:

| Star | HIP | Star | HIP | Star | HIP |
|---|---|---|---|---|---|
| Betelgeuse | 27989 | Bellatrix | 25336 | Alnilam | 26311 |
| Mintaka | 25930 | Alnitak | 26727 | Rigel | 24436 |
| Saiph | 27366 | Cursa | 23875 | Alkaid | 67301 |
| Mizar | 65378 | Alioth | 62956 | Megrez | 59774 |
| Phecda | 58001 | Dubhe | 54061 | Merak | 53910 |
| Caph | 746 | Schedar | 3179 | Gam Cas | 4427 |
| Ruchbah | 6686 | Antares | 80763 | Dschubba | 78401 |
| Acrab (Bet Sco) | 78820 | Shaula | 85927 | Lesath | 85696 |
| Deneb | 102098 | Sadr | 100453 | Aljanah | 102488 |
| Albireo | 95947 | Segin | 8886 | | |

Two corrections: Scorpius uses HIP 78820 instead of "Graffias" (that row is Xi Sco and has no HIP). Cassiopeia uses HIP 4427 for "Navi"; HYG calls this star "Cih", so today both of its lines are silently dropped. Add Ruchbah-Segin to complete the W.

`src/js/astro/star-color.js`: M1 exports `spectralRgb(spect, out)` with the current table. M2 replaces the contents.

### 4.6 Interim data

`scripts/data/build_named_stars.py` (stdlib only) writes `public/data/named-stars.json`:

```json
{"format":1,"columns":["name","ra","dec","mag","dist_pc","spect","hip"],"rows":[["Sirius",6.752481,-16.716116,-1.44,2.6371,"A0m...",32349]]}
```

- All rows with a non-empty `proper` except `id` 0: 498 rows. `dist_pc` is null at >= 100000, `hip` null when blank, `spect` null when blank.
- Sorted by `(mag, id)`; UTF-8 without BOM, `ensure_ascii=False`, compact separators, LF, one trailing newline.
- Importable: `build(csv_path: Path, out_path: Path) -> dict`, returning `{"rows": n}`. Raises `ValueError` on a missing column; `main()` exits non-zero.

### 4.7 `src/js/render/`

```js
// sky-renderer.js
createSkyRenderer({ canvas, catalog, lines, labelRoot }) // ->
{ applySky(skyState), starsMoved(), setSelection(selection|null), resize(), render(),
  camera: CameraController,
  pickStar(clientX, clientY),                 // global index or -1
  project(azDeg, altDeg, out),                // out = { x, y, onScreen } in CSS px
  stats(), luminance() }

// camera-controller.js
createCameraController({ canvas, camera, onTap(clientX, clientY) }) // ->
{ getView(out), setView({ az, alt, fov }), version }   // partial setView allowed; version increments on change

// horizon-profile.js (pure)
export function horizonProfile(n = 2048, seed = 1)     // Float32Array altitude deg; sample i at az = 360 i / n
export function sampleHorizon(profile, azDeg)          // linear, wraps

// picking.js (pure)
export function pickStar({ tiers, eqjToClip, up, width, height, x, y, radiusPx, magLimit })
// eqjToClip: 16 elements column-major (THREE.Matrix4.elements); up: row 1 of eqjToWorld
```

**Layering.** The camera is at the origin (`near` 0.01, `far` 10) and sky objects sit on the unit sphere, so depth means nothing. Every material sets `transparent: true, depthTest: false, depthWrite: false`, and `renderOrder` alone decides. `transparent: true` is required even on the opaque horizon: Three.js draws its opaque list first, which would put the horizon under the stars.

`render/layers.js`: `SKY 0, MILKY_WAY 10, GRID 20, LINES 30, STARS 40, DEEP_SKY 50, BODIES 60, HORIZON 100, MARKER 110`.

**Scene graph.** Two `Object3D`s with `matrixAutoUpdate = false`: `eqjGroup` (`eqjToWorld`: stars, constellation lines) and `eqdGroup` (`eqdToWorld`: equator, Sun). Later EQJ data (Milky Way, DSOs) and of-date bodies attach to the matching group. Set `frustumCulled = false` on their children.

| File | Content |
|---|---|
| `sky-dome.js` | Current gradient shader and colours, minus the below-horizon `discard`. M3 replaces it |
| `stars.js` | One `Points` per tier, current shader and `magToSize`, no per-star selection logic |
| `lines.js` | Constellation `LineSegments` (positions by HIP) and the equator `Line`; muted greys, not blue |
| `sun.js` | Current sprite, placed at `sunEqd` |
| `horizon.js` | One indexed mesh: ring at profile altitude, ring at -30 deg, nadir vertex. Last column indexes back to the first, so there is no seam. Flat colour, `#050608` at night to `#14171a` by day, driven by `sunAltDeg` |
| `cardinals.js` | Four `div.cardinal[data-dir]` in `labelRoot`, at alt 0; style written only when `camera.version` or size changed |
| `selection-marker.js` | Thin neutral ring, one `Points`, hidden when nothing is selected |

Other rules:
- Renderer: `alpha: false`, clear colour `#05060a`, pixel ratio `min(devicePixelRatio, 2)`, `info.autoReset = false` with `info.reset()` at frame start so M3 post-processing still counts correctly.
- Stars fade with the existing formula, `1 - clamp((sunAlt + 0.07) / 0.22)` in radians.
- Expected draw calls: dome, stars, lines, equator, Sun, horizon, marker = 7.
- Pointer Events with capture on the canvas; wheel on the canvas only (today it zooms while scrolling a panel). A tap is under 5.5 px total movement.
- Picking projects candidates to the screen, ignores stars with `dot(up, pos) < 0` or fainter than `magLimit`, and minimises `distancePx + 1.2 * mag` within `radiusPx` (14 mouse, 24 touch). M1 passes `magLimit: Infinity`.

### 4.8 `src/js/ui/`

```js
initLocationPanel({ store, clock, autoDetect: boolean })
initSearch({ catalog, onPick(index) })
initInspector({ store, catalog, altitudeOf(index) })     // subscribes to 'selection'
```

- Location: GPS, IP and search results set `{lat, lon, locationSource}`. The Apply button and picked results also call `clock.goLive()`, as now. An auto-detected position is ignored if the user has already set one, and never touches the clock.
- While the source is `'default'`, leave the lat/lon inputs empty and show the defaults as placeholders. This is honest without a new element.
- Editing date or time calls `clock.setUtc(ms, 0)`, which freezes the clock as today.
- A 1 s interval rewrites the fields from `clock.utcMs()`, skipping them while any date/time input has focus. Also refresh on `lon` or `time` changes.
- Do not reset the camera when the location changes.
- Search picks: `main.js` sets the selection and, if the star's altitude is above 0, calls `setView`.
- Inspector: name as catalogued (no `.toUpperCase()`), distance as `8.6 ly` or `unknown`, and "Below the horizon" in place of the shouting line.
- All external and catalog strings through `textContent`. No `innerHTML`. Search result rows are built with `createElement`.
- Nominatim or ipapi failure: caught, no console output. A failed search shows "Search unavailable" in the dropdown.

## 5. File ownership

**Phase 0, serial, before the others start: astro-data.** Creates `package.json`, `package-lock.json` (by `npm install --save-exact`), `vite.config.js`, `.gitattributes`, and edits `.gitignore`. Nobody else edits these in M1.

**Phase 1, parallel:**

| Agent | Create or edit | Delete |
|---|---|---|
| astro-data | `src/js/astro/{frames,time,units,sky-model,star-color}.js`; `src/js/state/{store,clock,url-state}.js`; `src/js/data/{star-catalog,constellation-lines}.js`; `scripts/data/build_named_stars.py`; `public/data/named-stars.json`; `tests/data/test_named_stars.py`; `tests/unit/{frames,time,sky-model,state,catalog}.test.mjs` | `src/js/{astro,sidereal,catalog}.js`, `src/data/hyg_v42.csv` |
| renderer | `src/js/main.js`; `src/js/test-hook.js`; `src/js/render/**`; `tests/unit/{horizon-profile,picking}.test.mjs` | `src/js/{grass,trees,ground-map}.js` |
| ui | `index.html`; `src/css/style.css`; `src/js/ui/{location-panel,search,inspector}.js`; `README.md` | `src/Wayfinder.html`, `src/js/location-ui.js` |

**Phase 2: qa** owns `tests/e2e/**`, against the built app.

DOM ids kept: `c`, `search-*`, `info-*`, `star-name`, `i-*`, `loc-*`, `hints`, `counter`. New: `<div id="sky-labels"></div>`. Removed: `map-view`, `horizon-line`, `const-label`.

CSS in M1: remove dead rules and every blue glow; page background `#05060a`; `#c { touch-action: none }`; `.cardinal` 11px, neutral grey, no text glow. Below 600px hide `#hints` and start the location panel collapsed. No wider restyle, M4 owns that.

## 6. Test-hook contract

`src/js/test-hook.js` exports `installTestHook({ store, clock, sky, view, catalog, ready })`, called by `main.js` only when `test=1`.

URL parameters, usable by anyone: `lat`, `lon`, `t` (ISO 8601 UTC), `rate`, `az`, `alt`, `fov`.
- `lat` and `lon` together set source `'url'` and disable auto-detection.
- `t` freezes time at rate 0 unless `rate` is given.
- `test=1` also fixes any future animation time (twinkle in M3) to 0.

```js
window.__wayfinder = Object.freeze({
  version: 1,
  ready,            // Promise: catalog loaded and two frames drawn
  state(),          // { lat, lon, utcMs, rate, az, alt, fov, lstHours, sunAltDeg, selection, stars }
  stats(),          // { calls, triangles, points }
  star(name),       // { x, y, az, alt, onScreen } | null, CSS px, exact proper name
  project(az, alt), // { x, y, onScreen }
  luminance(),      // renders, then reads back: { mean, variance, max, litFraction }, 0..1 (lit: > 0.3)
  timing(),         // { catalogReadyMs, firstFrameMs } from navigation start
})
```

Read-only: tests act through the page as a user would. `luminance()` must call `readPixels` in the same task as the draw.

## 7. Verification plan

```
npm ci
npm test
npm run test:data
npm run test:e2e
git diff --exit-code HEAD -- data/hyg_v42.csv
git grep -n "unpkg\|innerHTML" -- src index.html      (expect no output)
```

**Unit tests, with independent references:**

| Test | Reference |
|---|---|
| `S` is orthonormal, det +1 at lat -90, -35, 0, 40, 90 | Algebra |
| Ticket AC 5 and AC 6 | As in the ticket |
| Precession | Meeus example 21.b: input RA 41.054063 deg, Dec 49.227750 (proper motion already applied), JD 2462088.69; expect RA 41.547214, Dec 49.348483 within 0.01 deg on the sky (allows for nutation) |
| Precession at JD 2461041.5, year 1 and year 3000 for Sirius, Vega, Polaris and RA 0 / Dec 0 | A corrected IAU 1976 matrix written inside the test file, within 0.02 deg |
| Direction sanity | EQJ (1,0,0) has RA > 0 at 2026 |
| Sidereal time | Meeus example 12.b: 1987-04-10T19:21:00Z, Greenwich 8h 34m 57.09s within 1.5 s; then the ticket's three dates |
| Linear LST between ticks | Within 0.01 s of a full tick after 119 s |
| LMT | lon -122.4194 gives an offset of -490 min; year 44 has the right month lengths; month and year steps clamp 31 to 30 and 29 Feb to 28; 23:59 to 00:00 carries the date |
| Lines | Every HIP in `CONSTELLATION_LINES` resolves |

**End to end.** `playwright.config.js`: `webServer` runs `npm run preview` at 127.0.0.1:4173 with `reuseExistingServer: false`; `workers: 1`; Chromium projects at 1440x900 and 390x844; args `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`; `outputDir` under `tests/screenshots/`. If `vite preview` binds only IPv6, set `preview.host` to `127.0.0.1` in the config.

Fixed states, all `lat=40&lon=-105&test=1`:

| Name | `t` | View | Check |
|---|---|---|---|
| Night N, E, S, W | `2026-12-16T07:00:00Z` (LST about 5.66 h) | az 0, 90, 180, 270; alt 25; fov 70 | S: Betelgeuse x < Rigel x and y < Rigel y. N: Polaris alt within 1 of 40 |
| Compass | same | az 45, then 315, alt 10 | az 45: N left of centre, E right. az 315: W left, N right |
| Twilight | `2026-12-15T23:55:00Z` | az 239, alt 15 | Sun altitude between -6 and 0 |
| Day | `2026-12-15T19:00:00Z` | az 180, alt 25 | Sun altitude 26.7 +/- 0.5; stars faded |

Further checks:
- Blank-frame check at Night S: variance above a floor measured from a known-good frame, and `max > 0.5`. Record the chosen floor in the test.
- `stats().calls <= 12`. No request for `.csv`. No file in `dist/` over 2 MB.
- Offline: abort every non-localhost request and load without parameters; stars appear, no `pageerror`. Chromium itself logs a console error for each aborted request, so ignore only messages whose location is one of the aborted URLs.
- Drag 200 px right: `az` decreases. Drag down: `alt` increases.
- Click at `star('Rigel')`: inspector shows Rigel. Search a star, pick it: `project` puts it within 1 deg of centre.
- `timezoneId` `UTC` and `Asia/Tokyo` give identical date and time fields at lon -122.4194.
- Look at every screenshot. Horizon must be dark, irregular, at most 6 deg high, with no seam at az 0.

## 8. Helium offload plan

Both tasks need no npm packages, so they run in a bare clone. If offloaded, the listed owner does not write those files. Regenerate data locally afterwards rather than taking it from the patch.

**Task 1, `named-stars`** (owner: astro-data). Create `scripts/data/build_named_stars.py` and `tests/data/test_named_stars.py` exactly to section 4.6. Python 3.14 stdlib, `csv.DictReader`, `##` comments. The tests build from `data/hyg_v42.csv` into a temp directory and check: two builds are byte-identical; 498 rows, no Sol; Sirius `dist_pc` 2.6371; Betelgeuse HIP 27989; no value of 100000; "Bélénos" survives as UTF-8; a CSV lacking `mag` raises `ValueError`. Do not commit the JSON. Run `python -m unittest discover -s tests/data -p "test_*.py"`.

**Task 2, `horizon-profile`** (owner: renderer). Create `src/js/render/horizon-profile.js` and `tests/unit/horizon-profile.test.mjs`. Pure ES module, no imports. A low rolling ridge (a few integer-frequency harmonics, so it wraps exactly) plus clumped conifer-like triangular peaks with gaps: half-width 0.35 to 0.8 deg, height 0.3 to 1.6 deg. All randomness from a seeded generator such as mulberry32. Tests: same seed gives identical arrays, different seeds differ; every value in [0.2, 6.0]; mean in [1.0, 2.5]; adjacent steps including the wrap at most 1.0 deg; `sampleHorizon` at -1, 359 and 719 agree. The clone's `package.json` may be absent, so name the module `.js` only if `"type": "module"` exists. Run `node --test tests/unit/horizon-profile.test.mjs`.

## 9. Edge cases and risks

- **Partial handedness fix.** Two wrong signs can cancel in one view. The Betelgeuse/Rigel, compass and rising-in-East tests together rule that out; do not drop any.
- **Transposed library matrix.** Section 1.4. Only the Meeus test catches it.
- **Observer at a pole**: `S` stays valid; azimuth is arbitrary but finite.
- **lon = 180 and -180** must give the same sky, and LMT differing by one day.
- **OneDrive** may lock files in `node_modules` during `npm ci` (EPERM). Retry; do not change the dependency set.
- **SwiftShader** frame rate says nothing about a real GPU. Do not record it as FPS.
- **The CSV has CRLF endings.** `newline=''` when opening it.
- **Deleting `src/data/hyg_v42.csv`** must land in the same commit as the new loader.

## 10. Changes from the ticket

1. **AC 8 cannot be met literally.** Facing due North, East is 90 deg off axis and never on a perspective screen. The test faces NE and NW instead.
2. **AC 7** is tested against Meeus and an independent matrix, because the app now uses the library function the ticket named as the reference.
3. **Vertical drag flips.** Today it runs opposite to the grab convention that horizontal drag follows.
4. **Auto-spin and camera reset on location change are removed.**
5. **Interim JSON gains `hip`**, so constellation lines are final in M1.
6. **Years below 100 and writing over a focused time field are fixed now**, though listed as M4: both functions are being rewritten anyway.
