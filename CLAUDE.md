# Wayfinder — Project & Agent Instructions

Real-time 3D interactive planetarium / astronomical observatory built with Three.js / WebGL2.

## Quality Bar & Anti-Slop Mandate

Wayfinder must look like a **museum-grade astronomical instrument** (think Stellarium Web, Gaia Sky, NASA Eyes, SpaceEngine — NOT a generic vibe-coded space dashboard):
- **Sky is the hero** (95%+ viewport). Neutral obsidian surfaces (`#0b0d12`), hairline `1px` borders, crisp neo-grotesk typography + tabular monospace numerals *only* for data/coordinates/clocks.
- **FORBIDDEN**: neon-blue glowing borders/shadows, heavy blur-card cockpit clutter, cyan/purple sci-fi gradients, all-caps monospace shouting, fake telemetry badges, hardcoded/invented astronomical facts.
- **Photographic optics**: physically inspired B-V star colors, HDR cores + subtle Airy/Gaussian halos, selective diffraction spikes on mag < 1.0 stars only, ACES Filmic tone mapping, tasteful calibrated bloom, atmospheric Rayleigh/Mie scattering, realistic Milky Way dust lanes, true Moon phase/earthshine, anti-solar comet ion tails.
- **Optional red-shift darkroom mode** for night-vision UI preservation.

## Verified Baseline Bugs (Audit 2026-12-29)

1. **`src/js/grass.js`**: Spawns **4,500,000** instanced grass blades (`NUM_GRASS = 4500000`) — huge GPU/memory stall. Replace with a lightweight, atmospheric horizon.
2. **`src/js/trees.js`**: Adds **2,000** separate `THREE.Group` objects (~8,000 draw calls) instead of instancing/silhouette.
3. **`data/hyg_v42.csv` (34 MB) is duplicated** at `src/data/hyg_v42.csv`, fetched whole in the browser, and ~99% discarded (only named stars kept out of 119,626 rows). Pre-build compact binary/JSON catalogs offline!
4. **Parsecs labeled as light-years**: HYG `dist` is in **parsecs** (`1 pc = 3.261563777 ly`), yet `main.js` renders `${s[4]} ly` (3.26× wrong!). Also handle HYG sentinel `100000`.
5. **Naive CSV splitting**: `line.split(delimiter)` breaks on quoted commas. Use proper CSV parsing (`csv.DictReader` in Python).
6. **Coordinate handedness / East-West compass check**: Verify `computeSkyMatrix` + `_CARDINALS` (`E=(+1,0,0)` puts East to the **left** when facing North `+Z` in right-handed Three.js where `right = fwd × up = -X`). Ensure rising in East, culminating South (Northern hemisphere), setting West, and non-mirrored constellations!
7. **Dead Mapillary token in `src/js/config.js`** + dead `ground-map.js` stub + unused `#map-view` / `#const-label` markup. Remove token from source code and note git-history rotation if repo is public.
8. **Tiny/flat star rendering**: `magToSize` clamps fainter than mag 4.26 to identical `1.4px`, ignores `devicePixelRatio`, ignores `ci` (B-V color index), no twinkling/extinction, no Milky Way, only 5 partial constellations.
9. **Live clock clobbers inputs**: `location-ui.js` calls `writeDate`/`writeTime`/`onOrient` every second while user edits; `new Date(y, m, 0)` breaks for years `< 100`; Nominatim geocoding lacks `AbortController` and strict rate throttling.
10. **CDN fragility & no build/tests**: `three@0.160.0` and `astronomy-engine` loaded from unpkg with no local fallback, no bundler, no automated math or Playwright tests.

## Team & Pipeline

Read `.claude/agents/README.md` before running multi-agent cycles:
- `pm` -> `architect` -> `astro-data` + `renderer` + `ui` (parallel, disjoint files) -> `qa` -> `reviewer` -> `release`.
- **Helium / Antigravity offload**: Read `.claude/skills/antigravity/SKILL.md`. Offload standalone scripts, unit tests, data tables, and cross-model reviews to `python .claude/skills/antigravity/agy_bridge.py` to conserve Claude usage.

## Git & Safety Rules (Overnight Autonomous Mode)

- **Branch lock**: Work ONLY on `overnight/wayfinder-v2` (never commit directly to `main`/`master`).
- **Never push** to a remote, never force-push, never delete `data/hyg_v42.csv`.
- **No `Co-Authored-By`** tags on commits.
- **Keep `.claude/PROGRESS.md` and `.claude/BACKLOG.md` updated** after every milestone commit so the morning summary is accurate.
- **Stop cleanly** if `.claude/STOP` exists.
- **Never commit** `.claude/agy/`, `tests/screenshots/`, `.claude/logs/`, `node_modules/`, or any API keys/secrets.
- **Comment style**: crisp `//` in JS/GLSL, `##` in Python — explain *why*, not *what*.
