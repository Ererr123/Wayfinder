# Wayfinder Overnight Backlog

Ordered by dependency and visual/accuracy impact. `pm` checks items off as `release` commits them on `overnight/wayfinder-v2`.

- [x] **M1 — Foundation, Build System, Coordinate Fix & Security Cleanup**
  - Vite (or clean local ESM + bundled deps: `three`, `astronomy-engine`) so Wayfinder builds & runs offline reliably.
  - Fix the East↔West handedness / compass bug (`computeSkyMatrix` + cardinals + camera look/drag) with verified unit tests (rising East, culminating South in NH, setting West, Polaris near `+lat`).
  - Remove dead Mapillary token from `src/js/config.js`, dead `ground-map.js` stub, unused `#map-view`, and deduplicate `src/data/hyg_v42.csv` (keep canonical `data/hyg_v42.csv`).
  - Replace 4.5M-blade `grass.js` + 2,000-group `trees.js` with a lightweight, tasteful horizon silhouette (single-digit draw calls).
  - Add headless Playwright smoke test harness (`tests/e2e/`) capturing screenshots into `tests/screenshots/` + checking zero console errors & non-blank WebGL frame.

- [x] **M2 — Offline HYG v4.2 Catalog Pipeline & Rich Star Metadata** (`Helium offload candidate`)
  - Python builder (`scripts/data/build_stars.py`) using `csv.DictReader` to pack ~10,000–30,000+ stars (tiered: bright core up to mag 6.5 instant load + optional deep faint tier mag 6.5–8.5 lazy-loaded) into compact binary Float32/Uint16 buffers + searchable JSON index.
  - Fix parsecs→light-years (`1 pc = 3.261563777 ly`) and handle sentinel `100000 pc`.
  - True B-V color index (`ci`) → Kelvin → realistic star RGB (fallback to spectral class).
  - Preserve Bayer-Flamsteed (`bf`), HIP/HD/HR, constellation (`con`), absmag, luminosity, spectral type, proper motion (`pmra`/`pmdec`), radial velocity, variable star data (`var`, `var_min`, `var_max`).
  - Proper-motion propagation for arbitrary historical/future epochs + unit tests.

- [x] **M3 — Optical-Grade Rendering Engine, Milky Way & Atmosphere**
  - Custom HDR star shader: crisp optical core, Airy/Gaussian halo, DPR-aware flux-calibrated sizing, selective 4-point diffraction spikes on mag < 1.0 stars only, subtle airmass-weighted scintillation/twinkling, atmospheric extinction near horizon.
  - Physically inspired Rayleigh + Mie atmospheric scattering sky dome (zenith/horizon optical depth, solar aureole, civil/nautical/astronomical twilight, light-pollution dome tied to Bortle class 1–9).
  - Layered Milky Way galactic band (dust lanes, Sagittarius core, Magellanic Clouds) properly transformed from galactic `(l, b)` to equatorial J2000 `(RA, Dec)`.
  - ACES Filmic tone mapping + calibrated subtle selective bloom (UnrealBloomPass or lightweight custom bloom that preserves faint pinpoint stars).
  - Smooth camera controller with inertia, zoom damping, FOV 1°–100° seamless scaling, accurate screen-space nearest-body picking.

- [x] **M4 — Full Observatory UI Overhaul (Zero Slop)**
  - Neutral obsidian palette (`#0b0d12`), hairline `1px` borders, clean neo-grotesk sans + tabular monospace *only* for numerical coordinates/clocks/magnitudes. Zero neon-blue glow / heavy blur clutter.
  - Unified command/search palette (`/` or `Ctrl+K`) across stars, Bayer/HIP/HD, constellations, planets, moons, DSOs, comets, meteor showers — with fuzzy matching and smooth camera slew/fly-to.
  - Collapsible Object Inspector drawer with rich astronomical telemetry (designation hierarchy, constellation, mag, B-V / temp / spectral type, true ly + pc, J2000 & of-date RA/Dec, live Alt/Az, rise/transit/set times, visibility badge/arc, physical notes).
  - Quiet floating Time & Playback bar (date/time, UTC/LMT/Local TZ toggle, play/pause, speed scrub `-10000x..+10000x`, `Now` snap, never clobbers active user input).
  - Collapsible Layers & Sky Settings popover (Bortle scale, atmosphere, landscape, magnitude limit, grids, ecliptic, labels, red-shift **Night Vision** mode, `H` Zen Mode).
  - Reliable Location picker (GPS, IP fallback, debounced `AbortController` geocoding with clear error states, preset dark-sky observatories like Mauna Kea, Atacama, La Palma, Joshua Tree).

