# M8 design: observing tools

Ticket: `.claude/tickets/m8-observing.md`. Each slice is its own commit and leaves the app shippable.

| Slice | Content | Needs | If time is short |
|---|---|---|---|
| **8a** | Grids, reference lines, their labels, planet and selection names | M7a label layer; M5 drawing for planet names | Keep |
| **8b** | Tonight: twilight, Moon, planets | M5 wired into `main.js` | Keep |
| **8c** | Tonight: deep sky, showers | 8b; M6 and M7d wired | Keep |
| **8d** | Share links | Best after 8a, so links carry the new layers | Fifth to go |
| **8e** | Tonight: eclipses | 8b | Fourth |
| **8f** | Separation tool | 8a | Second |
| **8g** | Image export | 8a | First |
| **8h** | Star and deep-sky names on the sky | 8a | Before 8g; not in the ticket (section 12) |

The galactic grid is a third use of the same shader code, so it is part of 8a. Drop it only if it causes trouble.

**T** marks a display value that nobody has rendered. **M** marks something from memory, to be checked. No code was run for this design, so every cost below is an expectation to measure, not a result.

## Design summary

All grids and lines are one full-screen pass that works out, for each pixel, the exact distance to the nearest line. There is no geometry to rebuild, spacing changes are uniforms, and the cost is one draw call. "Tonight" is a set of pure generator steps run on the main thread in 8 ms slices, cached per site, night and Bortle class. Deep-sky objects are ordered by one physical number: how many magnitudes above the limit of visibility they get. Share links extend today's URL parameters and are shown in full before they are copied.

## 1. Invariants

- World: +X East, +Y Up, +Z South. EQJ and EQD: x at RA 0h, y at RA 6h, z at the north pole. Matrices are row-major `Float64Array(9)` on column vectors, so `eqjToWorld[3..5]` is the zenith in EQJ and `altitude = asin(dot(zenith, pos))`.
- **Coordinate frames of the grids** (`lon = atan2(y, x)`, `lat = asin(z)`):

| Grid or line | Frame | World to frame |
|---|---|---|
| Equatorial grid, equator, ecliptic | EQD (of date) | transpose of `eqdToWorld` |
| Galactic grid | galactic | `EQJ_TO_GAL` times transpose of `eqjToWorld` |
| Horizontal grid, meridian | x North, y East, z Up | rows `(0,0,-1)`, `(1,0,0)`, `(0,1,0)` |

  The horizontal one is a reflection (azimuth runs clockwise). That is fine for reading coordinates; never use it to rotate objects.
- Ecliptic pole of date in EQD: the image of `(0,0,1)` under `Rotation_ECT_EQD(time)`. Rotate the vector with `RotateVector`, as `sky-model.js` does; do not index the matrix.
- Instants are epoch milliseconds. LMT offset is `Math.round(lonDeg * 4)` minutes, as in `time.js`.
- `astro/`, `data/`, `objects/` and `state/` import neither `three` nor the DOM. `ui/` imports neither `three` nor `render/`.
- Only the label layer places text on the sky.
- Nothing goes over the network. Links are made and read locally.

## 2. Data flow

```
sky.state + camera ─> render/grid.js (1 draw call)
                  └─> render/grid-labels.js ─> render/labels.js (existing layer)
clock, site, bortle ─> ui/tonight.js ─> state/sliced.js ─> astro/tonight.js (generator) ─> panel sections
                             └─ row chosen ─> clock.setUtc(best, 0) ─> ctx.sync() ─> select and slew
store, view, settings ─> state/share-link.js ─> dialog ─> clipboard
URL ─> state/url-state.js ─> main.js
```

## 3. Slice 8a: grids, lines, labels

### 3.1 Settings (`state/settings.js`)

New booleans, all default **false**: `equator, ecliptic, meridian, gridEquatorial, gridHorizontal, gridGalactic`. Also `objectNames`, default **true**.

The equator stops following `lines`. `createEquator` and its use in `sky-renderer.js` are deleted.

### 3.2 `src/js/render/grid-spec.js` (pure)

```js
export const GRID_LEVELS = Object.freeze([           // vertical fov in degrees, line spacing in degrees  T
  { minFov: 45, step: 15 }, { minFov: 12, step: 5 }, { minFov: 2.5, step: 1 }, { minFov: 0, step: 0.25 }]);
export function gridLevel(fovDeg, out)               // out = { step, coarse, fade }
export function edgeCrossings(view, toFrame, spec, out) // -> number written
```

