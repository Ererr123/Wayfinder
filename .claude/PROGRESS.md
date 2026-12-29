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

### M2 phase 1: star catalog files (done; app integration next)
- HYG licence version is recorded as "not confirmed"; check upstream before publishing.
- Barnard's Star proper motion is capped at 9999.99 in HYG (true value about 10,330 mas/yr). Flagged, not patched.

### Helium offload
- 7 tasks run, 7 usable, 37 to 92 s each. All patches read in full before use.
