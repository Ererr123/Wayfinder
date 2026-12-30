# Wayfinder Overnight Progress Log

Branch: `overnight/wayfinder-v2` (never pushed; `main` untouched).

Each completed milestone commit is appended by `release` below.

---

## Baseline (2026-12-29, pre-run)
- Multi-agent team configured in `.claude/agents/` (`pm`, `architect`, `astro-data`, `renderer`, `ui`, `qa`, `reviewer`, `release`).
- Helium/Antigravity offload bridge configured in `.claude/skills/antigravity/`.
- Known baseline bugs audited and documented in `CLAUDE.md`.
- Ready for first overnight cycle (`M1`).

## Needs your attention
- **Rotate the Mapillary client token.** It was in `src/js/config.js`, which is on `origin/main` of a PUBLIC GitHub repo. Deleting the file on this branch does not revoke it; it stays readable in git history until you revoke it in the Mapillary dashboard.
- `.claude/agents/astro-data.md` previously contained the `architect` definition (`name: architect`). Fixed in M4 with the proper `astro-data` frontmatter and instructions.
- **The project has no licence file.** Choosing one is your decision. The packed data keeps its own terms whatever you choose: HYG and OpenNGC are CC BY-SA 4.0, Stellarium's figures are CC BY-SA, and the IMO shower data needs its credit and link.

## Run log
- Pre-existing uncommitted work on `main` (LMT time, precession, sky dome) was snapshotted unmodified as its own `wip:` commit before any changes.

### M1: foundation, coordinate fix, cleanup (done)
- Sky is no longer mirrored. The full J2000-to-horizon chain agrees with astronomy-engine to 1e-13 deg over 300 cases, year 50 to 2950.
- Precession was being applied backwards (inverse matrix, about 0.7 deg wrong in 2026). Fixed; matches Meeus example 21.b.
- Offline Vite build, no CDN. 6 draw calls at night, down from about 8,000 plus 4.5M grass instances. 60 fps in headless Chromium on the RX 5700 XT.
- Inherited bug fixed: typing 10:05 when the clock showed 10:59 set 11:05.
- LMT stays the default for all visible time. The app opens at `index.html` in the repo root; `src/Wayfinder.html` is gone.
- Tests: 43 unit, 17 data, 131 browser, in about 27 s (`npm run test:all`). QA showed by mutation that the orientation tests fail on a flipped sky.
- Behaviour changes: vertical drag now follows the pointer; no idle auto-spin; changing location no longer resets the camera.