- Every spacing divides the one above it, so zooming only adds lines. In hours of right ascension they are 1h, 20m, 4m, 1m.
- `coarse` is the previous level's step (at the first level, equal to `step`). `fade` runs 0 to 1 over the first 20 percent below the level's upper limit and dims only the lines that are not multiples of `coarse`. So no line pops in.
- `edgeCrossings` finds where labels go:
  - `view = { basis, tanX, tanY, width, height, insets }`; `basis` is camera right, up, forward in world, 9 numbers; `tanX`, `tanY` are half-width and half-height at distance 1.
  - `spec = { family: 'lon' | 'lat', step, coarse, quota }`. `out` is a preallocated `Float64Array`, 4 per crossing: `x, y` in CSS px, `k` (value is `k * step`), `edge` (0 top, 1 right, 2 bottom, 3 left).
  - Walk the inset rectangle, 48 points a side. Where `floor(value / step)` changes by exactly 1 between neighbours, find the crossing by false position (a straight line can be 1.6 px off near a pole). A change of 2 or more is skipped: lines are too dense there to label. Unwrap longitude differences to within 180 degrees.
  - One crossing per `k`. Edge preference: `lon` top, bottom, left, right; `lat` left, right, top, bottom.
  - If there are more than `quota`, keep `k` divisible by `r`, then `2r`, `4r`..., with `r = coarse / step`, until they fit. This depends only on `k`, so labels do not flicker during a pan.
  - Circles of latitude closed inside the view (a pole is visible) cross no edge. For those, use the point on the circle straight to the right of the pole on screen.

### 3.3 `src/js/render/grid.js`

```js
export function createGrid() // -> { object, setLines(settings), setSky(state, eclipticPole, tickLongitudes),
                             //      setView(basis, tanX, tanY, widthPx, heightPx, fovDeg, pixelRatio), setDaylight(f), setArc(a, b | null) }
```

One full-screen triangle, `renderOrder LAYERS.GRID`, `...OVERLAY`, additive, `frustumCulled = false`. Its ray is linear in screen position: `ray = forward + ndc.x * tanX * right + ndc.y * tanY * up`. `dx` and `dy` are the change of `ray` per physical pixel, and are constant over the view. **Do not use `fwidth`**: it breaks where `atan` wraps.

With `r`, `dx`, `dy` rotated into the grid's frame, distances in pixels are exact:

```glsl
// great circle with normal n
float F = dot(r, n);            vec2 g = vec2(dot(dx, n), dot(dy, n));
// circle of latitude, s = sin(lat)
float F = r.z - s * length(r);  vec2 g = vec2(dx.z - s * dot(r, dx) / length(r), dy.z - s * dot(r, dy) / length(r));
float px = abs(F) / length(g);
```

- The nearest meridian is at `a = round(lon / step) * step`, `n = (-sin a, cos a, 0)`. The nearest parallel is at `round(lat / step) * step`; skip plus and minus 90.
- Coverage `clamp(0.5 * width + 0.5 - px, 0, 1)`, width 1 CSS px. `discard` when the total is 0: most pixels then cost no blending.
- Meridians crowd at the poles: multiply by `smoothstep(10, 28, spacing)` T, where `spacing = step * cos(lat) * length(r) / length(dx)` pixels with `step` in radians. Multiples of 90 degrees are exempt.
- Skip every grid that is off with a `uniform` branch.
- Below altitude -10 degrees, `discard`: the ground covers it.

| Line | Light T | Pattern T |
|---|---|---|
| Celestial equator | 0.022 | solid |
| Ecliptic | 0.022 | long dash, 2:1 |
| Meridian | 0.018 | short dash, 1:1 |
| Galactic equator (with its grid) | 0.018 | long, short |
| Grid lines | 0.011 | solid |

- All are neutral, times `(0.97, 1.00, 1.04)`; figures are 0.045 and stay clearly stronger. If lines are hard to tell apart in a screenshot, change the pattern, not the colour.
- The dash period follows `step` (one period is `step / 5`), so dashes are fixed on the sky at each zoom level and do not crawl.
- **Daylight**: these lines are asked for, so they do not fade with the stars. `setDaylight(f)`, `f` 0 at sun altitude -12 to 1 at 0, multiplies light by up to 8 T, so the ecliptic is faintly visible beside the Sun at noon.
- **Month ticks**: on the ecliptic, the Sun's apparent longitude at 0h LMT on the first of each month of the displayed LMT year (`SunPosition(date).elon`; year 1 works too). Twelve numbers, recomputed only when that year or the longitude's offset changes. A tick is 6 px either side of the line. Test the twelve only for pixels within 7 px of the ecliptic.
- `setAnnotations(false)` hides the pass, and `object.visible` is false when nothing is on, so the default costs nothing.

### 3.4 Label layer additions (`render/labels.js`)

Sets may have two new optional members. Existing sets do not change.

```js
begin(projector, view)   // called once at the start of each update
version(i)               // integer; when it changes the layer reads text(i) again
```

