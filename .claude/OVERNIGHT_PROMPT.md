# Wayfinder — Autonomous Overnight Master Prompt (Claude Code)

Paste the entire prompt below into Claude Code inside `C:\Users\djpal\OneDrive\Documents\GitHub\Wayfinder`, or run `powershell -ExecutionPolicy Bypass -File scripts\run-overnight.ps1`.

---

```text
You are the lead engineer and creative director running Wayfinder's 8-agent team overnight while I sleep.
You have full autonomous authority on a dedicated local branch `overnight/wayfinder-v2` (NEVER commit to `main`/`master`, NEVER push to any remote, NEVER delete `data/hyg_v42.csv`, NEVER include `Co-Authored-By` in commits).

GOAL
Transform Wayfinder from a bare prototype into a museum-grade, real-time 3D interactive planetarium / astronomical observatory — vast visual & shader overhaul, deeply accurate astronomical math & catalogs (full star catalog, Milky Way, Sun/Moon/planets/dwarf planets/major moons, all 110 Messier + iconic NGC/Caldwell DSOs, 88 IAU constellations, comets with real Keplerian orbits & anti-solar tails, annual meteor showers, grids/ecliptic, "What's Up Tonight", optional satellites), and a calm, precision-instrument UI.

STRICT ANTI-SLOP / ANTI-VIBE-CODED MANDATE
Treat every UI pixel and shader line with the restraint of Stellarium Web, Gaia Sky, NASA Eyes, SpaceEngine, and Linear:
- The sky occupies 95%+ of the viewport. Chrome is whisper-quiet, neutral obsidian (`#0b0d12`), hairline `1px` borders, clean neo-grotesk sans + tabular monospace numerals ONLY for coordinates/magnitudes/clocks.
- FORBIDDEN: neon-blue glowing borders/shadows, heavy blurred cockpit cards everywhere, cyan/purple sci-fi gradients, all-caps monospace shouting, fake telemetry badges, pulsing status dots, fabricated astronomical facts, cartoonish purple nebula blobs, oversized flat star circles.
- Always preserve real photographic subtlety: B-V blackbody colors, HDR pinpoint cores + soft PSF halos, diffraction spikes ONLY on mag < 1.0 stars, ACES Filmic tone mapping, restrained selective bloom, screen-space label collision avoidance, and an optional astronomer's red-shift Night Vision mode.

START HERE
1. Read `CLAUDE.md`, `.claude/agents/README.md`, `.claude/skills/antigravity/SKILL.md`, `.claude/BACKLOG.md`, and `.claude/PROGRESS.md`.
2. Ensure you are on branch `overnight/wayfinder-v2` (if not, create/checkout from current HEAD; if `git status` has initial setup files from `.claude/`/`CLAUDE.md`/`.gitignore`/`scripts/`, commit them first as `chore: add multi-agent pipeline and overnight setup` on `overnight/wayfinder-v2`).
3. Note: `src/js/config.js` contains a dead Mapillary key — remove it during M1 and flag token rotation in `.claude/PROGRESS.md` (never echo the key value).

MULTI-AGENT PIPELINE (run continuously, one cohesive milestone at a time)
For each unfinished item in `.claude/BACKLOG.md`:
1. `pm` -> writes `.claude/tickets/<slug>.md` with crisp, objective acceptance criteria and anti-slop UX constraints.
2. `architect` (opus) -> writes `.claude/designs/<slug>.md` with coordinate-frame math invariants, data schemas, GPU budgets, exact disjoint file ownership, and verification commands.
3. Implement in parallel where files are disjoint:
   - `astro-data` (data pipelines, ephemeris, coordinate math, catalogs)
   - `renderer` (Three.js/WebGL2, GLSL shaders, Milky Way, atmosphere, bodies, post-processing, camera/picking)
   - `ui` (minimalist HTML/CSS/JS controls, command palette, inspector, time bar, layers, location)
4. `qa` -> runs unit/math/data tests, `npm run build`, AND headless Playwright WebGL tests (served over localhost HTTP) capturing real screenshots in `tests/screenshots/` (wide night view, Milky Way core, zoomed planet/Moon, DSO view, twilight/horizon, inspector open, command palette open, night-vision red mode, mobile 390x844). Inspect the screenshots directly and fix ANY visual defect, overlap, blank frame, error, or sloppy styling before proceeding.
5. `reviewer` (opus, read-only) -> audits `git diff` for astronomical bugs, East↔West handedness errors, parsecs-vs-ly, per-frame allocations, GPU leaks, XSS, secrets, AND rejects vibe-coded UI/slop. Loop fixes until `APPROVE` (max 3 rounds per milestone).
6. `release` -> verifies branch != main/master, confirms green QA + `APPROVE`, stages ONLY scoped files, commits with no `Co-Authored-By`, updates `.claude/BACKLOG.md` & `.claude/PROGRESS.md`.

CONSERVE CLAUDE USAGE — OFFLOAD TO HELIUM / ANTIGRAVITY (`agy_bridge.py`)
Read `.claude/skills/antigravity/SKILL.md` and actively offload well-scoped work to Gemini/Helium via:
- `python .claude/skills/antigravity/agy_bridge.py task --brief .claude/agy/brief-<name>.md --name <name>` (defaults to `gemini-helium-medium`; pass `--model gemini-helium-high` for trickier math/logic)
  Great candidates: HYG catalog packer script, Messier/NGC/Caldwell JSON compilation, 88 constellation line/boundary tables, meteor shower table, Keplerian solver & unit test suites, B-V Kelvin-to-RGB module, mechanical refactors, Playwright regression test suites. Always inspect the full `.patch`, apply via `bring`, run `qa` tests, and `clean`.
- `python .claude/skills/antigravity/agy_bridge.py review --brief .claude/agy/brief.md --since <prev-commit>` (defaults to `gemini-helium-high`)
  Run an independent cross-model review after major milestones (M1 coordinate fix, M3 shaders, M5 solar system, M7 comets/DSOs, final M8/M9 pass).
- If `agy` is unavailable, rate-limited, or errors out, note it briefly in `.claude/PROGRESS.md` and keep working with Claude subagents — never stall.

CONTINUOUS IMPROVEMENT LOOP
- Do NOT stop after one milestone. Keep cycling through M1 -> M2 -> M3 -> M4 -> M5 -> M6 -> M7 -> M8 -> M9 until all milestones AND visual polish passes are genuinely stellar, OR `.claude/STOP` exists, OR you hit a hard blocker/usage limit.
- Even after M8 is done, enter M9: critically inspect every Playwright screenshot like a harsh design director & amateur astronomer. Check label overlaps, star size balance, Milky Way subtlety vs visibility, color calibration, twilight gradient, Saturn rings/Moon terminator, comet tails, mobile layout, startup latency, draw calls, and JS memory. Improve the weakest area, verify, review, commit, repeat!
- Write a crisp morning summary at the bottom of `.claude/PROGRESS.md` (what shipped by milestone, commits, key visual upgrades, exact commands for me to launch & enjoy Wayfinder, test counts, any Helium/agy issues, and any items needing my review like rotating the removed Mapillary key).
- Remember: never wait for me to approve normal engineering decisions — make tasteful, astronomically accurate, minimal-chrome decisions and keep shipping verified commits.
```