- [x] **M5 — Solar System: Sun, Moon, Planets, Dwarf Planets & Major Moons**
  - High-accuracy positions via `astronomy-engine` (RA/Dec, distance AU, elongation, apparent angular diameter, phase angle, illuminated fraction, magnitude, constellation).
  - Sun: limb darkening + soft coronal glow + solar prominence/aureole tint near horizon.
  - Moon: physically lit phase terminator facing actual Sun vector, procedural maria/crater surface shader, subtle earthshine on dark limb, accurate age/phase name, optional labeled apparent-size exaggeration slider for naked-eye readability.
  - Mercury–Neptune + Pluto & Ceres: crisp photometric point/disc at wide FOV smoothly transitioning to shaded 3D spheres when zoomed in (Venus/Mercury phases, Saturn tilted ring plane with Cassini division & planet shadow, Jupiter banded disk + GRS hint, Mars ochre polar hint, Uranus/Neptune cool ice tones).
  - Galilean moons of Jupiter (Io, Europa, Ganymede, Callisto) & Titan orbital offsets around parent when zoomed/inspected.
  - Optional faint heliocentric/sky-path orbital arcs & zodiac/ecliptic line with degree ticks.

- [x] **M6 — Deep-Sky Catalog (Messier 110 + Caldwell/NGC Highlights)** (`Helium offload candidate`)
  - Complete Messier catalog (all 110 M-objects) + ~30–50 iconic NGC/Caldwell objects (Double Cluster, Veil Nebula, Carina, Horsehead, Sculptor, Omega Centauri, LMC/SMC, etc.).
  - Real RA/Dec, mag, angular major/minor axes, position angle, object type, distance, constellation, concise factual descriptions.
  - Tasteful procedural GLSL/canvas DSO sprites oriented by PA and angular size (spiral/elliptical galaxies, subtle emission/reflection/planetary nebulae, globular/open clusters) with zoom- and Bortle-aware visibility + subtle indicator reticle mode.

- [x] **M7 — Comets, Asteroids, Meteor Showers & Satellites** (`Helium offload candidate`)
  - Real Keplerian orbital solver (elliptic + parabolic + hyperbolic!) with unit tests against published ephemerides.
  - Notable comets (1P/Halley, C/1995 O1 Hale-Bopp, C/2020 F3 NEOWISE, 2P/Encke, 67P, 12P/Pons-Brooks, C/2023 A3 Tsuchinshan-ATLAS, etc.) rendered with glowing coma + **anti-solar ion tail** + curved **dust tail**.
  - Optional live JPL SBDB / MPC fetch button (never blocks offline startup, graceful error message).
  - Major annual meteor showers (Quadrantids, Lyrids, Eta Aquariids, Perseids, Draconids, Orionids, Leonids, Geminids, Ursids) with radiant markers, active-window status, ZHR, and tasteful sparse zenithal shooting-star streaks during active dates!
  - Full **88 IAU constellations** stick figures + official IAU boundary polygons (or clean centered Latin/English labels fading smoothly by view & zoom).
  - Optional satellites/ISS pass mode (clean `satellite.js`/SGP4 integration or curated offline TLE snapshot with clear epoch warning + optional Celestrak live refresh).

- [x] **M8 — Coordinate Grids, Sky Charts, Events & Polish**
  - Crisp hairline overlays: Equatorial (RA/Dec) grid, Alt-Az grid, Galactic plane/grid, Ecliptic line with month ticks, Meridian, Cardinal/Intercardinal tick compass along horizon.
  - Tonight's Sky summary popover ("What's Up Tonight": visible planets, Moon phase & rise/set, best DSOs near transit, active meteor showers, twilight timings — civil/nautical/astronomical).
  - Subtle camera reticles / selection ring with angular separation measurement tool (click A + Shift-click B to measure angular distance in deg/arcmin!).
  - Responsive mobile/tablet check, keyboard accessibility, `prefers-reduced-motion`, clean local build, full-repo `agy_bridge review` cross-model audit, and morning-ready README/screenshot summary.

- [ ] **M9 — Bonus Polish & Deep Verification Loop (keep going if time remains)**
  - Visual polish iterations guided by actual Playwright screenshots (fix contrast, label overlaps, star density balance, Milky Way brightness, horizon blending, inspector density).
  - Performance profiling (draw calls, JS heap, texture memory, shader compile time, FPS on large star tiers).
  - Add subtle star/constellation label decluttering (screen-space collision avoidance so labels NEVER pile on top of each other!).

- [ ] **Next candidates**
  - Check every value in `src/js/data/exotics.js` against the source it names.
  - Give the 92 distances in `scripts/data/deep_sky_distances.json` a source.
  - Moon map from NASA LRO data; moon transits and shadows on Jupiter (both exist in the unmerged version, see PROGRESS.md).
