# M4 design: observatory interface

Ticket: `.claude/tickets/m4-interface.md`. Builds on `m1-foundation.md`, `m2-star-catalog.md` and step 0 of `m3-rendering.md`.

## Design summary

The panels are replaced by plain ES modules under `src/js/ui/`, built around one overlay manager and one shortcut registry. Everything reaches the sky through the `ctx` object that M3a step 0 passes to `initUi`, so M4 can run beside M3b without sharing a file. LMT stays the default. All three time modes reuse the existing LMT functions by treating a zone offset as a longitude.

## 1. Invariants

- M4 edits nothing in `src/js/render/`, `src/js/state/`, `main.js` or `test-hook.js`. If one of those lacks something, stop and report it.
- `ui/` imports neither `three` nor `render/`. All external and catalog text goes through `textContent`.
- The instant is always `clock.utcMs()`. A time mode changes how it is shown and typed, never the instant.
- Azimuth is compass azimuth. Displayed altitudes are geometric; rise and set use the standard -34 arcmin refraction, and the interface says so.
- No timer in `ui/` runs faster than 4 Hz, and text nodes are written only when their string changes. `requestAnimationFrame` is not used in `ui/`.
- No native popups: no `<select>`, no `type="date"`, `"time"` or `"color"`, no `title` tooltips. The operating system draws them, so night vision cannot reach them.

## 2. Structure

```
initUi(ctx)  src/js/ui/index.js
  prefs.js      load/save; URL beats saved, saved beats default
  overlays.js   one overlay at a time, focus trap, Esc
  shortcuts.js  key registry; source of the "?" list
  night.js, zen (in index.js)
  top bar:      Search | location button | Layers
  time-bar.js   bottom
  palette.js <- providers.js <- objects registry, commands
  inspector.js  layers.js  location.js <- geocoder.js, locate.js, presets.js  help.js
```

### 2.1 DOM and layout

`index.html` keeps `#c`, `#sky-labels` and `#fatal`, and gains `<div id="ui">`, `position: fixed; inset: 0; pointer-events: none`, whose children re-enable pointer events. Modules create their own DOM with `el()`; markup is not split between HTML and JS.

| Element | 1440x900 | 390x844 |
|---|---|---|
| Top bar | search left; location, layers right; 40 px high | same, 44 px targets |
| Time bar | bottom centre, one row, at most 560x44 | full width, 56 px: clock, mode, play; tap the clock for a sheet with fields and rates |
| Palette | centred, 560 wide, 15% from top | full width at top; height from `visualViewport.height` |
| Inspector | right, 300 wide, non-modal | bottom sheet, at most 50% height |
| Layers, Location | popover under its button | bottom sheet |

These use about 2.5% of the desktop screen and 9% of the mobile one when idle.

**Tokens** in `:root`: `--surface #0b0d12`, `--line rgba(255,255,255,.10)`, `--line-strong rgba(255,255,255,.28)`, `--ink #e8eaed`, `--ink-muted #9aa0a8`, `--hover rgba(255,255,255,.07)`, `--error #d9776c`, radius 6 px, text 13 px, small text 12 px, transitions 120 ms. Surfaces are opaque. Font stack as now. The class `.num` sets tabular numerals and is used only on data. Focus is a 2 px `--ink` outline with 2 px offset, never removed. Remove the CSS of deleted elements.

## 3. Module contracts

### 3.1 Infrastructure (`src/js/ui/`)

```js
// dom.js
el(tag, props, ...children)        // strings become text nodes; props: class, attributes, on*; no HTML strings
setText(node, string)              // writes only on change

// overlays.js
createOverlays({ root, isMobile }) // -> { register(name, { element, opener, modal, onOpen, onClose }),
                                   //      open(name), close(), toggle(name), current() }
// shortcuts.js
createShortcuts({ target })        // -> { add({ keys, label, run, allowInField }), list() }
matchShortcut(event, entry)        // pure: { key, ctrlKey, metaKey, altKey, shiftKey, inField, onButton } -> boolean
```

