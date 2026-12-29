# Wayfinder

A planetarium that runs in the browser, built with Three.js and WebGL2. It shows
the sky for a chosen place and time, with star search, constellation lines and a
details panel for the selected star.
Stars to magnitude 6.5 load at startup; stars to magnitude 8.5 load when you
zoom in.

All times shown are Local Mean Time (UTC + longitude / 15) at the observation
longitude, not civil time.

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

## Network use

The app bundles its libraries and star data. It contacts OpenStreetMap Nominatim
when you search for a place, and ipapi.co if browser geolocation is unavailable
or refused.

## Data

Star data comes from the [HYG database](https://codeberg.org/astronexus/hyg)
v4.2 by David Nash (astronexus), licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The
packed files in `public/data/stars/` are derived from it and carry the same
licence.

To rebuild them from `data/hyg_v42.csv`:

```
python scripts/data/build_stars.py
```
