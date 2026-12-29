# M8: Observing tools

**Goal:** Give the sky readable reference lines and tell observers what tonight offers at their site.

**Why it matters:** The data is in place; this turns it into planning. Today the equator is an unlabelled line that reads as a rendering fault.

**User story:** As an observer, I want to see coordinates, know what is worth looking at tonight and send someone the same view.

## Cut order if time is short (cut from the top)
1. Image export. 2. Separation tool. 3. Galactic grid. 4. Eclipses in Tonight. 5. Share links.
Keep: labelled equator, ecliptic and meridian, the horizontal and equatorial grids, and Tonight (twilight, Moon, planets).

## Acceptance criteria
**Lines and grids**
1. Equatorial (of date), horizontal and galactic grids, plus ecliptic, celestial equator and meridian, each with its own toggle. All off for a new user, including the existing equator line.
2. Every visible line is named or numbered through the label layer of `m7-small-bodies-constellations.md` section 3; no other code places sky text. Labels never overlap and yield to object names.
3. Projected checks within 2 px at FOV 70: the equator meets the horizon due east and west; the meridian passes through north, zenith and south; the Sun sits on the ecliptic; the galactic equator passes l=0, b=0.
4. Grid spacing adapts to FOV 1-100. Ecliptic month ticks show the Sun's place for the displayed year.
5. Grids add at most 3 draw calls, with no per-frame geometry rebuild.

**What's up tonight** (summoned panel; pure functions with tests)
6. The night runs from LMT noon to the next noon at the observer's site; after midnight it still shows the night in progress. Times default to LMT and follow the time mode, always labelled.
7. Sunset, the ends of civil, nautical and astronomical twilight, their morning counterparts and sunrise agree with `SearchAltitude`/`SearchRiseSet` within 1 minute. High latitudes say "Does not get dark" or "Sun does not rise", tested at lat 70 in June and December.
8. Moon: phase, lit fraction, rise and set within the night. Planets: those above 10 degrees during darkness or twilight, with best time, altitude, direction and magnitude.
9. Deep sky: at most 8 objects, ranked by a documented score from altitude in darkness, the M6 visibility rule at the current Bortle class, and moonlight. An empty list says why.
10. Showers active that night with radiant altitude, peak date and Moon interference, from M7d data with its cited year.
11. Eclipses: the next lunar and the next locally visible solar eclipse from the library, with date, type and local times; "not visible from here" where so. A solar entry carries an eye-safety line.
12. Selecting any row selects the object, moves the clock to its best time and slews. `Now` returns. Sections whose module or data is absent are omitted, not stubbed.

**Separation**
13. With an object selected, a measure command or Shift-click picks a second; the great-circle arc and value in deg/arcmin show, updating with time. Betelgeuse to Rigel matches an independent calculation within 1 arcmin. Keyboard and touch can do it; `Esc` clears.

**Share links**
14. "Copy link" restores instant, rate, location, az, alt, FOV, selection and layers. A round trip in a fresh profile gives identical `state()` and, at rate 0, matching pixels.
15. The link contains the location: say so beside the button, round to 2 decimals by default and allow omitting it. Opening a link never overwrites saved preferences. Bad parameters are ignored without errors.

**Image export (only if cheap)**
16. Saves a PNG of sky plus labels at canvas resolution, without interface, with date, site and time mode in the file name, respecting night vision. Skip it if it needs `preserveDrawingBuffer` or a new dependency.

**All**
17. Offline, keyboard accessible, usable at 390x844, earlier tests pass. Tonight computes in under 200 ms without blocking a frame for more than 50 ms.

## Visual / anti-slop requirements
- Lines are hairline, muted and fainter than constellation figures; three lines must be distinguishable by label and subtle dash or tone, not bright colour.
- Tonight is a plain list: no score bars, badges or "conditions" ratings. No weather or seeing is claimed, since none is known.
- Screenshots: each grid, all lines at a pole, Tonight at both sizes, a separation arc.

## Helium offload candidates
- Night boundaries, DSO ranking, angular separation, ecliptic and grid point generation, link encode and parse, all with tests.

## Dependencies / risks
- Needs M4 and the M7a label layer; rows depend on M5, M6 and M7d as committed.
- The 60-label cap can starve constellation names when grids are on.

## Out of scope
- Weather, seeing, satellite passes, notifications, calendar export, object altitude charts.

## Handoff to `architect`
1. Grid rendering and label anchors along lines near the view edge.
2. Scheduling of the Tonight computation and its DSO score.
3. URL schema, versioned, extending the current parameters.