Sizes are cached by class name and text (at most 500 entries), so a slot whose text returns to an old value is not measured again.

### 3.5 `src/js/render/grid-labels.js`

```js
export function createGridLabels({ profile }) // -> { set, setLines(settings), setSky(...), setInsets({ top, right, bottom, left }) }
```

- **Own budget: 12 labels, 8 when the view is narrower than 600 px.** Filled in this order: names of the visible lines, month labels, then values shared equally between the grids that are on (within a grid, half for each family).
- Priorities: line names 12, months 11, values 10. Every object name outranks them, so in the shared limit of 60 they take only what is left.
- A slot keeps its value while that value is still wanted. New values take free slots.
- `anchors: BESIDE`, so the text stands next to the line, not on it. Class `sky-label grid`: 11 px, `--ink-muted`, opacity 0.6 T, tabular numerals.
- A point lower than the horizon profile plus 1 degree is not a candidate; the next edge is tried.
- Names: "Celestial equator", "Ecliptic", "Meridian", "Galactic equator". Months: "1 Jan". Values: `5h 20m`, `+30°`, `+30° 15'`, azimuth `120°`, altitude `30°`. When two or more grids are on, prefix them: `RA`, `Dec`, `Az`, `Alt`, `l`, `b`.
- Insets default to `{ top: 64, right: 12, bottom: 68, left: 12 }`, clear of the bars. The interface calls `view.setInsets` when the inspector or a popover opens or closes, so labels do not sit under it.
- Above 1000x, hide values and keep names.

### 3.6 Object names (`src/js/render/object-labels.js`)

- **Selected object**, priority 90: its title. Not for constellations, which have their own label.
- **Sun, Moon, planets**, priority 70: name, when it is above the horizon, not `hidden`, and brighter than the current star limit. Jupiter's moons only below fov 1. The selected one is left out here, so it is not named twice.
- `objectNames` switches the second set only.

### 3.7 Interface

- `ui/layers.js`: a second heading "Lines and grids" with the six switches, and "Object names" beside "Constellation names".
- `ui/index.js`: a palette command for each, for example "Turn on ecliptic". No new keys.

## 4. Slice 8b: Tonight, core

### 4.1 Worker or slices

**Slices on the main thread.** The work is a few hundred library calls and some arithmetic, required to be under 200 ms in total. In 8 ms slices that is at most about 25 frames, and twilight appears after the first. A worker would need its own copy of astronomy-engine and the deep-sky catalog, a message format and cancellation, to save well under a second. Slicing has one duty: no single step may be long. Section 8 measures that.

```js
// src/js/state/sliced.js (pure; time and scheduling are passed in)
export function runSliced(steps, { onValue, budgetMs = 8, now, later })
// -> { done: Promise<{ totalMs, maxSliceMs }>, cancel() }
```

`steps` is a generator. `yield undefined` means "may pause here"; `yield { section, value }` also calls `onValue`. Run steps until the budget is used, then `later(resume)`. The interface passes `performance.now` and `requestAnimationFrame`. `cancel()` calls `steps.return()` and settles `done` with `null`. An exception rejects `done`.

### 4.2 `src/js/astro/night.js`

```js
export function nightOf(utcMs, latDeg, lonDeg)  // -> { key, startMs, endMs }
export function findNight(window, latDeg, lonDeg) // -> Night
Night = { key, startMs, endMs, midMs, midAltDeg,
  sunsetMs, civilDuskMs, nauticalDuskMs, astronomicalDuskMs,    // null where it does not happen
  astronomicalDawnMs, nauticalDawnMs, civilDawnMs, sunriseMs,
  sun: 'normal' | 'up' | 'down', darkest: 'day' | 'civil' | 'nautical' | 'astronomical' | 'dark',
  fromMs, toMs }                                                // when the Sun is down; both null if sun is 'up'
```

**Which night.** The window is LMT noon to LMT noon containing the instant: `off = round(lon * 4) * 60000`, `key = floor((utcMs + off - 12 h) / 24 h)`, `startMs = key * 24 h + 12 h - off`. One refinement: between sunrise and noon the night is over, so take the coming one. That is when all three hold: the instant is past `startMs + 12 h`; the Sun is above -0.833 degrees now; and it was below -0.833 at `startMs + 12 h`. The last condition keeps the midnight sun from skipping a day.

**Events are searched outwards from the Sun's lowest point**, not forwards from noon. Near the edge of polar night the Sun can set before LMT noon, and a search from noon would miss that.
- `midMs`: `SearchHourAngle('Sun', observer, 12, startMs)`.
- Evening: `SearchRiseSet('Sun', observer, -1, mid, -0.55)` and `SearchAltitude('Sun', observer, -1, mid, -0.55, h)` for -6, -12, -18. Negative limits search backwards; I read this in the library, which uses one routine for both functions.
- Morning: direction +1, limit +0.55.
- Skip a search whose altitude is below `midAltDeg`: it cannot be reached.
- `sun`: with neither sunset nor sunrise, `'up'` if `midAltDeg > -0.833`, else `'down'`.
- `fromMs = sunsetMs ?? startMs`, `toMs = sunriseMs ?? endMs`.