**Overlays.** One of palette, layers, location, time sheet or help is open at a time. The inspector is separate: it may stay open beside an overlay on desktop, and is hidden (selection kept) while one is open on mobile. Opening stores `document.activeElement`; closing restores it, or the opener if that node is gone. Modal ones (palette, help, and every sheet on mobile) trap Tab and set `inert` on the rest of `#ui`.

**Esc order**: overlay, then zen mode, then inspector.

**Shortcuts.** Single keys are ignored in text fields and with Ctrl, Meta or Alt held; Shift is ignored except where the character needs it. `Space` and `Enter` are ignored when a button has focus. Arrow keys are ignored when focus is inside a listbox, radio group or slider.

| Key | Action | Key | Action |
|---|---|---|---|
| `/`, `Ctrl+K`, `Cmd+K` | Search | `L` | Layers |
| Arrows | Pan by fov/12 | `R` | Night vision |
| `+` `=` / `-` | Zoom by 1/1.25, 1.25 | `H` | Hide interface |
| `Space` | Play or pause | `?` | Shortcuts |
| `N` | Now | `Esc` | Close |

### 3.2 Preferences (`prefs.js`)

`localStorage['wayfinder.prefs'] = { v: 1, timeMode, settings, location: { lat, lon, source, label } | null }`

- Every access is in try/catch. A wrong version or malformed value is ignored. Settings pass through `sanitizeSettings`.
- `initUi` applies saved values only for keys absent from `ctx.url`.
- Save 300 ms after a change, for user changes only. Values that came from the URL are never saved.
- A saved location disables auto-detection. `source: 'default'` is not saved.
- Playback and selection are not saved.

M4 adds the store keys `timeMode: 'lmt' | 'utc' | 'civil'` and `placeLabel: string | null` with `store.set`. The hook's `state()` then shows them without a change.

### 3.3 Time modes (`src/js/astro/time-modes.js`, pure, astro-data)

`lmtFields` and its relatives work from `round(lon * 4)` minutes. So any whole-minute offset is a longitude of `offset / 4`, and those functions need no second version.

```js
export function createTimeModes({ civilOffsetMin, zoneName }) // ->
{ offsetMinutes(mode, utcMs, lonDeg),          // LMT round(lon*4), UTC 0, civil device offset
  fields(mode, utcMs, lonDeg),                 // same shape as lmtFields
  toUtcMs(mode, fields, lonDeg),               // seconds default 0
  step(mode, utcMs, lonDeg, field, dir),       // 'year'|'month'|'day'
  label(mode, utcMs) }                         // 'LMT' | 'UTC' | zone name, e.g. 'Europe/Madrid'
export function validateFields(fields)         // -> list of invalid field names; years 1..3000
export function formatOffset(minutes)          // 'UTC-8:10'
```

- `ui/time-bar.js` passes `civilOffsetMin = ms => -Math.round(new Date(ms).getTimezoneOffset())` and `zoneName = Intl.DateTimeFormat().resolvedOptions().timeZone`. Tests pass stubs.
- **Civil before 1900-01-01 UTC falls back to LMT**, and the label becomes `LMT (no civil time before 1900)`.
- Civil `toUtcMs`: guess with the offset at the uncorrected instant, then recompute once. A local time skipped by a DST change moves forward by the gap; a repeated one takes the first occurrence.
- Civil `step` works on fields and converts back, so stepping a day across a DST change keeps the clock time.
- At lon -122.4194 LMT is `UTC-8:10`.

### 3.4 Time bar (`time-bar.js`)

Contents: date fields (year, month, day), time fields (hour, minute), mode button, slower, play/pause, faster, rate text, Now.

