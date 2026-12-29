# M4: Observatory interface

**Goal:** Replace the panel set with a quiet instrument interface: a search palette, inspector, time bar, layers popover and location picker that stay out of the sky.

**Why it matters:** The current UI is monospace, blue-glow panels that sit permanently on the sky, with no time controls and little keyboard support.

**User story:** As an observer, I want to find an object, set place and time, and read accurate data by keyboard or touch, so that the interface never competes with the sky.

Builds on the M1/M2 module rules (`ui/` imports neither `three` nor `render/`; all external strings via `textContent`) and on `store.settings` from M3.

## Acceptance criteria
**Layout and style**
1. With palette, inspector and popovers closed, visible UI boxes cover at most 5% of 1440x900 and 12% of 390x844. No panel is open on first load.
2. Surfaces are `#0b0d12` with 1px neutral borders. No `box-shadow` glow, `backdrop-filter` or gradient. Monospace or tabular numerals only on coordinates, clocks and magnitudes. No remote fonts.

**Command palette**
3. `/` or `Ctrl+K` opens it. It finds proper, Bayer, Flamsteed, HIP and HD names (M2 search), constellations and commands, with fuzzy matching ("betlgeuse" finds Betelgeuse). Arrows, Enter and Esc work; at most 8 rows.
4. Choosing an object selects it and slews until it is within 1 deg of centre (instant under reduced motion). Below the horizon it opens the inspector and says so, without moving the camera.
5. Results come from a provider list, so M5-M7 add planets, deep-sky objects and showers without changing the palette. No placeholder entries for them now.

**Inspector**
6. Shows designations, constellation, magnitude, B-V, temperature (marked derived), spectral type, distance in ly and pc or "Distance unknown", J2000 and of-date RA/Dec, live Alt/Az, rise, transit and set. Absent fields are hidden.
7. Rise/transit/set are pure functions with tests: a circumpolar star reads "Circumpolar", a never-rising one "Never rises", and Sirius at lat 40 agrees with astronomy-engine within 2 minutes. Times use the current time mode, and state the refraction convention.

**Time bar**
8. Default is LMT for a new visitor. A toggle offers UTC and civil time; the mode is always labelled. Civil time means the device's time zone and is labelled with its name, since no zone database for the observer's site is bundled.
9. Switching modes changes the displayed fields, not the instant (`state().utcMs` unchanged). At lon -122.4194 LMT is UTC-8:10 whatever the browser zone.
10. Play/pause, rates from -10000x to +10000x, and `Now` (returns to live, 1x). At 0x the clock does not drift.
11. A focused date or time field is never overwritten, including while playing. Invalid input is marked and not applied. Years 1-3000 work in all three modes; civil offsets before 1900 are labelled approximate or fall back to LMT.

**Layers and night vision**
12. A popover, closed by default, holds Bortle 1-9 (labelled as a simulation), atmosphere, landscape, Milky Way, bloom, lines, twinkle and magnitude limit. Only layers that exist are listed.
13. `R` toggles night vision: in a full-page screenshot with palette, inspector and popover each open, no pixel has green or blue above 16/255. It covers canvas, focus rings, inputs, dropdowns and scrollbars.
14. `H` hides all UI and labels (screenshot shows sky and horizon only); `H` or `Esc` restores. On touch, a tap restores.

**Keyboard and focus**
15. Every action is reachable by keyboard: arrows pan, `+`/`-` zoom, `Space` play/pause, `N` now, `L` layers, `?` shortcut list.
16. Single-key shortcuts do nothing while a text or number field has focus or a modifier is held. `Space` on a focused button activates only that button.
17. The palette and dialogs trap focus; `Esc` closes the top one and returns focus to its opener. Focus is always visibly outlined. Controls have accessible names; the palette follows the combobox pattern.

**Mobile**
18. At 390x844 nothing overflows horizontally, touch targets are at least 40x40 px, the inspector is a bottom sheet of at most 50% height with the selected star visible above it, and only one overlay is open at a time. The on-screen keyboard does not hide the palette results.

**Location and network**
19. Geocoding runs only on Enter or the search button, never per keystroke (Nominatim's usage policy forbids client-side autocomplete). At most 1 request per second, repeats are cached, and a new request aborts the old one. A stale response never replaces a newer one (test with delayed stubs).
20. Offline, timeout, HTTP 429 and no-match each show a distinct plain message. OpenStreetMap attribution appears with results. Typed "lat, lon" is parsed locally with no request.
21. GPS and IP fallback still work; the source is shown (IP marked approximate). Neither overrides a location the user chose.
22. Presets for Mauna Kea, Paranal (Atacama), Roque de los Muchachos (La Palma) and Joshua Tree apply offline, with coordinates checked against a cited source.
23. All earlier smoke tests pass with zero console errors.

## Visual / anti-slop requirements
- One compact time bar at the bottom, plus small location and layers buttons; everything else is summoned.
- Sentence case. No badges, fake status lights, coordinates tickers or decorative icons.
- Motion under 200 ms, none under reduced motion.
- Screenshots to inspect at both sizes: idle, palette, inspector, layers, location error, night vision, zen.

## Helium offload candidates
- Fuzzy matcher and its tests.
- Rise/transit/set functions and tests; time-mode formatting and tests.
- Geocoder client (queue, abort, cache) with a stubbed `fetch`.

## Dependencies / risks
- Needs M1, M2 and M3a. Toggles for M3b layers appear only if M3b shipped.
- Tests must stub Nominatim and ipapi; never call them from the suite.
- Rewriting `index.html` and CSS breaks DOM ids used by earlier tests; keep ids or update tests in the same commit.
- A red overlay or filter can cost performance, and native pickers ignore page styles.
- Saved settings in `localStorage` must be versioned, tolerate being unavailable, and lose to URL parameters.

## Out of scope
- Planets, Moon, deep-sky, comets and showers in search or inspector (M5-M7).
- Angular measurement, "Tonight" summary, grids (M8). Zone lookup by coordinates. Offline geocoding. Translations.

## Handoff to `architect`
1. Component boundaries without a framework, and a single overlay/focus manager and shortcut registry.
2. Night-vision technique that satisfies AC 13 for canvas and native controls.
3. Time-mode conversion beside `astro/time.js`, including civil time for early years.
4. Store additions (time mode, rate, open overlay) and what is persisted.
5. Slew animation through `CameraController`, and how live Alt/Az updates without per-frame DOM writes.