### 4.3 `src/js/astro/tonight.js`

```js
export function* tonightSteps({ window, latDeg, lonDeg, bortle, include, deepSky }) // yields { section, value }
include = { bodies, deepSky, showers, eclipses }   // booleans; an excluded section is never yielded
// section 'night'   -> Night
// section 'moon'    -> { phase, litFraction, riseMs, setMs, upAtFrom, upAtTo }
// section 'planets' -> { rows: [{ id, name, bestMs, altDeg, azDeg, mag, aid: 'eye' | 'binoculars' }] }
```

**Samples**, shared by all later sections: every 10 minutes from `fromMs` to `toMs`, aligned on `startMs`, so best times are round in LMT; at most 145. For each: sun altitude, the zenith in EQJ (from an own `createSkyModel()`), moon altitude and phase angle, and from them `moonNl`, `moonDrop`, `skyNl`, `twilight = twilightLimitOffset(sunAlt)`. Use the same functions and arguments as `viewing()` in `deep-sky-source.js`, with the same `nightLuminance(90, bortle)`. Yield after every 8 samples.

**Moon**: `moonPhase(midMs)`; `Illumination(Moon, mid).phase_fraction`; first rise and first set inside `[startMs, endMs]`, dropped when outside `[fromMs, toMs]`.

**Planets**: Mercury to Neptune. Position from `Equator(name, time, observer, false, true)` at `fromMs`, `midMs` and `toMs`, interpolated between them; magnitude at `midMs`. A sample counts when altitude is at least 10 degrees and `mag + extinctionMag(alt) <= drawnMagLimit({ fovLimit: 6.5, bortle, sunAltDeg, moonDrop })`, the rule the sky itself uses. The best time is the highest counting sample. If none counts by eye, try again with `BINOCULARS` added to the limit, and set `aid`. Sort by `bestMs`. Yield after each planet.

`BINOCULARS` becomes an export of `surface-brightness.js`.

Do not use the app's ephemeris object: `update` would move the drawn sky.

### 4.4 Cache

`ui/tonight.js` keeps a `Map` of at most 8 results with key `[window.key, lat.toFixed(3), lon.toFixed(3), bortle].join('|')`. It starts a job only while the panel is open. A change of key cancels the running job; closing the panel lets it finish. While the panel is open, compare the key once a second and on `time`, `lat`, `lon` and `settings` changes. A cancelled or failed job is not cached.

### 4.5 Panel (`src/js/ui/tonight.js`)

- A popover `tonight`, 340 px wide, opened by a "Tonight" button in the top bar, key `t`, and the command "What's up tonight". On phones it is a bottom sheet like the others. To make room there: `#topbar button { padding: 0 8px }` and `#open-location { max-width: 28vw }`.
- Heading: "Tonight, 29 to 30 December" and the time mode's label. All times go through `modes.fields`. Outside the LMT date of `startMs` no date is shown, except for eclipses and shower peaks.
- One sentence under the heading when the night is unusual:

| Case | Text |
|---|---|
| `sun: 'up'` | Does not get dark. The Sun stays up all night. |
| `sun: 'down'` | Sun does not rise. |
| `darkest` is not `'dark'` | Does not get fully dark. At its lowest the Sun is 9° below the horizon. |

- Twilight is a definition list of the times that exist. With the Sun up all night only the sentence shows, and the sections that need darkness are left out.
- Moon: "Waxing gibbous, 78% lit. Up until 02:10." or "Rises 22:40.", "Up all night.", "Below the horizon all night."
- Object rows are `<button>`s in a list: name on the left; on the right "22:40, 61° high, south", and "binoculars" when `aid` says so. Direction in eight words. No bars, icons or ratings.
- Choosing a row: `clock.setUtc(bestMs, 0)`, `ctx.sync()`, set the selection, then turn to it without zooming. `ctx.sync` is `tick` from `main.js`: without it the direction is worked out from the old sky. On phones the sheet then closes. `Now` (key `n`) returns; the panel says so in one line after the first choice.
- Empty planets: "No planets are above 10° tonight."

## 5. Slice 8c: Tonight, deep sky and showers

### 5.1 Deep-sky order

**The sentence shown under the list:** "Easiest first: how much brighter each object looks at its best tonight than the faintest you could see, allowing for its height, the darkness, the Moon and your light pollution."