- Fields are `<input type="text" inputmode="numeric">` with labels. Commit on Enter, blur or arrow step. While any one has focus, none of the date or time fields is rewritten.
- A commit with an invalid field marks it with `aria-invalid` and `--error`, says what is wrong in an `aria-live="polite"` line, and leaves the clock alone. It does not clamp silently.
- A valid commit calls `clock.setUtc(ms, 0)`. If nothing was edited, blur does nothing. Up and Down step a field and carry; minutes reach the hour, day, month and year.
- Mode button opens nothing: it cycles LMT, UTC, civil. Its accessible name includes the current mode and offset. The fields are re-rendered; `utcMs` must not change.
- Rates: -10000, -1000, -100, -10, -1, 1, 10, 100, 1000, 10000. Slower and faster move along the list. Pause stores the rate and calls `clock.setRate(0)`; play restores it, or 1. `Now` calls `clock.goLive()`.
- Refresh every 250 ms, and on `time`, `lon` and `timeMode` changes.
- At the ends of the range the clock clamps. Show it as paused at the limit.

### 3.5 Palette (`palette.js`, `providers.js`, `fuzzy.js`)

```js
// provider
{ id, search(query, limit) }       // -> Result[], may also return a Promise
// Result
{ key, label, detail, score, run() }           // score 0..1, higher first

// src/js/data/fuzzy.js (pure; used by objects/star-source.js)
fuzzyScore(query, candidate)       // number in (0, 1] or null; both already normalised
```

Providers now: `stars`, `constellations`, `commands`. M5-M7 append to the array in `providers.js` and nothing else changes. Merge by score, then provider order, then the provider's own order. Drop duplicate keys. At most 8 rows.

- **Stars**: `catalog.search` first, with scores from 1.0 downwards by rank. If it yields fewer than 8, add `fuzzyScore` over `catalog.properNames()`, capped at 0.7. This adds typo tolerance without touching M2's ranking. Keep M2's rule: an `HIP n` or `HD n` miss loads the deep tier, then searches again if the text is unchanged.
- **Fuzzy**: normalised with M2's `normalize`. Bounded Damerau-Levenshtein distance against the candidate and against its prefix of the query's length: at most 1 edit for 4-5 characters, 2 for 6 or more, none below 4. "betlgeuse" is 1 edit from "betelgeuse".
- **Constellations**: name and abbreviation. `run` slews to the centre and selects nothing. If the centre is below the horizon, do not move; show "Orion is below the horizon" in the palette's status line.
- **Commands**: only actions that exist, by plain names such as "Turn on night vision".
- Combobox pattern: input `role="combobox"` with `aria-expanded`, `aria-controls`, `aria-activedescendant`; list `role="listbox"`; rows `role="option"`. Focus stays in the input. Rows act on `click`, and `pointerdown` is default-prevented so the input keeps focus.
- Empty query shows no rows. No match says "No match".

**Choosing a star**: `store.set({ selection })`; if its altitude is above 0, `ctx.view.camera.slewTo(az, alt, { screenY })`, with `screenY` 0.5 on desktop and 0.25 on mobile, so the star sits above the sheet.

### 3.6 Data additions (astro-data)

```js
// data/star-catalog.js, additions only
properNames()                      // [{ index, name, key, mag }], built once on first call; key = normalize(name)
constellationCentre(abbr, out)     // EQJ unit vector: normalised mean of core stars with mag <= 5, or all if none
// data/constellations.js
export const CONSTELLATIONS = [{ abbr, name, genitive }]   // the 88 IAU names; abbr matches the manifest
```

Serpens is in two parts and its mean falls in Ophiuchus, so its centre is Unukalhai (alpha Serpentis), looked up by name.

### 3.7 Rise, transit, set (`src/js/astro/rise-set.js`, pure, astro-data)

```js
export const RISE_ALT_DEG = -34 / 60;
export function riseTransitSet({ raHours, decDeg, latDeg, lstHours, utcMs, riseAltDeg = RISE_ALT_DEG })
// -> { kind: 'rises' | 'circumpolar' | 'never', riseMs, transitMs, setMs, transitAltDeg }
```

