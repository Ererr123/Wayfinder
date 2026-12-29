---
name: antigravity
description: Work with Google Antigravity (agy / Gemini Helium) as a second engineer and usage-saving worker. Use it to get independent code/math/art-direction reviews before committing big milestones, or to offload well-scoped standalone tasks (data scripts, catalog builders, unit tests, mechanical refactors) to run in a separate throwaway clone while conserving Claude usage.
---

# Working with Antigravity (Helium Offload)

Adapted from Coco's bridge pipeline for **Wayfinder**.

Antigravity's CLI (`agy`, Gemini / Helium models) is a different model family — different blind spots, great for catching subtle astronomical math errors, WebGL bugs, or vibe-coded UI clutter, **and** ideal for offloading self-contained coding tasks so Claude's overnight budget goes toward architecture, hard shaders, creative direction, and judgment.

It **never** edits your working folder directly: `agy_bridge.py` makes a throwaway local git clone (no remote) with your uncommitted changes snapped on top, runs `agy` sandboxed with an explicit allowlist, and writes results to `.claude/agy/` (git-ignored). It never passes `--dangerously-skip-permissions`.

Script: `python .claude/skills/antigravity/agy_bridge.py` (run from repo root).

> **Helium models (verified 2026-12-29):** `agy_bridge.py` defaults automatically to **`gemini-helium-high`** for `review` and **`gemini-helium-medium`** for `task` (override via `--model <slug>` or `AGY_MODEL`).
> Available slugs: `gemini-helium-xhigh`, `gemini-helium-high`, `gemini-helium-medium`, `gemini-helium-low` (and `gemini-4-hydrogen-{xhigh,high,medium,low}`).
> If bare `agy` isn't on PATH, the bridge automatically uses `%USERPROFILE%\.gemini\bin\agy.exe`.

## 1. Review (independent cross-model check)

Use after major milestones (coordinate math overhaul, catalog pipeline, sky/Milky Way shader, UI overhaul, final morning pass).

1. Write a concise self-contained brief at `.claude/agy/brief.md`:
   - Project summary (Wayfinder real-time 3D planetarium, coordinate frame convention).
   - What changed since `--since REF` (or `HEAD`) and why.
   - Concrete invariants to try to break (e.g., East/West handedness, parsecs→ly, sentinel `100000 pc`, zero per-frame allocations, XSS escaping, anti-slop UI standards).
   - Key files to inspect.
   - Exact test commands (`python -m unittest ...`, `node --test ...`, `npm run build`, or `--no-tests` for fast code/math audit).
   - What it must not do: fetch external websites, call paid APIs, edit files, or touch secrets.
2. Run:
   ```powershell
   python .claude/skills/antigravity/agy_bridge.py review --brief .claude/agy/brief.md --since HEAD~1
   ```
   Add `--model <helium-slug>` and `--effort medium` (or set `AGY_MODEL` env var). Takes ~2–10 minutes; run in background while continuing other work.
3. Verify every finding by reading the cited code / running a repro — fix real bugs with a test, reject false positives explicitly.
4. Maximum 1 follow-up round after major fixes.

## 2. Task Offload (save Claude usage overnight)

Best tasks to offload to Helium:
- Building offline data scripts (`scripts/data/build_messier.py`, meteor shower JSON tables, constellation line datasets, Bayer/Flamsteed mappings).
- Writing comprehensive unit tests (`tests/astro/test_*.py`, `tests/test_*.mjs`) from the architect's contract.
- Well-specified, self-contained refactors (e.g., hoisting temp vectors, replacing `innerHTML` with safe DOM builders, splitting constants).
- Generating clean procedural helper modules (e.g., B-V Kelvin-to-RGB converter, Kepler equation solver with convergence tests).

Keep with Claude (`opus`/`sonnet`):
- Overall architecture & coordinate-frame authority.
- High-craft GLSL shaders & art direction (anti-slop visual judgment, screenshot critique).
- Cross-module integration & final release decisions.

Workflow:
1. Write `.claude/agy/brief-<name>.md` with exact goal, files to create/edit, interface contract, constraints, and test commands.
2. Run:
   ```powershell
   python .claude/skills/antigravity/agy_bridge.py task --brief .claude/agy/brief-<name>.md --name <name>
   ```
   Creates branch `agy/<name>` in a temp clone and saves `.claude/agy/task-<name>.patch`.
3. Inspect the ENTIRE patch (`git apply --stat` / read diff): confirm scope, no secrets, no slop, clean code.
4. Apply if good:
   ```powershell
   python .claude/skills/antigravity/agy_bridge.py bring --name <name>
   ```
   Then run `qa` tests yourself!
5. Always clean up:
   ```powershell
   python .claude/skills/antigravity/agy_bridge.py clean --name <name>
   ```

## Limits & Hygiene

- Watch quota with `agy usage` (if a task returns quota/error, fall back gracefully to Claude subagents instead of stalling the overnight loop).
- Never pass `--dangerously-skip-permissions`.
- Never trust a claimed "confirmed" finding or test result without re-checking.
- If `agy` logs `"auto-denied"`, add only a narrow read-only or test/build rule to `ALLOW` in `agy_bridge.py`.