**The number** is `margin = limit - effMag` from M6's `visibility(obj, env)`, in magnitudes. Nothing is added or weighted: `effMag` holds height (extinction) and spread-out light; `limit` holds light pollution, moonlight and twilight.

```js
export function* deepSkySteps(samples, objects, bortle) // -> returns { rows, reason }
row = { id, name, type, bestMs, altDeg, azDeg, margin, aid: 'eye' | 'binoculars' }
```

- For each object, the sample with the greatest margin among those at 20 degrees T or higher.
- Keep `margin >= 0` as `'eye'`, `margin >= -BINOCULARS` as `'binoculars'`, drop the rest. Leave out type `stars` and objects without `vEst`.
- The 8 largest margins, ties by id. Reuse one `env` object. Yield after every 10 objects.
- **Empty list**: run once more with no Moon. If that finds something, "The Moon is too bright tonight." Otherwise "Nothing in the list is bright enough above 20° under this sky."
- `deep-sky-source.js` gains `all()`, returning `[{ id, name, type, pos, obj }]`. The panel awaits `ready()` before it starts the job; if loading fails, the section is left out.

### 5.2 Showers

`isActive(shower, sunLongitudeAt(midMs))` from `SHOWERS`. Best time: the sample with the greatest `hourlyRate(shownZhr(...), r, radiantAlt, limit)`, `limit` as in `shower-source.js`.

`{ code, name, bestMs, altDeg, azDeg, perHour, peakMs, moonLit, moonUp }`. For `peakMs` use `nextLongitude(peakLon, midMs - 60 days)`: without the 60 days a peak that has just passed would give next year's.

Text: "Radiant 54° high at 04:50. Peak 14 December. About 40 per hour at best, estimate. Moon 78% lit and up." Footnote: "International Meteor Organization calendar, 2027", the year from `CALENDAR_YEAR`. With none active: "No major shower is active."

A radiant that never rises in the night is left out. After choosing a row, `ctx.sync()` must have called the source's `update(utcMs)`, or `position` is null.

## 6. Slice 8d: share links

### 6.1 Parameters

Existing ones keep their meaning. New or changed:

| Key | Value |
|---|---|
| `v` | `1`. Written always, never required |
| `on` | The boolean settings that are on, joined with `.`; every other one is off. `nightVision` is an exception: absent means "leave the reader's own" |
| `bortle`, `magnitudeLimit` | as now; `magnitudeLimit=auto` is new |
| `select` | `kind:token`, for example `body:saturn`, `dso:M31`, `star:hip27989` |
| `ra`, `dec` | centre of the view, J2000 hours and degrees; only when the location is left out |
| `rate` | now ignored above 10000 in size |

- `on` lists everything, not just changes from the defaults, so the reader's saved layers cannot leak in and a later change of defaults does not alter old links. A layer invented after the link was made is off, as it was for the sender.
- A single flag such as `atmosphere=0` still works and beats `on`.
- Night vision off is never sent, and `nightVision=0` in a link is ignored: a link must not switch off a reader's red screen in the dark.
- Unknown keys, kinds, tokens and layers are ignored in silence.

### 6.2 `src/js/state/share-link.js` (pure)

```js
export function buildLink(base, state, { location = 'rounded' }) // 'rounded' | 'none' -> { url, contents }
state = { utcMs, rate, lat, lon, az, alt, fov, raHours, decDeg, select: 'body:saturn' | null, settings }
contents = [{ label, value }]
export function recentre({ az, alt }, fromMatrix, toMatrix) // -> { az, alt }
```

- Instant as `toISOString()`. Angles rounded to 6 decimals; latitude and longitude to 2.
- **Rounding moves the site by up to about 0.8 km**, which turns the sky by up to 0.007 degrees: several pixels at fov 1. So `recentre` works out the az and alt of the same star field at the rounded site. The matrices are `eqjToWorld` of the exact site and of an own `createSkyModel()` at the rounded one.
- **Location left out**: `lat`, `lon`, `az` and `alt` are all absent. Time plus az and alt of a centred star would give the site away. The reader gets the same stars from their own site.
- The link has UTC only. LMT, civil time zone and place name never appear.

**Built already** (`grid-spec.js`, `share-link.js`). Two points for the wiring:
- `share-link.js` has its own copy of the instant and number parsing in `url-state.js`. Leave one: `parseUrlState` should use it.
- Opened from disk, `buildLink` returns the query only, so that no local path leaks. Hide the copy button there.

### 6.3 Object tokens

`registry.js` gains `token(selection)` (string or null) and `resolve(text)` (Promise of a selection or null). Defaults: `kind:id`, and `has(id)`. Overrides:
- **star**: array indices change when the catalog is rebuilt, so use `hipN` when `catalog.search('hip N', 1)` returns this very star, else `hygN` with the HYG id. `getStar` gains `id`, and the catalog gains `indexOfId(id)`. `resolve` loads the faint tier when the first try misses.
- **dso**: awaits `ready()` first.