- RA and Dec are **of date**, from `ctx.ofDate`.
- `cos H0 = (sin h0 - sin lat sin dec) / (cos lat cos dec)`. Above 1 is `never`, below -1 is `circumpolar`. When `cos lat * cos dec < 1e-9`, decide by comparing `dec * sign(lat)` with `h0`.
- Each time is the **next** one after `utcMs`: hour-angle difference wrapped to [0, 24) sidereal hours, divided by 1.00273790935.
- `transitMs` is given for `circumpolar` and null for `never`. `riseMs` and `setMs` are null for both.

### 3.8 Inspector (`inspector.js`)

Opens when `selection` is non-null, closes by clearing it. Rows, each hidden when null:

| Group | Rows |
|---|---|
| Title | Best designation; then other designations (Bayer/Flamsteed, HIP, HD, HR, Gliese) |
| Object | Constellation (full name), magnitude, B-V, temperature `5,760 K, derived from B-V`, spectral type, distance |
| Position | RA/Dec (J2000), RA/Dec (of date), altitude, azimuth |
| Tonight | Rises, transits (with altitude), sets, in the current time mode |

- RA as `06h 45m 08.9s`, Dec as `-16° 42' 58"`. Round to the last unit before splitting, so 59.96 s never prints as 60.
- "Circumpolar" or "Never rises" replaces rise and set. Below the horizon, a line under the title says "Below the horizon".
- Footer: "Rise and set allow for 34' of refraction. Altitude does not."
- "J2000" is labelled, and values already use the star's proper motion where M2 applies it; state this only in README.
- Refresh once a second, or 4 times a second when `|rate| > 10`. Recompute rise, transit and set once the earliest passes, and on observer, mode or time-anchor changes.
- Not a dialog on desktop: `role="region"` with a label, and focus does not move into it. On mobile it has a close button and no trap.

### 3.9 Location (`location.js`, `geocoder.js`, `locate.js`, `presets.js`)

```js
// geocoder.js (pure; everything injected)
createGeocoder({ fetchFn, now, delay, minIntervalMs = 1000, timeoutMs = 8000 })
// -> { search(query): Promise<{ status, results }> }
// status: 'ok' | 'empty' | 'offline' | 'timeout' | 'rate-limited' | 'error' | 'superseded'
parseLatLon(text)                  // { lat, lon } | null: '40.0, -105.3', '40N 105.3W', '40 -105.3'
```

- Runs only on Enter or the Search button. `parseLatLon` is tried first and makes no request.
- At least 1000 ms between request starts. A newer search aborts the running one and replaces a waiting one; the older promise resolves `superseded`, and the caller drops it. The caller never compares response times.
- Cache up to 50 normalised queries, for `ok` and `empty` only. A cache hit does not count towards the interval.
- HTTP 429 is `rate-limited`; other non-2xx `error`; a rejected fetch `offline`; its own timer `timeout`.
- The JSON is checked: finite numbers in range, label a string cut to 200 characters.

| Status | Message |
|---|---|
| empty | No place found for that name. |
| offline | Can't reach the location service. Enter coordinates instead. |
| timeout | The location service took too long. Try again. |
| rate-limited | The location service is busy. Wait a minute and try again. |
| error | The location service returned an error. |

Results show "© OpenStreetMap contributors" as text under the list.

- **`locate.js`** tries GPS, then ipapi when a position is unavailable or times out. A refused permission is an answer: no request is made after it. Automatic results apply only while `locationSource` is `'default'`. IP results are labelled "Approximate, from your network address".
- **Presets** set source `'manual'` with their name as `placeLabel`: Mauna Kea 19.8207, -155.4681; Paranal, Atacama -24.6272, -70.4042; Roque de los Muchachos, La Palma 28.7606, -17.8814; Joshua Tree 33.8734, -115.9010. These are from general knowledge. The ui agent checks each against the observatory or park website and names the source in a comment. If it cannot, it reports that instead of citing one.
- The top-bar button shows the place name, otherwise coordinates to 2 decimals, otherwise "Set location" while the source is `'default'`.
- Choosing a place no longer jumps the clock to now. `Now` does that.