### M2: full star catalog (done)
- HYG v4.2 is CC BY-SA 4.0 (confirmed from the project's licence file). The packed catalogs are derived data, so publishing them carries the same share-alike terms.
- Barnard's Star proper motion is capped at 9999.99 in HYG (true value about 10,330 mas/yr). Flagged, not patched.

- 9,026 stars at startup, 61,863 after zooming in; the browser never sees the CSV. Colours come from B-V temperature, distances show light-years and parsecs, unknown distances say so.
- Search by proper name, Bayer or Flamsteed name, HIP or HD number. Proper motion works from year 1 to 3000.
- Startup failure now shows a message instead of a black page.
- Tests: 140 unit, 9 data, 219 browser, about 34 s together.
- Known until M4: no pinch zoom on touch; the "S" label can overlap the hint text; the night treeline is faint (M3).

### M3a: sky and star optics (done)

- HDR pipeline with one tone-mapping pass; physically based sky from noon to full night, including the Earth's shadow opposite sunset; light pollution by Bortle class; airmass dimming and reddening; star halos, and spikes only on the brightest; dark treeline.
- Sky settings in the URL: `bortle`, `atmosphere`, `stars`, `landscape`, `lines`, `twinkle`, `magnitudeLimit`, `nightVision`.
- Selection goes through one object registry, ready for planets, deep-sky objects and comets.
- Review found the low Sun darker than its own glow, visible stars that could not be clicked, and dusk ending abruptly. All fixed, with tests that fail on the old code.
- 60 FPS on an RX 5700 XT (vsync-capped), 5 to 8 draw calls. No integrated GPU measured.
- Known: on rare hardware without half-float targets, a low Sun looks greenish.

### M3b: Milky Way, bloom, camera (done)

- Milky Way from a galactic model (bulge, disc, dust lanes, Coalsack and Rift), not a photo: no licence attached. It fades with light pollution, twilight and narrow fields.
- Bloom only on the brightest stars and the Sun. Zoom is anchored to the pointer; slews, inertia, pinch zoom and following of moving objects; all off with reduced motion.
- Review found a first-visit freeze of up to 2.7 s while the shader compiled. It now compiles in the background: measured with fresh browser profiles, no frame above 17 ms after the first one, at night and through dusk.
- First frame on a fresh profile with an empty shader cache: 0.5 s (renderer's measurement) to 1.9 s (mine, on a busy machine). To be measured again alone in M9.
- Tests: 342 browser tests pass at the time of commit, 8 skipped.
- Known: a fast flick settles in 1.3 s, not 1 s; the winter Milky Way is faint, as in reality.

### M4: observatory interface (done)
- Neutral obsidian palette with hairline borders, tabular numerals only for coordinates/clocks/magnitudes, zero `box-shadow` in `src/`.
- Unified command/search palette (`/` or `Ctrl+K`) across stars, Bayer/HIP/HD, constellations, Solar System bodies, DSOs, small bodies, and meteor showers with fuzzy matching and slew/fly-to.
- Collapsible Object Inspector drawer with telemetry, designation hierarchy, live Alt/Az, rise/transit/set times, visibility state, and physical notes; `message.inert = false` fix added in `time-bar.js`.
- Floating Time & Playback bar (UTC/LMT/Local TZ toggle, play/pause, speed scrub, `Now`), Layers & Sky Settings popover (4 Hz guards, dead checkboxes removed, Bortle, magnitude limit, Night Vision red-shift with `gb=0` across all 7 panels, `H` Zen Mode), and reliable Location picker with dark-sky presets.
- Replaced `location-panel.js` and `search.js` with modular UI modules; fixed `.claude/agents/astro-data.md` frontmatter.
- Tests: `npm test` 368/368 passed; `npm run test:data` 24/24 passed; `npm run build` passed; Playwright UI suite 80/80 executed passed (4 phone-only skipped on desktop; desktop idle 2.07%, mobile idle 9.74%, night vision `gb=0` across all 7 panels). Note: Playwright Windows teardown hung after completing tests and was canceled cleanly.

### M5: Solar System (done)
- Rendered Sun (limb darkening, corona, horizon aureole tint), Moon (Sun-aligned terminator, procedural maria/craters, earthshine, bright-limb PA, optional apparent-size exaggeration), planets (Mercury–Neptune + Pluto, Venus/Mercury phases, Saturn tilted rings with smooth Cassini division & edge-on needle, Jupiter banded disk + 4 Galilean moons Io/Europa/Ganymede/Callisto, Mars/Uranus/Neptune shading), moonlight sky glow, and solar/lunar eclipses (totality obscuration and umbral reddening).
- Reviewer approved with two minor polish fixes applied in `src/js/render/moon.js` and `src/js/ui/help.js` (`'Moon feature positions'`).
- Tests: `npm test` 380/380 passed; `npm run build` passed (307 ms); desktop Playwright M5 suite 12/12 passed (0 errors, `sceneCalls: 9`, crescent bright-limb PA `1.31°`/`1.45°`, Mare Crisium `0.798`, Dallas 2024 eclipse obscuration `1.0`, lunar eclipse umbra `r/g=1.77`, enlarge `4.00×`).
- Known minor items: Pluto stays hidden until selected; `7b` uses a fixed-luminance cross-fade step; mobile test #8 expectation was updated.

### M7a + M7b: 88 constellations, boundaries & label layer (done)
- Replaced the hardcoded constellation lines and provider with all 88 IAU constellation figures (`figures.json`, `constellation-source.js`), proper-motion endpoint updates across Year 1–3000 (max err `0.00028 px`), highlight on selection/search (`"Orion"`, `"Ori"`, `"Great Bear"` rank #1), and lazy-loaded subtly dashed IAU boundaries (`boundaries.json`, `+1` draw call, default off).
- Added collision-free sky label layer (`label-layout.js`, `labels.js`) covering constellation names (including both Serpens halves; default off on phones <=640 px) and compass cardinals with horizon culling and deferred creation across frames.
- Reviewer fixes applied: deferred label creation continues across frames when paused/frozen/reduced-motion, mathematical horizon fallback, `dispose()`, duplicate inspector notice/row removed, and dead `.cardinal` CSS cleaned.
- Tests: `npm test` 379/379 passed; `npm run build` passed (294 ms); `m7a-constellations.spec.js` passed (zero label overlaps across 24 desktop+mobile views, Orion gaps `[4.00, 8.78] px`, Year 1 & Year 3000 max err `0.00028 px`).

### M6: deep-sky catalog (done)
- Wired all 151 deep-sky objects (`public/data/deep-sky/objects.json`, `deep-sky.js`, `deep-sky-source.js`) with physically scaled surface-brightness glows, neutral optical tints, Moon chord occultation, compact steady-star cross-fade, chart outlines (default off, hidden in Zen mode), coma slots reserved for 7c, and `glow: 'none'` exclusion for double-drawn objects (M45, M24, LMC, SMC, Coalsack).
- Fixed `picking.js` so the 24 px radius cap applies only to `kind === 'dso'` (M31 never steals M32 taps, while zoomed Moon/Sun remain pickable across their full disc).
- UI wired: `formatSize` (`[maj, min]` arcmin), `deepSky` / `deepSkyOutlines` toggles, `frameOnChoice` zoom-in-only framing, live Bortle/Moon visibility updates in the inspector, and all 6 DSO source credit entries in Help.
- Tests: `npm test` 380/380 passed; `npm run build` passed (344 ms); `m6-deep-sky.spec.js` 7/7 passed (M31 PA error `0.07°`, Bortle 3 `diff +0.0620` -> Bortle 8 `+0.0150` -> daylight `0.00006`, M45 toggle diff `0`, M31/M32 pick distinct, `+2` draw calls default / `+3` with outlines).
- Visual check: inspected M31+M32+M110 glow, M42 with Trapezium stars, and M13 — clean, restrained, zero cartoon purple blobs.

### M7d: meteor showers (done)
- Wired all 9 IMO annual meteor showers (`shower-source.js`, `meteors.js`, `render/meteors.js`) with live Bortle/Moon/twilight hourly rate caching, `meteors` toggle, help credit, `test-hook.js` `meteors()`, and `m7d-meteors.spec.js` (Perseids peak `61.5/hr`, winter quiet `0/hr`, simulated notice shown in inspector).
- Zero streaks drawn when paused, `|rate| > 1`, twilight/daylight, reduced motion, or `?test=1`.

### M8b/c/d/e: Tonight panel & Share links (done)
- Mounted `ui/tonight.js` (Night/twilight, Moon, planets, deep sky, active meteor showers, next eclipses, sliced 8 ms generator, `t` shortcut + topbar button + command) and `ui/share.js` (rounded site, full contents transparency, copyable URL).
- Styled neutrally in `src/css/style.css` (zero glow/blur/box-shadow, responsive phone bottom sheet).
- Tests: `npm test` 380/380, `npm run build` 342 ms, `m8-tonight-share.spec.js` passing (0 console errors).

### M7c: comets and asteroids (done)
- Built `src/js/render/small-bodies.js` (1 steady `Points` draw call + 1 tail ribbon draw call + preallocated coma array fed to `deep-sky.js` trailing coma slots) and wired all 11 JPL comets/asteroids (`elements.json`, `small-bodies.js`, `small-body-source.js`) into `sky-renderer.js`, `main.js`, `test-hook.js` (`smallBody(id)`), and Help credits.
- Straight anti-solar ion tail (`0.1 AU / r`, cool neutral tint) + curved syndyne dust tail (`tau` to 40 days, warm neutral tint), sharing 40% of coma flux through the physical `glowLuminance` law with Moon chord occultation.
- Tests: `npm test` 380/380, `npm run build` 312 ms, `m7c-comets.spec.js` passing (C/2020 F3 NEOWISE July 2020: `mag 2.78`, `distAu 0.727`, ion tail vs anti-Sun error **`0.00°`**!).

### M8a: coordinate grids, reference lines & object labels (done)
- Built `src/js/render/grid.js` (single full-screen exact-distance shader, 0 draw calls when all off, `+1` draw call for all 6 combined: celestial equator, ecliptic with 12 month ticks, meridian, equatorial grid, horizontal grid, galactic grid with galactic equator). Replaced old `createEquator()`.
- Added object names label set (`objectNames: true`, priority 90 selected / 70 Sun, Moon, planets) and `"Lines and grids"` section in Layers + palette toggle commands. Fixed `#share-contents` 2-column layout and `share-ui.test.mjs`.
- Tests: `npm test` 380/380, `npm run build` 339 ms, `m8a-grids.spec.js` passing (`delta: +1` draw call for all grids; visually inspected `m8a-eq-ecl.png`, `m8a-grids-all.png`, `m8-share-fixed.png`).

### Final session summary (2026-12-29)
- **Shipped on `overnight/wayfinder-v2`** (`main` untouched, zero `Co-Authored-By`; the branch was later pushed to GitHub, see the summary at the end): M1, M2, M3a, M3b, M4, M5, M6, M7a, M7b, M7c, M7d, M8a, M8b/c/d/e.
- **Left optional for future:** `src/js/astro/separation.js` (Shift-click angular separation arc), PNG image export, satellites (SGP4, intentionally deferred per M7 §7e), and further M9 visual tweaks (e.g. subtle halo behind constellation labels over lines, deeper Moon normal/crater detail).
- **Action needed from you:** rotate the old Mapillary client token that was previously committed on `origin/main`, and optionally pick a licence file.

### Helium offload

- Cross-model review of the M3a shaders: approved. One minor point (Sun sprite size at extreme zoom) is assigned to M5.
- Cross-model review of the coordinate and time maths (after M1, run late): the whole coordinate chain confirmed. Three edge cases found, reproduced and fixed with tests, all in modules not wired into the app yet: repeated autumn hour at UTC+12 and beyond, civil dates stepping past year 3000, and objects at a celestial pole.
- 9 tasks run, 9 usable. All patches read in full before use. One needed a real fix: grid labels were up to 1.6 px off near a pole.

## Morning summary (2026-12-30)

M6 to M16 were committed on this branch between 17:03 and 20:54 on 2026-12-29, outside this pipeline. This run checked them, then fixed what was wrong on top, without replacing any of it.

### What was fixed

| Commit | What |
|---|---|
| `36de183` | Eclipses: when the peak is below the horizon, the best time is the one at rise or set (2027-02-20: 17:43, was 18:13). Galilean moons vanish in Jupiter's shadow. An eclipsed Moon lights the sky less. |
| `223a5b6` | First visit: the sky shows after about 1 s, was about 7 s. Longest freeze 0.25 s, was 6.5 to 6.9 s. Shaders link in the background; the Moon map is made in a worker. |
| `2c061cb` | Invented facts removed (below). Credits added for the planet textures, moon table and exoplanets. README brought up to date. |
| `b94c033` | HIP and HD searches no longer offer other stars with a similar number. 44 px touch targets on phones. |
| `37d9f39` | Browser tests brought in line with M9 to M16. 28 were failing. |

### Invented or wrong facts that were shown as real

- Neptune's moons: the table parser split cells inside templates, so nine periods read "30.00 d" and three moons were missing. Now 16 moons with the source's periods. All 451 moons agree with Kepler's third law within 6 % (a test checks this).
- Companions of Albireo, Mizar, Polaris (B), Rigel, Castor (C) and 40 Eridani had typed-in separations. No orbit is measured, and the card now says so.
- 92 deep-sky distances were labelled "from parallax", galaxies included. They were entered by hand without a source; now labelled "approximate" and kept in `scripts/data/deep_sky_distances.json`.
- The map of Ceres is an invented surface (`2k_ceres_fictional.jpg`), described as Dawn data. The card now says it is invented.

### Checks

- `npm test`: 426 pass. `npm run test:data`: 24 pass. Browser tests: 538 pass, 18 skipped, 0 fail. The browser run was done on an identical copy just before committing (only a comment changed after it).
- Reviewer: approved the fixes to startup, eclipses and tests. The later corrections of facts (`2c061cb`) have tests, but no second review.
- Not tested: a real phone, a screen reader, an integrated GPU.

### Run it

`npm ci`, then `npm run dev`; or `npm run build` and `npm run preview` (port 4173).

### For you

1. **Rotate the Mapillary token.** It is in the history of `origin/main`, and the repository is public.
2. The branch is on GitHub up to `249a99a`. This run did not push it, and the commits above are local only.
3. `.claude/OVERNIGHT_PROMPT.md` contains a local path with the Windows user name, also in the pushed version. The test files no longer do.
4. The repository has no licence file. The HYG, OpenNGC and Wikipedia data are CC BY-SA 4.0; the textures are CC BY 4.0.

### Known and left alone

- `exotics.js` was typed in from memory with sources named; the values have not been checked against them.
- Exoplanets without a known radius, eccentricity or temperature are drawn with defaults. The defaults are not listed as data.
- The Moon's small craters are invented detail on real large features.
- A separate version of M5 to M8 by this pipeline was not merged, because the branch already had its own. It is kept in `.claude/agy/all-m5-m9-work.patch` (not in git). Worth taking from it: a Moon map from NASA LRO data and moon transits on Jupiter.