### 6.4 Opening a link

- `main.js` resolves `select` after the first frame and sets the selection only if the user has not chosen something meanwhile. It does not move the view when `az` and `alt` were given.
- `ra`/`dec`: turn there once at the start, and once more when the location changes, provided the camera has not been moved in between (compare `camera.version`). If it is below the horizon, face its azimuth at altitude 20.
- Saved preferences: `restorePreferences` already puts URL settings above saved ones and saves only what the user changes. Keep that, and test it.

### 6.5 Interface (`src/js/ui/share.js`)

A modal overlay `share`, opened by "Share" in the top bar (on phones: the last row of the Layers sheet) and the command "Share this view".
- A list of what the link contains, from `contents`: Time, Location, View, Selected object, Layers.
- A checked box "Include location, rounded to about 1 km". Unchecking updates the list and the link at once.
- The full link in a read-only field, then "Copy link".
- Copy uses `navigator.clipboard.writeText`. If it is missing or refuses, select the field and say "Press Ctrl+C to copy".
- The instant is taken when the dialog opens and does not run on.

## 7. Slices 8e to 8h

### 7.1 8e: eclipses (`src/js/astro/eclipse-search.js`)

```js
export function* eclipseSteps(utcMs, latDeg, lonDeg) // yields { section: 'eclipses', value: { lunar, solar } }
lunar = { kind, peakMs, beginMs, endMs, bestMs, visible }
solar = { kind, peakMs, beginMs, endMs, bestMs, obscuration }
```

- Search from 6 hours before the instant, so an eclipse in progress is found; if the result has ended, take the next.
- `SearchLunarEclipse` returns semi-durations in minutes. Use `sd_partial` when it is above 0, else `sd_penum`. `visible`: the Moon is above the horizon at the start, peak or end. `bestMs`: the peak if the Moon is up then, else whichever of the other two has it higher. Text otherwise: "Not visible from here."
- `SearchLocalSolarEclipse` returns only eclipses with the Sun up at the start or end at this site. Its peak can still be below the horizon, so choose `bestMs` in the same way.
- Names: "Total lunar eclipse, 31 December 2028" and so on, from `kind`. Lunar local type is the global one; solar is the local one, and the text says "from here".
- The solar row always carries: "Never look at the Sun without a certified solar filter."
- Leave out results after the year 3000.
- **The solar search loops inside the library, month by month, until it finds one**, which can be years ahead. It is the one step that may be too long. If it exceeds 20 ms on the development machine, go through new moons with `SearchMoonPhase(0, t, 40)`, one per step; accept one when the topocentric Sun and Moon come closer than the sum of their radii within 4 hours; then call `SearchLocalSolarEclipse` from a day before it.
- Choosing a row moves the clock to another date, so the panel closes.

### 7.2 8f: separation

- `src/js/astro/separation.js`: `separationDeg(a, b)` as `atan2(|a x b|, a . b)`, and `formatSeparation(deg)`: `18° 36'` from 1 degree up, `36.2'` below.
- Store: `measuring: boolean`, `separation: Selection | null`, the second object. Both clear when the selection changes.
- Start with key `m`, the command "Measure separation", or a button in the inspector. A line above the time bar says "Choose a second object". The next pick, or the next search result chosen, becomes the second. Shift-click does it in one step. The same object again is ignored.
- `camera-controller.js` passes `e.shiftKey`; `main.js` calls `ui.onPick(selection, { shift })` before it sets the selection, and stops if that returns true.
- `Esc` clears `measuring`, then `separation`, before the inspector.
- The arc is one more line in the grid pass (`setArc`), so no draw call is added: great circle with normal `a x b`, only between the ends, light 0.045 T, ends 10 px short. Reuse the vectors; it is updated every frame. Within 0.001 degree of 0 or 180 degrees, no arc.
- The value is a label at the arc's middle, priority 95, and a row "To Rigel" in the inspector, which screen readers can reach.
- Planets include aberration and stars do not, so a planet to star value can be off by up to 20 arcsec. That is below what is shown above 1 degree; note it in the code.

### 7.3 8g: image export

`view.capture(labels)`: call `render()`, then in the same task draw the canvas into a 2D canvas, draw each placed label with `fillText` in its computed font and colour, and call `toBlob`. `sample()` already relies on the same order, so `preserveDrawingBuffer` is not needed. With night vision on, draw the text in the red of `installNightFilter`. File name `wayfinder-2026-12-29-2114-LMT-40.71N-74.01W.png`, location to 2 decimals. Command "Save image".

