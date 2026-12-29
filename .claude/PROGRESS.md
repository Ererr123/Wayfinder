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
- `.claude/agents/astro-data.md` contains the `architect` definition (`name: architect`), so there is no `astro-data` agent. This run uses a general-purpose agent for that role. Agent files were left unchanged.
- **The project has no licence file.** Choosing one is your decision. The packed data keeps its own terms whatever you choose: HYG and OpenNGC are CC BY-SA 4.0, Stellarium's figures are CC BY-SA, and the IMO shower data needs its credit and link.
- Known until M3b lands: on a first visit the Milky Way shader could freeze the page for up to 2.7 s (RX 5700 XT, fresh browser profile). Being fixed; a cached second load hides it.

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

### Helium offload

- Cross-model review of the M3a shaders: approved. One minor point (Sun sprite size at extreme zoom) is assigned to M5.
- Cross-model review of the coordinate and time maths (after M1, run late): the whole coordinate chain confirmed. Three edge cases found, reproduced and fixed with tests, all in modules not wired into the app yet: repeated autumn hour at UTC+12 and beyond, civil dates stepping past year 3000, and objects at a celestial pole.
- 7 tasks run, 7 usable, 37 to 92 s each. All patches read in full before use.
