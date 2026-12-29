# M5: Sun, Moon, planets and major moons

**Goal:** Solar System bodies appear where an observer would see them, with true phase, brightness, size and orientation.

**Why it matters:** The Moon and planets are what people look for first. Today there is only a Sun disc.

**User story:** As an observer, I want to find the Moon and planets and see what a telescope would show, so that the screen predicts my night.

## Facts that shape the scope
- `astronomy-engine` covers Sun, Moon, Mercury to Neptune, Pluto and the four Galilean moons. It also has `Illumination` (magnitude, phase, `ring_tilt`), `RotationAxis`, `Libration` and `Constellation`.
- It has **no Ceres and no Titan**. Ceres moves to M7's orbit solver. Titan is deferred unless a cited orbit source is obtained; never a hand-made circle.

## Acceptance criteria
**Positions (unit tests)**
1. All bodies are topocentric, of date, from the library. Lunar parallax is present: observers at lat +60 and -60 see the Moon differ by more than 0.5 deg against the stars.
2. Fixtures from JPL Horizons (committed, with query recorded) for each body at three dates agree within 1 arcmin, and distance within 0.1%.
3. Known events, with times taken from a cited catalog, not memory: total solar eclipse 2024-04-08 at Dallas (centres within 3 arcmin); Mercury transit 2019-11-11 (Mercury inside the solar disc); great conjunction 2020-12-21 (separation 6 +/- 1 arcmin); Jupiter opposition 2026-01-10 (elongation above 177 deg); total lunar eclipse 2025-03-14.
4. At any playback rate and FOV 1, a body is never more than 10 arcsec from a fresh computation.

**Moon**
5. The bright limb faces the Sun: pixel samples show the lit side within 5 deg of the computed position angle, for a waxing crescent at lat +40 and at lat -35.
6. Lit fraction of the drawn disc matches `Illumination` within 0.05 at crescent, quarter and gibbous.
7. Earthshine is visible on a thin crescent's dark side and negligible near full. Maria sit at cited selenographic positions, turned by libration and axis.
8. Phase name and age in days match the library's quarter times.
9. Moonlight: at a fixed night time, zenith luminance rises from new to quarter to full, faint stars are lost correspondingly, and a Moon below the horizon has no effect. Full-moon sky stays darker than civil twilight. Brightness follows a cited model (Krisciunas and Schaefer 1991), with any artistic scaling stated.

**Eclipses and Sun**
10. In a lunar eclipse the Moon darkens and reddens by its position in Earth's shadow. In totality of a solar eclipse the disc is covered, the sky dims to a twilight level and bright stars or planets appear.
11. The Sun has limb darkening and true angular size. Extinction reddens it and the Moon near the horizon.

**Planets**
12. Point sources obey the M3 rules: `Illumination` magnitude, extinction, and `drawnMagLimit` (Bortle, twilight, FOV). Planets do not twinkle like stars. Pluto appears only when selected, with a marker if below the limit.
13. Zooming in passes smoothly from point to disc. Disc size is the true angular diameter within 1 px at FOV 1. Venus and Mercury show phases.
14. Saturn's ring opening equals `ring_tilt` within 0.5 deg and its axis angle follows `RotationAxis`; rings and globe shadow each other. A near edge-on date (March 2025) shows a line.
15. Galilean moons come from `JupiterMoons` with light-time applied, checked against a Horizons fixture within 2 arcsec; a moon behind Jupiter is hidden.
16. Size exaggeration is one Moon-and-planets setting, off by default. When on, the sky view carries a plain "Sizes enlarged" note with the factor.

**Interface (defines the pattern for M6 and M7)**
17. One object-source interface supplies search results, position, picking and inspector rows. M4's palette, inspector and selection take any kind through it, without per-kind branches.
18. Inspector: magnitude, distance in AU (Moon in km), angular diameter, phase and lit fraction, elongation, constellation, J2000 and of-date RA/Dec, Alt/Az, rise, transit, set (moving bodies solved by the library).
19. Works offline; earlier tests pass; per-frame cost adds at most 8 draw calls with no per-frame allocation.

## Visual / anti-slop requirements
- A planet at wide FOV looks like a steady star of the right magnitude and subtle colour. No icons, orbit rings or permanent labels.
- Procedural surfaces only: restrained Jupiter bands, Mars tone, plain ice giants. The Red Spot is omitted unless its longitude has a cited, dated source.
- Screenshots: crescent with earthshine, full moonlit sky, both eclipses, Saturn, Jupiter with moons, a twilight planet grouping.

## Helium offload candidates
- Pure maths with tests: bright-limb angle, eclipse shadow geometry and obscuration, moonlight model, phase naming.
- Horizons fixture fetch script.

## Dependencies / risks
- Needs M3 (second light lookup, extinction, limits) and M4 (palette, inspector).
- Without network there are no Horizons fixtures: use the library only for self-consistency, rely on AC 3 events that can be cited, and record the gap.
- Physical moonlight can flood the display after tone mapping; tune within AC 9.

## Out of scope
- Titan and other moons; Ceres and asteroids (M7); surface feature browsing; orbit paths; ecliptic grid (M8); refraction.

## Handoff to `architect`
1. The object-source and selection shapes (AC 17).
2. Update cadence for Moon and planets (AC 4).
3. Disc rendering and occlusion order without a depth buffer.
4. Moonlight gain, fill and magnitude-limit coupling.