### 7.4 8h: star and deep-sky names

Two more sets in `object-labels.js`: proper-named stars, priority 30 minus magnitude, down to `min(2 + 2 * log2(70 / fov), limit)` T; deep-sky objects that are drawn, priority 20, below fov 40 T. Both under `objectNames`.

## 8. Verification plan

```
npm run test:all
npm run build
```

**8a, unit**: `gridLevel` steps divide and `fade` is continuous; `edgeCrossings` against a dense brute-force scan for 200 seeded views: each point lies on its line within 1 px and in the rectangle; quota kept; the same `k` stay chosen while panning by 0.1 degree.
**8a, end to end** (`landscape=0`, `test=1`, fov 70, 1440x900):
- AC 3 by pixels: `sample(x, y, 1)` with the layer on, minus off, is above 0 at the point and 0 at 6 px to the side. Points: equator at `project(90, 0)` and `(270, 0)`; meridian at `(0, 5)`, `(180, 40)` and the zenith; galactic equator at l 0, b 0 (use `galToRaDec(0, 0)`, about 17.7603h); ecliptic at the Sun, by day and by night. For 2 px accuracy, the brightest of 11 samples across the line is within 2 px of the point.
- Latitudes 40, -33, 0 and 90.
- A fresh profile shows no line; `stats().calls` is unchanged with all off and 1 more with all on.
- No label boxes overlap, grid labels are 12 or fewer (8 at 390x844), and the set of placed constellation names is the same with grids on and off.
- Frame rate with all on, on the machine used for M3.

**8b and 8c, unit**
- `nightOf` at 11:59, 12:01, 23:59, 00:01, 03:00 and 09:00 LMT; longitudes -180, 0, 179.9; years 1 and 3000.
- `findNight` against direct library searches within 1 minute at latitudes 0, 40, -33, 60; `'up'` at 70 in June; `'down'` at 70 in December; around the dates when polar night starts and ends, every sunset lies before `midMs` and every sunrise after it.
- Planets: every listed one is at 10 degrees or more at `bestMs`, checked with the library.
- Deep sky: for each row, the verdict of the deep-sky source at `bestMs` is "Naked eye" or "Binoculars" as `aid` says. Margins fall as Bortle rises from 1 to 9, and under a full Moon. Both reasons for an empty list occur in a constructed case.
- `runSliced` with a fake clock: budget kept, cancel stops it, errors reject.

**8b, end to end**: open the panel; `tonight()` reports `totalMs < 200` and `maxSliceMs < 50`; the second opening computes nothing; changing Bortle or site does. Choose a planet: `state().utcMs` equals `bestMs`, the object is near the centre, `n` returns to live time. Check all three time modes. qa records the numbers on real hardware, not only in the headless browser.

**8d**: 200 seeded states survive build and parse; malformed links (bad percent signs, `select=star:`, `on=zzz`, `lat=999`, a 10,000-character value) give no error. In a fresh profile: `utcMs`, `rate`, `lat`, `lon`, `az`, `alt`, `fov`, `selection` and `settings` equal within 1e-6, and at rate 0 with `test=1` the screenshots match. A profile with saved preferences keeps them after opening a link. With the location left out, the text of the link contains none of `lat`, `lon`, `az`, `alt`.

**8e**: compare the next lunar and solar eclipse for three sites with published tables (NASA eclipse pages, fetched by astro-data as a fixture). **8f**: Betelgeuse to Rigel within 1 arcmin of a haversine on the catalog's coordinates; keyboard only; touch.

**Screenshots, to be looked at**: each grid alone; all lines at the north celestial pole, at the zenith and at noon; fov 90, 40, 8 and 1; Tonight at 1440x900 and 390x844, at latitude 40 and at 70 in June and December; the share dialog; an arc; all of it once in night vision.

## 9. File ownership

Under `src/js/` unless the path starts with `tests/`, `src/css/` or is `README.md`. One owner per file in each slice.

