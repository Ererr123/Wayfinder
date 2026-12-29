# M3: Star optics, atmosphere and Milky Way

**Goal:** The sky looks photographic and behaves physically: stars scale with magnitude, twilight darkens in order, and the Milky Way sits where it really is.

**Why it matters:** This is most of the visual quality. Today the dome is three blended colours, stars are flat sprites and there is no Milky Way.

**User story:** As an observer, I want the screen to resemble the sky from my site at that hour, so that I can recognise what I see and plan what I will see.

Builds on the M1 and M2 designs: EQJ/EQD groups, `render/layers.js`, store, clock and test hook. `three` stays confined to `render/`.

## Two slices
- **M3a, optics and sky** (AC 1-12): linear HDR pipeline with ACES, star shader, atmosphere, twilight, extinction, light pollution, settings. Ships alone.
- **M3b, depth** (AC 13-19): Milky Way, bloom, camera feel. Each of the three can be dropped without undoing M3a.
- The cut falls after tone mapping: bloom needs the HDR target M3a creates, and M3a's luminance tests must pass before bloom changes pixels.

## Shared contract (M3a creates it, M4 builds controls on it)
- `store.settings`: `{ bortle 1-9 (default 3), atmosphere, stars, milkyWay, bloom, landscape, lines, twinkle }` (booleans default on).
- URL parameters of the same names, e.g. `bortle=7&bloom=0`. M3 adds no visible controls.
- Test hook gains `radec(raHours, decDeg)` -> `{x, y, az, alt, onScreen}` (J2000 in) and `sample(x, y, r)` -> `{r, g, b, lum, peak}`, 0..1 of displayed output. `stats()` gains `passes`.

## Acceptance criteria: M3a
**Stars**
1. A pure function gives radius and intensity from magnitude, FOV and pixel ratio. From -1.5 to 8.5, total flux never rises with fainter magnitude and strictly falls per whole magnitude. CSS-pixel size is the same at pixel ratio 1 and 2.
2. With Milky Way, atmosphere and bloom off, summed luminance orders Sirius > Vega > Polaris > a chosen isolated mag 4 star > an isolated mag 6 star. The mag 6 peak is at least 0.05 above background.
3. Diffraction spikes (4-point) appear only for mag < 1.0: around Sirius, samples along the spike axes exceed diagonal samples at equal radius; around Polaris they match within 10%.
4. Colour survives tone mapping: in the halo, Betelgeuse has red/blue > 1.2 and Rigel < 0.95. Cores may approach white.

**Atmosphere and twilight** (site lat 40, lon -105; times chosen from the hook's `sunAltDeg`)
5. Zenith luminance is strictly ordered: day (+26) > civil (-3) > nautical (-9) > astronomical (-15), and astronomical >= night (-25). No step brightens as the Sun sinks, sampled every 2 degrees from +10 to -20.
6. Day zenith is blue (B > G > R). At sun -4, the horizon below the Sun is brighter and has a higher red/blue ratio than the opposite horizon.
7. Night zenith at Bortle 3 has luminance below 0.04 and is not pure black. No visible banding in the twilight screenshot.
8. Extinction uses Kasten-Young airmass and a stated coefficient (about 0.2 mag per airmass in V): airmass 1.00 at alt 90, 1.99 +/- 0.01 at 30, 38 +/- 1 at 0. The same star renders dimmer and no bluer at alt 3 than at alt 40.
9. Scintillation amplitude is 0 with `test=1`, `twinkle=0` or `prefers-reduced-motion`, and otherwise grows with airmass.

**Light pollution**
10. Horizon and zenith luminance never decrease from Bortle 1 to 9.
11. Bortle lowers the drawn magnitude limit using a cited naked-eye table (Bortle 2001): about 4.0 at class 9, with all core stars at class 3 or darker. Picking never selects an undrawn star.
12. The horizon silhouette stays darker than the sky just above it in all six states (day, three twilights, night, Bortle 9).

## Acceptance criteria: M3b
**Milky Way** (lat -30, lon -70, Bortle 1, stars off, sample radius 20 px or more)
13. A pure transform places l=0 b=0 at RA 17.761h, Dec -28.94, and the north galactic pole at RA 12.857h, Dec +27.13, each within 0.05 deg.
14. At matched altitudes: Sagittarius core (l=0) > Cygnus (l=80) > anticentre (l=180) > either galactic pole. Poles differ from the sky model without the Milky Way by less than 0.01.
15. A Great Rift dark lane is dimmer than the band on both sides of it near l=30. Both Magellanic Clouds (LMC 5.39h -69.8; SMC 0.88h -72.8) exceed their surroundings.
16. The band is invisible by day and in civil twilight, and contrast falls from Bortle 1 to 9, vanishing by 7.

**Bloom**
17. Bloom on versus off: an isolated mag 6 star keeps peak-minus-background contrast within 10%; empty sky 100 px from any star changes by less than 0.01; Sirius gains a measurable halo.

**Camera**
18. Vertical FOV spans 1 to 100 deg. Drag and zoom ease and settle within 1 s of release; none of this runs under reduced motion or `test=1`. Picking still hits the star under the pointer at FOV 1 and 100.

**Cost**
19. Per frame: scene draw calls <= 12, total draw calls including post passes <= 24, fixed pass count, no render-target allocation except on resize, no per-frame JS allocation. Bloom off removes its passes. `catalogReadyMs` < 2000 still holds, and first frame under SwiftShader is under 5 s. Do not report SwiftShader FPS.

## Visual / anti-slop requirements
- Restraint over spectacle: the Milky Way is a soft, mostly colourless glow with dark structure, not purple nebulae. Bloom is barely visible except on the brightest objects.
- Procedural only. No photographic textures or third-party images.
- The brightness model is artistic where not measured; say so in code comments and README.
- Constellation lines, cardinals and selection ring stay legible and are not bloomed.
- Screenshots to inspect, 1440x900 and 390x844: Sagittarius core overhead, Orion, the six states above, FOV 1 on a bright star.

## Helium offload candidates
- Pure functions and tests: airmass and extinction, star appearance, Bortle table, galactic transform.
- A procedural Milky Way density function `f(l, b)` with tests for AC 14-15.

## Dependencies / risks
- Needs M1 and M2 committed; replaces `sky-dome.js`, the star shader and the Sun sprite's brightness handling.
- Post-processing can erase faint stars, break `alpha`/colour-space output, or run very slowly in SwiftShader. Half-float render targets need a fallback.
- ACES shifts star and sky colours; the colour tests are measured on final output for that reason.
- `luminance()` and `sample()` must read back after the final pass, in the same task.

## Out of scope
- Sun disc and limb darkening, Moon and moonlight, planets (M5); deep-sky sprites (M6); meteors (M7).
- Grids and labels (M8); settings UI (M4). Refraction. True scattering integration against measured data.

## Handoff to `architect`
1. Scattering method: analytic fit, precomputed lookup, or per-pixel march. Justify by cost under SwiftShader.
2. Pipeline: target format, where tone mapping and dithering happen, `UnrealBloomPass` versus a small custom chain, and whether bloom can exclude faint stars by threshold alone.
3. Milky Way as a baked texture (size, bake time) or a shader in the sky pass; EQJ attachment.
4. Where extinction is applied (vertex shader using `eqjToWorld`) and how the CPU magnitude limit matches it.
5. FOV 1-100: picking radius, drag sensitivity and deep-tier threshold.
