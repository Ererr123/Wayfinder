# M1: Foundation, offline build, coordinate fix, cleanup

**Goal:** Wayfinder builds and runs offline, shows an un-mirrored sky over a quiet horizon, and has tests that keep it that way.

**Why it matters:** Today the sky is mirrored east-west, the ground costs 4.5M grass instances plus about 8,000 draw calls, dependencies come from unpkg, and nothing is tested.

**User story:** As an observer, I want stars to rise in the east and constellations to look as they do outside, so that I can trust the screen against the sky, even without a network.

## Found while writing this ticket (verify first)
- **East is drawn on the left.** `computeSkyMatrix` yields correct (East, Up, North) components, but mapping them to Three.js (+X, +Y, +Z) is a reflection. Facing +Z, screen right is -X (west).
- **`precessMatrix` appears to apply the transpose (inverse) of IAU 1976 precession.** By hand, J2000 (1,0,0) comes out with negative RA at T>0; it should increase. The error is about 0.7 deg in 2026. Treat it as a bug to prove with a reference test (AC 7), not behaviour to preserve.
- `sidereal.js` reads `window.Astronomy`. After bundling it must import the module, or it silently drops to the fallback formula.
- `catalog.js` fetches the CSV relative to `src/`, so deleting `src/data/hyg_v42.csv` breaks loading unless AC 10 lands with it.

## Acceptance criteria
**Build and offline**
1. `npm ci && npm run build` exits 0. `three` and `astronomy-engine` are exact-pinned in `package.json` with a committed lockfile. `npm run dev` and `npm run preview` serve the app.
2. `grep -r "unpkg" src dist` finds nothing.
3. With all non-localhost requests aborted in Playwright, the app renders stars with zero `pageerror` and zero uncaught rejections. The only external hosts ever requested are Nominatim (on typed search) and ipapi (location fallback). Their failures are handled silently or in the panel.
4. `calcLST` uses the bundled astronomy-engine. A unit test matches `SiderealTime + lon/15` within 1 s for three dates.

**Orientation (unit tests run with `npm test`, using the same functions the app uses)**
5. At latitude +40: a dec 0 object at hour angle -6h has az 90 +/- 0.1 deg; at 0h, az 180 and alt 50; at +6h, az 270. At latitude -35, a dec 0 object culminates at az 0.
6. Polaris (RA 2.52975 h, Dec 89.264) at latitude +40 stays within 1 deg of alt 40 at LST 0, 6, 12 and 18 h.
7. Precession from J2000 to JD 2461041.5 agrees with astronomy-engine `Rotation_EQJ_EQD` within 0.02 deg for Sirius, Vega, Polaris and a dec 0 / RA 0 point.
8. In the browser: facing North, the "E" label has screen x > width/2 and "W" < width/2. Facing South with Orion near culmination, Betelgeuse projects left of and above Rigel.
9. Dragging right moves the sky right (compass azimuth decreases), as it does now. Search fly-to centres the target within 1 deg. Clicking a star selects the star under the pointer.

**Data and dead code**
10. `src/data/hyg_v42.csv` is deleted and `data/hyg_v42.csv` is byte-unchanged. A script in `scripts/data/` writes a committed interim `public/data/named-stars.json` (named HYG rows except Sol: `name, ra, dec, mag, dist_pc, spect`; `dist_pc` is null when >= 100000).
11. No request for a `.csv` occurs and no file in `dist/` exceeds 2 MB.
12. Distance shows as ly = `dist_pc * 3.261563777` (Sirius 8.6 ly; null shows "unknown"), so M1 does not ship the mislabelled parsec value.
13. `ground-map.js`, `grass.js`, `trees.js`, `#map-view`, `#const-label` and their CSS and references are gone.

**Time (preserve)**
14. All user-visible time stays LMT (UTC + lon/15). A test sets lon -122.4194 and a fixed instant, and reads identical date and time fields under browser timezones `UTC` and `Asia/Tokyo`. Arrow-key date rollover and minute carry behave as before.

**Horizon**
15. `renderer.info.render.calls` <= 12 for the whole frame; the horizon uses <= 3. No per-frame CPU work for the ground.
16. The horizon covers the full 360 deg with no gaps, hides stars and the Sun below it, and is identical on every reload (seeded).

**Smoke harness**
17. `tests/e2e/` has one documented command that serves the built app over HTTP and runs headless Chromium at 1440x900 and 390x844. It fails on any console error or `pageerror`, or on a blank canvas (luminance variance below a set threshold at a fixed night-time state).
18. It saves screenshots to `tests/screenshots/` (git-ignored): night facing N, E, S, W; twilight; day. A read-only test hook or URL parameters fix location, UTC instant, az, alt and FOV, and expose draw calls and named-star screen positions.
19. README lists install, dev, build and test commands.

## Visual / anti-slop requirements
- Horizon: a near-black, low, irregular treeline or ridge silhouette, at most 6 deg above the true horizon (flat mathematical horizon at alt 0 for occlusion of the ground below). No texture noise, animation, or bright rim.
- Remove the blue glow `box-shadow` on `#horizon-line` (or remove the element; the silhouette is the horizon).
- Cardinal letters stay small and muted and sit on the horizon. Add no new panels, counters or badges. Panels are restyled in M4.

## What the browser loads
- **End of M1:** HTML, CSS, bundled JS and `data/named-stars.json` (under 100 KB). Never the CSV.
- **After M2:** the interim JSON and its script are removed and replaced by M2's `data/stars/` files.

## Parallel-work contract with M2
- M1 owns the build config, `src/**`, `tests/e2e/**` and the interim script. M2 owns `scripts/data/build_stars.py`, its tests and `public/data/stars/**`.
- M2's edits to `src/` (loader and inspector) start only after M1 is committed.
- Static data lives in repo-root `public/data/`, fetched by relative URL.

## Helium offload candidates
- The interim JSON script (`csv.DictReader`).
- Unit tests for AC 5-7 and 14 once function signatures are fixed.
- The Playwright harness skeleton (AC 17-18).

## Dependencies / risks
- Fixing handedness touches matrix, cardinals, azimuth, drag and fly-to together; a partial fix looks plausible but is wrong.
- `computeSkyMatrix` lives inside `main.js` and needs extraction to be testable.
- The installed Playwright version must match the cached Chromium build 1255, or setup needs a download.
- Saved screenshots must be looked at; variance checks alone will pass an ugly frame.

## Out of scope
- Star optics, B-V colour, Milky Way, atmosphere (M3); UI redesign and time toggles (M4).
- Live-clock input clobbering, years below 100, geocoder debouncing (M4).
- Git history rewrite for the Mapillary token (flagged in PROGRESS.md).

## Handoff to `architect`
1. World frame: recommend right-handed +X East, +Y Up, +Z South. Fix the azimuth convention once (compass, N=0, E=90) and say where it converts to camera angles.
2. Vite root, `public/` and `base` settings, and the module split (pure math must import under Node).
3. Confirm the precession transpose and the fix.
4. Test runner (`node --test` or Vitest) and Playwright flavour (qa.md assumes Python; confirm it matches Chromium 1255).
5. Silhouette technique (single ring mesh or shader) and test-hook shape.