| Slice | astro-data | renderer | ui |
|---|---|---|---|
| 8a | `astro/ecliptic.js` (pole and month longitudes: `eclipticPole(utcMs, out)`, `monthLongitudes(year, lonDeg, out)`); `tests/unit/ecliptic.test.mjs` | `render/{grid,grid-spec,grid-labels,object-labels,labels,lines,sky-renderer}.js`; `main.js`; `state/{settings,url-state}.js`; `tests/unit/{grid-spec,state}.test.mjs` | `ui/{layers,index,inspector}.js`; `src/css/style.css`; `README.md` |
| 8b | `astro/{night,tonight,surface-brightness}.js`; `tests/unit/{night,tonight}.test.mjs` | `state/sliced.js`; `main.js` (`ctx.sync`); `test-hook.js`; `tests/unit/sliced.test.mjs` | `ui/{tonight,index}.js`; `src/css/style.css`; `README.md` |
| 8c | `astro/tonight.js`; `objects/deep-sky-source.js`; their tests | none | `ui/tonight.js` |
| 8d | `objects/{registry,star-source,deep-sky-source}.js`; `data/star-catalog.js`; their tests | `state/{share-link,url-state,settings}.js`; `main.js`; `tests/unit/{share-link,state}.test.mjs` | `ui/{share,index,layers}.js`; `src/css/style.css`; `README.md` |
| 8e | `astro/{eclipse-search,tonight}.js`; `tests/unit/eclipse-search.test.mjs`; `tests/fixtures/eclipses.json` | none | `ui/tonight.js` |
| 8f | `astro/separation.js` and its test | `render/{grid,camera-controller,sky-renderer,object-labels}.js`; `main.js` | `ui/{index,inspector}.js`; `src/css/style.css`; `README.md` |
| 8g | none | `render/{sky-renderer,labels}.js` | `ui/index.js`; `README.md` |
| 8h | none | `render/{object-labels,sky-renderer}.js` | none |

qa writes `tests/e2e/m8*-*.spec.js` after each slice. 8b's `ui` starts from the result shapes in 4.2 and 4.3; it does not wait for astro-data. 8e and 8c both edit `astro/tonight.js`, so they run one after the other.

**Test hook** (`test-hook.js`): `tonight()` returns `{ key, totalMs, maxSliceMs, sections }`, or null before the first job; `ui` provides it as `ui.tonight()`. `labels()` from M7 already gives the boxes.

## 10. Helium offload plan

The clone has no `node_modules`, so only files that import nothing from npm qualify.

1. **`render/grid-spec.js` and its test** (8a), from section 3.2 and the 8a unit checks. No imports.
2. **`state/share-link.js` and its test** (8d), from sections 6.1 and 6.2. May import `astro/{time,frames}.js` and `state/settings.js`. Give it the parameter table and the malformed cases. `url-state.js` stays with the renderer.

Also pure, if either comes back early: `state/sliced.js`, `deepSkySteps`, `astro/separation.js`. Not suitable: `night.js`, `eclipse-search.js` and `ecliptic.js`, which need astronomy-engine.

## 11. Edge cases and risks

- **Full-screen pass on weak GPUs.** It runs on the multisampled target. The `discard` and the uniform branches matter; measure with all layers on. If it is too slow, draw it after resolving the samples: its lines are already smooth.
- **Precision at small fields.** Below fov 0.5 the distance formula nears the limit of 32-bit floats. Fade grids out from fov 0.5 to 0.3 and keep the reference lines.
- **At a pole of the Earth**, the horizontal and equatorial grids coincide. Their labels compete; the layout drops the loser.
- **Within 1 or 2 degrees of a pole of the Earth**, the Sun's height hardly changes in a day and `midMs` is not its true lowest point. The sentence is still right; twilight times are not meaningful to a minute.
- **DST and civil time**: the night is defined in LMT, so in civil mode sunset may be listed under a date the heading does not show. The heading always gives both dates.
- **Running clock**: at 10000x the night changes every 9 seconds. Above 1000x, do not start jobs; say "Pause time to list tonight."
- **Tonight assumes a level horizon.** So does the inspector's rise and set.
- **Visibility is an estimate.** The panel says "estimate" once, at the foot. No weather is claimed.
- **Tokens for stars** whose HIP number has two components: checked by asking the search for the same star back, else the HYG id.
- **A link is a record of place and time.** The rounded location with an exact time is still personal; that is why it is shown before copying.
- **Zero-line label**: the equatorial grid's `0°` and the name "Celestial equator" can both be due. The name wins; drop value 0 when the equator is on.

## 12. Changes from the ticket and brief

1. **AC 2, every line labelled**: with a budget of 12, dense grids label every second or fourth line, and lines too crowded at a pole get none. Named lines are always labelled unless an object name needs the space.
2. **AC 6**: between sunrise and noon the panel shows the coming night, following "the coming or current night" in the brief. The ticket's noon-to-noon rule alone would show the night just over.
3. **Planet and selection names** are added in 8a and star and deep-sky names as 8h. M7's label table assigns them to M8, but the ticket does not list them. `objectNames` defaults to true, which a new user will see.
4. **AC 8**: a planet must also be bright enough for the twilight at that moment, not only above 10 degrees.
5. **AC 14, "identical state"**: compares the nine keys in section 8. `placeLabel`, `locationSource` and `timeMode` differ by design. It holds for a site with 2 decimals; for others the location is rounded.
6. **Night vision** travels in a link only when it is on.
7. **AC 15, location left out**: the view direction is replaced by the sky position at its centre, because the two together would reveal the site.