### 3.10 Layers (`layers.js`)

A labelled Bortle control, 1 to 9, `<input type="range">` with the text "Class 3, simulated"; the magnitude limit, a range from 1 to 8.5 with an "Automatic" checkbox; checkboxes for atmosphere, landscape, constellation lines, twinkling, Milky Way, bloom; night vision and its key.

`const LAYERS = [{ key, label }]` drives the checkboxes. **Milky Way and bloom are listed only if M3b's part is committed when M4 is released.** The release agent removes the line otherwise.

### 3.11 Night vision and zen

**Night vision.** `settings.nightVision` drives both halves:
- Canvas: M3a's final pass already outputs red only.
- Interface: `html[data-night]` puts `filter: url(#night-filter)` on `#ui` and `#sky-labels`. The filter is an inline SVG `feColorMatrix` with `color-interpolation-filters="sRGB"`: red row `0.17 0.57 0.06 0 0`, green and blue rows zero, alpha unchanged.

The filter works on finished pixels, so it covers focus rings, range thumbs, checkboxes, scrollbars, text selection and carets without a rule for each. It is never applied to the canvas. Both elements fill the viewport, so becoming the containing block for fixed children changes nothing. Set `color-scheme: dark` and `body { background: #000 }`.

**Zen.** `H` sets `html[data-zen]`, which hides `#ui` with `visibility: hidden` (so nothing in it can take focus), and calls `ctx.view.setAnnotations(false)`. Any open overlay closes first. `H` or `Esc` restores. `initUi`'s `onTap` returns true and restores when zen is on, so that tap does not also select a star.

## 4. File ownership

Starts when M3a is committed. Runs beside M3b.

| Agent | Create or edit | Delete |
|---|---|---|
| ui | `index.html`; `src/css/style.css`; `src/js/ui/**`; `README.md`; `tests/unit/{fuzzy,geocoder,shortcuts,prefs}.test.mjs` | `src/js/ui/{location-panel,search}.js` |
| astro-data | `src/js/astro/{time-modes,rise-set}.js`; `src/js/data/{star-catalog,constellations}.js`; `tests/unit/{time-modes,rise-set,catalog,constellations}.test.mjs` | |
| qa, after both | `tests/e2e/ui-*.spec.js`, and earlier specs that use removed ids | |

M3b meanwhile owns `src/js/render/**` and `tests/e2e/m3b-*.spec.js`. **Frozen for both:** `main.js`, `test-hook.js`, `src/js/state/**`, `package.json`, `vite.config.js`.

Both milestones share one working folder. A half-finished edit in one breaks the other's build, so:
- each qa run waits until no implementer is editing;
- release stages files by name from these tables, never `git add -A`.

ui does not wait for astro-data: the signatures above are fixed. It must not write stand-ins for them.

## 5. Verification plan

```
npm test
npm run test:e2e
git grep -nE "innerHTML|insertAdjacentHTML|backdrop-filter|linear-gradient|<select|type=\"(date|time)\"" -- src index.html   (expect no output)
```

**Unit**
- Time modes: LMT at -122.4194 is -490 min; round trip in all three modes for years 1, 44, 1899, 1900, 2026, 3000; a stubbed zone with a DST gap and overlap; Feb 29 stepping by year.
- Rise and set: Sirius at lat 40 against `DefineStar` with `SearchRiseSet` and `SearchHourAngle`, within 2 minutes; Polaris at 40 circumpolar; Canopus at 60 never rises; latitudes +/-90 finite.
- Fuzzy: "betlgeuse", "aldebran", "monch"; "abc" matches nothing.
- Geocoder with a fake clock and delayed stubs: two quick searches start one request in the first second; the older resolves `superseded` even when its response arrives last; every status in the table; a cached repeat makes no request.
- Shortcuts: in a field, with Ctrl, with a button focused.
- Constellations: 88 entries matching the manifest.

