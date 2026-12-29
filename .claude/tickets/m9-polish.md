# M9: Polish and final verification

**Goal:** Ship a build that has been looked at, measured cold and independently reviewed, with its open items stated plainly.

**Why it matters:** Passing tests has not caught everything: a 2.7 s shader stall hid behind cached runs.

**User story:** As the owner reading this in the morning, I want to know what works, what was measured and what is left.

No new features. Fix in order: wrong data, broken function, performance, accessibility, appearance.

## Acceptance criteria
**Visual audit**
1. Screenshots at 1440x900 and 390x844 of: day, sunset, three twilights, dark night, Bortle 9, moonlit, Sagittarius core, winter sky with names, deep zoom on Moon, planet and galaxy, eclipse, comet, meteor night, every overlay, night vision, zen, fatal error. Each is viewed and marked pass or defect in a list.
2. In all of them: no overlapping or clipped text, no unlabelled line, no seam or banding, nothing drawn through the ground, and interface covering at most 5% (desktop) and 12% (phone) when idle.

**Performance** (targets; record the machine, browser and renderer)
3. Cold start uses a new browser profile with the GPU shader cache disabled, 5 runs, median reported: first sky frame under 1.5 s and no main-thread task over 500 ms. Where compilation cannot meet this, compile asynchronously and show a plain loading line.
4. Warm: 95th-percentile frame under 20 ms on the RX 5700 XT while dragging with all layers on; draw calls within budget; first zoom into the deep tier stalls under 200 ms.
5. No JS heap growth above 10 MB over 5 minutes at 1000x. No work beyond the render loop when the tab is hidden.
6. Transfer and `dist/` sizes are listed per file. No integrated GPU or SwiftShader number is presented as a real frame rate.

**Accessibility and phone**
7. Every action works by keyboard with visible focus and a logical order; names and roles checked in the accessibility tree; text contrast at least 4.5:1; reduced motion stops slew, twinkle, streaks and easing.
8. At 390x844 and 844x390: pinch and drag work, targets at least 40 px, no horizontal overflow, safe-area insets respected.

**Offline**
9. From a fresh clone, `npm ci`, build and preview run. With all non-local requests blocked, every feature except geocoding, IP location and optional fetches works with zero console errors. "Offline" means served locally; do not imply an installable app.

**Texts and honesty**
10. All visible strings reviewed: sentence case, one term per concept, plain errors, no promise the app cannot keep. Every estimate (magnitudes, visibility, Bortle, meteors, tails) is marked as one.
11. Spot-check displayed values for 20 objects across types against cited references.

**Docs and licences**
12. README: what it is, a screenshot, install and run, controls, data sources, known limits, tests. Every command in it is run.
13. Every third-party dataset and library has name, author, licence text and URL, listed in help and README, matching the files (HYG CC BY-SA 4.0; Stellarium constellation data CC BY-SA, version unstated; OpenNGC; others as added). Share-alike terms on derived files are stated.
14. The project itself has no licence file I know of: record that as an owner decision; do not add one.

**Final review**
15. An independent review (agy cross-model plus the `reviewer` agent, neither the author) covers the full diff against `main`, data honesty, `innerHTML` and external input, and leftover debug code. Findings are fixed with a failing-first test or listed.
16. `npm run test:all` passes from clean; `data/hyg_v42.csv` is byte-unchanged; no screenshots, logs or secrets are committed; BACKLOG and PROGRESS are accurate. Nothing is pushed.

## Known open items (from PROGRESS.md; re-read it at the start)
- **Owner:** rotate the Mapillary token; it remains in public git history.
- **Owner:** `.claude/agents/astro-data.md` holds the architect definition; agent files stay unchanged.
- Barnard's Star proper motion is capped in HYG (9999.99, true about 10,330 mas/yr): keep in known limits.
- On hardware without half-float targets a low Sun looks greenish: fix if cheap, else document.
- No integrated GPU measured: keep stated.
- Sun sprite size at extreme zoom was assigned to M5: confirm fixed.
- Listed under M2 as open until M4: pinch zoom, "S" label over the hint text; faint night treeline (M3): confirm each.
- Titan deferred; satellites dropped unless time remains.
- The 2.7 s cold shader stall (AC 3); add it to PROGRESS.md if not there.

## Helium offload candidates
- Read-only string, contrast-token and licence audits; a heap and timing script; final diff review.

## Dependencies / risks
- Timebox: run AC 1, 3, 9, 13 and 16 first, so stopping early still leaves a truthful build.
- Visual tuning can break luminance tests: change tolerances only with a stated reason.

## Out of scope
- New features, refactors without a defect, pushing or publishing.

## Handoff to `architect`
1. Cold-start measurement method and the shader warm-up fix.
2. Scene list and audit record format.
