# Wayfinder

A planetarium that runs in the browser, built with Three.js and WebGL2. It shows
the sky for a chosen place and time. Stars to magnitude 6.5 load at startup;
stars to magnitude 8.5 load when you zoom in. It also shows the Sun, Moon and
planets, 151 deep-sky objects, 11 comets and asteroids, nine meteor showers and
all 88 constellations. Planets, their 451 listed moons, and stars with known
exoplanets can be opened in a 3D view.

## Using it

The sky fills the window. Search, location, layers and a time bar sit at the
edges; everything else opens on demand.

| Key | Action |
|---|---|
| `/`, `Ctrl+K`, `Cmd+K` | Search stars, constellations and commands |
| Arrows | Look around |
| `+` or `=`, `-` | Zoom |
| `Space`, `N` | Play or pause, return to now |
| `L` | Layers |
| `T` | What is up tonight |
| `R` | Night vision (red interface and sky) |
| `H` | Hide the interface |
| `?` | Shortcut list and credits |
| `Esc` | Close |

Times are Local Mean Time (UTC + longitude / 15) unless you switch to UTC or
civil time. Civil time is your device's time zone, not the observing site's, and
before 1900 it falls back to Local Mean Time. In a date or time field, the up and
down arrows step it and Enter applies it.

Rise and set times allow for 34' of refraction; altitudes are geometric. "J2000"
coordinates include proper motion to the date shown.

Settings, time mode and a location you choose are kept in the browser. URL
parameters take priority over them.

Night vision cannot tint what the operating system draws: on-screen keyboards and
permission prompts.

## Requirements

- Node.js 22.12 or newer
- Python 3 (rebuilding the star data and its tests only)

## Install

```
npm ci
```

## Develop

```
npm run dev
```

Open the address Vite prints.

## Build

```
npm run build
npm run preview
```

The build is written to `dist/`; `preview` serves it on port 4173.

## Test

```
npm test            # unit tests
npm run test:data   # data script tests
npm run test:e2e    # build, then browser tests (set E2E_SOFTWARE=1 on a machine without a GPU)
npm run test:all    # all three side by side
```

The browser tests need Chromium for Playwright: `npx playwright install chromium`.

## URL parameters

`lat`, `lon` (degrees, east positive), `t` (ISO 8601 UTC), `rate` (simulated
seconds per second), `az`, `alt`, `fov` (degrees).

Example: `?lat=40&lon=-105&t=2026-12-16T07:00:00Z&az=180&alt=25`

## What is physical and what is artistic

The sky colour comes from a single-scattering model of the atmosphere, star
brightness follows catalogue magnitude, and dimming near the horizon uses the
Kasten and Young airmass formula. How bright the sky is at each Sun altitude,
the night-sky and light-pollution glow for each Bortle class, the glow that
stands in for multiple scattering, the star halos and spikes and the twinkling
are artistic choices, as are the Sun's colour when low and the glare around it. So are the lift of up to 2
times for stars around magnitude 3, the exaggerated colour of star halos and the
exposure that rises as you zoom in. The treeline is invented. Before about 1600
and after about 2100, uncertainty in ΔT means Moon positions and eclipse tracks
may drift by arcminutes or more.

The 3D view is an illustration: only the values listed beside a model are data.
Orbits there are not to scale, the tilts of minor moons' orbits and the places of
bodies on their orbits are made up, and so is the surface of Ceres. Companion
stars without a measured orbit say so. Distances marked "approximate" were
entered by hand and have no recorded source.

## Network use

The app bundles its libraries and star data. It contacts OpenStreetMap Nominatim
when you search for a place, and ipapi.co if browser geolocation is unavailable
or times out. If you refuse the location permission, no request is made.

## Data

Star data comes from the [HYG database](https://codeberg.org/astronexus/hyg)
v4.2 by David Nash (astronexus), licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The
packed files in `public/data/stars/` are derived from it and carry the same
licence.

To rebuild them from `data/hyg_v42.csv`:

```
python scripts/data/build_stars.py
```

The other sources, with their licences, are listed in the app under `?`, and next
to the files in `public/data/` and `public/textures/`.
