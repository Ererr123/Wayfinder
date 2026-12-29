# M7: Constellations, small bodies, meteor showers, satellites

**Goal:** The whole sky is named and bounded, and transient objects appear where and when they really do.

**Why it matters:** Five partial figures is the most visible gap for users.

**User story:** As an observer, I want to recognise any constellation and know what else is passing through, so that I can learn the sky.

## Shippable slices, in order
7a figures and names; 7b IAU boundaries; 7c comets and asteroids; 7d meteor showers; 7e satellites (optional). Each is a separate commit; a later one may be dropped.

## Sources (licences from my knowledge; confirm and vendor the text)
- Figures: many sets are GPL (Stellarium among them); do not copy those. Candidate: d3-celestial (BSD-3-Clause), after checking where its line data came from. Fallback: draw our own conventional figures between HIP stars, as original work.
- Boundaries: Delporte 1930 as tabulated by Roman 1987 (VizieR VI/42) or the IAU's published files (CC BY). Record terms.
- Comet and asteroid elements: JPL Small-Body Database. Showers: IMO Meteor Shower Calendar. Satellites: CelesTrak.
- Nothing is typed from memory. A slice with no acceptable source is marked blocked and not shipped.

## Acceptance criteria
**7a, figures**
1. All 88 have a figure keyed by HIP, a Latin name and abbreviation; a test resolves every HIP and checks stars lie in or near their constellation (exceptions listed). Serpens has both parts.
2. Figures follow precession and proper motion. One label per constellation (two for Serpens), placed on the figure, fading by FOV; labels never overlap each other (test on projected boxes).
3. Lines and names have separate toggles; names are off by default on mobile. Searching a name slews and highlights that figure.

**7b, boundaries**
4. Boundaries are converted from B1875 to J2000 and drawn along curved arcs. Point-in-constellation for 1,000 seeded positions agrees with `Astronomy.Constellation` (excluding 0.05 deg edges). Off by default.

**7c, comets and asteroids**
5. One pure solver handles e < 1, near 1 and > 1, converging for e from 0 to 1.5 and perihelion passage +/- 100 years; results are continuous across e = 1. Independent checks: Barker's equation for e = 1 and Horizons fixtures near each element epoch (within 2 arcmin). Light-time and topocentric parallax applied.
6. Each element set stores epoch, source and retrieval date. Includes Ceres, 1P, 2P, 12P, 67P, C/1995 O1, C/2020 F3, C/2023 A3. The inspector shows the epoch and warns when the date is far from it.
7. Magnitude uses the source's parameters and is labelled a prediction. A faint comet is not drawn bright: M3 rules apply to coma surface brightness, so most are visible only near their apparitions.
8. Ion tail points away from the Sun within 2 deg on screen; dust tail curves behind the motion. Tail length is labelled illustrative and vanishes when the comet is faint.
9. Optional live fetch is a button only, with timeout, abort and clear failure; startup never calls the network, and fetched values are validated and cached.

**7d, meteor showers**
10. Quadrantids, Lyrids, Eta Aquariids, Perseids, Draconids, Orionids, Leonids, Geminids, Ursids: radiant with daily drift, activity window, peak by solar longitude, speed and ZHR, with calendar year cited. Variable ZHRs are marked so.
11. Palette and inspector show active or not, next peak, radiant Alt/Az and Moon interference.
12. Streaks are sparse, point away from the radiant, and their mean rate over a seeded test run matches ZHR scaled by radiant altitude and limiting magnitude within 20%. None when below horizon, inactive, `|rate| > 1`, reduced motion or `test=1`. Labelled simulated; can be turned off.

**7e, satellites**
13. Off by default. SGP4 (`satellite.js`) over a dated offline snapshot; a check against published vectors passes. Positions are hidden, with a message, when the date is more than 14 days from the element epoch. Sunlit and shadowed are distinguished. Refresh is manual and respects CelesTrak's limits.

**All slices**
14. Each uses M5's object source for search and inspector rows, works offline, adds at most 2 draw calls per slice, and keeps earlier tests passing.

## Visual / anti-slop requirements
- Lines and boundaries are hairline, muted, fainter than the stars; labels small, sentence case, no capitals.
- No glow on comets beyond the optics pipeline; no constant meteor show.
- Screenshots: a dense northern and southern sky with names, boundaries near a pole, a comet at its apparition, a Geminid night, mobile.

## Helium offload candidates
- Pure maths: orbit solver and tests; solar longitude and shower activity; boundary precession and point-in-polygon; label collision.
- Pure data: converters from vendored source files (never ask a model for values or figures).

## Dependencies / risks
- 7a needs only M2 and M4; 7c needs M5's interface. 7a may run before M6.
- Some figure stars may be missing from the startup tier or lack HIP numbers.
- Two-body orbits drift away from epoch, especially across Halley's apparitions.

## Out of scope
- Other sky cultures, constellation artwork, numerical integration of perturbations, fireball outbursts, pass predictions and alerts.

## Handoff to `architect`
1. Figure and boundary file formats and licence files.
2. Solver formulation (universal variables recommended) and element schema.
3. Label placement shared with later decluttering (M9).
4. Whether 7e is worth its dependency this cycle.