**End to end**, with Nominatim and ipapi always stubbed by `page.route`:
- **AC 1**: sum the boxes of visible elements in `#ui` that have a background or text.
- **AC 4**: after choosing Sirius in M1's Night S state, `star('Sirius')` is within 1 deg of centre at 1440x900. A star below the horizon leaves `az` and `alt` unchanged.
- **AC 9**: `state().utcMs` is identical before and after two mode changes at rate 0.
- **AC 11**: at 1000x, type in the year field for 2 s; the text is untouched.
- **AC 13**: full-page screenshots with palette, inspector and layers open. Decode them in the page (`createImageBitmap` and a 2-D canvas) and require G and B <= 16. Repeat with focus on a range input and a scrolled list.
- **AC 16-17**: `Space` on a focused button; focus returns to the opener after Esc.
- **AC 18**: no element's right edge passes 390; targets at least 40x40.
- **AC 19**: typing alone makes no request.
- Load with corrupt `localStorage`, and with `localStorage` throwing.
- Screenshots listed in the ticket, at both sizes. Look at them.

## 6. Helium offload plan

No npm packages needed. If offloaded, the listed owner does not write those files.

1. **`ui-logic`** (owner: ui): `src/js/ui/{fuzzy,geocoder}.js` and their tests, from sections 3.5 and 3.9. Pure modules, no DOM, all time and network injected.
2. **`time-math`** (owner: astro-data): `src/js/astro/{time-modes,rise-set}.js` and their tests, from sections 3.3 and 3.7. Reuse `src/js/astro/time.js`; do not modify it. The clone has no astronomy-engine, so the Sirius check uses hand-derived hour angles; astro-data adds the library comparison afterwards.

## 7. Edge cases and risks

- **Range ends.** The clock clamps to LMT years 1-3000. In UTC or civil mode the first and last hours can fall in year 0 or 3001. Show them; reject typing them.
- **High rates.** At 10000x the sky turns about 42 deg per real second. The interface refreshes at 4 Hz, so its clock looks stepped. That is intended.
- **Slew at high rate** aims at where the star was when chosen. Acceptable; tracking is not in scope.
- **On-screen keyboards, permission prompts and print dialogs** cannot be tinted by night vision. State this in README.
- **Filter cost.** The filter re-runs when the interface repaints, up to 4 times a second. If it shows in a profile, apply it to the visible panels and not to `#ui`.
- **`inert`** must be removed on every close path, including an error thrown in `onClose`.
- **Zone names** come from the browser and are external text.
- **First visit** still asks for the GPS permission, as in M1. A saved or URL location avoids it.
- **M3b slips.** Everything in M4 works without it except the two layer rows.

## 8. Changes from the ticket

1. **AC 4 on mobile**: the star is centred in the area above the sheet, not on the screen, because AC 18 needs it visible there. The 1 deg test is for desktop.
2. **Setting a location keeps the current instant.** Until now it also returned to live time.
3. **Constellation centres** come from catalog stars, with one exception for Serpens. No new coordinates are introduced.

## 9. Later additions (these win over the sections above)

From the M5, M6 and M7 designs, so M4 needs no rewrite later:

1. **Search and inspector use `ctx.objects`** (`m5-solar-system.md` section 2): one `objects` provider, typed rows, no star-specific code. A row with `value: null` and a `note` shows the note.
2. **The `constellations` provider is its own small module.** M7 slice 7a deletes it and registers an object source instead.
3. **`LAYERS` and the row formatter are tables**, so a layer or a row type (M6 adds `size`) is one new entry. An unknown row type is skipped with a console warning, never shown raw.
4. **Help has a credits list**, built from an array of `{ name, licence, url }`: HYG now; OpenNGC, Stellarium and JPL later.
5. `slewTo` gains an optional `fov` in M3b. M4 must work without it.
